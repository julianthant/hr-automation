import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  buildPersonLookupCliInput,
  derivePersonLookupItemId,
  normalizeName,
  PersonLookupItemSchema,
  PersonLookupNameInputSchema,
  PersonLookupEidInputSchema,
  PersonLookupMatchInputSchema,
  isEidInput,
  isMatchInput,
  parsePersonLookupMatchLine,
  resolvePersonLookupCrmCheck,
} from "@hr-automation/contracts/inputs/person-lookup";

describe("normalizeName", () => {
  it("title-cases all-lowercase input", () => {
    assert.equal(normalizeName("zaw, hein thant"), "Zaw, Hein Thant");
  });

  it("title-cases all-uppercase input", () => {
    assert.equal(normalizeName("SMITH, JOHN MICHAEL"), "Smith, John Michael");
  });

  it("title-cases mixed-case input", () => {
    assert.equal(normalizeName("mCdOnAlD, BoB"), "Mcdonald, Bob");
  });

  it("preserves hyphenated last names", () => {
    assert.equal(normalizeName("o'brien-smith, jane"), "O'Brien-Smith, Jane");
  });

  it("trims surrounding whitespace and collapses internal spaces", () => {
    assert.equal(normalizeName("  smith  ,   john   michael  "), "Smith, John Michael");
  });

  it("normalizes separator to ', ' (comma + single space)", () => {
    assert.equal(normalizeName("smith ,john"), "Smith, John");
    assert.equal(normalizeName("smith,john"), "Smith, John");
  });

  it("handles single-word first name (no middle)", () => {
    assert.equal(normalizeName("smith, john"), "Smith, John");
  });

  it("is idempotent", () => {
    const once = normalizeName("zaw, hein thant");
    const twice = normalizeName(once);
    assert.equal(once, twice);
  });

  it("display-normalizes names without a comma", () => {
    assert.equal(normalizeName("plain string"), "Plain String");
  });

  it("returns input unchanged if only last name given", () => {
    assert.equal(normalizeName("smith,"), "smith,");
    assert.equal(normalizeName(",john"), ",john");
  });
});

