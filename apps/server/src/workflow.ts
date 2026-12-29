import { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { LibSQLStore } from "@mastra/libsql";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { macroDocs } from "../../../packages/engine/src/index";
import {
  detectCategory,
  type Library,
} from "../../../packages/library/src/index";
import {
  script as scriptSchema,
  type Version,
  type Stage,
  type Metadata,
} from "../../../packages/shared/src/index";
import { Problem, type Config } from "./config";
import type { Models, Model, Context } from "./models";
import {
  grammar,
  patchRule,
  patchSchema,
  reviewRule,
  parseReview,
  numbered,
  repairFeedback,
  Revisions,
} from "./modeling";
import type { Meter } from "./limits";

const usage = z.object({
  prompt_tokens: z.number().int().nonnegative().default(0),
  completion_tokens: z.number().int().nonnegative().default(0),
  cost: z.number().nonnegative().optional(),
});
const response = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z
          .object({ content: z.string().max(180000).nullish() })
          .nullish(),
      }),
    )
    .min(1),
});
const task = z.object({ key: z.uuid() });
type Work = Context & {
  prompt: string;
  image?: string;
  previous?: Version;
  camera?: Metadata["camera"];
  signal: AbortSignal;
  progress: (stage: Stage, iteration?: number) => void;
};
type State = { work: Work; system?: string; model?: Model; error?: unknown };
export class Studio {
  private states = new Map<string, State>();
  private storage: LibSQLStore;
  private mastra: Mastra;
  constructor(
    private models: Models,
    private library: Library,
    private meter: Meter,
    private c: Config,
    private readonly spec: string,
  ) {
    this.storage = new LibSQLStore({
      id: "forgen",
      url: pathToFileURL(join(c.DATA_DIR, "workflow.db")).href,
    });
    const step = (name: string, fn: (state: State) => Promise<void>) =>
      createStep({
        id: name,
        inputSchema: task,
        outputSchema: task,
        execute: async ({ inputData }) => {
          const state = this.states.get(inputData.key);
          if (!state) throw Error("Expired work item");
          if (!state.error)
            try {
              await fn(state);
            } catch (e) {
              state.error = e;
            }
          return inputData;
        },
      });
    const studio = createWorkflow({
      id: "studio",
      inputSchema: task,
      outputSchema: task,
    })
      .then(
        step("references", async (state) => {
          const { prompt, progress } = state.work;
          progress("planning");
          const category = detectCategory(prompt);
          progress("retrieving references");
          const examples = this.library
            .retrieve(prompt, undefined, 5)
            .slice(0, 3)
            .map((e) => ({
              request: e.prompt,
              script: e.script,
              notes: e.notes,
            }));

          state.system = [
            grammar,
            macroDocs,
            this.spec,
            "Category " + (category ?? "general"),
            JSON.stringify(examples),
          ].join("\n");
        }),
      )
      .then(
        step("model-and-review", async (state) => {
          state.model = await this.refine(state.work, state.system!);
        }),
      )
      .commit();
    this.mastra = new Mastra({
      workflows: { studio },
      storage: this.storage,
      logger: false,
    });
  }
  async close() {
    await this.storage.close();
  }
  async run(work: Work) {
    const key = randomUUID(),
      state: State = { work };
    this.states.set(key, state);
    try {
      const run = await this.mastra
        .getWorkflow("studio")
        .createRun({ resourceId: work.owner });
      const result = await run.start({ inputData: { key } });
      if (state.error) throw state.error;
      if (result.status !== "success" || !state.model)
        throw new Problem(502, "Modeling workflow failed");
      return state.model;
    } finally {
      this.states.delete(key);
    }
  }
  private async call(
    work: Work,
    system: string,
    text: string,
    preview?: Uint8Array,
  ) {
    const images = [
      work.image,
      preview
        ? "data:image/png;base64," + Buffer.from(preview).toString("base64")
        : undefined,
    ].filter(Boolean);
    const content = [
      { type: "text", text },
      ...images.map((url) => ({ type: "image_url", image_url: { url } })),
    ];
    const budget =
      preview || work.previous || text.includes("Source:\n") ? 512 : 1024;
    for (const attempt of [0, 1]) {
      const max = attempt === 0 ? 16384 : 24576;
      if (Buffer.byteLength(system) + Buffer.byteLength(text) > 524288)
        throw new Problem(413, "Model context exceeds limit");
      const body = JSON.stringify({
        model: this.c.LLM_MODEL,
        max_tokens: max,
        reasoning:
          attempt === 0
            ? { max_tokens: budget, exclude: true }
            : { enabled: false },
        usage: { include: true },
        temperature: 0.22,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content },
        ],
      });
      work.signal.throwIfAborted();
      const key = this.meter.reserve(
        work.owner,
        Buffer.byteLength(system) +
          Buffer.byteLength(text) +
          images.length * 16384 +
          512,
        max,
      );
      let res: Response;
      try {
        res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: "Bearer " + this.c.OPENROUTER_API_KEY,
            "Content-Type": "application/json",
          },
          body,
          signal: AbortSignal.any([work.signal, AbortSignal.timeout(180000)]),
        });
      } catch {
        throw new Problem(502, "Model request interrupted");
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        if (res.status >= 400 && res.status < 500)
          this.meter.settle(work.owner, key, 0, 0, 0);
        throw new Problem(502, "Model provider declined the request");
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Problem(502, "Model provider sent no data");
      const chunks: Uint8Array[] = [];
      let count = 0;
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw new Problem(502, "Model response interrupted");
        });
        if (done) break;
        count += value.byteLength;
        if (count > 1048576) {
          await reader.cancel();
          throw new Problem(502, "Model response exceeds limit");
        }
        chunks.push(value);
      }
      let json: { usage?: unknown };
      try {
        json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw new Problem(502, "Invalid model response");
      }
      // Each attempt is separately billable, including a reasoning-only answer.
      const bill = usage.safeParse(json?.usage);
      if (bill.success) {
        this.meter.settle(
          work.owner,
          key,
          bill.data.prompt_tokens,
          bill.data.completion_tokens,
          bill.data.cost,
        );
      }
      const data = response.safeParse(json);
      if (!data.success) throw new Problem(502, "Invalid model response");
      const choice = data.data.choices[0];
      if (
        choice.finish_reason === "content_filter" ||
        choice.finish_reason === "error"
      )
        throw new Problem(502, "Model provider declined the request");
      const answer = choice.message?.content?.trim();
      if (!answer || choice.finish_reason === "length") {
        if (!attempt) continue;
        throw new Problem(
          502,
          "The model returned no complete answer after a retry. Try a simpler request.",
        );
      }
      return JSON.parse(
        answer.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"),
      ) as unknown;
    }
    throw new Problem(502, "Model response unavailable");
  }
  private async refine(work: Work, system: string) {
    let code = work.previous?.script ?? "",
      feedback = "",
      needBuild = true;
    let best: Model | undefined;
    let stalled = false;
    const revisions = new Revisions();
    for (let i = 1; i <= 5; i++) {
      work.signal.throwIfAborted();
      try {
        if (needBuild) {
          work.progress(i === 1 ? "building" : "refining", i);
          const instruction = code
            ? patchRule + "\nSource:\n" + numbered(code)
            : 'Return {"script":"complete Sculta-Pipe source"} with a leading parameter block.';
          const raw = await this.call(
            work,
            system,
            [work.prompt, instruction, feedback].join("\n"),
          );
          if (code) {
            const next = revisions.apply(code, patchSchema.parse(raw).edits);
            if (!next) {
              if (best) break;
              if (work.previous?.script === code)
                throw new Problem(409, "No changes were proposed.");
              stalled = true;
              break;
            }
            code = next;
          } else code = z.object({ script: scriptSchema }).parse(raw).script;
        }
        work.signal.throwIfAborted();
        work.progress("checking", i);
        const model = await this.models.evaluate(
          work,
          {
            script: code,
            units: work.previous?.metadata.units,
            camera: work.camera ?? work.previous?.metadata.camera,
          },
          true,
        );
        const { reviewImage, ...candidate } = model;
        // Only strictly checked solids reach this point. Prefer editable models,
        // then fewer lint findings, breaking ties in favor of the latest revision.
        const score = (m: Model) =>
          (m.metadata.parameters.length ? 0 : 100) + m.findings.length;
        if (
          code !== work.previous?.script &&
          (!best || score(candidate) <= score(best))
        )
          best = candidate;
        if (!model.metadata.parameters.length && !work.previous)
          throw new Problem(422, "Add a leading scalar parameter block");
        work.progress("reviewing preview", i);
        const review = parseReview(
          await this.call(
            work,
            system,
            [
              work.prompt,
              reviewRule,
              "Lint: " + JSON.stringify(model.findings),
              numbered(code),
            ].join("\n"),
            reviewImage,
          ),
        );
        work.signal.throwIfAborted();
        if (review.approved) return candidate;
        if (i === 5) break;
        const next = revisions.apply(code, review.edits);
        if (!next) break;
        work.progress("refining", i);
        code = next;
        needBuild = false;
      } catch (e) {
        work.signal.throwIfAborted();
        if (e instanceof Problem && e.status !== 422) {
          if (
            best &&
            (e.status === 429 || e.status === 502 || e.status === 413)
          )
            break;
          throw e;
        }
        if (
          e instanceof Error &&
          /^(Geometry session busy|Geometry pool busy)$/.test(e.message)
        ) {
          if (best) break;
          throw new Problem(429, "Geometry busy. Try again.");
        }
        if (best && (e instanceof z.ZodError || e instanceof SyntaxError))
          break;
        feedback = repairFeedback(e, code, this.library);
        needBuild = true;
      }
    }
    work.signal.throwIfAborted();
    if (best) return best;
    throw new Problem(
      422,
      stalled
        ? "The model repeated an unsuccessful repair. Try simpler geometry or clearer dimensions."
        : "No watertight solid after five checks. Try simpler geometry or clearer dimensions.",
    );
  }
}
