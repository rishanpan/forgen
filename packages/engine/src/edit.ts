import { applyPatch, createTwoFilesPatch, parsePatch } from "diff";
import { partName, type Parameter, type Vec } from "../../shared/src/index";
const number = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const scalar = new RegExp(
  String.raw`^(\s*([A-Za-z_]\w*)\s*=\s*)(${number})\s*(#.*)?$`,
);
const annotation = new RegExp(
  String.raw`^#\s*@param\s+(\w+)\s+(\S+)\s+(${number})\.\.(${number})\s+"([^"]+)"(?:\s+step=(${number}))?(?:\s+group="([^"]+)")?\s*$`,
);
function fields(code: string) {
  const result: { parameter: Parameter; start: number; end: number }[] = [];
  let offset = 0,
    pending = "";
  for (const raw of code.split(/(?<=\n)/)) {
    const line = raw.trimEnd(),
      start = offset;
    offset += raw.length;
    if (!line.trim() || /^\s*units?\("[a-z]+"\)\s*(#.*)?$/.test(line)) continue;
    if (/^\s*#/.test(line)) {
      if (line.includes("@param")) pending = line.trim();
      continue;
    }
    const m = scalar.exec(line);
    if (!m) break;
    const [, prefix, name, literal, comment] = m,
      value = Number(literal);
    const note = comment?.includes("@param") ? comment : pending;
    pending = "";
    const a = annotation.exec(note);
    if (note && (!a || a[1] !== name))
      throw Error("Invalid annotation for " + name);
    const span = Math.max(1, Math.abs(value));
    const p = {
      name,
      value,
      unit: a?.[2] ?? "",
      min: a ? +a[3] : Math.min(0, value - span),
      max: a ? +a[4] : Math.max(0, value + span),
      step: a?.[6] ? +a[6] : Number.isInteger(value) ? 1 : span / 100,
      label: a?.[5] ?? name.replaceAll("_", " "),
      group: a?.[7] ?? "Parameters",
    };
    if (
      ![value, p.min, p.max, p.step].every(Number.isFinite) ||
      p.step <= 0 ||
      p.min >= p.max ||
      value < p.min ||
      value > p.max ||
      result.some((x) => x.parameter.name === name)
    )
      throw Error("Invalid range or duplicate parameter " + name);
    result.push({
      parameter: p,
      start: start + prefix.length,
      end: start + prefix.length + literal.length,
    });
  }
  return result;
}
export function parseParameters(code: string) {
  return fields(code).map((x) => x.parameter);
}
export function setParameter(code: string, name: string, value: number) {
  const f = fields(code).find((x) => x.parameter.name === name);
  if (
    !f ||
    !Number.isFinite(value) ||
    value < f.parameter.min ||
    value > f.parameter.max
  )
    throw Error("Unknown or out-of-range parameter");
  return code.slice(0, f.start) + value + code.slice(f.end);
}
export type LineEdit = { line: number; remove: number; text: string };
export function applyEdits(code: string, edits: LineEdit[]) {
  const eol = code.includes("\r\n") ? "\r\n" : "\n",
    lines = code.split(/\r?\n/);
  let bound = lines.length + 1,
    previous = Infinity;
  for (const { line, remove, text } of [...edits].sort(
    (a, b) => b.line - a.line,
  )) {
    if (
      !Number.isInteger(line) ||
      !Number.isInteger(remove) ||
      line < 1 ||
      remove < 0 ||
      line >= previous ||
      line + remove > bound
    )
      throw Error("Overlapping or invalid line edit");
    lines.splice(line - 1, remove, ...(text === "" ? [] : text.split(/\r?\n/)));
    bound = line;
    previous = line;
  }
  return lines.join(eol);
}
export function scriptDiff(a: string, b: string) {
  return (
    createTwoFilesPatch(
      "model.sculta",
      "model.sculta",
      a,
      b,
      undefined,
      undefined,
      { timeout: 700 },
    ) ??
    (() => {
      throw Error("Diff too complex");
    })()
  );
}
export function patchScript(code: string, patch: string | LineEdit[]) {
  if (typeof patch !== "string") return applyEdits(code, patch);
  const files = parsePatch(patch);
  if (files.length !== 1 || !files[0].hunks.length)
    throw Error("Expected one unified patch");
  const output = applyPatch(code, files[0], { fuzzFactor: 0 });
  if (output === false) throw Error("Patch context differs");
  return output;
}
// Mask literals and comments with spaces to keep source offsets exact.
function mask(code: string) {
  return code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\r\n]*/g, (s) =>
    " ".repeat(s.length),
  );
}
type Op = "move" | "rot" | "scale";
function statements(code: string, name: string) {
  partName.parse(name);
  const clean = mask(code);
  return [
    ...clean.matchAll(new RegExp("^[ \\t]*" + name + "[ \\t]*=(?!=)", "gm")),
  ].map((m) => {
    let depth = 0,
      end = m.index!;
    for (; end < clean.length; end++) {
      const c = clean[end];
      if ("([{".includes(c)) depth++;
      if (")]}".includes(c)) depth--;
      if (
        depth === 0 &&
        (c === ";" || (c === "\n" && !/^\s*\|/.test(clean.slice(end + 1))))
      )
        break;
    }
    const start = m.index!,
      tail = clean.slice(start, end).trimEnd();
    const transforms: { op: Op; start: number; end: number; args: string }[] =
      [];
    let level = 0;
    for (let i = 0; i < tail.length; i++) {
      if (tail[i] === "(") level++;
      if (tail[i] === ")") level--;
      if (tail[i] !== "|" || level) continue;
      const match = /^\|\s*(move|rot|scale)\s*\(/.exec(tail.slice(i));
      if (!match) {
        if (!/^\|\s*(group|mat|color|smooth|flat)\s*\(/.test(tail.slice(i)))
          transforms.length = 0;
        continue;
      }
      const left = i + match[0].length;
      let j = left,
        n = 1;
      while (j < tail.length && n) {
        if (tail[j] === "(") n++;
        if (tail[j] === ")") n--;
        j++;
      }
      if (n) throw Error("Incomplete transform");
      transforms.push({
        op: match[1] as Op,
        start: start + left,
        end: start + j - 1,
        args: code.slice(start + left, start + j - 1),
      });
    }
    return { start, end: start + tail.length, lineEnd: end, transforms };
  });
}
export function locatePart(code: string, name: string) {
  const result = statements(code, name).at(-1);
  if (!result) throw Error("Part not found");
  return result;
}
export function setTransform(code: string, name: string, op: Op, v: Vec) {
  if (
    v.length !== 3 ||
    !v.every(Number.isFinite) ||
    !["move", "rot", "scale"].includes(op)
  )
    throw Error("Invalid transform");
  const s = locatePart(code, name),
    t = s.transforms.findLast((x) => x.op === op);
  if (!t)
    return (
      code.slice(0, s.end) +
      " | " +
      op +
      "(" +
      v.join(", ") +
      ")" +
      code.slice(s.end)
    );
  const numeric = new RegExp(number, "g");
  let k = 0;
  const args =
    t.args.split(",").length === 3 &&
    t.args
      .split(",")
      .every((x) => new RegExp("^" + number + "$").test(x.trim()))
      ? t.args.replace(numeric, () => String(v[k++]))
      : v.join(", ");
  return code.slice(0, t.start) + args + code.slice(t.end);
}
export function renamePart(code: string, name: string, next: string) {
  locatePart(code, name);
  if (statements(code, next).length) throw Error("Name already used");
  const clean = mask(code);
  return code.replace(new RegExp("\\b" + name + "\\b", "g"), (word, offset) => {
    if (clean.slice(offset, offset + name.length) !== name) return word;
    const rest = clean.slice(offset + name.length);
    if (/^\s*\(/.test(rest)) return word;
    if (/^[ \t]*=(?!=)/.test(rest) && /[(,]\s*$/.test(clean.slice(0, offset)))
      return word;
    return next;
  });
}
export function deletePart(code: string, name: string) {
  locatePart(code, name);
  for (const s of statements(code, name).reverse()) {
    const comments = code
      .slice(s.start, s.lineEnd)
      .match(/"(?:\\.|[^"\\])*"|#[^\n]*/g)
      ?.filter((x) => x.startsWith("#"));
    const eol = code.includes("\r\n") ? "\r\n" : "\n";
    code =
      code.slice(0, s.start) +
      (comments?.length
        ? comments.map((c) => c.trimEnd()).join(eol) + eol
        : "") +
      code.slice(s.lineEnd + 1);
  }
  return code;
}
