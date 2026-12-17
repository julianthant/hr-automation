import { describe, test } from "vitest";
import assert from "node:assert/strict";

import {
  isPlaywrightChromiumExe,
  parseWindowsProcessJson,
  selectOrphanedPlaywrightChromium,
  type ProcessRow,
} from "@hr-automation/platform/process-table";

const PW = "C:\\Users\\op\\AppData\\Local\\ms-playwright\\chromium-1228\\chrome-win64\\chrome.exe";
const NODE = "C:\\Users\\op\\AppData\\Local\\Programs\\nodejs\\node.exe";

describe("parseWindowsProcessJson", () => {
  test("parses an array, a single object, and empty output", () => {
    assert.deepEqual(
      parseWindowsProcessJson('[{"ProcessId":10,"ParentProcessId":4,"ExecutablePath":"C:\\\\a.exe"},{"ProcessId":11,"ParentProcessId":10,"ExecutablePath":null}]'),
      [
        { pid: 10, ppid: 4, exe: "C:\\a.exe" },
        { pid: 11, ppid: 10, exe: null },
      ],
    );
    assert.deepEqual(parseWindowsProcessJson('{"ProcessId":7,"ParentProcessId":1,"ExecutablePath":null}'), [
      { pid: 7, ppid: 1, exe: null },
    ]);
    assert.deepEqual(parseWindowsProcessJson("  \r\n"), []);
  });

  test("drops rows without a usable pid", () => {
    assert.deepEqual(parseWindowsProcessJson('[{"ProcessId":0,"ParentProcessId":0},{"ParentProcessId":3}]'), []);
  });
});

describe("isPlaywrightChromiumExe", () => {
  test("matches only the ms-playwright cache", () => {
    assert.equal(isPlaywrightChromiumExe(PW), true);
    assert.equal(
      isPlaywrightChromiumExe("C:\\Users\\op\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1228\\chrome-win\\headless_shell.exe"),
      true,
    );
    assert.equal(isPlaywrightChromiumExe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"), false);
    assert.equal(isPlaywrightChromiumExe(null), false);
  });
});

describe("selectOrphanedPlaywrightChromium", () => {
  test("keeps browsers owned by a live node or a live chromium, kills orphans", () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, exe: NODE }, // a live daemon
      { pid: 200, ppid: 100, exe: PW }, // its browser — keep
      { pid: 201, ppid: 200, exe: PW }, // renderer under a live browser — keep
      { pid: 300, ppid: 999, exe: PW }, // parent gone — orphan
      { pid: 400, ppid: 500, exe: PW }, // parent pid reused by an unrelated app — orphan
      { pid: 500, ppid: 1, exe: "C:\\Windows\\notepad.exe" },
      { pid: 600, ppid: 700, exe: PW }, // parent exe unknown — can't prove reuse, keep
      { pid: 700, ppid: 1, exe: null },
      { pid: 800, ppid: 999, exe: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" }, // user Chrome — never
    ];
    assert.deepEqual(selectOrphanedPlaywrightChromium(rows, 42).sort(), [300, 400]);
  });

  test("never selects its own pid", () => {
    assert.deepEqual(selectOrphanedPlaywrightChromium([{ pid: 42, ppid: 999, exe: PW }], 42), []);
  });
});
