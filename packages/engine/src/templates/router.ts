import { templates } from "./index";
import type { TemplateEntry, ParamSpec } from "./types";

export type RouteKind = "model" | "space" | "landscape" | "engineering";

export interface RoutedTemplate {
  template: TemplateEntry;
  score: number;
  matchedTerms: string[];
  phraseHits: number;
}

export interface PromptRoute {
  mode: "automotive" | "template" | "freeform";
  automotive: boolean;
  primary: RoutedTemplate | null;
  matches: RoutedTemplate[];
  scaffold: string | null;
}

const STOPWORDS = new Set([
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "with", "and", "or",
  "by", "from", "as", "is", "are", "be", "that", "this", "it", "into", "over",
  "under", "through", "very", "highly", "detailed", "realistic", "modern",
  "style", "styled", "model", "3d", "scene", "object", "make", "create",
  "build", "generate", "render", "high", "detail", "ultra", "low", "dramatic",
  "standing", "sitting", "flying", "two", "one", "three", "four", "large",
  "small", "big", "little", "old", "new", "dark", "light", "red", "blue",
  "green", "white", "black", "brown", "gray", "grey", "gold", "silver",
  "wooden", "metal", "stone", "plastic", "glass", "casual", "clothes",
]);

// High-detail bundled photogrammetry / dressed scans preferred over legacy procedural variants
const PREFERRED_SCANS = new Set([
  "humanoid_base",
  "quadruped_horse",
  "quadruped_dog",
  "bird",
  "boulder_cluster",
  "cliff_face",
  "rock",
]);

const LEGACY_VARIANTS = new Set([
  "man",
  "woman",
  "humanoid",
  "sculpted_horse",
  "compact_rock",
  "compact_crate",
  "compact_barrel",
  "compact_bush",
  "compact_bench",
  "compact_street_lamp",
  "compact_fighter_jet",
  "compact_speedboat",
  "cliff",
  "scan_rock",
  "scan_cliff",
]);

const AUTOMOTIVE_RE =
  /\b(?:corvette|stingray|sports?\s+car|supercar|hypercar|muscle\s+car|pickup\s+truck|roadster|sports?\s+coupe|sedan|suv|convertible|hatchback|race\s*car|ferrari|porsche|lamborghini|mustang|camaro|bmw|audi|mercedes|tesla|jeep|truck)\b/i;

