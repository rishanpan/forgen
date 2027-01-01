import { hasTemplate, routePrompt } from "../../../packages/engine/src/templates/directives";
import { assessModelQuality, type TemplateBaseline } from "./qualityGate";
import { coachwork } from "../../../packages/engine/src/vehicle";
import { z } from "zod";
import {
  quality,
  unit,
  vector,
  partName,
  script,
  type Detail,
  type Kind,
  type Version,
  type Stage,
} from "../../../packages/shared/src/index";
import { Problem } from "./config";
import {
  numbered,
  parseReview,
  patchRule,
  patchSchema,
  reviewRule,
  Revisions,
} from "./modeling";
import type { Model } from "./models";
const part = z.object({
  name: partName,
  role: z.string(),
  bounds: z.tuple([vector, vector]),
  features: z.array(z.string()),
});
const planSchema = z.object({
  dimensions: vector,
  units: unit,
  materials: z.array(z.string()),
  parts: z.array(part).min(1).max(32),
  layout: z
    .object({
      floor: z.string(),
      walls: z.array(z.string()),
      openings: z.array(z.string()),
      zones: z.array(z.string()),
    })
    .optional(),
});
type Plan = z.infer<typeof planSchema>;
const terrainRule =
  'Use one standalone line landscape(size=extent,height=relief,seed=seed,shape="mountains",octaves=6,lacunarity=2,gain=0.5,warp=0.18,erosion=0.75,sea=0,lake=0,river=1,scatter=0.7,palette="alpine"). Expose main numeric controls as grouped leading @param literals. Shapes mountains dunes island coast valley plateau canyon crater hills glacial archipelago. Use glacial with lake to fill basins to spill, desert canyon with cliffs and terraces, archipelago with sea for volcanic islands. Optional cliffs, trees, grass, rocks 0..1 and integer terraces 0..48. Palettes alpine forest desert tundra. Scatter, erosion, warp and river 0..1. Sea and lake are elevations. Place ordinary named landmarks with z0=ground(x,y). Directive arguments and sample coordinates must be scalar literals or leading parameter names.';
