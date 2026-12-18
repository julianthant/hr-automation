import { basename } from "node:path";
import { log } from "@hr-automation/tracker/log";
import { errorMessage, classifyPlaywrightError } from "@hr-automation/domain/errors";
import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { isUcpathEmployeeId, parseEidList } from "@hr-automation/domain/identity/eid";
import { classifyNameSimilarity } from "@hr-automation/domain/matching/match";
import { resolveOnboardingRosterPerson } from "./roster.js";
import {
  buildIdentityApprovalPauseData,
  identityApprovalStatusExtensions,
} from "@hr-automation/domain/identity-approval";
import { loginToUCPath, loginToACTCrm } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import {
  searchByEmail,
  selectLatestResult,
  navigateToSection,
  ExtractionError,
  folderSubjectFromLegalLived,
} from "@hr-automation/systems/crm";
import { TransactionError } from "@hr-automation/systems/ucpath/types";
import { searchPerson } from "@hr-automation/systems/ucpath/navigate";
import {
  findExistingHireTransaction,
  readSubmittedHireReceipt,
} from "@hr-automation/systems/ucpath";
import { interpretPostSubmitTxnReadback } from "@hr-automation/systems/ucpath/transaction";
import {
  loginToI9,
  createI9Employee,
  searchI9Employee,
  fillI9EmployeeProfileWithoutSaving,
  abandonI9ProfileForm,
  resetI9Page,
} from "@hr-automation/systems/i9";
import { extractRawFields, extractRecordPageFields } from "./extract.js";
import { validateEmployeeData } from "./schema.js";
import type { EmployeeData } from "./schema.js";
import {
  buildTransactionPlan,
  buildConcurrentHirePlan,
  cancelConcurrentHireDraft,
} from "./enter.js";
import { TEMPLATE_ID, CONC_HIRE_TEMPLATE_ID } from "./config.js";
import {
  buildCrmDocumentDownloadPath,
  downloadCrmIdocsDocuments,
  readCrmIdocsViewerInfo,
  resolveDefaultCrmDocIndices,
  type CrmIdocsViewerInfo,
} from "@hr-automation/systems/crm/idocs-download";
import { OnboardingInputSchema } from "@hr-automation/contracts/inputs/onboarding";
import { maskSsn, ssnForUcpathEntry } from "@hr-automation/domain/identity/ssn";

export function buildDryRunPlaceholderProfileId(): string {
  return String(Math.floor(Math.random() * 9_000_000 + 1_000_000));
}

const onboardingSteps = [
  "crm-auth",
  "crm-search",
  "extraction",
  "pdf-download",
  "ucpath-auth",
  "person-search",
  "i9-creation",
  "transaction",
] as const;

export const ONBOARDING_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy =
  DEFAULT_WORKFLOW_RUNTIME_POLICY;

