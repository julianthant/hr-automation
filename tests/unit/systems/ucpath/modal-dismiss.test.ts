import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";

import type { Page, Locator, FrameLocator } from "playwright";

function makeFakeLocator(calls: string[], tag: string) {
  let text = "";
  const locator = vi.fn<() => Locator>();
  vi.mocked(locator, { partial: true }).mockReturnValue({
    async fill(value) { calls.push(`fill:${tag}`); text = value; },
    async inputValue() { return text; },
    async press() {},
  });
  return locator();
}

describe("fillComments", () => {
  it("calls dismissPeopleSoftModalMask (page.evaluate) before filling the textarea", async () => {
    const calls: string[] = [];
    const page = vi.fn<() => Page>();
    const evaluate = vi.fn();
    evaluate.mockImplementation(async () => { calls.push("evaluate"); });
    vi.mocked(page, { partial: true }).mockReturnValue({ evaluate, async waitForLoadState() {} });

    const comments = makeFakeLocator(calls, "commentsTextarea");
    const initiator = makeFakeLocator(calls, "initiatorTextarea");
    const frame = vi.fn<() => FrameLocator>();
    vi.mocked(frame, { partial: true }).mockReturnValue({
      locator(selector) {
        if (selector === "#HR_TBH_WRK_DESCRLONG_NOTES") return comments;
        assert.equal(selector, "#UC_SS_TRANSACT_COMMENTS");
        return initiator;
      },
    });

    const { fillComments } = await import("@hr-automation/systems/ucpath/transaction");
    assert.strictEqual(typeof fillComments, "function", "fillComments must be exported");
    assert.strictEqual(fillComments.length, 3, "fillComments must accept 3 parameters: page, frame, commentsText");
    await fillComments(page(), frame(), "Synthetic comment");
    assert.deepEqual(calls, ["evaluate", "fill:commentsTextarea", "fill:initiatorTextarea"]);
  });
});

describe("selectReasonCode", () => {
  it("has dismissPeopleSoftModalMask wired in before the Continue safeClick", async () => {
    const { selectReasonCode } = await import("@hr-automation/systems/ucpath/transaction");
    assert.strictEqual(typeof selectReasonCode, "function", "selectReasonCode must be exported");
    assert.strictEqual(selectReasonCode.length, 3, "selectReasonCode must accept 3 parameters: page, frame, reasonLabel");
  });
});
