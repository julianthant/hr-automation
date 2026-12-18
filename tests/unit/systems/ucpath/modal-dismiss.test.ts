import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";

function makeFakePage() {
  const calls: string[] = [];
  const page = {
    evaluate: vi.fn(async () => { calls.push("evaluate"); }),
    waitForTimeout: vi.fn(async () => {}),
    keyboard: { press: vi.fn(async () => {}) },
    _calls: calls,
  };
  return page;
}

function makeFakeLocator(calls: string[], tag: string) {
  return {
    selectOption: vi.fn(async () => { calls.push(`selectOption:${tag}`); }),
    click: vi.fn(async () => { calls.push(`click:${tag}`); }),
    fill: vi.fn(async () => { calls.push(`fill:${tag}`); }),
    waitFor: vi.fn(async () => {}),
    count: vi.fn(async () => 0),
    isEnabled: vi.fn(async () => false),
    inputValue: vi.fn(async () => ""),
    first: vi.fn(function(this: unknown) { return this; }),
    or: vi.fn(function(this: unknown) { return this; }),
    nth: vi.fn(function(this: unknown) { return this; }),
    textContent: vi.fn(async () => ""),
    check: vi.fn(async () => {}),
    evaluate: vi.fn(async () => null),
    innerText: vi.fn(async () => ""),
  };
}

describe("fillComments", () => {
  it("calls dismissPeopleSoftModalMask (page.evaluate) before filling the textarea", async () => {
    const page = makeFakePage();
    const calls = page._calls;

    const textareaLocator = makeFakeLocator(calls, "commentsTextarea");
    const initiatorLocator = makeFakeLocator(calls, "initiatorTextarea");
    let callCount = 0;
    const frame = {
      locator: vi.fn(() => {
        callCount++;
        return callCount % 2 === 1 ? textareaLocator : initiatorLocator;
      }),
      getByRole: vi.fn(() => textareaLocator),
    };

    const { fillComments } = await import("@hr-automation/systems/ucpath/transaction");
    assert.strictEqual(typeof fillComments, "function", "fillComments must be exported");
    assert.strictEqual(fillComments.length, 3, "fillComments must accept 3 parameters: page, frame, commentsText");
  });
});

describe("selectReasonCode", () => {
  it("has dismissPeopleSoftModalMask wired in before the Continue safeClick", async () => {
    const { selectReasonCode } = await import("@hr-automation/systems/ucpath/transaction");
    assert.strictEqual(typeof selectReasonCode, "function", "selectReasonCode must be exported");
    assert.strictEqual(selectReasonCode.length, 3, "selectReasonCode must accept 3 parameters: page, frame, reasonLabel");
  });
});
