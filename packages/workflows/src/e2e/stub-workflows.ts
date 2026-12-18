import type { Page } from "playwright";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import type { AnyRegisteredWorkflow } from "../catalog.js";
import { log } from "@hr-automation/tracker/log";
import { awaitGateRelease, consumeFailGate, E2EScriptedFailError, waitWithSignal } from "./gates.js";
import { oathUploadHandler, type OathUploadHandlerOpts } from "../definitions/oath-upload/handler.js";
import type { OathUploadInput } from "../definitions/oath-upload/schema.js";

type AnyCtx = Ctx<readonly string[], unknown>;

const STUB_STEP_PAUSE_MS = 400;

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function compact(patch: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

type StepDataFn = (input: unknown) => Record<string, Record<string, string>>;

function cloneWithScriptedSteps(wf: AnyRegisteredWorkflow, stepData: StepDataFn): AnyRegisteredWorkflow {
  const handler = async (ctx: AnyCtx, input: unknown): Promise<void> => {
    const data = stepData(input);
    ctx.updateData({ e2eStub: "true" });
    for (const step of wf.config.steps) {
      await ctx.step(step, async () => {
        await awaitGateRelease({
          workflow: wf.config.name,
          step,
          ...(ctx.trackerDir !== undefined ? { trackerDir: ctx.trackerDir } : {}),
          signal: ctx.signal,
        });
        if (consumeFailGate({
          workflow: wf.config.name,
          step,
          ...(ctx.trackerDir !== undefined ? { trackerDir: ctx.trackerDir } : {}),
        })) {
          throw new E2EScriptedFailError(wf.config.name, step);
        }
        const patch = data[step];
        if (patch && Object.keys(patch).length > 0) ctx.updateData(patch);
        await waitWithSignal(STUB_STEP_PAUSE_MS, ctx.signal);
      });
    }
  };
  return {
    ...wf,
    config: {
      ...wf.config,
      systems: [],
      handler: handler,
    },
  };
}

const oathSignatureScript: StepDataFn = (input) => {
  const r = rec(input);
  return {
    "ucpath-auth": {},
    transaction: compact({
      emplId: str(r.emplId),
      name: str(r.name),
      date: str(r.date),
      ...(r.dryRun === true ? { status: "Dry Run Complete" } : {}),
    }),
  };
};

const emergencyContactScript: StepDataFn = (input) => {
  const r = rec(input);
  const employee = rec(r.employee);
  const contact = rec(r.emergencyContact);
  const address = rec(contact.address);
  return {
    navigation: compact({
      employeeName: str(employee.name),
      emplId: str(employee.employeeId),
    }),
    "fill-form": compact({
      contactName: str(contact.name),
      relationship: str(contact.relationship),
      contactPhone: str(contact.cellPhone) ?? str(contact.homePhone) ?? str(contact.workPhone),
      contactAddress: str(address.street),
    }),
    save: compact(r.dryRun === true ? { status: "Dry Run Complete" } : {}),
  };
};

function stubEidForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return `1${String(hash % 10_000_000).padStart(7, "0")}`;
}

function stubNameForEid(emplId: string): string {
  return `E2E Person ${emplId}`;
}

const personLookupScript: StepDataFn = (input) => {
  const r = rec(input);
  const emplId = str(r.emplId) ?? stubEidForName(str(r.name) ?? "unknown");
  const searchName = str(r.name) ?? emplId;
  const resolvedName = str(r.name) ?? stubNameForEid(emplId);
  return {
    searching: compact({
      searchName,
      resolvedName,
    }),
    "cross-verification": compact({
      emplId,
      department: "E2E Department",
    }),
    "active-status": {
      hrStatus: "Active",
      activeStatus: "active",
      isActive: "true",
      ucpathFound: "Found",
      crmFound: "Found",
    },
    "crm-dates": compact(
      r.includeCrmDates === true
        ? { startDate: "01/05/2026", employmentDate: "01/05/2026", oathDate: "01/06/2026" }
        : { startDate: "01/05/2026" },
    ),
  };
};

