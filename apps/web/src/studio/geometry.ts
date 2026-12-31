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
import {
  quality,
  type Detail,
  type Version,
  type Metadata,
} from "@forgen/shared";
import workerUrl from "./sculta.worker.ts?worker&url";
import { request } from "@/lib/api";
function sceneNodes(bytes: Uint8Array) {
  const nodes = mapNodes(bytes),
    groups = new Set<string>();
  return nodes.filter((n) => {
    if (!n.instance) return true;
    if (n.node === n.part) n.part = n.node.replace(/_\d+$/, "");
    const id = n.group + "/" + n.part;
    if (groups.has(id)) return false;
    groups.add(id);
    n.node = n.part;
    return true;
  });
}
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
  async open(version: Version, full: boolean) {
    const id = ++this.generation;
    const { metadata, stats, glb } = version;
    const url = metadata.lod && !full ? glb.replace(/glb$/, "lod") : glb;
    const response = await request(url).catch((e) => {
      if (url === glb) throw e;
      return request(glb);
    });
    const bytes: Uint8Array = new Uint8Array(await response.arrayBuffer());
    if (id !== this.generation)
      throw new DOMException("Superseded", "AbortError");
    return {
      stats,
      bytes,
      world: metadata.detail === "extreme" ? version.script : undefined,
      nodes: sceneNodes(bytes),
      units: metadata.units,
      detail: metadata.detail ?? "standard",
      ...(metadata.inspection ?? {
        parts: {},
        warnings: [],
        report: { findings: [] },
      }),
    };
  }
  evaluate(
    code: string,
    units: Metadata["units"],
    detail: Detail = "standard",
  ) {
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
        const o = await evalScript(
          s,
          code,
          units,
          detail,
          quality[detail].tris,
        );
        check();
        if (!o.ok) throw Error(diagnostic(o.text));
        const stats = summarize(o);
        const [bytes, report] = await Promise.all([
          exportScene(s, "glb"),
          lint(s),
        ]);
        check();
        return {
          stats,
          detail,
          bytes,
          world: detail === "extreme" ? code : undefined,
          nodes: sceneNodes(bytes),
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
export type SceneData = Awaited<ReturnType<Geometry["open"]>>;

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
