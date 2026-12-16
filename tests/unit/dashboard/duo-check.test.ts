import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rememberDuoCheck, readDuoCheck } from "../../../src/tracker/duo-check.js";

it("only records completed UCPath steps in the selected tracker", () => {
  const dir = mkdtempSync(join(tmpdir(), "duo-check-"));
  try {
    expect(readDuoCheck(dir)).toBeNull();
    rememberDuoCheck(dir, 123456);
    expect(readDuoCheck(dir)).toBe(123456);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