describe("PersonLookupItemSchema", () => {
  it("PersonLookupNameInputSchema accepts a name string", () => {
    const parsed = PersonLookupNameInputSchema.parse({ name: privateValue("name:952c7413af9733c9") });
    assert.equal(parsed.name, privateValue("name:952c7413af9733c9"));
  });

  it("PersonLookupNameInputSchema rejects empty name", () => {
    assert.throws(() => PersonLookupNameInputSchema.parse({ name: "" }));
  });

  it("PersonLookupEidInputSchema accepts a UCPath EID", () => {
    const parsed = PersonLookupEidInputSchema.parse({ emplId: privateValue("id:699c7799ff18032d") });
    assert.equal(parsed.emplId, privateValue("id:699c7799ff18032d"));
  });

  it("PersonLookupEidInputSchema rejects non-numeric Empl ID", () => {
    assert.throws(() => PersonLookupEidInputSchema.parse({ emplId: "abc" }));
  });

  it("PersonLookupEidInputSchema rejects too-short Empl ID", () => {
    assert.throws(() => PersonLookupEidInputSchema.parse({ emplId: "1234" }));
  });

  it("PersonLookupItemSchema accepts all three shapes via union", () => {
    PersonLookupItemSchema.parse({ name: "Smith, Bob" });
    PersonLookupItemSchema.parse({ emplId: "10812990" });
    PersonLookupItemSchema.parse({
      mode: "match",
      lastName: "Smith",
      firstName: "Bob",
      dob: "01/02/2000",
    });
  });

  it("isEidInput discriminates the union", () => {
    assert.equal(isEidInput(PersonLookupItemSchema.parse({ name: "Smith, Bob" })), false);
    assert.equal(isEidInput(PersonLookupItemSchema.parse({ emplId: privateValue("id:699c7799ff18032d") })), true);
  });

  it("defaults mode to search for legacy name and EID callers", () => {
    assert.equal(PersonLookupItemSchema.parse({ name: "Smith, Bob" }).mode, "search");
    assert.equal(PersonLookupItemSchema.parse({ emplId: privateValue("id:699c7799ff18032d") }).mode, "search");
  });

  it("defaults CRM on for search and off for match, with explicit overrides", () => {
    assert.equal(resolvePersonLookupCrmCheck({ name: "Smith, Bob" }), true);
    assert.equal(
      resolvePersonLookupCrmCheck({
        mode: "match",
        lastName: "Smith",
        firstName: "Bob",
        dob: "01/02/2000",
      }),
      false,
    );
    assert.equal(resolvePersonLookupCrmCheck({ name: "Smith, Bob", crmCheck: false }), false);
    assert.equal(
      resolvePersonLookupCrmCheck({
        mode: "match",
        crmCheck: true,
        lastName: "Smith",
        firstName: "Bob",
        dob: "01/02/2000",
      }),
      true,
    );
  });

  it("keepNonHdh flag carries through both shapes", () => {
    const n = PersonLookupNameInputSchema.parse({
      name: privateValue("name:952c7413af9733c9"),
      keepNonHdh: true,
    });
    const e = PersonLookupEidInputSchema.parse({
      emplId: privateValue("id:699c7799ff18032d"),
      keepNonHdh: true,
    });
    assert.equal(n.keepNonHdh, true);
    assert.equal(e.keepNonHdh, true);
  });

  it("includeCrmDates is optional — omitting it still parses both shapes", () => {
    const n = PersonLookupNameInputSchema.parse({ name: privateValue("name:952c7413af9733c9") });
    const e = PersonLookupEidInputSchema.parse({ emplId: privateValue("id:699c7799ff18032d") });
    assert.equal(n.includeCrmDates, undefined);
    assert.equal(e.includeCrmDates, undefined);
  });

  it("includeCrmDates: true is accepted on name input", () => {
    const n = PersonLookupNameInputSchema.parse({
      name: privateValue("name:952c7413af9733c9"),
      includeCrmDates: true,
    });
    assert.equal(n.includeCrmDates, true);
  });

  it("includeCrmDates: true is accepted on EID input", () => {
    const e = PersonLookupEidInputSchema.parse({
      emplId: privateValue("id:699c7799ff18032d"),
      includeCrmDates: true,
    });
    assert.equal(e.includeCrmDates, true);
  });

  it("includeCrmDates: false is accepted on both shapes", () => {
    const n = PersonLookupNameInputSchema.parse({
      name: privateValue("name:952c7413af9733c9"),
      includeCrmDates: false,
    });
    const e = PersonLookupEidInputSchema.parse({
      emplId: privateValue("id:699c7799ff18032d"),
      includeCrmDates: false,
    });
    assert.equal(n.includeCrmDates, false);
    assert.equal(e.includeCrmDates, false);
  });

  it("includeCrmDates carries through the union schema", () => {
    const n = PersonLookupItemSchema.parse({ name: "Smith, Bob", includeCrmDates: true });
    const e = PersonLookupItemSchema.parse({ emplId: "10812990", includeCrmDates: true });
    assert.equal("includeCrmDates" in n ? n.includeCrmDates : undefined, true);
    assert.equal("includeCrmDates" in e ? e.includeCrmDates : undefined, true);
  });
});

describe("PersonLookupMatchInputSchema", () => {
  it("accepts a legal name with either SSN or DOB", () => {
    assert.equal(
      PersonLookupMatchInputSchema.parse({
        mode: "match",
        lastName: "Doe",
        firstName: "Jane",
        ssn: "123456789",
      }).ssn,
      "123456789",
    );
    assert.equal(
      PersonLookupMatchInputSchema.parse({
        mode: "match",
        lastName: "Doe",
        firstName: "Jane",
        dob: "04/01/1998",
      }).dob,
      "04/01/1998",
    );
  });

  it("rejects missing or whitespace-only hard identifiers", () => {
    assert.equal(
      PersonLookupMatchInputSchema.safeParse({
        mode: "match",
        lastName: "Doe",
        firstName: "Jane",
      }).success,
      false,
    );
    assert.equal(
      PersonLookupMatchInputSchema.safeParse({
        mode: "match",
        lastName: "Doe",
        firstName: "Jane",
        ssn: "  ",
        dob: "",
      }).success,
      false,
    );
  });
});

