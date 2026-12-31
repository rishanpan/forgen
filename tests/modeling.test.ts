import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { Library } from "../packages/library/src/index";
import {
  parseReview,
  reviewRule,
  repairFeedback,
  Revisions,
} from "../apps/server/src/modeling";
import { portable } from "../apps/server/src/portable";

it("uses one review contract with optional approval and edits", () => {
  expect(reviewRule).not.toContain('Return {"edits"');
  expect(parseReview({ approved: true })).toEqual({
    approved: true,
    edits: [],
  });
  expect(parseReview({ approved: "false" })).toEqual({
    approved: false,
    edits: [],
  });
  const edits = [{ line: 7, remove: 1, text: "foot = box(3,4,5)" }];
  expect(parseReview({ edits })).toEqual({ approved: false, edits });
  expect(parseReview({ edits: [] })).toEqual({ approved: true, edits: [] });
  expect(() => parseReview({ edits: [{ line: 0 }] })).toThrow();
});
it("preserves ordinary evaluation errors, source lines, repair hints and verified examples", () => {
  const db = new Database(":memory:");
  try {
    const library = new Library(db, "packages/library");
    for (const [reason, excerpt] of [
      ["mat(): expected mesh", "| mat("],
      ["tube(): the segment is too short for the miter joints", "tube(["],
      ["standalone mesh list would be discarded", "union(["],
    ]) {
      const diagnostic = "line 2: " + reason + "; fix: change just this part";
      const text = repairFeedback(
        new Error(diagnostic),
        "before\nbad line\nafter",
        library,
      );
      expect(text).toContain(diagnostic);
      expect(text).toContain("1 before\n2 bad line\n3 after");
      expect(text).toContain("Verified reference excerpts:");
      expect(text).toContain(excerpt);
    }
  } finally {
    db.close();
  }
});
it("drops duplicate insertions, repeated replacements and cycles", () => {
  const revisions = new Revisions();
  const insert = { line: 1, remove: 0, text: 'units("mm")' };
  const code = "a = box(2,2,2)";
  const next = revisions.apply(code, [insert, insert])!;
  expect(next).toBe(insert.text + "\n" + code);
  expect(revisions.apply(next, [insert])).toBeNull();
  expect(revisions.apply(next, [{ line: 1, remove: 1, text: "" }])).toBeNull();
  expect(
    revisions.apply(next, [{ line: 2, remove: 1, text: code }]),
  ).toBeNull();
});
it("rolls back writes and indexes references on the cross-version SQLite path", () => {
  const db = portable(":memory:");
  try {
    const catalog = new Library(db, "packages/library");
    expect(catalog.retrieve("brass adjustable desk lamp")[0].id).toBe(
      "brass-desk-lamp",
    );
    db.exec("CREATE TABLE changes(n INTEGER)");
    expect(() =>
      db
        .transaction(() => {
          db.exec("INSERT INTO changes VALUES(1)");
          throw Error("rollback");
        })
        .immediate(),
    ).toThrow("rollback");
    expect(db.prepare("SELECT * FROM changes").all()).toEqual([]);
    db.transaction(() => db.prepare("INSERT INTO changes VALUES(?)").run(2))();
    expect(db.prepare("SELECT n FROM changes").get()).toEqual({ n: 2 });
  } finally {
    db.close();
  }
});

import { applyValues, numericRequests } from "../apps/server/src/edits";
import { parseParameters } from "../packages/engine/src/index";
const telescope =
  'tube_len = 210  # @param tube_len mm 120..250 "Optical tube length" step=1 group="Barrel"\n# @param diameter mm 12..60 "Lens diameter" step=1\ndiameter = 40\nunits("mm")\nbarrel = cyl(diameter/2,tube_len)';
it.each([
  [
    "Make the optical tube 25% longer and add a small finder scope on top",
    "tube_len",
    262.5,
  ],
  ["Set the optical tube length to 50 mm", "tube_len", 50],
  ["Shorten the optical tube by 10 mm", "tube_len", 200],
  ["Increase lens diameter by 10 mm", "diameter", 50],
  ["Double the lens diameter", "diameter", 80],
  ["Make tube_len twice as long", "tube_len", 420],
  ["Half the optical tube length", "tube_len", 105],
  ["Reduce diameter by 25 percent", "diameter", 30],
  ["Make the diameter 5 cm", "diameter", 50],
] as const)("resolves %s", (request, name, expected) => {
  const values = numericRequests(request, parseParameters(telescope));
  expect([...values]).toEqual([[name, expected]]);
  const next = applyValues(telescope, values);
  const p = parseParameters(next).find((x) => x.name === name)!;
  expect(p.value).toBe(expected);
  expect(p.max).toBeGreaterThanOrEqual(expected);
  expect(p.min).toBeLessThanOrEqual(expected);
  expect(next).toContain('group="Barrel"');
});
it("leaves ambiguous requests alone and handles separate measurements independently", () => {
  const params = parseParameters(telescope);
  expect(
    numericRequests("Make it 10 mm longer", [
      { ...params[0], label: "Left length" },
      { ...params[1], label: "Right length" },
    ]).size,
  ).toBe(0);
  expect([
    ...numericRequests(
      "Set diameter to 30 mm and increase tube_len by 5 mm",
      params,
    ),
  ]).toEqual([
    ["diameter", 30],
    ["tube_len", 215],
  ]);
});
