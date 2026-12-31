import { getTemplate, templates, rankTemplates } from "./index";
import type { Detail } from "./types";
export const templateVersion = 1;
const callPattern = new RegExp(
  "^\\s*(?:vehicle|" + templates.map((t) => t.id).join("|") + ")\\s*\\(",
  "m",
);
export function hasTemplate(script: string) {
  return callPattern.test(script);
}
export function templateGuide(prompt: string) {
  const matches = rankTemplates(prompt, 3).filter((t) => t.score >= 4);
  return [
    'For realistic people, choose man(), woman() or portrait(). Prefer sculpted_cat() and sculpted_horse() for animal sculpture and scan_rock() or scan_cliff() for photogrammetry. Use humanoid_base and the other jointed figures for editable poses. Prefer one standalone template call to handcrafted geometry. Use named arguments, double quoted enum values, booleans and leading numeric @param controls. No assignment, chaining or paths. Match units. Examples house(), spur_gear(teeth=z), bed(headboardStyle="channel"), canyon_flight().',
    "Available v1 templates: " + templates.map((t) => t.id).join(", "),
    ...matches.map(
      ({ template: t }) =>
        t.id +
        " [" +
        t.unit +
        "] " +
        Object.entries(t.params)
          .map(
            ([key, s]) =>
              key +
              "=" +
              JSON.stringify(s.default) +
              (s.type === "enum"
                ? " (" + s.options.join("|") + ")"
                : "min" in s
                  ? " [" + s.min + ".." + s.max + "]"
                  : ""),
          )
          .join(", "),
    ),
  ].join("\n");
}
export function directive(
  line: string,
  scalar: (s: string) => number,
  level: Detail,
) {
  const m = /^\s*([a-z_]\w*)\s*\((.*)\)\s*(?:#.*)?$/.exec(line);
  if (!m) return;
  const t = getTemplate(m[1]);
  if (!t) return;
  const args: Record<string, unknown> = Object.create(null);
  for (const part of m[2].trim() ? m[2].split(",") : []) {
    const match = /^\s*(\w+)\s*=\s*([^=]+?)\s*$/.exec(part);
    if (
      !match ||
      !Object.hasOwn(t.params, match[1]) ||
      Object.hasOwn(args, match[1])
    )
      throw Error("Expected a unique named " + t.id + " control, got " + part);
    const [, key, value] = match,
      s = t.params[key];
    if (s.type === "number" || s.type === "integer") args[key] = scalar(value);
    else if (s.type === "boolean" && /^(true|false)$/.test(value))
      args[key] = value === "true";
    else if (
      s.type === "enum" &&
      /^"[^"]+"$/.test(value) &&
      s.options.includes(value.slice(1, -1))
    )
      args[key] = value.slice(1, -1);
    else throw Error("Invalid " + t.id + " control " + key);
  }
  return t.generate(args, level).split("\n");
}
