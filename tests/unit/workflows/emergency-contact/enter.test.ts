import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import type { Page } from "playwright";

import { readEmergencyContactPersonIdRow } from "@hr-automation/workflows/emergency-contact/enter";
import { assertDisplayedIdentity } from "@hr-automation/systems/common";

interface FakeOpts {
  emplId: string | null;
  name?: string | null;
  throwCount?: boolean;
  throwInner?: boolean;
}

function fakePage(opts: FakeOpts): Page {
  const node = (text: string | null) => ({
    count: async () => {
      if (opts.throwCount) throw new Error("frame detached");
      return text === null ? 0 : 1;
    },
    innerText: async () => {
      if (opts.throwInner) throw new Error("frame detached");
      return text ?? "";
    },
  });

  const pick = (sel: string) => (sel.includes("NAME") ? opts.name ?? null : opts.emplId);

  const locator = (sel: string) => {
    const self = node(pick(sel));
    return {
      ...self,
      or: (_other: unknown) => ({ ...self, first: () => self }),
      first: () => self,
    };
  };

  return { locator } as unknown as Page;
}

describe("readEmergencyContactPersonIdRow", () => {
  it("composes the header row from the EID and name VALUE elements", async () => {
    const page = fakePage({ emplId: "10877384", name: privateValue("name:01332c876518a793") });
    assert.equal(
      await readEmergencyContactPersonIdRow(page),
      "Person ID 10877384 " + privateValue("name:01332c876518a793") + " Emergency Contact",
    );
  });

  it("still yields a usable identity row when only the EID value is present", async () => {
    const page = fakePage({ emplId: "10877384", name: null });
    assert.equal(
      await readEmergencyContactPersonIdRow(page),
      "Person ID 10877384 Emergency Contact",
    );
  });

  it("does not accept a label-only read as an identity", async () => {
    const page = fakePage({ emplId: "", name: null });
    assert.equal(await readEmergencyContactPersonIdRow(page), null);
  });

  it("returns null when the EID value has not rendered yet", async () => {
    assert.equal(await readEmergencyContactPersonIdRow(fakePage({ emplId: null })), null);
  });

  it("propagates a count() exception instead of reporting the header absent", async () => {
    await assert.rejects(
      () => readEmergencyContactPersonIdRow(fakePage({ emplId: "10877384", throwCount: true })),
      /frame detached/,
    );
  });

  it("propagates an innerText exception (so the gate fails loud, not false-miss)", async () => {
    await assert.rejects(
      readEmergencyContactPersonIdRow(fakePage({ emplId: "10877384", throwInner: true })),
      /frame detached/,
    );
  });
});

describe("emergency-contact identity gate wiring", () => {
  it("passes when the loaded editor shows the intended employee id", async () => {
    const page = fakePage({ emplId: "10877384", name: privateValue("name:01332c876518a793") });
    await assertDisplayedIdentity({
      expected: "10877384",
      context: "Emergency Contact (" + privateValue("name:01332c876518a793") + ")",
      extract: () => readEmergencyContactPersonIdRow(page),
    });
  });

  it("throws naming the wrong id when the editor shows a different employee", async () => {
    const page = fakePage({ emplId: "10999999", name: "Someone Else" });
    await assert.rejects(
      assertDisplayedIdentity({
        expected: "10877384",
        context: "Emergency Contact (" + privateValue("name:01332c876518a793") + ")",
        extract: () => readEmergencyContactPersonIdRow(page),
      }),
      (err: Error) => /10877384/.test(err.message) && /10999999/.test(err.message),
    );
  });

  it("throws (fails loud) when the editor header is missing entirely", async () => {
    const page = fakePage({ emplId: null });
    await assert.rejects(
      assertDisplayedIdentity({
        expected: "10877384",
        context: "Emergency Contact (" + privateValue("name:01332c876518a793") + ")",
        extract: () => readEmergencyContactPersonIdRow(page),
      }),
      /was not found on the page/,
    );
  });
});
