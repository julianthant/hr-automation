import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { workflowPresentationDir, workflowPresentationFile } from "../../../src/tracker/paths.js";

describe("workflow presentation paths", () => {
  it("dir resolves under config/workflow-presentation", () => {
    expect(workflowPresentationDir("/repo")).toBe(join("/repo", "config", "workflow-presentation"));
  });
  it("file resolves <workflow>.json", () => {
    expect(workflowPresentationFile("/repo", "onboarding")).toBe(join("/repo", "config", "workflow-presentation", "onboarding.json"));
  });
});
