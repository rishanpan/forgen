import { z } from "zod";
export const unit = z.enum(["m", "mm", "cm", "um", "in", "ft"]);
export const format = z.enum([
  "glb",
  "gltf",
  "stl",
  "obj",
  "3mf",
  "step",
  "ply",
  "usdz",
  "svg",
  "png",
]);
export const view = z.enum(["quad", "front", "right", "top", "iso"]);
export const category = z.enum([
  "mechanical",
  "enclosure",
  "gear-mechanism",
  "prop",
  "product",
  "furniture",
  "interior",
  "architecture",
  "landscape",
  "vehicle",
  "assembly",
]);
export const partName = z.string().regex(/^[A-Za-z_]\w{0,127}$/);
export const vector = z.tuple([z.number(), z.number(), z.number()]);
export type Vec = z.infer<typeof vector>;
export const parameter = z.object({
  name: partName,
  value: z.number(),
  unit: z.string(),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  label: z.string(),
  group: z.string(),
});
export type Parameter = z.infer<typeof parameter>;
export const stats = z.object({
  faces: z.number().int().positive(),
  tris: z.number().int().positive(),
  watertight: z.boolean(),
  size: vector,
  parts: z.number().int().positive(),
});
export const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(90);
export const script = z
  .string()
  .min(1)
  .max(131072)
  .refine(
    (x) => new TextEncoder().encode(x).length <= 131072 && !!x.trim(),
    "Script must fit in 128 KiB",
  );
export const title = z.string().trim().min(1).max(120);
export const prompt = z.string().trim().min(1).max(6000);
export const source = z.strictObject({
  id: slug,
  title,
  prompt,
  category,
  tags: z.array(z.string().trim().min(1).max(48)).min(1).max(24),
  notes: z.string().trim().min(1).max(2000),
  script,
});
export const entry = source.extend({
  parameters: z.array(parameter),
  preview: z.string(),
  stats,
  units: unit,
});
export type Entry = z.infer<typeof entry>;
export const id = z.uuid();
export const email = z.email().max(254).toLowerCase();
export const password = z.string().min(12).max(128);
export const credentials = z.strictObject({ email, password });
export const token = z.string().regex(/^[\w-]{43}$/);
export const projectInput = z.strictObject({ name: title });
export const camera = z.strictObject({
  position: vector,
  target: vector,
  zoom: z.number().positive().max(10000),
});
export const base = z.object({
  parentId: id.nullable().optional(),
  label: title.optional(),
  camera: camera.optional(),
});
export const manual = base.extend({ script, units: unit.optional() }).strict();
export const image = z
  .string()
  .max(2796250)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/);
export const generate = base
  .extend({ prompt, image: image.optional(), runId: id.optional() })
  .strict();
export const edit = base
  .extend({
    instruction: prompt,
    runId: id.optional(),
    part: partName.optional(),
    parameters: z.record(partName, z.number()).optional(),
  })
  .strict();
export const exportInput = z
  .strictObject({
    format,
    part: partName.optional(),
    scene: z.boolean().optional(),
    units: unit.optional(),
    versionId: id.optional(),
    view: view.default("iso"),
    size: z.number().int().min(64).max(2048).default(1024),
    transparent: z.boolean().default(false),
  })
  .refine(
    (x) => !(x.part && x.scene) && !(x.scene === false && !x.part),
    "Choose a named part or scene",
  );
export const progress = z.enum([
  "planning",
  "retrieving references",
  "building",
  "checking",
  "reviewing preview",
  "refining",
  "done",
  "failed",
]);
export type Stage = z.infer<typeof progress>;
export type Project = {
  id: string;
  name: string;
  head: string | null;
  createdAt: number;
};
export type Metadata = {
  units: z.infer<typeof unit>;
  parameters: Parameter[];
  camera: z.infer<typeof camera> | null;
};
export type Version = {
  id: string;
  projectId: string;
  parentId: string | null;
  origin: "generate" | "ai-edit" | "manual" | "restore";
  label: string;
  createdAt: number;
  script: string;
  metadata: Metadata;
  stats: z.infer<typeof stats>;
  glb: string;
  preview: string;
};
export type Proposal = Pick<
  Version,
  "id" | "script" | "stats" | "metadata" | "preview" | "parentId"
> & { diff: string };
export type Job = {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  download: string | null;
  error?: string;
};
export type ProgressEvent = {
  step: Stage;
  iteration?: number;
  version?: Version;
  proposal?: Proposal;
  error?: string;
};
export type Usage = {
  billed: number;
  estimated: number;
  unpriced: number;
  daily: number;
  monthly: number;
  dailyRemaining: number;
  monthlyRemaining: number;
  promptTokens: number;
  completionTokens: number;
};

export type SessionInfo = { id: string; email: string; csrf: string };
export const passwordChange = z.strictObject({ current: password, password });
export type ProjectCard = Project & {
  preview: string | null;
  reference: string | null;
  updatedAt: number;
  stats: z.infer<typeof stats> | null;
};
export type HistoryItem = Omit<Version, "script" | "metadata" | "stats">;
export type CatalogItem = Omit<Entry, "script" | "notes" | "parameters">;
