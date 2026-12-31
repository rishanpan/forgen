import { getTemplate, templates } from "./index";
import {
  routePrompt,
  buildTemplateScaffold,
  isAutomotivePrompt,
  rankTemplatesBM25,
  type RouteKind,
  type PromptRoute,
} from "./router";
import type { Detail } from "./types";

export {
  routePrompt,
  buildTemplateScaffold,
  isAutomotivePrompt,
  rankTemplatesBM25,
  type RouteKind,
  type PromptRoute,
};

export const templateVersion = 1;
const callPattern = new RegExp(
  "^\\s*(?:vehicle|" + templates.map((t) => t.id).join("|") + ")\\s*\\(",
  "m",
);
export function hasTemplate(script: string) {
  return callPattern.test(script);
}
export function templateGuide(prompt: string, kind: RouteKind = "model") {
  const route = routePrompt(prompt, kind);
  const shown = route.matches.slice(0, 3);
  const header = [
    "For realistic clothed people choose hd_character(character=\"police_officer\"|\"female_business\"|\"female_casual\"|\"female_jacket\"|\"male_casual\"|\"male_construction\"|\"male_suit\"|\"male_vest\", pose=\"standing\"|\"walking\"|\"waving\"|\"sitting\", top_color=..., bottom_color=...) or humanoid_base(). For realistic animals choose hd_animal(species=\"husky\"|\"german_shepherd\"|\"labrador\"|\"golden_retriever\"|\"arctic_wolf\"|\"gray_wolf\"|\"red_deer_stag\"|\"red_fox\"|\"maine_coon_cat\"|\"bay_horse\"|\"arabian_horse\"|\"bald_eagle\"|\"crow\"|\"owl\"|\"street_rat\", pose=..., fur_color=..., count=..., scene=...). For realistic cars choose hd_vehicle(model=\"pickup\"|\"coupe\"|\"concept\"|\"sedan\"|\"suv\"|\"mini\"|\"hatchback\", paint=..., wheel_color=..., trim_color=..., count=..., scene=...). For realistic rocks and cliffs choose boulder_cluster(), cliff_face() or rock().",
    "RULE: Whenever a matched template below fits the request, you MUST call and parameterize that template directive instead of hand-building primitives from scratch. Use named arguments, double quoted enum values, booleans and leading numeric @param controls. Only one template directive per script; you may add small complementary named Sculta-Pipe parts around it if the scene needs extras. Match units. Examples: house(), spur_gear(teeth=z), bed(headboardStyle=\"button\"), canyon_flight(), humanoid_base(body_type=\"male\"), quadruped_horse(coat_color=\"bay\").",
    "Available v1 templates: " + templates.map((t) => t.id).join(", "),
  ];
  if (route.primary && route.scaffold) {
    header.push(
      "MATCHED TEMPLATE (REQUIRED): " +
        route.primary.template.id +
        " (" +
        route.primary.template.title +
        ", score=" +
        route.primary.score +
        "). Start from this scaffold and parameterize its controls to match the user prompt:\n" +
        route.scaffold,
    );
  }
  return [
    ...header,
    ...shown.map(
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
