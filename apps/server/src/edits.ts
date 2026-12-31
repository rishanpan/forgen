import { z } from "zod";
import {
  partName,
  type Parameter,
  type Version,
  type Proposal,
} from "../../../packages/shared/src/index";
import {
  mapNodes,
  parseParameters,
  setParameter,
} from "../../../packages/engine/src/index";
import { numbered, patchSchema } from "./modeling";
import type { Model } from "./models";

const check = z.discriminatedUnion("type", [
  z.object({ type: z.literal("parameter"), name: partName, value: z.number() }),
  z.object({ type: z.literal("part"), name: partName }),
  z.object({
    type: z.literal("bounds"),
    axis: z.enum(["x", "y", "z"]),
    direction: z.enum(["increase", "decrease"]),
  }),
]);
export type Check = z.infer<typeof check>;
export const planSchema = patchSchema.extend({
  parameters: z.record(partName, z.number()),
  checks: z.array(check).max(128),
});
export const verdictSchema = patchSchema.extend({
  approved: z.boolean(),
  missing: z.array(z.string().trim().min(1).max(200)).max(32),
});
export function editPrompt(
  previous: Version,
  code: string,
  part?: string,
  values?: Record<string, number>,
) {
  return [
    "Edit the supplied model. Preserve unrelated parts. Meet every clause of the instruction.",
    "Selected part: " + (part || "whole scene"),
    "Existing parameters (original absolute values; range min..max):",
    ...previous.metadata.parameters.map(
      (p) =>
        p.name +
        " | " +
        p.label +
        " | " +
        p.value +
        " " +
        (p.unit || previous.metadata.units) +
        " | " +
        p.min +
        ".." +
        p.max,
    ),
    "Inspector context only: " + JSON.stringify(values ?? {}),
    'Return {"parameters":{"name":42},"edits":[{"line":7,"remove":1,"text":"replacement"}],"checks":[{"type":"parameter","name":"name","value":42},{"type":"part","name":"new_part"},{"type":"bounds","axis":"x","direction":"increase"}]}.',
    "Put absolute new values for changed existing parameters in parameters. Compute percentages relative to the original values even during repair. The server rewrites literals and expands ranges. Do not patch parameter lines. Use edits only for geometry. Line numbers start at 1, remove 0 inserts before a line. Use empty arrays or an empty object for unused fields.",
    "Include a check for each requested change. Check added parts by their exact new mesh names. For bounds use x, y or z and increase or decrease. Do not invent irrelevant checks.",
    "Source:",
    numbered(code),
  ].join("\n");
}
export const editReview = `Inspect the last image and evaluated script against EACH clause of the edit instruction, including dimensions, placement and added parts. Confirm all requested changes individually. Never undo or alter parameter assignments or ranges. Return {"approved":true,"missing":[],"edits":[]} only if every request is present. Otherwise set approved to false, list each outstanding request in missing as a short description, and supply minimal geometry corrections in edits (line, remove, text). Use one-based source lines.`;

