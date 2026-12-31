/**
 * Core types, zod-free parameter descriptors, range clamping, JSON Schema
 * derivation, and factory utilities for Forgen parametric Sculta templates.
 *
 * All templates adhere strictly to TypeScript strict mode (no `any`) and keep
 * their generated output deterministic and bounded for CPU-only execution.
 */
import type { Detail } from "../../../shared/src/detail";

export type { Detail };

/** Canonical detail ordering from lowest to highest geometric fidelity. */
export const DETAIL_ORDER: readonly Detail[] = [
  "draft",
  "standard",
  "high",
  "ultra",
  "extreme",
] as const;

/** All template categories matching the modular files under templates/. */
export const TEMPLATE_CATEGORIES = [
  "architecture",
  "furniture",
  "mechanical",
  "nature",
  "props",
  "characters",
  "aircraft_boats",
] as const;

export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

/** Sculta model unit declarations supported by sculta-3d 0.6.0. */
export type TemplateUnit = "m" | "cm" | "mm" | "um" | "in" | "ft";

/** Soft triangle ceiling at Ultra detail (CPU-only WASM safety margin). */
export const MAX_ULTRA_TRIS = 400_000;

/** Safe script byte ceiling kept slightly under engine maxScriptBytes (524288). */
export const MAX_SCRIPT_BYTES = 512_000;

/** Floating-point continuous parameter descriptor. */
export interface NumberParamSpec {
  readonly type: "number";
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit?: string;
  readonly label?: string;
  readonly description: string;
}

/** Integer parameter descriptor (rounded before range clamping). */
export interface IntegerParamSpec {
  readonly type: "integer";
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit?: string;
  readonly label?: string;
  readonly description: string;
}

/** Boolean toggle parameter descriptor. */
export interface BooleanParamSpec {
  readonly type: "boolean";
  readonly default: boolean;
  readonly label?: string;
  readonly description: string;
}

/** Enumerated string choice descriptor. */
export interface EnumParamSpec<T extends string = string> {
  readonly type: "enum";
  readonly default: T;
  readonly options: readonly [T, ...T[]];
  readonly label?: string;
  readonly description: string;
}

/** Sanitized short string descriptor (e.g. labels, hex colors, presets). */
export interface StringParamSpec {
  readonly type: "string";
  readonly default: string;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
  readonly label?: string;
  readonly description: string;
}

export type ParamSpec =
  | NumberParamSpec
  | IntegerParamSpec
  | BooleanParamSpec
  | EnumParamSpec<string>
  | StringParamSpec;

/** Map of parameter name to zod-free parameter descriptor. */
export type ParamSchemaMap = Readonly<Record<string, ParamSpec>>;

/** Infer the runtime TypeScript value type of a single ParamSpec. */
export type InferParamValue<P extends ParamSpec> = P extends NumberParamSpec
  ? number
  : P extends IntegerParamSpec
    ? number
    : P extends BooleanParamSpec
      ? boolean
      : P extends EnumParamSpec<infer T>
        ? T
        : P extends StringParamSpec
          ? string
          : never;

/** Infer the strongly-typed parameter object of a ParamSchemaMap. */
export type InferParams<S extends ParamSchemaMap> = {
  [K in keyof S]: InferParamValue<S[K]>;
};

/** JSON Schema property representation for AI tool-calling / prompting. */
export interface JsonSchemaProperty {
  readonly type: "number" | "integer" | "boolean" | "string";
  readonly description: string;
  readonly default: number | boolean | string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly multipleOf?: number;
  readonly enum?: readonly string[];
  readonly maxLength?: number;
  readonly pattern?: string;
}