export const onboardingWorkflow = defineWorkflow({
  name: "onboarding",
  label: "Onboarding",
  archetype: "operation",
  inputSubject: "email",
  code: "on",
  category: "Onboarding",
  iconName: "Users",
  systems: [
    {
      id: "crm",
      login: requireLogin(loginToACTCrm, "ACT CRM authentication failed"),
    },
    {
      id: "ucpath",
      login: requireLogin(loginToUCPath, "UCPath authentication failed"),
    },
    {
      id: "i9",
      login: requireLogin(loginToI9, "I-9 Complete authentication failed"),
    },
  ],
  authSteps: false,
  steps: onboardingSteps,
  schema: OnboardingInputSchema,
  runtimePolicy: ONBOARDING_WORKFLOW_RUNTIME_POLICY,
  statusExtensions: identityApprovalStatusExtensions,
  batch: { mode: "pool", poolSize: 4, preEmitPending: true },
  detailFields: [
    { key: "email", label: "Email" },
    { key: "departmentNumber", label: "Dept #" },
    { key: "positionNumber", label: "Position #" },
    { key: "wage", label: "Wage" },
    { key: "effectiveDate", label: "Eff Date" },
    { key: "i9ProfileId", label: "I9 Profile" },
    { key: "hireMode", label: "Hire type" },
    { key: "emplId", label: "Empl ID", conditional: true },
    { key: "transactionNumber", label: "Txn #", conditional: true },
  ],
  getName: (d) => {
    const name = [d.firstName, d.lastName].filter(Boolean).join(" ");
    if (name) return name;
    return d.email ?? "(extracting)";
  },
  getId: (d) => d.email ?? "",
  initialData: (input) => ({
    email: input.email,
    hireMode: input.mode ?? "new-hire",
    ...(input.dryRun ? { dryRun: true } : {}),
  }),
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "email", value: input.email }),
  handler: async (ctx, input) => {
    const email = input.email;
    let data: EmployeeData | null = null;

    const hireMode = input.mode ?? "new-hire";
    const isRehire = hireMode === "rehire";
    ctx.updateData({ hireMode });
    log.step(`[onboarding] hire type: ${hireMode}${isRehire ? " (existing person → UC_CONC_HIRE, no I-9)" : " (UC_FULL_HIRE)"}`);
    let rehireEmplId = "";

    const approvedEid =
      typeof ctx.data.eidApproved === "string" ? ctx.data.eidApproved.trim() : "";
    const eidPreApproved = isUcpathEmployeeId(approvedEid);

    const notMatchEids = parseEidList(ctx.data.notMatchEids);
    if (notMatchEids.length > 0) {
      log.step(
        `[identity] operator-reviewed NOT-this-person EIDs for this run: ${notMatchEids.join(", ")} `
        + `(a Search/Match hit or Person Match candidate limited to these proceeds as a new hire)`,
      );
    }

    if (input.dryRun) {
      ctx.updateData({ dryRun: true });
    }

    await ctx.step("crm-auth", async () => {
      const t0 = Date.now();
      log.debug(`[Step: crm-auth] START email='${email}'`);
      await ctx.page("crm");
      log.step(`[Step: crm-auth] END took=${Date.now() - t0}ms`);
    });

    const crmPage = await ctx.page("crm");

    let crmRecordFields: { departmentNumber: string | null; recruitmentNumber: string | null } = {
      departmentNumber: null,
      recruitmentNumber: null,
    };

    let idocsViewerInfo: CrmIdocsViewerInfo | null = null;
    let idocsViewerError: string | null = null;

    await ctx.step("crm-search", async () => {
      let crmRecordId =
        typeof ctx.data.crmRecordId === "string" ? ctx.data.crmRecordId.trim() : "";
      if (crmRecordId.includes("id=")) {
        const idMatch = /[?&]id=([^&#]+)/.exec(crmRecordId);
        if (idMatch?.[1]) {
          crmRecordId = idMatch[1];
        }
      }

      if (crmRecordId) {
        log.step(`Direct CRM record navigation for id ${crmRecordId}...`);
        ctx.updateData({ crmRecordId });
        await crmPage.goto(`https://act-crm.my.site.com/hr/ONB_ViewOnboarding?id=${crmRecordId}`, {
          waitUntil: "domcontentloaded",
          timeout: 15_000,
        });
        await crmPage.waitForLoadState("networkidle", { timeout: 15_000 });
      } else {
        await ctx.retry(
          async () => {
            log.step(`Searching for ${email}...`);
            await searchByEmail(crmPage, email);
          },
          { attempts: 3 },
        );

        await ctx.retry(
          () => selectLatestResult(crmPage),
          { attempts: 3 },
        );
      }

      crmRecordFields = await ctx.retry(
        () => extractRecordPageFields(crmPage),
        { attempts: 2 },
      );
      if (crmRecordFields.departmentNumber) ctx.updateData({ departmentNumber: crmRecordFields.departmentNumber });
      if (crmRecordFields.recruitmentNumber) ctx.updateData({ recruitmentNumber: crmRecordFields.recruitmentNumber });

      try {
        idocsViewerInfo = await readCrmIdocsViewerInfo(crmPage);
        log.step(`iDocs viewer hash captured on the record page (totalDocs=${idocsViewerInfo.totalDocs})`);
      } catch (err) {
        idocsViewerError = errorMessage(err);
        log.error(`iDocs viewer hash capture failed on the record page: ${idocsViewerError}`);
      }

      await ctx.retry(
        () => navigateToSection(crmPage, "UCPath Entry Sheet"),
        { attempts: 2 },
      );
    });

    const buildDetailFieldsPayload = (d: EmployeeData) => ({
      firstName: d.firstName,
      lastName: d.lastName,
      middleName: d.middleName ?? "",
      email: d.email ?? email,
      phone: d.phone ?? "",
      dob: d.dob ?? "",
      ssn: ssnForUcpathEntry(d.ssn) ? maskSsn(d.ssn) : "No SSN",
      address: d.address,
      ...(d.addressLine2 !== undefined ? { addressLine2: d.addressLine2 } : {}),
      city: d.city,
      state: d.state,
      postalCode: d.postalCode,
      departmentNumber: d.departmentNumber ?? "",
      recruitmentNumber: d.recruitmentNumber ?? "",
      positionNumber: d.positionNumber,
      wage: d.wage,
      effectiveDate: d.effectiveDate,
      appointment: d.appointment ?? "",
    });

    await ctx.step("extraction", async () => {
      const t0 = Date.now();
      log.debug(`[Step: extraction] START email='${email}'`);
      try {
        const rawData = await ctx.retry(
          () => extractRawFields(crmPage),
          { attempts: 2 },
        );
        try {
          data = validateEmployeeData(rawData, input.postalCodeOverride);
          if (input.postalCodeOverride !== undefined) {
            ctx.updateData({ postalCodeOverride: input.postalCodeOverride });
            log.step(`Using operator-confirmed postal code ${input.postalCodeOverride} for this run; CRM unchanged`);
          }
        } catch (e) {
          throw new ExtractionError(`Schema validation failed: ${errorMessage(e)}`);
        }
        if (crmRecordFields.departmentNumber) data = { ...data, departmentNumber: crmRecordFields.departmentNumber };
        if (crmRecordFields.recruitmentNumber) data = { ...data, recruitmentNumber: crmRecordFields.recruitmentNumber };

        ctx.updateData(buildDetailFieldsPayload(data));
        log.success("Employee data extracted and validated");
      } finally {
        log.step(
          `[Step: extraction] END took=${Date.now() - t0}ms `
          + `departmentNumber='${data?.departmentNumber || "<none>"}' `
          + `positionNumber='${data?.positionNumber || "<none>"}' `
          + `name='${data?.firstName ?? ""} ${data?.lastName ?? ""}'`,
        );
      }
    });

    let rosterPerson: Awaited<ReturnType<typeof resolveOnboardingRosterPerson>> | null = null;
    const getRosterPerson = async () => {
      if (rosterPerson) return rosterPerson;
      rosterPerson = await resolveOnboardingRosterPerson({
        email,
        explicitRosterPath: input.rosterPath,
        parentRunId: ctx.runId,
        fallbackLastName: data?.lastName,
      });
      return rosterPerson;
    };

    await ctx.step("pdf-download", async () => {
      const t0 = Date.now();
      log.debug("[Step: pdf-download] START");
      if (!data) throw new Error("extraction did not produce data");
      const person = await getRosterPerson();
      try {
        if (!idocsViewerInfo) {
          throw new Error(
            idocsViewerError
              ?? "iDocs viewer hash was never captured on the CRM record page (crm-search did not run?)",
          );
        }
        const folderPath = buildCrmDocumentDownloadPath(
          folderSubjectFromLegalLived(person.rawLegalName, person.rawLivedName),
        );
        const docIndices = resolveDefaultCrmDocIndices(idocsViewerInfo.totalDocs);
        if (!docIndices.includes(2)) {
          log.step(
            `CRM iDocs has ${idocsViewerInfo.totalDocs} doc(s) — verified offer-only layout, downloading Doc 1 only`,
          );
        }
        const saved = await downloadCrmIdocsDocuments(crmPage, folderPath, {
          docIndices,
          workflow: "onboarding",
          itemId: email,
          runId: ctx.runId,
          signal: ctx.signal,
          viewerInfo: idocsViewerInfo,
        });
        if (saved.length === 0) {
          ctx.updateData({
            pdfDownload: "Already archived (legacy zip)",
            pdfArchive: `${folderPath}.zip`,
            pdfFolder: folderPath,
          });
        } else {
          ctx.updateData({
            pdfDownload: `${saved.length} file(s) — ${basename(folderPath)}`,
            pdfArchive: folderPath,
            pdfFolder: folderPath,
          });
        }
      } catch (err) {
        const downloadErr = errorMessage(err);
        log.error(`PDF download failed (continuing without PDFs): ${downloadErr}`);
        ctx.updateData({ pdfDownload: `Failed: ${downloadErr.slice(0, 80)}` });
      }
      log.step(`[Step: pdf-download] END took=${Date.now() - t0}ms`);
    });

    await ctx.step("ucpath-auth", async () => {
      const t0 = Date.now();
      log.debug(`[Step: ucpath-auth] START`);
      await ctx.page("ucpath");
      log.step(`[Step: ucpath-auth] END took=${Date.now() - t0}ms`);
    });

    const ucpathPage = await ctx.page("ucpath");

    const searchResult = await ctx.step("person-search", async () => {
      const t0 = Date.now();
      if (!data) throw new Error("extraction did not produce data");
      const ssnDigits = data.ssn?.replace(/-/g, "") ?? "";
      const ssnLast4 = ssnDigits.slice(-4) || "<empty>";
      log.debug(
        `[Step: person-search] START ssnLast4='${ssnLast4}' `
        + `dob='${data.dob ?? "<none>"}' `
        + `name='${data.firstName} ${data.lastName}'`,
      );
      const result = await ctx.retry(
        () => searchPerson(ucpathPage, ssnDigits, data!.firstName, data!.lastName, data!.dob ?? ""),
        { attempts: 2 },
      );
      const matchCount = result.matches?.length ?? 0;
      const firstEmplId = result.matches?.[0]?.emplId ?? "";
      const resultLabel = result.found ? (matchCount > 1 ? "duplicate" : "rehire") : "new-hire";
      log.step(
        `[Step: person-search] END took=${Date.now() - t0}ms `
        + `result='${resultLabel}' matchCount=${matchCount} `
        + `emplId='${firstEmplId || "<empty>"}'`,
      );
      return result;
    });

    const matchedEids = (searchResult.matches ?? []).map((m) => m.emplId).filter(Boolean);
    const everyMatchReviewedNotThisPerson =
      searchResult.found
      && matchedEids.length > 0
      && matchedEids.every((eid) => notMatchEids.includes(eid));

    if (searchResult.found && everyMatchReviewedNotThisPerson) {
      if (isRehire) {
        throw new Error(
          `Rehire mode: UCPath matched ${matchedEids.join(", ")} but every one is operator-reviewed `
          + `NOT this person (notMatchEids) — there is no existing person to file a concurrent hire on. `
          + `Run as a New hire instead, or correct notMatchEids.`,
        );
      }
      log.warn(
        `[person-search] UCPath matched ${matchedEids.join(", ")} — every one is operator-reviewed `
        + `NOT this person (notMatchEids) — proceeding as a NEW hire, not a rehire.`,
      );
      ctx.updateData({ personSearchOverride: `not-this-person:${matchedEids.join(",")}` });
    } else if (searchResult.found) {
      const match = searchResult.matches?.[0];
      const matchedName = match ? `${match.firstName} ${match.lastName}`.trim() : "";
      const crmFirst = typeof ctx.data.firstName === "string" ? ctx.data.firstName : "";
      const crmLast = typeof ctx.data.lastName === "string" ? ctx.data.lastName : "";
      const crmName = `${crmFirst} ${crmLast}`.trim();
      const nameTier = match ? classifyNameSimilarity(crmName, matchedName) : "different";

      const rehireAmbiguous = isRehire && !eidPreApproved && matchedEids.length > 1;

      if (!eidPreApproved && match && (nameTier === "different" || rehireAmbiguous)) {
        log.warn(
          rehireAmbiguous && nameTier !== "different"
            ? `[person-search] Rehire mode: UCPath returned ${matchedEids.length} matching persons `
              + `(${matchedEids.join(", ")}) for "${crmName}" — PAUSING for operator identity approval `
              + `to pick the Empl ID for the concurrent hire.`
            : `[person-search] UCPath match "${matchedName}" (EID ${match.emplId}) does not match the CRM `
              + `record "${crmName}" — PAUSING for operator identity approval (no silent rehire/hire).`,
        );
        ctx.updateData(buildIdentityApprovalPauseData({
          original: { eid: "", name: crmName, found: false },
          proposed: { eid: match.emplId, name: matchedName },
        }));
        return;
      }
      if (eidPreApproved) {
        log.success(
          `[person-search] EID ${approvedEid} was operator-approved via the identity-approval `
          + `review — proceeding with the confirmed rehire (no re-pause).`,
        );
      }

      const emplIds = searchResult.matches?.map((m) => m.emplId).join(", ") ?? "";
      if (searchResult.matches) {
        for (const m of searchResult.matches) {
          log.step(`  Empl ID: ${m.emplId}, Name: ${m.firstName} ${m.lastName}`);
        }
      }

      if (isRehire) {
        rehireEmplId = eidPreApproved ? approvedEid : (matchedEids[0] ?? "");
        if (!isUcpathEmployeeId(rehireEmplId)) {
          throw new Error(
            `Rehire mode: person-search matched but yielded no usable UCPath Empl ID `
            + `(matches: '${emplIds || "<none>"}') for ${crmName} — cannot file the concurrent hire.`,
          );
        }
        log.success(
          `[person-search] Rehire mode: existing UCPath person ${rehireEmplId} — continuing to the `
          + `${CONC_HIRE_TEMPLATE_ID} concurrent-hire transaction (I-9 step skipped).`,
        );
        ctx.updateData({
          rehire: "Yes",
          existingEmplIds: emplIds,
          emplId: rehireEmplId,
          i9ProfileId: "N/A (rehire — no I-9)",
        });
      } else {
        log.error(
          "Person already exists in UCPath — marking as rehire and stopping. To file this person as "
          + "an additional Dining job, re-run in the Rehire mode (UC_CONC_HIRE concurrent hire).",
        );
        ctx.updateData({
          rehire: "Yes",
          existingEmplIds: emplIds,
          i9ProfileId: "N/A",
          status: "Rehire",
        });
        return;
      }
    } else if (isRehire) {
      const crmFirst = typeof ctx.data.firstName === "string" ? ctx.data.firstName : "";
      const crmLast = typeof ctx.data.lastName === "string" ? ctx.data.lastName : "";
      throw new Error(
        `Rehire mode: UCPath person search found NO existing person for ${crmFirst} ${crmLast} `
        + `(SSN/DOB/name) — a rehire needs an existing Empl ID to file the UC_CONC_HIRE concurrent hire on. `
        + `Run as a New hire instead, or check the CRM SSN/DOB against UCPath.`,
      );
    } else {
      log.success("No duplicate found — proceeding with I-9 creation");
      ctx.updateData({ rehire: "No" });
    }

    const i9ProfileId = await ctx.step("i9-creation", async () => {
      const t0 = Date.now();
      let resultPid = "";
      let mode: "existing" | "created" | "pending" | "skipped-rehire" = "pending";
      try {
        if (!data) throw new Error("extraction did not produce data");

        if (isRehire) {
          mode = "skipped-rehire";
          log.step(`[Step: i9-creation] SKIPPED — rehire mode (existing person ${rehireEmplId}); no I-9 profile is searched or created`);
          return "";
        }

        const person = await getRosterPerson();
        const i9FirstName = person.legal.firstName;
        const i9LastName = person.legal.lastName;
        const i9MiddleName = person.legal.middleName;

        const crmFullName = `${data.firstName} ${data.lastName}`.trim();
        const i9FullName = `${i9FirstName} ${i9LastName}`.trim();
        if (crmFullName.toLowerCase() !== i9FullName.toLowerCase()) {
          log.step(
            `[i9-creation] Using legal name from roster for I-9: "${i9FullName}" `
            + `(CRM lived name was: "${crmFullName}")`,
          );
        } else {
          log.step(`[i9-creation] Legal name verified against roster: "${i9FullName}"`);
        }

        ctx.updateData({
          i9LegalName: person.rawLegalName,
          i9LivedName: person.rawLivedName,
          i9FirstName,
          i9LastName,
          ...(i9MiddleName ? { i9MiddleName } : {}),
        });

        const usableSsn = ssnForUcpathEntry(data.ssn);
        const hasNoSsn = !usableSsn;
        if (hasNoSsn && data.ssn) {
          log.warn(
            `National ID on file for ${i9FirstName} ${i9LastName} begins 900-999 (ITIN range / `
            + `"no SSN yet" placeholder) — treating it as NO SSN: the I-9 profile is created with the `
            + `SSN field blank.`,
          );
        }

        if (!data.dob) throw new Error("Cannot create I-9 without DOB");
        if (!data.departmentNumber) throw new Error("Cannot create I-9 without department number");

        log.debug(
          `[Step: i9-creation] START ssnLast4='${usableSsn ? usableSsn.replace(/-/g, "").slice(-4) : "<none>"}' `
          + `dept='${data.departmentNumber}'`,
        );

        const i9Page = await ctx.page("i9");

        await resetI9Page(i9Page);

        const searchResults = await ctx.retry(
          () => usableSsn
            ? searchI9Employee(i9Page, {
                ssn: usableSsn.replace(/(\d{3})(\d{2})(\d{4})/, "$1-$2-$3"),
              })
            : searchI9Employee(i9Page, {
                firstName: i9FirstName,
                lastName: i9LastName,
              }),
          { attempts: 2 },
        );
        if (!usableSsn) {
          log.step(
            `No SSN on file — searched I-9 by legal name instead `
            + `("${i9FirstName} ${i9LastName}"): ${searchResults.length} match(es)`,
          );
        }

        if (searchResults.length > 0 && searchResults[0].profileId) {
          const pid = searchResults[0].profileId;
          log.success(`Existing I-9 profile found: ${pid} — skipping creation`);
          ctx.updateData({ i9ProfileId: pid, i9SearchOnly: "true" });
          await i9Page.keyboard.press("Escape");
          resultPid = pid;
          mode = "existing";
          return pid;
        }

        log.step("No existing I-9 profile — creating new one");
        await i9Page.keyboard.press("Escape");
        await i9Page.waitForTimeout(500);

        if (input.dryRun) {
          await fillI9EmployeeProfileWithoutSaving(i9Page, {
            firstName: i9FirstName,
            middleName: i9MiddleName,
            lastName: i9LastName,
            ...(usableSsn ? { ssn: usableSsn } : {}),
            dob: data.dob,
            email: data.email ?? email,
            departmentNumber: data.departmentNumber,
            startDate: data.effectiveDate,
          });
          await ctx.screenshot({ kind: "form", label: "onboarding-dry-run-i9-profile-filled" });
          await abandonI9ProfileForm(i9Page);

          const placeholderProfileId = buildDryRunPlaceholderProfileId();
          log.warn(
            `DRY RUN: I-9 profile NOT created (form filled then abandoned). Using placeholder `
            + `Tracker Profile ID '${placeholderProfileId}' for the Smart HR form so it reaches a `
            + `complete, submittable state. This is NOT a real I-9 profile id.`,
          );
          ctx.updateData({
            i9ProfileId: `Not created — dry run (placeholder ${placeholderProfileId})`,
            i9DryRunPlaceholderProfileId: placeholderProfileId,
          });
          mode = "pending";
          resultPid = placeholderProfileId;
          return placeholderProfileId;
        }

        const i9Result = await createI9Employee(i9Page, {
          firstName: i9FirstName,
          middleName: i9MiddleName,
          lastName: i9LastName,
          ...(usableSsn ? { ssn: usableSsn } : {}),
          dob: data.dob,
          email: data.email ?? email,
          departmentNumber: data.departmentNumber,
          startDate: data.effectiveDate,
        });
        if (!i9Result.success || !i9Result.profileId) {
          throw new Error(i9Result.error ?? "I-9 creation returned no profile ID");
        }
        const pid = i9Result.profileId;
        log.success(`I-9 profile created: ${pid}`);
        ctx.updateData({ i9ProfileId: pid });
        resultPid = pid;
        mode = "created";
        return pid;
      } finally {
        log.step(
          `[Step: i9-creation] END took=${Date.now() - t0}ms `
          + `mode='${mode}' profileId='${resultPid || "<empty>"}'`,
        );
      }
    });

    await ctx.step("transaction", async () => {
      const t0 = Date.now();
      let txnExit = "<empty>";
      let failedAtStep: string | null = null;
      try {
        if (!data) throw new Error("extraction did not produce data");

        const person = await getRosterPerson();
        data = {
          ...data,
          firstName: person.legal.firstName,
          lastName: person.legal.lastName,
          middleName: person.legal.middleName ?? data.middleName,
          preferredFirstName: person.preferred.firstName,
          preferredLastName: person.preferred.lastName,
          preferredMiddleName: person.preferred.middleName ?? data.middleName,
        };

        const templateId = isRehire ? CONC_HIRE_TEMPLATE_ID : TEMPLATE_ID;
        log.debug(
          `[Step: transaction] START template='${templateId}' `
          + `effectiveDate='${data.effectiveDate}'${isRehire ? ` emplId='${rehireEmplId}'` : ""}`,
        );

        const existingHire = await findExistingHireTransaction(ucpathPage, {
          firstName: person.preferred.firstName,
          lastName: person.preferred.lastName,
          effectiveDate: data.effectiveDate,
          templateId,
        });
        if (existingHire.found) {
          txnExit = existingHire.transactionId || "<already-submitted>";
          log.warn(
            `[Onboarding Txn] A hire transaction (#${existingHire.transactionId || "unknown"}, `
            + `${existingHire.approvalStatus || "unknown status"}, effdt ${existingHire.effectiveDate || "unknown"}) `
            + `already exists on the Smart HR list for ${data.firstName} ${data.lastName} `
            + `(effdt matches this run) — skipping submit to avoid a duplicate hire.`,
          );
          ctx.updateData({
            status: "Already Submitted",
            existingHireTxn: existingHire.transactionId,
            transactionNumber: existingHire.transactionId,
          });
          await ctx.screenshot({ kind: "form", label: "onboarding-existing-hire-transaction" });
          return;
        }

        try {
          let submittedTxnNumber = "";
          const plan = isRehire
            ? buildConcurrentHirePlan(data, ucpathPage, rehireEmplId, {
                dryRun: input.dryRun === true,
                onTransactionNumber: (txn) => { submittedTxnNumber = txn; },
                eidApproved: eidPreApproved,
              })
            : buildTransactionPlan(data, ucpathPage, i9ProfileId, {
                dryRun: input.dryRun === true,
                onTransactionNumber: (txn) => { submittedTxnNumber = txn; },
                notMatchEids,
              });
          log.step(`Executing Smart HR ${templateId} transaction plan...`);
          await plan.execute();

          if (input.dryRun) {
            txnExit = "<dry-run: filled, not submitted>";
            await ctx.screenshot({ kind: "form", label: "onboarding-dry-run-transaction-filled" });
            if (isRehire) {
              await cancelConcurrentHireDraft(ucpathPage);
              log.success(
                "DRY RUN COMPLETE: UC_CONC_HIRE concurrent-hire form filled across all tabs, Save and "
                + "Submit was ENABLED, and the draft was CANCELLED (nothing submitted, no draft left).",
              );
              ctx.updateData({
                status: "Dry Run Complete",
                dryRun: true,
                transactionDraftLeftInUcpath: false,
              });
              return;
            }
            log.success(
              "DRY RUN COMPLETE: Smart HR transaction form filled across all tabs and NOT submitted. "
              + "An unsubmitted draft remains in UCPath — delete it there if you do not intend to submit.",
            );
            ctx.updateData({
              status: "Dry Run Complete",
              dryRun: true,
              transactionDraftLeftInUcpath: true,
            });
            return;
          }

          await ctx.screenshot({ kind: 'form', label: 'onboarding-transaction-submitted' });
          log.success("Transaction created successfully in UCPath");
          ctx.updateData({ status: "Done" });

          let receipt = { transactionId: "", approvalStatus: "", effectiveDate: "" };
          if (submittedTxnNumber) {
            log.success(
              `[Onboarding Txn] Transaction number read from the submit itself: ${submittedTxnNumber}`,
            );
            receipt = {
              transactionId: submittedTxnNumber,
              approvalStatus: "Pending",
              effectiveDate: data.effectiveDate,
            };
          } else {
            for (let attempt = 1; attempt <= 3 && !receipt.transactionId; attempt++) {
              if (attempt > 1) await ucpathPage.waitForTimeout(5_000);
              receipt = await readSubmittedHireReceipt(ucpathPage, {
                firstName: person.preferred.firstName,
                lastName: person.preferred.lastName,
                effectiveDate: data.effectiveDate,
                templateId,
              });
            }
          }
          const stamp = interpretPostSubmitTxnReadback(
            receipt.transactionId,
            receipt.approvalStatus,
          );
          const who = `${data.firstName} ${data.lastName} (effdt ${data.effectiveDate})`;
          if (stamp.submittedWithoutTxnNumber) {
            txnExit = "<submitted-without-txn-number>";
            log.warn(
              `[Onboarding Txn] Smart HR hire submitted but NO transaction number could be read `
              + `back from the SS Smart HR list for ${who} — marking submittedWithoutTxnNumber for `
              + `manual lookup. The submit outcome is UNCONFIRMED.`,
            );
            await ctx.screenshot({ kind: 'error', label: 'onboarding-transaction-submitted-missing-number' });
            ctx.updateData({
              status: "Needs Review",
              transactionNumber: "",
              transactionApprovalStatus: "",
              submittedWithoutTxnNumber: true,
            });
          } else if (stamp.outcome === "unknown") {
            txnExit = `<receipt-unverified:${stamp.transactionNumber}>`;
            log.error(
              `[Onboarding Txn] Smart HR hire ${stamp.transactionNumber} for ${who} read back with an `
              + `UNREADABLE approval status ('${stamp.approvalStatus || "<blank>"}') — refusing to treat `
              + `it as a successful submit; a human must check the transaction in UCPath.`,
            );
            await ctx.screenshot({ kind: 'error', label: 'onboarding-transaction-receipt-unverified' });
            ctx.updateData({
              status: "Needs Review",
              transactionNumber: stamp.transactionNumber,
              transactionApprovalStatus: stamp.approvalStatus,
              transactionReceiptUnverified: true,
            });
          } else if (stamp.outcome === "refused") {
            txnExit = `<refused:${stamp.transactionNumber}/${stamp.approvalStatus}>`;
            log.error(
              `[Onboarding Txn] UCPath REFUSED Smart HR hire ${stamp.transactionNumber} for ${who} `
              + `— approval status '${stamp.approvalStatus}'. The hire did NOT go through; it is not `
              + `resubmitted automatically because UCPath would refuse the same transaction again.`,
            );
            await ctx.screenshot({ kind: 'error', label: 'onboarding-transaction-refused' });
            ctx.updateData({
              status: "Transaction Refused",
              transactionNumber: stamp.transactionNumber,
              transactionApprovalStatus: stamp.approvalStatus,
              transactionRefused: true,
            });
          } else if (stamp.outcome === "pending") {
            txnExit = `${stamp.transactionNumber} (${stamp.approvalStatus})`;
            log.success(
              `[Onboarding Txn] Smart HR hire ${stamp.transactionNumber} submitted for ${who} — `
              + `approval status '${stamp.approvalStatus}' (awaiting approval).`,
            );
            ctx.updateData({
              status: "Pending Approval",
              transactionNumber: stamp.transactionNumber,
              transactionApprovalStatus: stamp.approvalStatus,
            });
          } else {
            txnExit = `${stamp.transactionNumber} (${stamp.approvalStatus})`;
            log.success(
              `[Onboarding Txn] Smart HR hire ${stamp.transactionNumber} ACCEPTED for ${who} — `
              + `approval status '${stamp.approvalStatus}'.`,
            );
            ctx.updateData({
              status: "Done",
              transactionNumber: stamp.transactionNumber,
              transactionApprovalStatus: stamp.approvalStatus,
            });
          }
        } catch (error) {
          const classified = classifyPlaywrightError(error);
          log.error(`[Transaction] ${classified.kind}: ${classified.summary}`);
          log.debug(`[Transaction] full error: ${errorMessage(error)}`);
          failedAtStep = error instanceof TransactionError
            ? (error.step ?? "unknown")
            : classified.kind;
          const errMsg = error instanceof TransactionError
            ? `Transaction failed at step "${error.step ?? "unknown"}": ${error.message}`
            : `Transaction failed: ${errorMessage(error)}`;
          ctx.updateData({ status: "Failed", transactionError: errMsg });
          throw new Error(errMsg, { cause: error });
        }
      } finally {
        const exitStr = failedAtStep ? `<failed at step: ${String(failedAtStep)}>` : txnExit;
        log.step(
          `[Step: transaction] END took=${Date.now() - t0}ms `
          + `txnNumber='${exitStr}'`,
        );
      }
    });
  },
});

export async function runOnboarding(email: string): Promise<void> {
  await runWorkflow(onboardingWorkflow, { email });
  log.success("Onboarding transaction completed successfully");
}

export const runOnboardingCli = buildCliAdapter<[string[]], { email: string }>({
  workflow: onboardingWorkflow,
  emptyMessage: "runOnboardingCli: no emails provided",
  buildInputs: (emails) => emails.map((email) => ({ email })),
  deriveItemId: (item) => item.email,
  buildPendingData: (item) => ({ email: item.email }),
});
