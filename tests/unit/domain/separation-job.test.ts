import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { commentsMatchTermination, matchesSeparationJob, parseKualiSeparationTask, parseSeparationJobCode, parseTerminationJobHeader, selectWorkforceJobForKuali } from "@hr-automation/domain/separation-job";

describe("separation job identity", () => {
  it("distinguishes summer and academic-year forms from their comments", () => {
    assert.equal(parseSeparationJobCode("Summer position - STDT 4", "4919 - STDT 4"), "004919");
    assert.equal(parseSeparationJobCode("Academic year position - STDT 3", "4920 - STDT 3"), "004920");
    assert.throws(() => parseSeparationJobCode("STDT 3", "4919 - STDT 4"), /correct the form/);
    assert.throws(() => parseSeparationJobCode("STDT 3 and STDT 4", ""), /multiple/);
  });
  it("does not reuse Jayla's STDT 4 transaction for her STDT 3 form", () => {
    const academic = { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), jobCode: "004920" };
    assert.equal(matchesSeparationJob({ emplRecord: "1", positionNumber: "41079142", jobCode: "004919" }, academic), false);
    assert.equal(matchesSeparationJob(academic, academic), true);
    assert.throws(() => matchesSeparationJob(academic, { ...academic, jobCode: "" }), /Incomplete/);
    assert.equal(matchesSeparationJob({ ...academic, positionNumber: privateValue("id:5dabe2ea30c2c914") }, academic), false);
    assert.throws(() => matchesSeparationJob({ ...academic, emplRecord: "" }, academic), /Incomplete/);
  });
  it("reads record zero and refuses an incomplete receipt", () => {
    assert.deepEqual(parseTerminationJobHeader("Effective Date: 09/02/2026 Employee ID: " + privateValue("id:d8411d15d4399415") + " Employee Record: 0 (STDT 3)"), {
      eid: privateValue("id:d8411d15d4399415"), emplRecord: "0", effectiveDate: "09/02/2026",
    });
    assert.throws(() => parseTerminationJobHeader("Employee ID: " + privateValue("id:d8411d15d4399415")), /Cannot verify/);
  });
  it("stops on Task 2 even though its form still displays the Task 1 section", () => {
    assert.equal(parseKualiSeparationTask("PLEASE REVIEW AND COMPLETE CHECKLIST - Task 2\nTimekeeper Tasks - Step 1"), 2);
    assert.equal(parseKualiSeparationTask("PLEASE REVIEW AND COMPLETE CHECKLIST - Task 1"), 1);
    assert.throws(() => parseKualiSeparationTask("Timekeeper Tasks - Step 1"), /instruction/);
  });
});

describe("selectWorkforceJobForKuali", () => {
  const stdt2 = { emplRecord: "0", jobCode: "004921", jobDescription: "STDT 2", hrStatus: "Active", positionNumber: "29000001" };
  const stdt3 = { emplRecord: "1", jobCode: "004920", jobDescription: "STDT 3", hrStatus: "Active", positionNumber: "29000002" };
  const inactiveStdt3 = { ...stdt3, emplRecord: "2", hrStatus: "Inactive" };

  it("picks the Kuali title even when another job is also active", () => {
    assert.equal(selectWorkforceJobForKuali("19000001", "004920", [stdt2, stdt3]), stdt3);
    assert.equal(selectWorkforceJobForKuali("19000001", "4921", [stdt2, stdt3]).jobCode, "004921");
  });
  it("picks an inactive matching title so the existing termination can be reused", () => {
    assert.equal(selectWorkforceJobForKuali("19000002", "004920", [stdt2, inactiveStdt3]), inactiveStdt3);
  });
  it("uses the only Workforce job when the Kuali title is not among the rows", () => {
    assert.equal(selectWorkforceJobForKuali("19000001", "004920", [stdt2]), stdt2);
  });
  it("uses the only STDT job when the other jobs are not STDT", () => {
    const tut = { emplRecord: "1", jobCode: "002860", jobDescription: "TUT-GSHIP", hrStatus: "Active", positionNumber: "29000004" };
    assert.equal(selectWorkforceJobForKuali("19000001", "004920", [stdt2, tut]), stdt2);
  });
  it("refuses a different job when the person has more than one Workforce job", () => {
    assert.throws(() => selectWorkforceJobForKuali("19000001", "004919", [stdt2, stdt3]), /will not terminate or mark as duplicate/);
  });
  it("refuses two positions with the same title", () => {
    assert.throws(
      () => selectWorkforceJobForKuali("19000001", "004921", [stdt2, { ...stdt2, positionNumber: "29000003" }]),
      /does not say which position/,
    );
  });
  it("refuses several jobs when the form has no student title", () => {
    assert.throws(() => selectWorkforceJobForKuali("19000001", undefined, [stdt2, stdt3]), /no Student Title Code/);
  });
});

describe("commentsMatchTermination", () => {
  it("permits duplicate Kuali request document reference difference", () => {
    const comm1 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Kuali form #4653.";
    const comm2 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Kuali form #4652.";
    assert.equal(commentsMatchTermination(comm1, comm2), true);
  });

  it("permits duplicate Kuali requests with identical leave clause", () => {
    const comm1 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Sick Leave on 09/09/2026. Kuali form #4653.";
    const comm2 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Sick Leave on 09/09/2026. Kuali form #4651.";
    assert.equal(commentsMatchTermination(comm1, comm2), true);
  });

  it("rejects substantive date mismatches", () => {
    const comm1 = "Termination eff 09/10/2026. Last Day Worked 09/09/2026. Kuali form #4653.";
    const comm2 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Kuali form #4652.";
    assert.equal(commentsMatchTermination(comm1, comm2), false);
  });

  it("rejects substantive leave mismatches", () => {
    const comm1 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Sick Leave on 09/09/2026. Kuali form #4653.";
    const comm2 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Kuali form #4652.";
    assert.equal(commentsMatchTermination(comm1, comm2), false);
  });

  it("rejects extra narrative or mismatched comments", () => {
    const comm1 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Extra note. Kuali form #4653.";
    const comm2 = "Termination eff 09/11/2026. Last Day Worked 09/10/2026. Kuali form #4652.";
    assert.equal(commentsMatchTermination(comm1, comm2), false);
    assert.equal(commentsMatchTermination("Random comment", "Random comment"), true);
    assert.equal(commentsMatchTermination("Random 1", "Random 2"), false);
  });
});
