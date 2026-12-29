import { create } from "zustand";
import type { Metadata, Version, Vec } from "@forgen/shared";
import { locatePart, setTransform } from "@forgen/engine";
export type Tool = "select" | "translate" | "rotate" | "scale";
export type Mode = "Shaded" | "Wireframe" | "Edges";
export type View = "iso" | "front" | "right" | "top";
export interface NodeInfo {
  part: string;
  group: string;
  node: string;
  index: number;
  instance: boolean;
}
export type Tab = "Parameters" | "Checks" | "Script";
export const toMeters: Record<Metadata["units"], number> = {
  m: 1,
  mm: 0.001,
  cm: 0.01,
  in: 0.0254,
  ft: 0.3048,
  um: 1e-6,
};
const initial = {
  selected: "",
  hidden: [] as string[],
  locked: [] as string[],
  isolate: "",
  tool: "select" as Tool,
  mode: "Shaded" as Mode,
  grid: true,
  axes: true,
  snap: false,
  angle: false,
  section: false,
  ortho: false,
  view: "iso" as View,
  fit: 1,
  tab: "Parameters" as Tab,
  side: "" as "" | "tree" | "inspector",
  zoom: 100,
  zoomStep: 0,
};
export type ViewState = typeof initial;
export const useView = create<
  ViewState & {
    set: (patch: Partial<ViewState>) => void;
    select: (name: string) => void;
    reset: () => void;
  }
>((set) => ({
  ...initial,
  set,
  select: (name) =>
    set((state) => ({
      selected: name,
      hidden: state.hidden.filter((n) => n !== name),
      isolate: state.isolate && name ? name : state.isolate,
    })),
  reset: () => set(initial),
}));

// Keep existing parametric expressions intact. Rotating and scaling around the
// picked center needs a translation on either side in Sculta's world space.
export function gizmoScript(
  v: Version,
  name: string,
  tool: Exclude<Tool, "select">,
  delta: Vec,
  center: Vec,
) {
  const op =
    tool === "translate" ? "move" : tool === "rotate" ? "rot" : "scale";
  const s = locatePart(v.script, name);
  const round = (n: number) => Number(n.toFixed(7));
  const values = delta.map(round) as Vec;
  const last = s.transforms.at(-1);
  if (op === "move" && last?.op === "move") {
    const prev = last.args.split(",").map(Number);
    if (prev.length === 3 && prev.every(Number.isFinite))
      return setTransform(
        v.script,
        name,
        op,
        values.map((n, i) => round(n + prev[i])) as Vec,
      );
  }
  if (op === "move" && !s.transforms.some((x) => x.op === "move"))
    return setTransform(v.script, name, op, values);
  const transform = (type: string, vec: number[]) =>
    " | " + type + "(" + vec.map(round).join(", ") + ")";
  const around = op !== "move" && center.some((x) => Math.abs(x) > 1e-7);
  const change = around
    ? transform(
        "move",
        center.map((x) => -x),
      ) +
      transform(op, values) +
      transform("move", center)
    : transform(op, values);
  return v.script.slice(0, s.end) + change + v.script.slice(s.end);
}
