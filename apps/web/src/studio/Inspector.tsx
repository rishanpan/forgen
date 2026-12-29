import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Ellipsis,
  Folder,
  Lock,
  Unlock,
  Scan,
  PenLine,
  Trash2,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  X,
} from "lucide-react";
import type { Parameter } from "@forgen/shared";
import { partName } from "@forgen/shared";
import { Action, Menu, Icon, Modal, Button, Loading } from "@/components/ui";
import { cn, num, pretty } from "@/lib/utils";
import { useView, type NodeInfo, type Tab } from "./state";
import type { SceneData } from "./geometry";
const Code = lazy(() => import("./Script"));
type TreeProps = {
  nodes: NodeInfo[];
  busy: boolean;
  rename: (name: string, next: string) => void;
  remove: (name: string) => void;
};
function FolderRow({ name, children }: { name: string; children: ReactNode }) {
  const [expanded, toggle] = useState(true);
  return (
    <div>
      <button
        className="tree-folder row"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        {expanded ? <ChevronDown /> : <ChevronRight />}
        <Folder />
        <span>{pretty(name)}</span>
      </button>
      {expanded && <div className="branch">{children}</div>}
    </div>
  );
}
export function PartTree({ nodes, busy, rename, remove }: TreeProps) {
  const { hidden, locked, selected, isolate, set, select } = useView();
  const [dialog, show] = useState<{
      name: string;
      kind: "rename" | "delete";
    }>(),
    [draft, type] = useState("");
  const invalid =
    !partName.safeParse(draft).success || nodes.some((n) => n.part === draft);
  function toggle(key: "hidden" | "locked", name: string) {
    const list = key === "hidden" ? hidden : locked;
    set({
      [key]: list.includes(name)
        ? list.filter((n) => n !== name)
        : [...list, name],
      ...(key === "hidden" && name === selected ? { selected: "" } : {}),
      ...(key === "hidden" && name === isolate ? { isolate: "" } : {}),
    });
  }
  function branch(rows: NodeInfo[], depth = 0): ReactNode {
    const groups = new Map<string, NodeInfo[]>(),
      leaves: NodeInfo[] = [];
    for (const n of rows) {
      const group = n.group.split("/")[depth];
      if (group) {
        const list = groups.get(group) ?? [];
        list.push(n);
        groups.set(group, list);
      } else leaves.push(n);
    }
    return (
      <>
        {[...groups].map(([key, list]) => (
          <FolderRow name={key} key={key}>
            {branch(list, depth + 1)}
          </FolderRow>
        ))}
        {leaves.map((n) => {
          const name = n.part,
            hide = hidden.includes(name) || (!!isolate && isolate !== name),
            lock = locked.includes(name);
          return (
            <div
              key={n.index}
              className={cn(
                "tree-item row",
                selected === name && "chosen",
                hide && "dimmed",
              )}
            >
              <button
                className="row part"
                aria-pressed={selected === name}
                title={n.node}
                onClick={() => select(name)}
              >
                <Box />
                <span>{n.node}</span>
              </button>
              <Icon
                label={(hide ? "Show " : "Hide ") + name}
                onClick={() => {
                  if (isolate && isolate !== name) {
                    set({
                      isolate: "",
                      hidden: hidden.filter((x) => x !== name),
                    });
                  } else toggle("hidden", name);
                }}
              >
                {hide ? <EyeOff /> : <Eye />}
              </Icon>
              <Icon
                label={(lock ? "Unlock " : "Lock ") + name}
                onClick={() => toggle("locked", name)}
              >
                {lock ? <Lock /> : <Unlock />}
              </Icon>
              <Menu label={"Actions for " + name} trigger={<Ellipsis />}>
                <Action
                  onSelect={() => {
                    select(name);
                    set({ isolate: isolate === name ? "" : name });
                  }}
                >
                  <Scan />
                  {isolate === name ? "Clear isolation" : "Isolate"}
                </Action>
                <Action
                  disabled={lock || busy}
                  onSelect={() => {
                    type(name);
                    show({ name, kind: "rename" });
                  }}
                >
                  <PenLine />
                  Rename
                </Action>
                <Action
                  disabled={lock || busy}
                  className="destructive"
                  onSelect={() => show({ name, kind: "delete" })}
                >
                  <Trash2 />
                  Delete
                </Action>
              </Menu>
            </div>
          );
        })}
      </>
    );
  }
  return (
    <>
      <div className="panel-head row between">
        <strong>Scene</strong>
        <div className="row">
          {isolate && (
            <button className="link" onClick={() => set({ isolate: "" })}>
              Show all
            </button>
          )}
          <span className="mono">{nodes.length}</span>
          <Icon
            className="side-close"
            label="Close scene"
            onClick={() => set({ side: "" })}
          >
            <X />
          </Icon>
        </div>
      </div>
      <div className="tree scroll" role="group" aria-label="Scene hierarchy">
        {nodes.length ? (
          branch(nodes)
        ) : (
          <p className="hint">Parts appear here when you create a model.</p>
        )}
      </div>
      {dialog && (
        <Modal
          close={() => show(undefined)}
          title={dialog.kind === "delete" ? "Delete part?" : "Rename part"}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog.kind === "rename") rename(dialog.name, draft);
              else remove(dialog.name);
              show(undefined);
            }}
          >
            {dialog.kind === "delete" ? (
              <p>
                Remove {dialog.name} from this model? You can restore an earlier
                version.
              </p>
            ) : (
              <label>
                Part name
                <input
                  value={draft}
                  onChange={(e) => type(e.target.value)}
                  required
                />
                <small>
                  Use a unique name with letters, digits and underscores,
                  starting with a letter or underscore.
                </small>
              </label>
            )}
            <Button
              type="submit"
              disabled={dialog.kind === "rename" && invalid}
              variant={dialog.kind === "delete" ? "danger" : "primary"}
            >
              {dialog.kind === "delete" ? "Delete part" : "Rename"}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
type Params = {
  params: Parameter[];
  defaults: Parameter[];
  busy: boolean;
  change: (name: string, value: number, commit: boolean) => void;
};
function Slider({
  p,
  initial,
  busy,
  change,
}: { p: Parameter; initial: number } & Pick<Params, "busy" | "change">) {
  const [value, set] = useState(String(p.value));
  useEffect(() => set(String(p.value)), [p.value, busy]);
  const v = Number(value);
  const valid =
    !!value.trim() && Number.isFinite(v) && v >= p.min && v <= p.max;
  function commit() {
    if (!valid || v === p.value) set(String(p.value));
    else change(p.name, v, true);
  }
  return (
    <div className="slider">
      <div className="row">
        <label htmlFor={"value-" + p.name}>{p.label}</label>
        <div className="value row push">
          <input
            id={"value-" + p.name}
            type="number"
            step={p.step}
            min={p.min}
            max={p.max}
            disabled={busy}
            value={value}
            aria-invalid={!valid}
            onChange={(e) => set(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") set(String(p.value));
            }}
          />
          <span>{p.unit}</span>
        </div>
        <Icon
          label={"Reset " + p.label}
          disabled={busy || p.value === initial}
          onClick={() => change(p.name, initial, true)}
        >
          <RotateCcw />
        </Icon>
      </div>
      <input
        type="range"
        aria-label={p.label + " slider"}
        min={p.min}
        max={p.max}
        step={p.step}
        value={valid ? v : p.value}
        disabled={busy}
        style={
          {
            "--amount":
              (100 * ((valid ? v : p.value) - p.min)) / (p.max - p.min) + "%",
          } as React.CSSProperties
        }
        onChange={(e) => {
          set(e.target.value);
          change(p.name, e.target.valueAsNumber, false);
        }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerUp={(e) =>
          change(
            p.name,
            e.currentTarget.valueAsNumber,
            e.currentTarget.valueAsNumber !== p.value,
          )
        }
        onPointerCancel={() => {
          set(String(p.value));
          change(p.name, p.value, false);
        }}
        onKeyUp={(e) => {
          if (["Arrow", "Page", "Home", "End"].some((k) => e.key.startsWith(k)))
            commit();
        }}
      />
    </div>
  );
}
export function Parameters(props: Params) {
  const groups = [...new Set(props.params.map((p) => p.group))];
  if (!groups.length)
    return (
      <p className="hint">
        Start the script with scalar assignments to expose dimensions here.
      </p>
    );
  return (
    <>
      {groups.map((g) => (
        <section key={g} className="param-group">
          <h3>{g}</h3>
          {props.params
            .filter((p) => p.group === g)
            .map((p) => (
              <Slider
                key={p.name}
                p={p}
                initial={
                  props.defaults.find((x) => x.name === p.name)?.value ??
                  p.value
                }
                busy={props.busy}
                change={props.change}
              />
            ))}
        </section>
      ))}
    </>
  );
}
function Checks({ data }: { data: SceneData }) {
  const { selected, select } = useView();
  const parts = Object.entries(data.parts).sort(
    ([a], [b]) => Number(b === selected) - Number(a === selected),
  );
  return (
    <div className="checks">
      <h3 className="row good">
        <CheckCircle2 />
        Watertight · {parts.length} parts
      </h3>
      {data.warnings.map((w, i) => (
        <p key={i} className="warning">
          {w}
        </p>
      ))}
      {data.report.findings.map((f, i) => (
        <button
          className={cn("finding", f.severity === "warn" ? "warning" : "")}
          key={i}
          onClick={() => {
            if (data.parts[f.part]) select(f.part);
          }}
        >
          <AlertTriangle />
          {f.part} · {f.message}
        </button>
      ))}
      {parts.map(([name, p]) => (
        <details key={name} open={selected === name}>
          <summary>
            {name}{" "}
            <span className="good">{p.watertight ? "Watertight" : "Open"}</span>
          </summary>
          <dl>
            {Object.entries({
              Faces: num(p.faces),
              "Boundary edges": p.boundary_edges,
              "Non-manifold edges": p.non_manifold_edges,
              Volume: num(p.volume) + " " + data.units + "³",
              Size: p.size.map(num).join(" × ") + " " + data.units,
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  );
}
type InspectorProps = Params & {
  scene?: SceneData;
  code: string;
  draft: string;
  setDraft: (s: string) => void;
  apply: () => void;
  error?: string;
};
export function Inspector(props: InspectorProps) {
  const { tab, set, selected } = useView(),
    p = props.scene?.parts[selected];
  return (
    <>
      <div className="panel-head row">
        {(["Parameters", "Checks", "Script"] as Tab[]).map((t) => (
          <button
            key={t}
            className={cn("tab", t === "Script" && "manual-tab")}
            aria-pressed={tab === t}
            onClick={() => set({ tab: t })}
          >
            {t}
          </button>
        ))}
        <Icon
          label="Close inspector"
          className="side-close push"
          onClick={() => set({ side: "" })}
        >
          <X />
        </Icon>
      </div>
      {tab === "Script" ? (
        <Suspense fallback={<Loading />}>
          <Code {...props} />
        </Suspense>
      ) : (
        <div className="scroll">
          {tab === "Checks" ? (
            props.scene ? (
              <Checks data={props.scene} />
            ) : (
              <p className="hint">Checks run with your first model.</p>
            )
          ) : (
            <>
              {p && (
                <div className="selection">
                  <strong className="row">
                    <Box />
                    {selected}
                  </strong>
                  <small className="mono">
                    {p.size.map(num).join(" × ")} {props.scene?.units}
                  </small>
                </div>
              )}
              <Parameters {...props} />
            </>
          )}
        </div>
      )}
    </>
  );
}