describe("parsePersonLookupMatchLine", () => {
  it("uses the last two fields as DOB and SSN and rejoins the comma name", () => {
    assert.deepEqual(
      parsePersonLookupMatchLine("Battistessa, Johnnie, 12/04/1998, 123456721"),
      {
        mode: "match",
        lastName: "Battistessa",
        firstName: "Johnnie",
        dob: "12/04/1998",
        ssn: "123456721",
      },
    );
  });

  it("treats x case-insensitively as an absent DOB or SSN", () => {
    assert.deepEqual(parsePersonLookupMatchLine("Reyes, Marta, 03/19/2001, x"), {
      mode: "match",
      lastName: "Reyes",
      firstName: "Marta",
      dob: "03/19/2001",
    });
    assert.deepEqual(parsePersonLookupMatchLine("Reyes, Marta, X, 987654321"), {
      mode: "match",
      lastName: "Reyes",
      firstName: "Marta",
      ssn: "987654321",
    });
  });

  it("refuses both x fields and names the offending line", () => {
    assert.throws(
      () => parsePersonLookupMatchLine("Reyes, Marta, x, X"),
      /Reyes, Marta, x, X.*cannot use x for both DOB and SSN/,
    );
  });

  it("refuses fewer than three comma fields and names the offending line", () => {
    assert.throws(
      () => parsePersonLookupMatchLine("Reyes, Marta"),
      /Reyes, Marta.*must contain name, DOB, and SSN fields/,
    );
  });

  it("isMatchInput discriminates parsed Match inputs", () => {
    assert.equal(
      isMatchInput(parsePersonLookupMatchLine("Reyes, Marta, 03/19/2001, x")),
      true,
    );
  });
});

describe("derivePersonLookupItemId", () => {
  it("uses the EID as the stable item id for EID inputs", () => {
    assert.equal(derivePersonLookupItemId({ emplId: privateValue("id:699c7799ff18032d") }), privateValue("id:699c7799ff18032d"));
  });

  it("uses the display name as the stable item id for name inputs", () => {
    assert.equal(derivePersonLookupItemId({ name: "zaw, hein thant" }), "Zaw, Hein Thant");
  });

  it("uses the legal name plus identifier-presence hint for match inputs", () => {
    assert.equal(
      derivePersonLookupItemId({
        mode: "match",
        lastName: "Reyes",
        firstName: "Marta",
        dob: "03/19/2001",
      }),
      "Reyes, Marta (DOB)",
    );
  });
});

describe("buildPersonLookupCliInput", () => {
  it("routes digit-only queries through EID validation only when they normalize to a UCPath EID", () => {
    assert.deepEqual(buildPersonLookupCliInput(privateValue("id:699c7799ff18032d")), { emplId: privateValue("id:699c7799ff18032d") });
    assert.deepEqual(buildPersonLookupCliInput("10-706431"), { emplId: "10-706431" });
    assert.deepEqual(buildPersonLookupCliInput(" 10870001 "), { emplId: " 10870001 " });
  });

  it("treats short or non-10xxxxxx digit strings as name queries", () => {
    assert.deepEqual(buildPersonLookupCliInput("12345"), { name: "12345" });
    assert.deepEqual(buildPersonLookupCliInput("20706431"), { name: "20706431" });
  });

  it("never treats strings with letters as bare EID queries", () => {
    assert.deepEqual(buildPersonLookupCliInput("Room 101"), { name: "Room 101" });
    assert.deepEqual(buildPersonLookupCliInput("Zaw, Hein Thant"), { name: "Zaw, Hein Thant" });
  });
});
