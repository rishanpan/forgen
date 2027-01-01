import { figureBases, sceneryBases } from "./sculpts";
import { natureVariants } from "./natureVariants";
import { propsVariants } from "./propsVariants";
import { charactersVariants } from "./charactersVariants";
import { aircraftBoatsVariants } from "./aircraft_boatsVariants";
/**
 * Central registry for all Forgen parametric realism templates.
 *
 * Aggregates every category module, validates unique template IDs at load
 * time, exposes compact AI documentation (`templateDocs`), provides JSON
 * Schema definitions for tool-calling, and includes keyword-based prompt
 * selection (`pickTemplate` / `rankTemplates`).
 */
import type {
  Detail,
  JsonSchemaObject,
  ParamSpec,
  TemplateCategory,
  TemplateEntry,
  TemplateUnit,
} from "./types";
import { TEMPLATE_CATEGORIES } from "./types";
import { architectureTemplates } from "./architecture";
import { furnitureTemplates } from "./furniture";
import { mechanicalTemplates } from "./mechanical";
import { natureTemplates } from "./nature";
import { propsTemplates } from "./props";
import { charactersTemplates } from "./characters";
import { aircraftBoatsTemplates } from "./aircraft_boats";
import { hdAssetsTemplates } from "./hd_assets";
export * from "./types";
export * from "./materials";
export * from "./polish";
export {
  architectureTemplates,
  furnitureTemplates,
  mechanicalTemplates,
  natureTemplates,
  propsTemplates,
  charactersTemplates,
  aircraftBoatsTemplates,
  hdAssetsTemplates,
};

/**
 * Category modules currently present in the registry. To add a category later,
 * import its template list above and add one entry here, in canonical order.
 */
const CATEGORY_MODULES: readonly (readonly [
  TemplateCategory,
  readonly TemplateEntry[],
])[] = [
  ["architecture", architectureTemplates],
  ["furniture", furnitureTemplates],
  ["mechanical", mechanicalTemplates],
  ["nature", [...natureTemplates, ...natureVariants, ...sceneryBases, ...hdAssetsTemplates.filter((t) => t.category === "nature")]],
  ["props", [...propsTemplates, ...propsVariants]],
  [
    "characters",
    [
      ...charactersTemplates,
      ...charactersVariants,
      ...figureBases,
      ...hdAssetsTemplates.filter((t) => t.category === "characters"),
    ],
  ],
  [
    "aircraft_boats",
    [
      ...aircraftBoatsTemplates,
      ...aircraftBoatsVariants,
      ...hdAssetsTemplates.filter((t) => t.category === "aircraft_boats"),
    ],
  ],
];

/** Flat immutable list of every registered template in canonical order. */
export const templates: readonly TemplateEntry[] = Object.freeze(
  CATEGORY_MODULES.flatMap(([, entries]) => [...entries]),
);

/** Grouped view of templates keyed by category (empty for categories not yet added). */
export const templatesByCategory: Readonly<
  Record<TemplateCategory, readonly TemplateEntry[]>
> = Object.freeze(
  Object.fromEntries(
    TEMPLATE_CATEGORIES.map((category) => [
      category,
      CATEGORY_MODULES.find(([c]) => c === category)?.[1] ?? [],
    ]),
  ) as Record<TemplateCategory, readonly TemplateEntry[]>,
);

/** Categories that currently have at least one registered template. */
export const registeredCategories: readonly TemplateCategory[] = Object.freeze(
  CATEGORY_MODULES.filter(([, entries]) => entries.length > 0).map(([c]) => c),
);

/** Build and verify unique template ID lookup map. */
function buildTemplateMap(
  entries: readonly TemplateEntry[],
): ReadonlyMap<string, TemplateEntry> {
  const map = new Map<string, TemplateEntry>();
  for (const entry of entries) {
    if (map.has(entry.id)) {
      throw new Error(`Duplicate template id registered: "${entry.id}"`);
    }
    map.set(entry.id, entry);
  }
  return map;
}

export const templateMap: ReadonlyMap<string, TemplateEntry> =
  buildTemplateMap(templates);

/** Fetch a single template definition by its exact id. */
export function getTemplate(id: string): TemplateEntry | undefined {
  return templateMap.get(id);
}

/** List all templates, optionally filtered to one category. */
export function listTemplates(
  category?: TemplateCategory,
): readonly TemplateEntry[] {
  if (!category) return templates;
  return templatesByCategory[category] ?? [];
}

/** Generate a Sculta script from a registered template id with clamped params. */
export function generateTemplate(
  id: string,
  params?: Readonly<Record<string, unknown>>,
  detail: Detail = "standard",
): string {
  const entry = templateMap.get(id);
  if (!entry) {
    throw new Error(`Unknown template id: "${id}"`);
  }
  return entry.generate(params, detail);
}

