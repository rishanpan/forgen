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