/** JSON Schema object describing a template's parameter dictionary. */
export interface JsonSchemaObject {
  readonly type: "object";
  readonly title?: string;
  readonly description?: string;
  readonly properties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

/**
 * Type-erased public template interface stored in the registry array.
 * Every TemplateDefinition<S> is strictly assignable to TemplateEntry.
 */
export interface TemplateEntry {
  readonly id: string;
  readonly category: TemplateCategory;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly unit: TemplateUnit;
  readonly params: ParamSchemaMap;
  readonly schema: JsonSchemaObject;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly clampParams: (
    raw?: Readonly<Record<string, unknown>>,
  ) => Record<string, unknown>;
  readonly estimateTris: (
    raw?: Readonly<Record<string, unknown>>,
    detail?: Detail,
  ) => number;
  readonly generate: (
    raw?: Readonly<Record<string, unknown>>,
    detail?: Detail,
  ) => string;
}

/**
 * Strongly-typed template definition returned by defineTemplate().
 * Preserves full inferred parameter typing for direct TypeScript consumers.
 */
export interface TemplateDefinition<
  S extends ParamSchemaMap,
> extends TemplateEntry {
  readonly params: S;
  readonly typedDefaults: Readonly<InferParams<S>>;
  readonly typedClamp: (
    raw?: Readonly<Record<string, unknown>>,
  ) => InferParams<S>;
  readonly typedEstimateTris: (
    params: InferParams<S>,
    detail?: Detail,
  ) => number;
  readonly typedGenerate: (params: InferParams<S>, detail?: Detail) => string;
}

/** Input configuration accepted by defineTemplate(). */
export interface TemplateConfig<S extends ParamSchemaMap> {
  readonly id: string;
  readonly category: TemplateCategory;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly unit: TemplateUnit;
  readonly params: S;
  readonly estimateTris: (params: InferParams<S>, detail: Detail) => number;
  readonly generate: (params: InferParams<S>, detail: Detail) => string;
}

/** Clamp a finite numeric value into the inclusive range [min, max]. */
export function clampNumber(value: number, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

/** Check whether a candidate string is a valid Sculta Detail level. */
function normalizeDetail(detail?: Detail): Detail {
  if (
    detail === "draft" ||
    detail === "standard" ||
    detail === "high" ||
    detail === "ultra" ||
    detail === "extreme"
  ) {
    return detail;
  }
  return "standard";
}

/** Attempt safe finite numeric parsing from unknown user or AI input. */
function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Strip characters that could break Sculta quoted string literals. */
function cleanStringInput(raw: string, maxLength: number): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const ch = raw[i]!;
    if (code < 0x20 || code === 0x7f || ch === '"' || ch === "\\") continue;
    out += ch;
  }
  const trimmed = out.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

/**
 * Coerce, sanitize, and range-clamp a single raw value against its ParamSpec.
 * Falls back cleanly to `spec.default` when the value is missing or invalid.
 */
export function clampParamValue(
  spec: ParamSpec,
  raw: unknown,
): number | boolean | string {
  switch (spec.type) {
    case "number": {
      const n = parseFiniteNumber(raw);
      if (n === null) return clampNumber(spec.default, spec.min, spec.max);
      return clampNumber(n, spec.min, spec.max);
    }
    case "integer": {
      const n = parseFiniteNumber(raw);
      if (n === null) {
        return clampNumber(Math.round(spec.default), spec.min, spec.max);
      }
      return clampNumber(Math.round(n), spec.min, spec.max);
    }
    case "boolean": {
      if (typeof raw === "boolean") return raw;
      if (typeof raw === "string") {
        const lower = raw.trim().toLowerCase();
        if (lower === "true" || lower === "1" || lower === "yes") return true;
        if (lower === "false" || lower === "0" || lower === "no") return false;
      }
      return spec.default;
    }
    case "enum": {
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (spec.options.includes(trimmed)) return trimmed;
        const lower = trimmed.toLowerCase();
        const ciMatch = spec.options.find((opt) => opt.toLowerCase() === lower);
        if (ciMatch !== undefined) return ciMatch;
      }
      return spec.default;
    }
    case "string": {
      if (typeof raw !== "string") return spec.default;
      const cleaned = cleanStringInput(raw, spec.maxLength ?? 64);
      if (cleaned.length === 0 && spec.default.length > 0) return spec.default;
      if (spec.pattern && !spec.pattern.test(cleaned)) return spec.default;
      return cleaned;
    }
  }
}

/**
 * Clamp and fill defaults for all parameters defined in a ParamSchemaMap.
 * Unknown keys on `raw` are intentionally ignored.
 */