const onbaseScript: StepDataFn = (input) => {
  const r = rec(input);
  return {
    authenticate: compact({
      ucpathId: str(r.ucpathId),
      employeeName: str(r.employeeName),
      documentType: str(r.documentType),
      sourcePage: typeof r.sourcePage === "number" ? String(r.sourcePage) : str(r.sourcePage),
    }),
    "prepare-import": {},
    "fill-keywords": { keysetAutofilled: "true" },
    import: compact(r.dryRun === true ? { status: "Dry Run Complete" } : { status: "Imported" }),
  };
};

const i9LookupScript: StepDataFn = (input) => {
  const r = rec(input);
  return {
    lookup: compact({
      signerName: "E2E Authorized Official",
      i9Status: "Section 2 Complete (E2E)",
      ...(str(r.lastName) && str(r.firstName)
        ? { employeeName: `${str(r.lastName)}, ${str(r.firstName)}` }
        : {}),
    }),
  };
};

function cloneOathUploadWithStubbedServiceNow(wf: AnyRegisteredWorkflow): AnyRegisteredWorkflow {
  const handler = async (ctx: AnyCtx, input: unknown): Promise<void> => {
    ctx.updateData({ e2eStub: "true" });
    const stubOpts: OathUploadHandlerOpts = {
      _pageOverride: async () => ({}) as unknown as Page,
      _loginOverride: async (_page, _userDataDir, signal) => {
        await awaitGateRelease({
          workflow: wf.config.name,
          step: "servicenow-auth",
          ...(ctx.trackerDir !== undefined ? { trackerDir: ctx.trackerDir } : {}),
          signal: signal ?? ctx.signal,
        });
        return true;
      },
      _gotoOverride: async () => {},
      _verifyOverride: async () => {},
      _fillFormOverride: async () => {},
      _submitOverride: async () => "HRC0E2E001",
    };
    await oathUploadHandler(
      ctx,
      input as OathUploadInput,
      stubOpts,
    );
  };
  return {
    ...wf,
    config: {
      ...wf.config,
      systems: [],
      handler: handler,
    },
  };
}

const STUB_WRAPPERS: Record<string, (wf: AnyRegisteredWorkflow) => AnyRegisteredWorkflow> = {
  "oath-signature": (wf) => cloneWithScriptedSteps(wf, oathSignatureScript),
  "emergency-contact": (wf) => cloneWithScriptedSteps(wf, emergencyContactScript),
  "onbase": (wf) => cloneWithScriptedSteps(wf, onbaseScript),
  "person-lookup": (wf) => cloneWithScriptedSteps(wf, personLookupScript),
  "i9-lookup": (wf) => cloneWithScriptedSteps(wf, i9LookupScript),
  "oath-upload": (wf) => cloneOathUploadWithStubbedServiceNow(wf),
};

const announced = new Set<string>();

export function maybeWrapE2EStub(name: string, wf: AnyRegisteredWorkflow): AnyRegisteredWorkflow {
  const wrap = STUB_WRAPPERS[name];
  if (!wrap) {
    if (!announced.has(name)) {
      announced.add(name);
      log.error(
        `[e2e-stubs] no stub wrapper for workflow "${name}" — it would run its REAL handler. Do not enqueue it while HRAUTO_E2E_STUBS=1.`,
      );
    }
    return wf;
  }
  if (!announced.has(name)) {
    announced.add(name);
    log.warn(
      `[e2e-stubs] workflow "${name}" running with SCRIPTED handler (HRAUTO_E2E_STUBS=1) — no external systems will be touched`,
    );
  }
  return wrap(wf);
}

export function isE2EStubMode(): boolean {
  return process.env.HRAUTO_E2E_STUBS === "1";
}
