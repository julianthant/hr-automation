import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  queueTitleData,
  readQueueTitle,
  rootQueueTitleData,
} from "@hr-automation/domain/queue-title";

test("queueTitleData stamps title and kind", () => {
  assert.deepEqual(queueTitleData({ kind: "single", title: privateValue("name:17a6fb0c3906628f") }), {
    __queueTitle: privateValue("name:17a6fb0c3906628f"),
    __queueTitleKind: "single",
  });
  assert.deepEqual(queueTitleData({ kind: "operation", title: "  Emergency Contact · #3456  " }), {
    __queueTitle: "Emergency Contact · #3456",
    __queueTitleKind: "operation",
  });
  assert.deepEqual(queueTitleData({ kind: "single", title: "   " }), {});
  assert.deepEqual(queueTitleData(undefined), {});
});

test("rootQueueTitleData preserves the inherited root title", () => {
  assert.deepEqual(rootQueueTitleData("Oath · #90ab"), {
    __queueTitle: "Oath · #90ab",
    __queueTitleKind: "delegation",
    __queueRootTitle: "Oath · #90ab",
    parentSubject: "Oath · #90ab",
  });
  assert.deepEqual(rootQueueTitleData("   "), {});
  assert.deepEqual(rootQueueTitleData(undefined), {});
});

test("readQueueTitle prefers root title over local title", () => {
  assert.equal(readQueueTitle({ __queueRootTitle: "  Oath · #90ab  ", __queueTitle: privateValue("name:17a6fb0c3906628f") }), "Oath · #90ab");
  assert.equal(readQueueTitle({ __queueTitle: privateValue("name:17a6fb0c3906628f") }), privateValue("name:17a6fb0c3906628f"));
  assert.equal(readQueueTitle({ __queueRootTitle: "   ", __queueTitle: "  " + privateValue("name:17a6fb0c3906628f") + "  " }), privateValue("name:17a6fb0c3906628f"));
  assert.equal(readQueueTitle({}), undefined);
  assert.equal(readQueueTitle(undefined), undefined);
});
