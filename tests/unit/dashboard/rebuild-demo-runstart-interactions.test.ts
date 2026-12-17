import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";

const source = readFileSync(
  new URL("../../../apps/dashboard/src/components/dev/rebuild-demo/DemoRunStart.tsx", import.meta.url),
  "utf8",
);

describe("rebuild demo run-start interactions", () => {
  it("shows Options in the ordinary path and removes the settings gear", () => {
    assert.doesNotMatch(source, /<DropdownMenu/);
    assert.doesNotMatch(source, /<Settings/);
    assert.match(source, /const \[customizeSteps, setCustomizeSteps\] = useState\(false\)/);
  });

  it("renders the opt-in options directly on the launcher surface", () => {
    const optionsStage = source.match(
      /\{currentStage === "Options"[\s\S]*?\{currentStage === "Confirm"/,
    )?.[0];

    assert.ok(optionsStage, "expected the Options stage before Confirm");
    assert.doesNotMatch(
      optionsStage,
      /bg-\[var\(--ds-recess-bg\)\]/,
      "the Options controls must not reintroduce a separate black recessed panel",
    );
    assert.match(optionsStage, /label="Customize steps"/);
    assert.match(optionsStage, /checked=\{customizeSteps\}/);
    assert.match(optionsStage, /@min-\[480px\]:grid-cols-2/);
    assert.match(optionsStage, /automationWorkersChoice \? "@min-\[480px\]:grid-cols-3"/);
  });

  it("does not repeat Input or Options below the workflow title", () => {
    const inputStage = source.match(
      /\{currentStage === "Input"[\s\S]*?\{currentStage === "Steps"/,
    )?.[0];
    const optionsStage = source.match(
      /\{currentStage === "Options"[\s\S]*?\{currentStage === "Confirm"/,
    )?.[0];

    assert.ok(inputStage, "expected the Input stage");
    assert.ok(optionsStage, "expected the Options stage");
    assert.match(inputStage, /<section aria-label="Input"/);
    assert.match(optionsStage, /<section aria-label="Options"/);
    assert.doesNotMatch(inputStage, />Input<\/h4>/);
    assert.doesNotMatch(optionsStage, />Options<\/h4>/);
  });

  it("renders the dynamic configuration path as the compact ruled strip", () => {
    const configurationPath = source.match(
      /<ol\s+aria-label="Run configuration path"[\s\S]*?<\/ol>/,
    )?.[0];

    assert.ok(configurationPath, "expected the numbered run configuration path");
    assert.match(configurationPath, /border-b border-\[color:var\(--ds-border\)\][^"\n]* pb-\[var\(--ds-space-cozy\)\]/);
    assert.match(configurationPath, /dsText\.micro/);
    assert.match(configurationPath, /bg-\[var\(--ds-surface-3\)\]/);
    assert.doesNotMatch(configurationPath, /dsText\.meta/);
  });

  it("joins the workflow filter and configuration path into one desktop rule", () => {
    assert.match(
      source,
      /box-content[^\n]*h-\[var\(--ds-h-sm\)\][^\n]*border-b[^\n]*py-\[var\(--ds-space-cozy\)\]/,
      "the workflow filter row must end at the same height as the stepper",
    );
    assert.match(
      source,
      /aria-label="Run configuration path"[\s\S]*?-mx-\[var\(--ds-space-loose\)\][^\n]*px-\[var\(--ds-space-loose\)\]/,
      "the stepper divider must cross the body padding and meet the filter divider",
    );
  });

  it("places the configuration path above the workflow title", () => {
    const configurationPathIndex = source.indexOf('aria-label="Run configuration path"');
    const workflowTitleIndex = source.indexOf(">{workflow.label}</h3>");

    assert.notEqual(configurationPathIndex, -1, "expected the configuration path");
    assert.notEqual(workflowTitleIndex, -1, "expected the workflow title");
    assert.ok(configurationPathIndex < workflowTitleIndex, "the stepper must be the first launcher row");
  });
});