const synonyms: Record<string, string> = {
  longer: "length",
  shorter: "length",
  long: "length",
  lengthen: "length",
  shorten: "length",
  wider: "width",
  narrower: "width",
  wide: "width",
  widen: "width",
  narrow: "width",
  higher: "height",
  taller: "height",
  high: "height",
  tall: "height",
  shallower: "depth",
  deeper: "depth",
  deep: "depth",
  thicker: "thickness",
  thinner: "thickness",
  thick: "thickness",
};
function words(text: string) {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => synonyms[w] ?? w);
}
const units: Record<string, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  um: 0.001,
};
export function numericRequests(
  instruction: string,
  parameters: Parameter[],
  defaultUnit = "mm",
) {
  const changes = new Map<string, number>();
  for (const clause of instruction.split(/[,;]|\b(?:and|then|but)\b/i)) {
    if (/\b(?:do not|don't|keep|unchanged)\b/i.test(clause)) continue;
    const values = [
      ...clause.matchAll(
        /\b(double|twice|half|halve)\b|(?:\b(by|to|at|of)\s+)?(?<![\w.])([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(%|percent\b|(?:mm|cm|um|in|ft|m)\b)?/gi,
      ),
    ];
    if (values.length !== 1) continue;
    const [, factor, prep, raw, unit] = values[0].map((v) => v?.toLowerCase());
    const tokens = new Set(words(clause));
    const ranked = parameters
      .map((p) => {
        const names = new Set(words(p.name + " " + p.label));
        const matches = [...names].filter((w) => tokens.has(w));
        const exact = clause
          .toLowerCase()
          .split(/[^a-z0-9_]+/)
          .includes(p.name.toLowerCase());
        const score = matches.length + (exact ? 2 : 0);
        return { p, score };
      })
      .sort((a, b) => b.score - a.score);
    if (!ranked[0]?.score || ranked[1]?.score === ranked[0].score) continue;
    const p = ranked[0].p;
    const down =
      /\b(shorten|shorter|reduce|decrease|shrink|narrower|narrow|smaller|thinner|lower|less|subtract|shallower)\b/i.test(
        clause,
      );
    const relative =
      prep === "by" ||
      (!prep &&
        /\b(longer|shorter|wider|narrower|thicker|thinner|taller|higher|deeper|smaller|larger|more|less|add|subtract)\b/i.test(
          clause,
        ));
    const delta = (n: number) => p.value + (down ? -Math.abs(n) : n);
    let value = Number(raw);
    if (factor)
      value = p.value * (factor === "half" || factor === "halve" ? 0.5 : 2);
    else if (unit === "%" || unit === "percent")
      value =
        prep === "to"
          ? (p.value * value) / 100
          : delta((p.value * value) / 100);
    else {
      const target = p.unit || defaultUnit;
      if (unit) {
        if (!Object.hasOwn(units, target)) continue;
        value = (value * units[unit]) / units[target];
      }
      if (relative) value = delta(value);
    }
    if (Number.isFinite(value))
      changes.set(p.name, Number(value.toPrecision(12)));
  }
  return changes;
}
export function applyValues(code: string, values: Map<string, number>) {
  for (const [name, value] of values) {
    if (!/^[A-Za-z_]\w*$/.test(name)) throw Error("Invalid parameter");
    const p = parseParameters(code).find((x) => x.name === name);
    if (!p) throw Error("Keep the original parameter " + name);
    if (value < p.min || value > p.max) {
      const margin = Math.max(p.step, (p.max - p.min) * 0.1);
      const min =
        value < p.min ? Math.floor((value - margin) / p.step) * p.step : p.min;
      const max =
        value > p.max ? Math.ceil((value + margin) / p.step) * p.step : p.max;
      const range = new RegExp("(#\\s*@param\\s+" + name + "\\s+\\S+\\s+)\\S+");
      code = code.replace(range, (_, prefix) => prefix + min + ".." + max);
    }
    code = setParameter(code, name, value);
  }
  return code;
}
export function verifyChecks(
  before: Version,
  originalParts: Set<string>,
  after: Model,
  checks: Check[],
): Proposal["checks"] {
  const parts = new Set(mapNodes(after.glb).map((n) => n.part));
  return checks.map((c) => {
    if (c.type === "parameter") {
      const p = after.metadata.parameters.find((p) => p.name === c.name);
      return {
        label:
          (p?.label ?? c.name) +
          " = " +
          c.value +
          " " +
          (p?.unit || after.metadata.units),
        applied: p?.value === c.value,
      };
    }
    if (c.type === "part")
      return {
        label: "Add " + c.name.replaceAll("_", " "),
        applied: parts.has(c.name) && !originalParts.has(c.name),
      };
    const i = "xyz".indexOf(c.axis),
      diff = after.stats.size[i] - before.stats.size[i];
    return {
      label:
        (c.direction === "increase" ? "Increase " : "Decrease ") +
        c.axis.toUpperCase() +
        " extent",
      applied: (c.direction === "increase" ? diff : -diff) > 1e-6,
    };
  });
}