export function isAutomotivePrompt(prompt: string): boolean {
  return AUTOMOTIVE_RE.test(prompt);
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function tokenize(text: string): string[] {
  const norm = normalize(text);
  if (!norm) return [];
  return norm.split(" ").filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return (" " + haystack + " ").includes(" " + needle + " ");
}

interface DocIndex {
  template: TemplateEntry;
  tf: Map<string, number>;
  dl: number;
  normId: string;
  normTitle: string;
  normKeywords: string[];
}

const BM25_K1 = 1.5;
const BM25_B = 0.75;

// Build BM25 corpus index once at module load over all 84 templates.
const corpus: { docs: DocIndex[]; idf: Map<string, number>; avgdl: number } = (() => {
  const docs: DocIndex[] = [];
  const df = new Map<string, number>();

  for (const template of templates) {
    const tf = new Map<string, number>();
    const addTerms = (text: string, weight: number) => {
      for (const tok of tokenize(text)) {
        const s = stem(tok);
        tf.set(s, (tf.get(s) ?? 0) + weight);
      }
    };
    addTerms(template.id, 3.5);
    addTerms(template.title, 2.8);
    for (const kw of template.keywords) addTerms(kw, 2.5);
    addTerms(template.description, 1.0);
    addTerms(template.category, 0.5);

    let dl = 0;
    for (const [term, count] of tf) {
      dl += count;
      df.set(term, (df.get(term) ?? 0) + 1);
    }

    docs.push({
      template,
      tf,
      dl,
      normId: normalize(template.id),
      normTitle: normalize(template.title),
      normKeywords: template.keywords.map(normalize).filter(Boolean),
    });
  }

  const N = docs.length;
  const avgdl = docs.reduce((sum, d) => sum + d.dl, 0) / Math.max(1, N);
  const idf = new Map<string, number>();
  for (const [term, freq] of df) {
    idf.set(term, Math.log(1 + (N - freq + 0.5) / (freq + 0.5)));
  }

  return { docs, idf, avgdl };
})();

/**
 * Deterministic BM25 + phrase + multi-concept retrieval over the 84-template catalog.
 */
export function rankTemplatesBM25(
  prompt: string,
  options: { kind?: RouteKind; limit?: number } = {},
): RoutedTemplate[] {
  const normPrompt = normalize(prompt);
  if (!normPrompt) return [];

  const kind = options.kind;
  const limit = options.limit ?? 5;
  const queryTokens = tokenize(prompt);
  const queryStems = [...new Set(queryTokens.map(stem))];
  if (queryStems.length === 0) return [];

  const wantsSculpture = /\b(?:sculpture|statue|bust|portrait|carving)\b/i.test(prompt);
  const wantsCompact = /\b(?:compact|low[- ]poly|simple|minimal)\b/i.test(prompt);
  const wantsPerson = /\b(?:man|woman|person|human|guy|girl|boy|child|figure|avatar|character)\b/i.test(prompt);
  const wantsHorse = /\b(?:horse|stallion|mare|pony|equine|friesian|arabian|thoroughbred|mustang)\b/i.test(prompt);
  const wantsDog = /\b(?:dog|puppy|retriever|hound|canine|wolf)\b/i.test(prompt);
  const wantsBird = /\b(?:bird|eagle|owl|crow|raven|hawk|parrot|falcon)\b/i.test(prompt);

  const results: RoutedTemplate[] = [];

  for (const doc of corpus.docs) {
    const tpl = doc.template;

    // Respect domain kind to avoid false positives on CAD/engineering parts ("control plate", "dial")
    if (kind === "engineering" && tpl.category !== "mechanical") continue;
    if (kind === "landscape") continue;

    let bm25 = 0;
    const matchedTerms: string[] = [];

    for (const q of queryStems) {
      const f = doc.tf.get(q);
      if (!f) continue;
      const termIdf = corpus.idf.get(q) ?? 0;
      const num = f * (BM25_K1 + 1);
      const den = f + BM25_K1 * (1 - BM25_B + BM25_B * (doc.dl / corpus.avgdl));
      bm25 += termIdf * (num / den);
      matchedTerms.push(q);
    }

    let phraseBonus = 0;
    let phraseHits = 0;

    if (containsPhrase(normPrompt, doc.normId)) {
      phraseBonus += 8;
      phraseHits++;
    }
    if (doc.normTitle !== doc.normId && containsPhrase(normPrompt, doc.normTitle)) {
      phraseBonus += 6;
      phraseHits++;
    }
    for (const kw of doc.normKeywords) {
      if (kw.includes(" ") && containsPhrase(normPrompt, kw)) {
        phraseBonus += 7 + Math.min(4, kw.split(" ").length);
        phraseHits++;
      } else if (!kw.includes(" ") && containsPhrase(normPrompt, kw)) {
        phraseBonus += 2.5;
      }
    }

    // Multi-concept synergy: reward templates matching multiple distinct query stems
    // (e.g. canyon_flight matching BOTH "jet"/"fighter" AND "canyon"/"cliff").
    const synergy = matchedTerms.length >= 2 ? (matchedTerms.length - 1) * 2.2 : 0;

    // Prefer bundled high-detail textured scans for organic subjects unless user explicitly asks for sculpture/compact
    let qualityAdj = 0;
    if (PREFERRED_SCANS.has(tpl.id) && !wantsSculpture && !wantsCompact) {
      qualityAdj += 3.5;
      if (tpl.id === "humanoid_base" && wantsPerson) qualityAdj += 14.0;
      if (tpl.id === "quadruped_horse" && wantsHorse) qualityAdj += 4.5;
      if (tpl.id === "quadruped_dog" && wantsDog) qualityAdj += 3.5;
      if (tpl.id === "bird" && wantsBird) qualityAdj += 3.5;
    }
    if (LEGACY_VARIANTS.has(tpl.id) && !wantsSculpture && !wantsCompact) {
      qualityAdj -= 2.5;
    }

    // Boost canyon_flight strongly when prompt mentions both aircraft/jet AND canyon/cliff/valley
    if (
      tpl.id === "canyon_flight" &&
      /\b(?:jet|jets|fighter|plane|aircraft)\b/i.test(prompt) &&
      /\b(?:canyon|gorge|cliff|cliffs|valley|ravine|sandstone)\b/i.test(prompt)
    ) {
      qualityAdj += 10;
    }

    const total = bm25 + phraseBonus + synergy + qualityAdj;
    if ((bm25 > 0 || (tpl.id === "humanoid_base" && wantsPerson)) && total > 0) {
      results.push({
        template: tpl,
        score: +total.toFixed(3),
        matchedTerms,
        phraseHits,
      });
    }
  }

  results.sort(
    (a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id),
  );
  return limit > 0 ? results.slice(0, limit) : results;
}

/**
 * Infer enum/boolean parameter overrides directly from natural-language prompt cues.
 */
function inferParamOverrides(
  tpl: TemplateEntry,
  prompt: string,
): Record<string, string | boolean | number> {
  const out: Record<string, string | boolean | number> = {};
  const lower = prompt.toLowerCase();

  for (const [key, spec] of Object.entries(tpl.params)) {
    if (spec.type === "enum") {
      // Exact option word match in prompt
      for (const opt of spec.options) {
        const normOpt = opt.toLowerCase().replace(/_/g, " ");
        if (normOpt.length >= 3 && containsPhrase(normalize(prompt), normOpt)) {
          out[key] = opt;
          break;
        }
      }
    }
  }

  // Domain-specific high-value mappings
  if (tpl.id === "bed") {
    if (/\btufted\b|\bbutton\b/.test(lower)) out.headboardStyle = "button";
    else if (/\bchannel\b/.test(lower)) out.headboardStyle = "channel";
    else if (/\bwingback\b/.test(lower)) out.headboardStyle = "wingback";
    else if (/\bslatted\b/.test(lower)) out.headboardStyle = "slatted";
    else if (/\bupholstered\b/.test(lower) && !out.headboardStyle)
      out.headboardStyle = "channel";
    if (/\bking\b/.test(lower)) out.size = "king";
    else if (/\bqueen\b/.test(lower)) out.size = "queen";
    else if (/\btwin\b/.test(lower)) out.size = "twin";
    if (/\bduvet\b|\bblanket\b|\bthrow\b/.test(lower)) out.hasDuvet = true;
    if (/\bdrawer/.test(lower)) out.hasUnderDrawers = true;
  } else if (tpl.id === "humanoid_base") {
    if (/\b(?:woman|female|girl|lady)\b/.test(lower)) out.body_type = "female";
    else if (/\b(?:child|kid|boy)\b/.test(lower)) out.body_type = "child";
    else if (/\b(?:man|male|guy|gentleman)\b/.test(lower)) out.body_type = "male";
    out.show_hair = true;
  } else if (tpl.id === "quadruped_horse") {
    if (/\barabian\b/.test(lower)) out.breed_type = "arabian";
    else if (/\bdraft\b|\bclydesdale\b|\bfriesian\b/.test(lower))
      out.breed_type = "draft";
    else if (/\bpony\b/.test(lower)) out.breed_type = "pony";
    if (/\bno saddle\b|\bunsaddled\b|\bwild\b|\bbareback\b/.test(lower))
      out.include_saddle = false;
  } else if (tpl.id === "bird") {
    if (/\bowl\b/.test(lower)) out.species_style = "owl";
    else if (/\bcrow\b|\braven\b/.test(lower)) out.species_style = "crow";
    else if (/\bparrot\b/.test(lower)) out.species_style = "parrot";
    else if (/\beagle\b|\bhawk\b|\bfalcon\b/.test(lower))
      out.species_style = "eagle";
  }

  return out;
}

const SKIP_PARAM_KEYS = new Set([
  "x", "y", "z", "yaw", "seed", "density", "rounding", "smoothness",
]);

/**
 * Build a deterministic, immediately evaluable Sculta-Pipe scaffold script
 * with leading @param scalar controls and the matched template directive.
 */
export function buildTemplateScaffold(
  tpl: TemplateEntry,
  prompt: string,
): string {
  const overrides = inferParamOverrides(tpl, prompt);
  const paramLines: string[] = [];
  const callArgs: string[] = [];

  // Expose up to 4 primary numeric controls as leading @param declarations
  const numericEntries = Object.entries(tpl.params).filter(
    ([k, s]) =>
      (s.type === "number" || s.type === "integer") && !SKIP_PARAM_KEYS.has(k),
  );
  const exposed = (
    numericEntries.length > 0
      ? numericEntries
      : Object.entries(tpl.params).filter(
          ([, s]) => s.type === "number" || s.type === "integer",
        )
  ).slice(0, 4);

  for (const [key, spec] of exposed) {
    const s = spec as Extract<ParamSpec, { type: "number" | "integer" }>;
    const val = typeof overrides[key] === "number" ? overrides[key] : s.default;
    const step =
      s.step ?? (s.type === "integer" ? 1 : +((s.max - s.min) / 40).toPrecision(2));
    const unitLabel = s.type === "integer" ? "count" : tpl.unit;
    const label = (s.label ?? key.replace(/_/g, " ")).replace(/"/g, "'");
    paramLines.push(
      `${key} = ${val}  # @param ${key} ${unitLabel} ${s.min}..${s.max} "${label}" step=${step} group="Dimensions"`,
    );
    callArgs.push(`${key}=${key}`);
  }

  // Add inferred enum/boolean overrides to the directive call
  for (const [key, val] of Object.entries(overrides)) {
    if (exposed.some(([k]) => k === key)) continue;
    if (typeof val === "string") callArgs.push(`${key}="${val}"`);
    else if (typeof val === "boolean") callArgs.push(`${key}=${val}`);
  }

  return [
    ...paramLines,
    `units("${tpl.unit}")`,
    `# part ${tpl.id}`,
    `${tpl.id}(${callArgs.join(", ")})`,
  ].join("\n");
}

const ROUTE_THRESHOLD = 7.5;

/**
 * Deterministically route a prompt against the 84-template catalog + vehicle().
 */
export function routePrompt(
  prompt: string,
  kind: RouteKind = "model",
): PromptRoute {
  if (kind === "model" && isAutomotivePrompt(prompt)) {
    return {
      mode: "automotive",
      automotive: true,
      primary: null,
      matches: [],
      scaffold: null,
    };
  }

  const matches = rankTemplatesBM25(prompt, { kind, limit: 4 });
  const top = matches[0] ?? null;

  if (top && top.score >= ROUTE_THRESHOLD) {
    return {
      mode: "template",
      automotive: false,
      primary: top,
      matches: matches.filter((m) => m.score >= ROUTE_THRESHOLD * 0.65),
      scaffold: buildTemplateScaffold(top.template, prompt),
    };
  }

  return {
    mode: "freeform",
    automotive: false,
    primary: null,
    matches: matches.filter((m) => m.score >= 4.5),
    scaffold: null,
  };
}