/** Export structured JSON Schema descriptors suitable for AI tool definitions. */
export function getTemplateSchemas(): readonly {
  readonly id: string;
  readonly category: TemplateCategory;
  readonly title: string;
  readonly description: string;
  readonly unit: TemplateUnit;
  readonly parameters: JsonSchemaObject;
}[] {
  return templates.map((t) => ({
    id: t.id,
    category: t.category,
    title: t.title,
    description: t.description,
    unit: t.unit,
    parameters: t.schema,
  }));
}

/** Render one parameter descriptor concisely for `templateDocs`. */
function summarizeParam(name: string, spec: ParamSpec): string {
  switch (spec.type) {
    case "number": {
      const u = spec.unit ? spec.unit : "";
      return `${name}(${spec.min}..${spec.max}${u}=${spec.default})`;
    }
    case "integer": {
      const u = spec.unit ? spec.unit : "";
      return `${name}(int ${spec.min}..${spec.max}${u}=${spec.default})`;
    }
    case "boolean":
      return `${name}(bool=${spec.default})`;
    case "enum":
      return `${name}(${spec.options.join("|")}=${spec.default})`;
    case "string":
      return `${name}(str="${spec.default}")`;
  }
}

/** Compact multi-line catalog documentation suitable for injection into AI prompts. */
export const templateDocs: string = registeredCategories
  .map((category) => {
    const entries = templatesByCategory[category];
    const lines = entries.map((t) => {
      const paramText = Object.entries(t.params)
        .map(([k, spec]) => summarizeParam(k, spec))
        .join(", ");
      return `- ${t.id} [${t.unit}]: ${t.description} | params: ${paramText}`;
    });
    return `## ${category}\n${lines.join("\n")}`;
  })
  .join("\n\n");

// ---------------------------------------------------------------------------
// Keyword-based prompt matching (`pickTemplate` / `rankTemplates`)
// ---------------------------------------------------------------------------

/** Lightweight English suffix stemmer for prompt/keyword matching. */
function stemWord(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (word.endsWith("ves") && word.length > 4) return word.slice(0, -3) + "f";
  if (
    word.endsWith("sses") ||
    word.endsWith("shes") ||
    word.endsWith("ches") ||
    word.endsWith("xes") ||
    word.endsWith("zes")
  ) {
    return word.slice(0, -2);
  }
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) {
    return word.slice(0, -1);
  }
  return word;
}

function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?:\\s|$)`);
  return re.test(haystack);
}

export interface RankedTemplate {
  readonly template: TemplateEntry;
  readonly score: number;
}

/**
 * Score and rank all templates against a natural-language prompt.
 * Prefers exact multi-word phrase hits, template IDs, and titles over loose
 * description overlaps.
 */
export function rankTemplates(
  prompt: string,
  limit = 5,
): readonly RankedTemplate[] {
  const normPrompt = normalizePhrase(prompt);
  if (normPrompt.length === 0) return [];

  const words = normPrompt.split(" ").filter((w) => w.length > 0);
  const wordSet = new Set(words);
  const stemmedSet = new Set(words.map(stemWord));

  const scored: RankedTemplate[] = [];
  for (const tpl of templates) {
    let score = 0;
    const normId = normalizePhrase(tpl.id);
    const normTitle = normalizePhrase(tpl.title);
    const normDesc = normalizePhrase(tpl.description);

    if (containsWholePhrase(normPrompt, normId)) score += 12;
    if (normTitle !== normId && containsWholePhrase(normPrompt, normTitle)) {
      score += 10;
    }

    for (const rawKw of tpl.keywords) {
      const kw = normalizePhrase(rawKw);
      if (kw.length === 0) continue;
      if (kw.includes(" ")) {
        if (containsWholePhrase(normPrompt, kw)) {
          score += 8 + Math.min(3, kw.split(" ").length - 1);
        }
      } else {
        if (wordSet.has(kw)) {
          score += 5 + Math.min(2, kw.length >= 7 ? 1 : 0);
        } else if (stemmedSet.has(stemWord(kw))) {
          score += 4;
        }
      }
    }

    // Gentle description / category tie-breaker for descriptive prompts.
    for (const w of words) {
      if (w.length < 4) continue;
      if (containsWholePhrase(normDesc, w)) score += 1;
    }
    if (containsWholePhrase(normPrompt, normalizePhrase(tpl.category))) {
      score += 1;
    }

    if (score > 0) {
      scored.push({ template: tpl, score });
    }
  }

  scored.sort(
    (a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id),
  );
  return limit > 0 ? scored.slice(0, limit) : scored;
}

/**
 * Pick the single best-matching template for a natural-language prompt.
 * Returns `null` when the prompt is empty or below the minimum confidence threshold.
 */
export function pickTemplate(prompt: string): TemplateEntry | null {
  const top = rankTemplates(prompt, 1)[0];
  if (!top || top.score < 4) return null;
  return top.template;
}
