import { privateValue } from "@hr-automation/platform/private-data";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

const mocks = vi.hoisted(() => ({
  safeClick: vi.fn(),
  safeFill: vi.fn(),
  importFrame: vi.fn(() => ({})),
  ucpathIdInput: vi.fn(() => ({})),
  keysetApplyButton: vi.fn(() => ({})),
  keywordInput: vi.fn(),
  ksFrame: vi.fn(() => ({})),
  ksDialog: vi.fn(),
  ksUcpathId: vi.fn(() => ({})),
  ksFind: vi.fn(() => ({})),
  ksSelectBtn: vi.fn(),
  ksNoMatch: vi.fn(),
  ksNoMatchOk: vi.fn(),
  ksClose: vi.fn(),
}));

interface KeysetState {
  noMatch: boolean;
  selectEnabled: boolean;
  lastName: string;
  okClicked: boolean;
  closeClicked: boolean;
  selectClicks: number;
  dialogOpen: boolean;
}

let state: KeysetState;

function fakePage(): Page {
  return { waitForTimeout: async () => undefined } as unknown as Page;
}

async function loadLookup() {
  vi.resetModules();
  vi.doMock("@hr-automation/systems/common", () => ({
    safeClick: mocks.safeClick,
    safeFill: mocks.safeFill,
  }));
  vi.doMock("@hr-automation/systems/onbase/selectors", () => ({
    onbaseSelectors: {
      importForm: {
        frame: mocks.importFrame,
        ucpathIdInput: mocks.ucpathIdInput,
        keysetApplyButton: mocks.keysetApplyButton,
        keywordInput: mocks.keywordInput,
      },
      keysetLookup: {
        frame: mocks.ksFrame,
        dialog: mocks.ksDialog,
        ucpathIdInput: mocks.ksUcpathId,
        findButton: mocks.ksFind,
        selectEmployeeButton: mocks.ksSelectBtn,
        noMatchMessage: mocks.ksNoMatch,
        noMatchOkButton: mocks.ksNoMatchOk,
        closeButton: mocks.ksClose,
      },
    },
  }));
  const { lookupEmployeeViaKeyset } = await import(
    "@hr-automation/systems/onbase/navigate"
  );
  return lookupEmployeeViaKeyset;
}

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    noMatch: false,
    selectEnabled: false,
    lastName: "",
    okClicked: false,
    closeClicked: false,
    selectClicks: 0,
    dialogOpen: true,
  };
  mocks.safeClick.mockImplementation(async (_loc: unknown, opts?: { label?: string }) => {
    if (opts?.label === "onbase.keysetLookup.selectEmployeeButton") {
      state.selectClicks += 1;
      state.dialogOpen = false;
      state.lastName = "Smith";
    }
  });
  mocks.safeFill.mockResolvedValue(undefined);
  mocks.keywordInput.mockImplementation((_frame: unknown, label: string) => ({
    inputValue: async () => (label === "Last Name" ? state.lastName : ""),
  }));
  mocks.ksDialog.mockReturnValue({
    waitFor: async (opts?: { state?: string }) => {
      if (opts?.state === "hidden" && state.dialogOpen) {
        throw new Error("locator.waitFor: timeout exceeded (dialog still visible)");
      }
    },
  });
  mocks.ksSelectBtn.mockReturnValue({ isEnabled: async () => state.selectEnabled });
  mocks.ksNoMatch.mockReturnValue({ isVisible: async () => state.noMatch });
  mocks.ksNoMatchOk.mockReturnValue({ click: async () => { state.okClicked = true; } });
  mocks.ksClose.mockReturnValue({ click: async () => { state.closeClicked = true; } });
});

describe("lookupEmployeeViaKeyset", () => {
  it("returns 'selected' and populates keywords when Employee Lookup matches", async () => {
    state.selectEnabled = true;
    const lookup = await loadLookup();
    const result = await lookup(fakePage(), "10408871", 2_000);
    expect(result).toBe("selected");
    expect(state.selectClicks).toBe(1);
    expect(state.lastName).toBe("Smith");
  });

  it("returns 'no-match' and dismisses the dialog when no employee matches", async () => {
    state.noMatch = true;
    const lookup = await loadLookup();
    const result = await lookup(fakePage(), privateValue("id:3422bc02e5ea8c7b"), 2_000);
    expect(result).toBe("no-match");
    expect(state.selectClicks).toBe(0);
    expect(state.okClicked).toBe(true);
    expect(state.closeClicked).toBe(true);
  });

  it("throws (kernel-retryable) when the lookup postback stalls — never a false 'no match'", async () => {
    const lookup = await loadLookup();
    await expect(lookup(fakePage(), "10408871", 150)).rejects.toThrow(/keyset postback stalled/);
    expect(state.selectClicks).toBe(0);
    expect(state.closeClicked).toBe(true);
  });

  it("throws (kernel-retryable) when an employee is selected but keywords never populate", async () => {
    state.selectEnabled = true;
    mocks.safeClick.mockImplementation(async (_loc: unknown, opts?: { label?: string }) => {
      if (opts?.label === "onbase.keysetLookup.selectEmployeeButton") {
        state.selectClicks += 1;
        state.dialogOpen = false;
      }
    });
    const lookup = await loadLookup();
    await expect(lookup(fakePage(), "10408871", 2_000)).rejects.toThrow(
      /keywords did not populate/,
    );
    expect(state.selectClicks).toBe(1);
  });

  it("re-clicks Select Employee when the click is swallowed mid-postback (dialog stays open)", async () => {
    state.selectEnabled = true;
    mocks.safeClick.mockImplementation(async (_loc: unknown, opts?: { label?: string }) => {
      if (opts?.label === "onbase.keysetLookup.selectEmployeeButton") {
        state.selectClicks += 1;
        if (state.selectClicks >= 2) {
          state.dialogOpen = false;
          state.lastName = "Smith";
        }
      }
    });
    const lookup = await loadLookup();
    const result = await lookup(fakePage(), "10848084", 2_000);
    expect(result).toBe("selected");
    expect(state.selectClicks).toBe(2);
    expect(state.lastName).toBe("Smith");
  });

  it("throws (kernel-retryable) and closes the dialog when Select Employee never takes", async () => {
    state.selectEnabled = true;
    mocks.safeClick.mockImplementation(async (_loc: unknown, opts?: { label?: string }) => {
      if (opts?.label === "onbase.keysetLookup.selectEmployeeButton") {
        state.selectClicks += 1;
      }
    });
    const lookup = await loadLookup();
    await expect(lookup(fakePage(), "10848084", 2_000)).rejects.toThrow(
      /never closed the Employee Lookup dialog/,
    );
    expect(state.selectClicks).toBeGreaterThan(1);
    expect(state.closeClicked).toBe(true);
  });
});
