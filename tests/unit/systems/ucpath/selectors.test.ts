import { describe, it } from "vitest";
import assert from "node:assert/strict";
import type { FrameLocator, Locator, Page } from "playwright";

import { hrTasks, jobSummary, termination } from "@hr-automation/systems/ucpath/selectors";

function captureFrameSelector(build: (f: FrameLocator) => Locator): string {
  const seen: string[] = [];
  const frame = {
    locator(selector: string): Locator {
      seen.push(selector);
      return {} as Locator;
    },
  } as unknown as FrameLocator;

  build(frame);
  assert.equal(seen.length, 1, "expected exactly one frame.locator() call");
  return seen[0];
}

describe("UCPath hrTasks selectors", () => {
  it("targets the exact Smart HR Transactions leaf, not SS Smart HR Transactions", () => {
    const calls: Array<{ role: string; options: unknown }> = [];
    const sentinel = {} as Locator;
    const page = {
      getByRole(role: string, options: unknown): Locator {
        calls.push({ role, options });
        return sentinel;
      },
      getByText(): Locator {
        throw new Error("smartHRTransactionsLink must not use loose text matching");
      },
    } as unknown as Page;

    const locator = hrTasks.smartHRTransactionsLink(page);

    assert.equal(locator, sentinel);
    assert.deepEqual(calls, [
      {
        role: "link",
        options: { name: "Smart HR Transactions", exact: true },
      },
    ]);
  });
});

describe("UCPath termination selectors", () => {
  it("constrains the override to a real checkbox, not PeopleSoft's hidden $chk$ companion", () => {
    const selector = captureFrameSelector(termination.overrideLastDateWorkedCheckbox);

    assert.match(selector, /^input\[type="checkbox"\]/);
    assert.match(selector, /\[id\^="HR_TBH_SCR_WRK_TBH_CHK2\$"\]/);
  });

  it("constrains Last Date Worked to the input, not its calendar anchor/icon", () => {
    const selector = captureFrameSelector(termination.lastDateWorkedInput);

    assert.match(selector, /^input\[/);
    assert.match(selector, /\[id\^="HR_TBH_SCR_WRK_TBH_DATE\$"\]/);
  });
});

class CountingLocator {
  constructor(private readonly matches: number) {}

  getByRole(): CountingLocator {
    return new CountingLocator(1);
  }

  locator(selector: string): CountingLocator {
    return new CountingLocator(selector.includes("EMPLID") ? 0 : this.matches);
  }

  or(other: CountingLocator): CountingLocator {
    return new CountingLocator(this.matches + other.matches);
  }

  first(): CountingLocator {
    return new CountingLocator(Math.min(this.matches, 1));
  }

  async count(): Promise<number> {
    return this.matches;
  }
}

describe("jobSummary.rowDrillInLink", () => {
  it("resolves one click target when a Fluid result row also contains a drill-in link", async () => {
    const fluidRowWithNestedLink = new CountingLocator(1) as unknown as Locator;
    const target = jobSummary.rowDrillInLink(fluidRowWithNestedLink);

    assert.equal(
      await target.count(),
      1,
      "strict-mode click must not receive both the result <tr> and its nested drill-in <a>",
    );
  });
});
