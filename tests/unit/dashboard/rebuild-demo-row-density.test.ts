import { test } from "vitest";
import assert from "node:assert/strict";
import {
  canViewAllMembers,
  MEMBER_WELL_LINES,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/DemoQueue.js";
import {
  DEMO_ROWS,
  effectiveStatus,
  groupCounts,
  isSettledRow,
  orderedMemberIds,
  visibleMemberIds,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";

test("a row that is still asking or still moving is NEVER settled", () => {
  const live = Object.values(DEMO_ROWS).filter((r) => {
    const s = effectiveStatus(r);
    return s === "waiting" || s === "failed" || s === "parked" || s === "running" || s === "queued";
  });
  assert.ok(live.length > 0);
  for (const r of live) {
    assert.equal(isSettledRow(r), false, `${r.id} (${effectiveStatus(r)}) was treated as settled`);
  }
});

test("a terminal-quiet row IS settled — including Done with warnings", () => {
  const ec = DEMO_ROWS["ec-packet"];
  assert.equal(effectiveStatus(ec), "doneWarnings");
  assert.equal(isSettledRow(ec), true);

  const counts = groupCounts("ec-packet");
  assert.ok(counts.rejected > 0, "the fixture no longer carries a rejected page");
  assert.equal(counts.waiting + counts.failed + counts.parked, 0);
});

test("a settled ROLLUP over a member that still wants something is not settled", () => {
  const i9 = DEMO_ROWS["i9-batch"];
  assert.ok(groupCounts("i9-batch").waiting > 0);
  assert.equal(isSettledRow(i9), false);
});

test("a settled group still puts every member on screen to walk", () => {
  const settled = Object.values(DEMO_ROWS).filter((r) => r.rowType === "group" && isSettledRow(r));
  assert.ok(settled.length > 0, "the corpus holds no settled group");
  const sizes = new Set(settled.map((r) => orderedMemberIds(r.id).length));
  assert.ok(sizes.size > 1, "every settled group is the same size — this test needs the spread");

  for (const row of settled) {
    const ids = orderedMemberIds(row.id);
    assert.deepEqual(visibleMemberIds(row, new Set()), ids, `${row.id} hid members while settled`);
    assert.deepEqual(visibleMemberIds(row, new Set([row.id])), ids, `${row.id} changed when expandedGroups was set`);
  }
});

test("an UNSETTLED group shows every member, whatever its size (the one shape)", () => {
  const unsettled = Object.values(DEMO_ROWS).filter((r) => r.rowType === "group" && !isSettledRow(r));
  assert.ok(unsettled.length > 0);
  const sizes = new Set(unsettled.map((r) => orderedMemberIds(r.id).length));
  assert.ok(sizes.size > 1, "every unsettled group is the same size — this test needs the spread");

  for (const row of unsettled) {
    const ids = orderedMemberIds(row.id);
    assert.deepEqual(visibleMemberIds(row, new Set()), ids, `${row.id} truncated its member list`);
    assert.deepEqual(visibleMemberIds(row, new Set([row.id])), ids, `${row.id} changed on expand`);
  }
});

test("attention changes member order without changing the member set", () => {
  const all = orderedMemberIds("oath-batch");
  assert.equal(all[0], "oath-m-2", "Grace's failed signer row must lead the table");
  assert.equal(all.length, 12);
  assert.equal(new Set(all).size, all.length, "attention-first sorting must not hide or duplicate a signer");
  assert.ok(all.slice(1).every((id) => DEMO_ROWS[id].status === "verifiedDone"));
});

test("every expandable member set keeps the dedicated full-list action", () => {
  assert.equal(canViewAllMembers(MEMBER_WELL_LINES), false);
  assert.equal(canViewAllMembers(MEMBER_WELL_LINES + 1), true);
  assert.equal(canViewAllMembers(orderedMemberIds("oath-batch").length), true);
});

test("member COUNT is not an input — the smallest and the largest group agree", () => {
  const groups = Object.values(DEMO_ROWS).filter((r) => r.rowType === "group");
  const bySize = [...groups].sort((a, b) => orderedMemberIds(a.id).length - orderedMemberIds(b.id).length);
  const smallest = bySize[0];
  const largest = bySize[bySize.length - 1];
  assert.ok(orderedMemberIds(smallest.id).length < orderedMemberIds(largest.id).length);

  for (const row of [smallest, largest]) {
    assert.deepEqual(visibleMemberIds(row, new Set([row.id])), orderedMemberIds(row.id));
  }
});
