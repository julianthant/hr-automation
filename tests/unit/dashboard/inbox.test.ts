import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inbox } from "../../../src/tracker/dashboard/hono/routes/inbox.js";

it("keeps read, unread and dismissal across database reopen and duplicate delivery", () => {
  const dir = mkdtempSync(join(tmpdir(), "test-inbox-"));
  const items = [{ id:"n1", kind:"success", severity:"success" as const, ts:1, title:"Test", dedupeKey:"run:done" }];
  try {
    for (const action of ["record","read","unread","dismiss"] as const) {
      inbox(dir,{ action, items });
      inbox(dir,{ action:"record", items:[{ ...items[0], id:"duplicate" }] });
      expect(inbox(dir).map(row => row.state)).toEqual([action]);
    }
    expect(inbox(dir)[0].item).toBeNull();
  } finally {
    rmSync(dir,{ recursive:true, force:true });
  }
});