export function clampParams<S extends ParamSchemaMap>(
  schema: S,
  raw?: Readonly<Record<string, unknown>>,
): InferParams<S> {
  const result: Record<string, number | boolean | string> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const input =
      raw && Object.prototype.hasOwnProperty.call(raw, key)
        ? raw[key]
        : undefined;
    result[key] = clampParamValue(spec, input);
  }
  return result as InferParams<S>;
}

/** Convert a zod-free ParamSchemaMap into a JSON Schema object for AI prompts. */
export function paramSchemaToJsonSchema<S extends ParamSchemaMap>(
  schema: S,
  title?: string,
  description?: string,
): JsonSchemaObject {
  const properties: Record<string, JsonSchemaProperty> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const desc =
      "unit" in spec && spec.unit
        ? `${spec.description} (${spec.unit})`
        : spec.description;
    switch (spec.type) {
      case "number": {
        properties[key] = {
          type: "number",
          description: desc,
          default: clampNumber(spec.default, spec.min, spec.max),
          minimum: spec.min,
          maximum: spec.max,
          ...(spec.step !== undefined ? { multipleOf: spec.step } : {}),
        };
        break;
      }
      case "integer": {
        properties[key] = {
          type: "integer",
          description: desc,
          default: clampNumber(Math.round(spec.default), spec.min, spec.max),
          minimum: spec.min,
          maximum: spec.max,
          ...(spec.step !== undefined ? { multipleOf: spec.step } : {}),
        };
        break;
      }
      case "boolean": {
        properties[key] = {
          type: "boolean",
          description: desc,
          default: spec.default,
        };
        break;
      }
      case "enum": {
        properties[key] = {
          type: "string",
          description: desc,
          default: spec.default,
          enum: [...spec.options],
        };
        break;
      }
      case "string": {
        properties[key] = {
          type: "string",
          description: desc,
          default: spec.default,
          ...(spec.maxLength !== undefined
            ? { maxLength: spec.maxLength }
            : {}),
          ...(spec.pattern ? { pattern: spec.pattern.source } : {}),
        };
        break;
      }
    }
  }
  return {
    type: "object",
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    properties,
    required: [],
    additionalProperties: false,
  };
}

/**
 * Construct a complete, self-clamping TemplateDefinition from a declarative
 * specification. Automatically computes defaults and the JSON Schema object.
 */
export function defineTemplate<const S extends ParamSchemaMap>(
  config: TemplateConfig<S>,
): TemplateDefinition<S> {
  const typedDefaults = Object.freeze(clampParams(config.params, undefined));
  const defaults = typedDefaults as Readonly<Record<string, unknown>>;
  const schema = paramSchemaToJsonSchema(
    config.params,
    config.title,
    config.description,
  );

  const typedClamp = (
    raw?: Readonly<Record<string, unknown>>,
  ): InferParams<S> => clampParams(config.params, raw);

  const clampAny = (
    raw?: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> => ({ ...typedClamp(raw) });

  const typedEstimateTris = (
    params: InferParams<S>,
    detail?: Detail,
  ): number => {
    const level = normalizeDetail(detail);
    const clamped = typedClamp(params as Readonly<Record<string, unknown>>);
    return Math.max(0, Math.round(config.estimateTris(clamped, level)));
  };

  const estimateTris = (
    raw?: Readonly<Record<string, unknown>>,
    detail?: Detail,
  ): number => {
    const level = normalizeDetail(detail);
    return Math.max(0, Math.round(config.estimateTris(typedClamp(raw), level)));
  };

  const typedGenerate = (params: InferParams<S>, detail?: Detail): string => {
    const level = normalizeDetail(detail);
    const clamped = typedClamp(params as Readonly<Record<string, unknown>>);
    return config.generate(clamped, level);
  };

  const generate = (
    raw?: Readonly<Record<string, unknown>>,
    detail?: Detail,
  ): string => {
    const level = normalizeDetail(detail);
    return config.generate(typedClamp(raw), level);
  };

  return {
    id: config.id,
    category: config.category,
    title: config.title,
    description: config.description,
    keywords: config.keywords,
    unit: config.unit,
    params: config.params,
    schema,
    defaults,
    typedDefaults,
    clampParams: clampAny,
    typedClamp,
    estimateTris,
    typedEstimateTris,
    generate,
    typedGenerate,
  };
}
