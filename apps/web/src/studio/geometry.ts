import {
  createSession,
  evalScript,
  tx,
  lint,
  exportScene,
  mapNodes,
  summarize,
  type Session,
} from "@forgen/engine";
import type { Metadata } from "@forgen/shared";
import workerUrl from "./sculta.worker.ts?worker&url";
import { request } from "@/lib/api";
export class Geometry {
  private current?: Promise<Session>;
  private tail = Promise.resolve();
  private generation = 0;
  close() {
    this.generation++;
    void this.current?.then(
      (s) => s.close(),
      () => undefined,
    );
    this.current = undefined;
  }
  cancel() {
    this.generation++;
  }
  evaluate(code: string, units: Metadata["units"], savedGlb?: string) {
    const id = ++this.generation;
    const check = () => {
      if (id !== this.generation)
        throw new DOMException("Superseded", "AbortError");
    };
    const result = this.tail.then(async () => {
      check();
      const s = await (this.current ??= createSession({
        workerUrl: new URL(workerUrl, location.href),
      }).catch((e) => {
        this.current = undefined;
        throw e;
      }));
      try {
        await tx(s, "reset");
        check();
        const o = await evalScript(s, code, units);
        check();
        if (!o.ok) throw Error(diagnostic(o.text));
        const stats = summarize(o);
        const [bytes, report] = await Promise.all([
          savedGlb
            ? request(savedGlb)
                .then((r) => r.arrayBuffer())
                .then((a) => new Uint8Array(a))
                .catch(() => exportScene(s, "glb"))
            : exportScene(s, "glb"),
          lint(s),
        ]);
        check();
        return {
          stats,
          bytes,
          nodes: mapNodes(bytes),
          parts: o.parts,
          report,
          warnings: o.warnings,
          units: (o.text.match(/\bunit=(\w+)/)?.[1] ??
            "m") as Metadata["units"],
        };
      } finally {
        if (s.closed) this.current = undefined;
      }
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
export type SceneData = Awaited<ReturnType<Geometry["evaluate"]>>;

function diagnostic(text: string) {
  if (/hint:|did you mean|try:|fix:/i.test(text)) return text;
  const advice: [RegExp, string][] = [
    [
      /unknown function/i,
      "Check the operation name and spelling against the Sculta-Pipe function list.",
    ],
    [
      /unknown (variable|identifier)|undefined/i,
      "Declare the referenced name before using it.",
    ],
    [/argument|arity/i, "Check the number and order of arguments."],
    [
      /syntax|expected|unexpected/i,
      "Check the brackets, quotes and pipe at this line and the previous one.",
    ],
    [
      /watertight|manifold/i,
      "Check for zero thickness, coincident faces or cuts tangent to the surface.",
    ],
  ];
  const match = advice.find(([pattern]) => pattern.test(text));
  return match ? text + " " + match[1] : text;
}
