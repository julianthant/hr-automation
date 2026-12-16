import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { openDatabase } from "../../../src/infra/sqlite/index.js";
import { projectionChanged } from "../../../src/tracker/dashboard/hono/topics-emitters.js";

it("skips idle ticks and sees local writes, external writes and periodic refreshes", () => {
  const dir = mkdtempSync(join(tmpdir(),"projection-check-"));
  const file = join(dir,"events.db");
  const a = openDatabase(file), b = openDatabase(file);
  const changed = projectionChanged(() => a);
  const time = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    expect(changed()).toBe(true);
    expect(changed()).toBe(false);
    a.exec("CREATE TABLE example(id INTEGER); INSERT INTO example VALUES(0)");
    expect(changed()).toBe(true);
    a.exec("INSERT INTO example VALUES(1)");
    expect(changed()).toBe(true);
    b.exec("INSERT INTO example VALUES(2)");
    expect(changed()).toBe(true);
    expect(changed()).toBe(false);
    time.mockReturnValue(6000);
    expect(changed()).toBe(true);
  } finally {
    time.mockRestore();
    a.close(); b.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