export function guidance(kind: Kind) {
  switch (kind) {
    case "engineering":
      return "Use real dimensions, tolerances, machinable contours, counterbores, threads, scaled fillets and chamfers. No decorative noise.";
    case "landscape":
      return terrainRule;
    case "space":
      return (
        "Lay out floor, walls, openings and circulation zones first. Furnish zones with named furniture and fixtures. Use inst for repeats. Scatter small props via props(_prototype,count,x,y,width,depth,radius,z,seed) in clear rectangular zones with optional trailing obstacle x,y,radius triples. For outdoor sites only: " +
        terrainRule
      );
    default:
      return (
        'Use thickness-scaled fillets, panel_groove, vent_slots, bolt, screw_head and inset contrasting subparts in High and Ultra. For cars, sports cars and pickups use units("m"), # part body, then vehicle(style="sport",color="red",wheelbase=wb,track=track,radius=radius,ride=ride,spoiler=1) alone. Expose grouped @param numbers (2.72,1.65,0.35,0.125). Styles front (long hood), mid or sport (mid-engine), gt, sedan, suv, roadster, pickup or truck. Paint red blue gold silver black white green. X forward Z up. This builds fitted axles, brake assemblies, wheel wells, smooth panels, lights and cabin. Refine the vehicle line and chassis controls. Do not add separate wheels or floating parts.' +
        " Optional numeric controls [default,min,max] " +
        JSON.stringify(coachwork)
      );
  }
}
export function excerpt(source: string, prompt: string) {
  if (source.length <= 1350) return source;
  const words = new Set(prompt.toLowerCase().match(/[a-z]{3,}/g));
  const lines = source.split("\n");
  const ranked = lines
    .map((line, i) => ({
      i,
      score:
        (line.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) =>
          words.has(w),
        ).length + (line.includes("landscape(") ? 2 : 0),
    }))
    .sort((a, b) => b.score - a.score);
  const keep = new Set([0, 1]);
  let length = 0;
  for (const { i } of ranked) {
    if (length > 1050) break;
    for (const j of [i, i + 1])
      if (lines[j] && !keep.has(j)) {
        keep.add(j);
        length += lines[j].length;
      }
  }
  return [...keep]
    .sort((a, b) => a - b)
    .map((i) => lines[i])
    .join("\n")
    .slice(0, 1350);
}
type Scope = { start: number; end: number; entry: Plan["parts"][number] };
function scopes(code: string, plan: Plan, limit: number) {
  const lines = code.split("\n"),
    result: Scope[] = [];
  for (const entry of plan.parts) {
    const i = lines.findIndex(
      (l) =>
        new RegExp(
          "^\\s*" +
            entry.name +
            "\\s*=|^\\s*#\\s*part\\s+" +
            entry.name +
            "\\s*$",
          "i",
        ).test(l) ||
        (entry.name === "terrain" && /^\s*landscape\(/.test(l)),
    );
    if (i < 0 || result.some((r) => r.start === i + 1)) continue;
    let end = i + 1;
    while (end < lines.length && /^\s*\|/.test(lines[end])) end++;
    if (lines[i].trim().startsWith("#"))
      while (end < lines.length && !/^\s*#\s*part\s+/i.test(lines[end])) end++;
    result.push({ start: i + 1, end, entry });
    if (result.length === limit) break;
  }
  return result
    .sort((a, b) => b.start - a.start)
    .filter((s, i, a) => i === 0 || s.end < a[i - 1].start);
}
export function scoped(raw: unknown, start: number, end: number) {
  const { edits } = patchSchema.parse(raw);
  if (
    edits.some(
      (e) =>
        e.line < start ||
        e.line + Math.max(e.remove, 1) - 1 > end ||
        /\b(?:del|remove|units|group_transform)\s*\(|@param|^\s*def\s/m.test(
          e.text,
        ),
    )
  )
    throw Error("Patch crosses the assigned part boundary");
  return edits;
}
export function score(m: Model, dimensions?: number[]) {
  const features = new Set(
    m.script.match(
      /\b(?:bevel|loft|revolve|sweep|inst|mat|smooth|map_surface|text3d|landscape|cut|fillet2d|pipe|trim_ring|rivet|knurled_band)\b/g,
    ),
  ).size;
  const mismatch =
    dimensions?.reduce(
      (n, v, i) =>
        n + Math.min(1, Math.abs(m.stats.size[i] - v) / Math.max(0.001, v)),
      0,
    ) ?? 0;
  return (
    (m.metadata.parameters.length ? 20 : 0) +
    features +
    Math.log2(m.stats.tris) +
    Math.log2(m.stats.parts) -
    0.15 * m.findings.length -
    5 * mismatch
  );
}
type Options = {
  detail: Detail;
  kind: Kind;
  prompt: string;
  previous?: Version;
  signal: AbortSignal;
  progress: (stage: Stage, i?: number) => void;
  topics: Record<string, string>;
  ask: (prompt: string, image?: Uint8Array) => Promise<unknown>;
  evaluate: (
    code: string,
    mode: boolean | "validate" | "close",
    units?: Plan["units"],
    skipLint?: boolean,
  ) => Promise<Model>;
};
export async function staged(o: Options) {
  const { progress, topics, signal, previous, kind, detail } = o,
    limits = quality[detail],
    rev = new Revisions();
  const ask = (task: string, image?: Uint8Array) =>
    o.ask(o.prompt + "\n" + task, image);
  const route = !previous ? routePrompt(o.prompt, kind) : null;
  const automotive = route?.mode === "automotive";
  let baseline: TemplateBaseline | null = null;
  let scaffoldModel: Model | undefined;
  const routedScaffold =
    route?.mode === "template" && route.primary && route.scaffold
      ? route
      : null;
  if (routedScaffold && routedScaffold.primary && routedScaffold.scaffold) {
    try {
      progress("checking", 0);
      // The scaffold only supplies baseline triangle and part counts.
      scaffoldModel = await o.evaluate(
        routedScaffold.scaffold,
        "validate",
        routedScaffold.primary.template.unit,
        true,
      );
      baseline = {
        templateId: routedScaffold.primary.template.id,
        tris: scaffoldModel.stats.tris,
        parts: scaffoldModel.stats.parts,
      };
    } catch {
      signal.throwIfAborted();
    }
  }
  const planTask =
    'PLAN. Return {"dimensions":[x,y,z],"units":"mm","materials":["finish"],"parts":[{"name":"body","role":"function","bounds":[[xmin,ymin,zmin],[xmax,ymax,zmax]],"features":["detail"]}]}. Group in priority order into at most ' +
    limits.passes +
    " important assemblies." +
    (automotive
      ? " Plan a single parametric vehicle body in metres with track, wheelbase, tire radius, ride height, aero, glazing and paint."
      : "") +
    (kind === "space"
      ? " Also supply layout:{floor:string,walls:string[],openings:string[],zones:string[]} for a room or outdoor site."
      : "") +
    (previous
      ? " Preserve exact existing names and dimensions.\n" +
        numbered(previous.script)
      : "");
  if (kind === "space") progress("layout");
  let plan: Plan | undefined =
      scaffoldModel && routedScaffold?.primary
        ? {
            units: scaffoldModel.metadata.units,
            dimensions: [...scaffoldModel.stats.size] as [number, number, number],
            materials: ["template"],
            parts: [
              {
                name: routedScaffold.primary.template.id,
                role: routedScaffold.primary.template.title,
                bounds: [
                  [0, 0, 0],
                  [...scaffoldModel.stats.size] as [number, number, number],
                ],
                features: [routedScaffold.primary.template.id + "() template"],
              },
            ],
          }
        : undefined,
    feedback = "";
  for (let i = 0; i < 2 && !plan; i++) {
    try {
      const candidate = planSchema.parse(await ask(planTask + "\n" + feedback));
      if (kind === "space" && !candidate.layout) throw Error("Include layout");
      plan = candidate;
      break;
    } catch (e) {
      if (e instanceof Problem) throw e;
      feedback = String(e).slice(0, 800);
    }
  }
  if (!plan) throw new Problem(422, "No valid dimensioned plan returned");
  if (automotive) plan.units = "m";
  const units = previous?.metadata.units ?? plan.units;
  const check = async (
    code: string,
    mode: Parameters<Options["evaluate"]>[1],
  ) => {
    signal.throwIfAborted();
    if (automotive && !/^\s*vehicle\(/m.test(code))
      throw Error(
        "Use a standalone vehicle() directive with chassis parameters, fitted arches and attached body trim.",
      );
    const scaffoldScene = /\bscene\s*=\s*"([a-z_]+)"/.exec(routedScaffold?.scaffold ?? "");
    if (
      scaffoldScene &&
      scaffoldScene[1] !== "none" &&
      !new RegExp("\\bscene\\s*=\\s*\"" + scaffoldScene[1] + "\"").test(code)
    )
      throw Error(
        "Keep the staged landscape scene from the scaffold: scene=\"" +
          scaffoldScene[1] +
          "\". Do not replace it with primitives." +
          "\nRetry using this template scaffold:\n" +
          routedScaffold!.scaffold,
      );
    if (baseline && !hasTemplate(code))
      throw Error(
        "Use the matched " +
          baseline.templateId +
          "() template directive from the scaffold instead of hand-building primitives.",
      );
    const result = await o.evaluate(code, mode, units);
    if (!result.metadata.parameters.length && !hasTemplate(code))
      throw Error("Add a leading scalar parameter block");
    if (result.metadata.units !== units)
      throw Error("Use planned units " + units);
    const gate = assessModelQuality(result, baseline);
    if (!gate.ok)
      throw Error(
        "Quality gate rejected output: " +
          gate.reasons.join(" ") +
          (routedScaffold?.scaffold
            ? "\nRetry using this template scaffold:\n" + routedScaffold.scaffold
            : ""),
      );
    return result;
  };
  let model: Model | undefined,
    best: Model | undefined,
    code = previous?.script ?? "";
  function retain(m: Model) {
    model = m;
    code = m.script;
    if (!best || score(m, plan?.dimensions) >= score(best, plan?.dimensions))
      best = m;
  }
  feedback = "";
  const maxAttempts = routedScaffold ? 3 : 5;
  for (let i = 1; i <= maxAttempts && !model; i++) {
    progress(i === 1 ? "blockout" : "refining", i);
    try {
      if (!code)
        code = z
          .object({ script })
          .parse(
            await ask(
              routedScaffold?.primary && routedScaffold.scaffold
                ? [
                    'BLOCKOUT. Return {"script":"complete source"}.',
                    "You MUST call and parameterize the matched template " +
                      routedScaffold.primary.template.id +
                      "() (or compose with small complementary Sculta-Pipe parts around it). Do NOT rebuild the subject from raw primitives.",
                    "Start from this verified scaffold and tune its leading @param values and named arguments to match the user prompt:",
                    routedScaffold.scaffold,
                    feedback,
                  ].join("\n")
                : [
                    'BLOCKOUT. Return {"script":"complete source"} with grouped leading @param values, contoured volumes and one # part NAME heading per planned group. Use planned names exactly.',
                    JSON.stringify(plan),
                    topics.curves,
                    topics.limits,
                    feedback,
                  ].join("\n"),
            ),
          ).script;
      else if (feedback) {
        const patch = patchSchema.parse(
          await ask([patchRule, feedback, numbered(code)].join("\n")),
        );
        const next = rev.apply(code, patch.edits);
        if (!next) break;
        code = next;
      }
      progress("checking", i);
      if (kind === "landscape" && !/^\s*landscape\s*\(/m.test(code))
        throw Error("Use the landscape directive for the terrain");
      retain(await check(code, true));
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Problem && e.status !== 422) throw e;
      feedback = (e as Error).message;
    }
  }
  if (!model && scaffoldModel) {
    retain(await o.evaluate(scaffoldModel.script, true, units));
  }
  if (!model)
    throw new Problem(422, "No valid blockout. " + feedback.slice(0, 500));
  let corrections = 0;
  async function review(
    stage: "close-up" | "reviewing preview" | "proportions",
  ) {
    progress(stage);
    const m =
      stage === "proportions"
        ? model!
        : await check(code, stage === "close-up" ? "close" : true);
    const verdict = parseReview(
      await ask(
        [
          reviewRule,
          stage + " against " + JSON.stringify(plan),
          "Lint " + JSON.stringify(m.findings),
          numbered(code),
        ].join("\n"),
        m.reviewImage,
      ),
    );
    if (!verdict.approved && corrections < 2) {
      const next = rev.apply(code, verdict.edits);
      if (next)
        try {
          const revised = await check(next, "validate");
          if (score(revised, plan?.dimensions) >= score(m, plan?.dimensions)) {
            retain(revised);
            corrections++;
          }
        } catch {
          signal.throwIfAborted();
        }
    } else if (
      stage === "reviewing preview" &&
      model &&
      (!best ||
        score(model, plan?.dimensions) >= score(best, plan?.dimensions) - 0.2)
    )
      best = model;
  }
  try {
    await review("proportions");
    if (!previous && hasTemplate(code)) {
      progress("finishing");
      await review("reviewing preview");
      return await check(best!.script, false);
    }
    const lines = code.split("\n"),
      ranges = scopes(code, plan, limits.passes);
    if (!ranges.length) {
      const first = lines.findIndex((l) =>
        /^\s*(?:landscape\s*\(|\w+\s*=\s*[a-z_]+\s*\()/i.test(l),
      );
      if (first >= 0)
        ranges.push({
          start: first + 1,
          end: lines.length,
          entry: plan.parts[0],
        });
    }
    const work = async (s: Scope, repair = "") => {
      const snippet = lines
        .slice(s.start - 1, s.end)
        .map((l, i) => s.start + i + " " + l)
        .join("\n");
      const text = [
        "DETAIL. " + patchRule,
        "Only lines " +
          s.start +
          " through " +
          s.end +
          ". Preserve parameters and names. Add named subparts in this group only.",
        JSON.stringify(s.entry),
        snippet,
        "Scale chamfers and seams to thickness. Use inst fasteners, vents, map_surface ribs, knurling, uppercase text3d, smooth SDF joins as appropriate.",
        kind === "engineering" ? topics.stdlib : topics.deform,
        topics.scene,
        repair,
      ].join("\n");
      return scoped(await ask(text), s.start, s.end);
    };
    // Descending ranges keep all outstanding one-based source offsets stable.
    for (let i = 0; i < ranges.length; i += 2) {
      signal.throwIfAborted();
      progress("detailing", i + 1);
      const batch = ranges.slice(i, i + 2),
        results = await Promise.allSettled(batch.map((s) => work(s)));
      for (const [j, s] of batch.entries()) {
        let error = "",
          attempted = "";
        for (let attempt = 0; attempt <= 2; attempt++) {
          try {
            const response = results[j];
            if (!attempt && response.status === "rejected")
              throw response.reason;
            const edits =
              !attempt && response.status === "fulfilled"
                ? response.value
                : await work(s, error);
            if (!edits.length) break;
            attempted = JSON.stringify(edits);
            const next = rev.apply(code, edits);
            if (!next) throw Error("Repeated patch");
            const foreign = new Set(
              lines.flatMap((l, index) => {
                if (index >= s.start - 1 && index < s.end) return [];
                const name = l.match(/^\s*(\w+)\s*=/)?.[1];
                return name ? [name] : [];
              }),
            );
            for (const edit of edits)
              for (const m of edit.text.matchAll(/^\s*(\w+)\s*=/gm))
                if (foreign.has(m[1])) throw Error("Do not overwrite " + m[1]);
            const checked = await check(next, "validate");
            for (const name of Object.keys(model!.metadata.inspection!.parts))
              if (
                foreign.has(name) &&
                !Object.hasOwn(checked.metadata.inspection!.parts, name)
              )
                throw Error("Preserve " + name);
            retain(checked);
            break;
          } catch (e) {
            signal.throwIfAborted();
            if (e instanceof Problem && e.status === 429) throw e;
            error = "Failed edits " + attempted + "\n" + (e as Error).message;
            if (attempt === 2) progress("pass dropped", i + j + 1);
          }
        }
      }
    }
    progress("finishing");
    try {
      const finish = patchSchema.parse(
        await ask(
          [
            "FINISH. " + patchRule,
            "Unify edges, smooth normals and PBR roughness, metal, emissive and glass materials. Preserve dimensions.",
            topics.uv,
            topics.remesh,
            numbered(code),
          ].join("\n"),
        ),
      );
      const next = rev.apply(code, finish.edits);
      if (next)
        try {
          retain(await check(next, "validate"));
        } catch {
          signal.throwIfAborted();
        }
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Problem && e.status === 429) throw e;
    }
    if (!hasTemplate(code) && (detail === "ultra" || detail === "extreme"))
      await review("close-up");
    await review("reviewing preview");
  } catch {
    signal.throwIfAborted();
  }
  const final = await check(best!.script, false);
  if (previous) {
    if (
      final.script === previous.script &&
      final.stats.tris <= previous.stats.tris
    )
      throw new Problem(422, "No additional detail was verified");
    final.checks = [
      {
        label: "Added detail · " + final.stats.tris + " triangles",
        applied: true,
      },
    ];
  }
  return final;
}
