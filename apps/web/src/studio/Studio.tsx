import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useParams, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  History,
  Layers3,
  LoaderCircle,
  Redo2,
  SlidersHorizontal,
  Undo2,
  WifiOff,
  X,
} from "lucide-react";
import type {
  Project,
  Version,
  HistoryItem,
  Proposal,
  ProgressEvent,
  Parameter,
} from "@forgen/shared";
import { deletePart, renamePart, setParameter } from "@forgen/engine";
import { Account, Brand, UsagePill } from "@/components/Shell";
import { Button, Failure, Icon, Loading } from "@/components/ui";
import {
  ApiError,
  api,
  client,
  all,
  refresh,
  streamRun,
  type Start,
} from "@/lib/api";
import { message } from "@/lib/utils";
import { useView, gizmoScript, type Tool } from "./state";
import { Geometry, type SceneData } from "./geometry";
import { Inspector, PartTree } from "./Inspector";
import { HistoryDialog, Review, ExportDialog } from "./Dialogs";
import { Composer, type Turn } from "./Composer";
import type { Transform } from "./Viewport";
import "./studio.css";
const Viewport = lazy(() => import("./Viewport"));
type Operation = {
  runId: string;
  start: Start;
  kind: "generate" | "edit";
  part: string;
};
const emptyNodes: SceneData["nodes"] = [];
function summary(version: Version): HistoryItem {
  const { id, projectId, label, parentId, origin, createdAt, glb, preview } =
    version;
  return { id, projectId, label, parentId, origin, createdAt, glb, preview };
}
export default function Studio() {
  const { id } = useParams(),
    path = "/api/projects/" + id;
  const load = useQuery({
    queryKey: ["studio", id],
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const project = await api<Project>(path);
      const [history, version] = await Promise.all([
        all<HistoryItem>(path + "/versions"),
        project.head
          ? api<Version>(path + "/versions/" + project.head)
          : undefined,
      ]);
      const first = history.at(-1);
      const defaults =
        first && first.id !== version?.id
          ? (await api<Version>(path + "/versions/" + first.id)).metadata
              .parameters
          : (version?.metadata.parameters ?? []);
      return { project, history, version, defaults };
    },
  });
  if (load.error)
    return (
      <main className="wrap page">
        <Link to="/app">Back to projects</Link>
        <Failure error={load.error} retry={load.refetch} />
      </main>
    );
  return load.data ? (
    <Workspace key={id} initial={load.data} path={path} />
  ) : (
    <Loading label="Opening studio" />
  );
}
function Workspace({
  initial,
  path,
}: {
  initial: {
    project: Project;
    history: HistoryItem[];
    version?: Version;
    defaults: Parameter[];
  };
  path: string;
}) {
  const v = useView();
  const [full, setFull] = useState(false),
    [active, setActive] = useState("");
  const [original] = useState(() =>
    JSON.parse(
      sessionStorage.getItem("forgen.prompt." + initial.project.id) || "null",
    ),
  );
  const [project, setProject] = useState(initial.project),
    [version, current] = useState(initial.version),
    [items, history] = useState(initial.history),
    [scene, display] = useState<SceneData>(),
    [draft, type] = useState(initial.version?.script ?? "");
  const [editName, rename] = useState(false),
    [status, state] = useState(""),
    [offline, connection] = useState(!navigator.onLine),
    [lost, reconnect] = useState(false),
    [error, fail] = useState<unknown>(),
    [scriptError, mark] = useState("");
  const [dialog, open] = useState<"history" | "review" | "export">(),
    [proposal, propose] = useState<Proposal>(),
    [turns, thread] = useState<Turn[]>([]);
  const [cursor, update] = useState({
    back: items.slice(1).map((x) => x.id),
    forward: [] as string[],
  });
  const engine = useRef(new Geometry()),
    timer = useRef<number | undefined>(undefined),
    controller = useRef<AbortController | null>(null),
    working = useRef(false),
    retry = useRef<(() => void) | undefined>(undefined),
    defaults = useRef(initial.defaults);
  const code = version?.script ?? "",
    dirty = code !== draft,
    busy = !!status,
    blocked = busy || offline || !!proposal;
  const runKey = "forgen.run." + project.id,
    promptKey = "forgen.prompt." + project.id;
  const params = version?.metadata.parameters ?? [];
  function report(e: unknown, again?: () => void) {
    if (e instanceof Error && e.name === "AbortError") return;
    retry.current = again;
    fail(e);
  }
  async function task(
    name: string,
    work: () => Promise<void>,
    again?: () => void,
  ) {
    if (working.current) return;
    working.current = true;
    state(name);
    fail(null);
    mark("");
    try {
      await work();
    } catch (e) {
      report(e, again);
    } finally {
      working.current = false;
      state("");
    }
  }
  async function load(item: Version, high = full) {
    display(await engine.current.open(item, high));
    if (!item.metadata.inspection)
      void engine.current
        .evaluate(item.script, item.metadata.units, item.metadata.detail)
        .then(display, (e) => report(e));
  }
  async function cancelRun() {
    try {
      await api(path + "/runs/" + active, undefined, "DELETE");
      sessionStorage.removeItem(runKey);
      controller.current?.abort();
    } catch (e) {
      report(e);
    }
  }
  function setHead(item: Version, data?: SceneData, move?: "back" | "forward") {
    history((old) => [summary(item), ...old]);
    update((old) =>
      move === "back"
        ? { back: old.back.slice(1), forward: [version!.id, ...old.forward] }
        : move === "forward"
          ? { back: [version!.id, ...old.back], forward: old.forward.slice(1) }
          : { back: version ? [version.id, ...old.back] : [], forward: [] },
    );
    if (!version) defaults.current = item.metadata.parameters;
    current(item);
    type(item.script);
    mark("");
    open(undefined);
    if (data) display(data);
    else void load(item).catch((e) => report(e, () => location.reload()));
    refresh();
  }
  function commit(script: string, label: string, selected?: string) {
    if (!script.trim()) {
      report(Error("A model needs at least one solid."));
      return;
    }
    if (script === code || blocked) return;
    clearTimeout(timer.current);
    engine.current.cancel();
    void task(
      "Checking",
      async () => {
        let next: SceneData;
        try {
          next = await engine.current.evaluate(
            script,
            version?.metadata.units ?? "m",
            version?.metadata.detail,
          );
        } catch (e) {
          if (v.tab === "Script") mark(message(e));
          if (version) await load(version);
          throw e;
        }
        state("Saving");
        const item = await api<Version>(path + "/versions", {
          parentId: version?.id ?? null,
          script,
          label,
          units: next.units,
        }).catch(async (error) => {
          if (version) await load(version);
          throw error;
        });
        setHead(item, item.metadata.lod && !full ? undefined : next);
        if (selected !== undefined) v.select(selected);
      },
      () => commit(script, label, selected),
    );
  }
  function modify(fn: () => string, label: string, selected?: string) {
    try {
      commit(fn(), label, selected);
    } catch (e) {
      report(e);
    }
  }
  function change(name: string, value: number, save: boolean) {
    clearTimeout(timer.current);
    if (!version || blocked || dirty) return;
    try {
      const script = setParameter(code, name, value);
      if (save) {
        commit(script, "Adjust " + name);
        return;
      }
      engine.current.cancel();
      timer.current = window.setTimeout(() => {
        engine.current
          .evaluate(script, version.metadata.units, version.metadata.detail)
          .then(
            (data) => {
              display(data);
              fail(undefined);
            },
            (e) => report(e),
          );
      }, 95);
    } catch (e) {
      report(e);
    }
  }
  function restore(id: string, move?: "back" | "forward") {
    if (!version || blocked || dirty) return;
    clearTimeout(timer.current);
    void task("Restoring", async () => {
      const result = await api<Version>(path + "/versions/" + id + "/restore", {
        parentId: version.id,
      });
      setHead(result, undefined, move);
      v.set({ selected: "", hidden: [], isolate: "", fit: v.fit + 1 });
    });
  }
  const canUndo = !!cursor.back.length && !blocked && !dirty,
    canRedo = !!cursor.forward.length && !blocked && !dirty;
  const undo = () => {
      if (canUndo) restore(cursor.back[0], "back");
    },
    redo = () => {
      if (canRedo) restore(cursor.forward[0], "forward");
    };
  function last(patch: Partial<Turn>) {
    thread((list) =>
      list.map((t, i) => (i === list.length - 1 ? { ...t, ...patch } : t)),
    );
  }
  function send(start: Start, resume?: Operation) {
    if (!start.prompt || working.current || dirty) return;
    const op: Operation = resume ?? {
      start,
      kind: version ? "edit" : "generate",
      part: v.selected,
      runId: crypto.randomUUID(),
    };
    const { kind, part, runId } = op;
    const prompt = start.prompt.slice(0, 6000);
    const body = {
      detail: start.detail ?? version?.metadata.detail ?? "standard",
      parentId: version?.id ?? null,
      images: start.images,
      ...(kind === "edit"
        ? {
            instruction: prompt,
            part: part || undefined,
            parameters: Object.fromEntries(
              params.map((p) => [p.name, p.value]),
            ),
          }
        : {
            prompt,
            image: start.image,
            kind: (start.category ?? "model").split(" ")[0].toLowerCase(),
          }),
    };
    const abort = new AbortController();
    controller.current = abort;
    setActive(runId);
    void task(
      "Planning",
      async () => {
        sessionStorage.removeItem(promptKey);
        sessionStorage.setItem(
          runKey,
          JSON.stringify({
            ...op,
            start: { ...op.start, image: undefined, images: undefined },
          }),
        );
        thread((old) => [...old, { text: start.prompt!, part, steps: [] }]);
        const steps: ProgressEvent["step"][] = [];
        try {
          const result = await streamRun(
            path,
            kind,
            body,
            abort.signal,
            (data) => {
              if (data.step === "done") return;
              state(data.step[0].toUpperCase() + data.step.slice(1));
              if (steps.at(-1) !== data.step) steps.push(data.step);
              last({
                steps: [...steps],
                percent: data.percent,
                etaSeconds: data.etaSeconds,
              });
            },
            (online) => reconnect(!online),
            runId as ReturnType<typeof crypto.randomUUID>,
            !!resume,
          );
          if (result.version) {
            if (result.version.id !== version?.id) setHead(result.version);
            last({ result: "Model created" });
          } else if (result.proposal) {
            propose(result.proposal);
            open("review");
            last({ result: "Edit ready for review" });
          }
        } catch (e) {
          last({
            result: abort.signal.aborted ? "Cancelled" : "Request failed",
          });
          throw e;
        } finally {
          setActive("");
          if (!abort.signal.aborted) sessionStorage.removeItem(runKey);
          reconnect(false);
          refresh();
        }
      },
      () => {
        if (resume) location.reload();
        else send(start);
      },
    );
  }
  function decide(accept: boolean) {
    if (!proposal) return;
    void task(accept ? "Applying" : "Rejecting", async () => {
      const endpoint = path + "/proposals/" + proposal.id;
      try {
        if (accept) setHead(await api<Version>(endpoint + "/accept", {}));
        else await api(endpoint + "/reject", {});
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          propose(undefined);
          open(undefined);
          last({ result: "Edit expired" });
          throw Error(
            "This edit has expired. Send the instruction again for a new preview.",
          );
        }
        throw error;
      }
      propose(undefined);
      open(undefined);
      last({ result: accept ? "Edit accepted" : "Edit rejected" });
    });
  }
  useEffect(() => {
    v.reset();
    const check = () => connection(!navigator.onLine);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    const narrow = window.matchMedia("(max-width: 680px)");
    const adjust = () => {
      if (narrow.matches)
        v.set({ tool: "select", side: "", tab: "Parameters" });
    };
    narrow.addEventListener("change", adjust);
    const run = sessionStorage.getItem(runKey),
      prompt = sessionStorage.getItem(promptKey);
    if (version)
      void load(version).catch((e) => report(e, () => location.reload()));
    if (run) {
      const op: Operation = JSON.parse(run);
      send(op.start, op);
    } else if (prompt && !version) {
      const pending = JSON.parse(prompt);
      if (pending.missingReference) {
        sessionStorage.removeItem(promptKey);
        report(
          Error(
            "Storage is full. Attach the reference again, or send the description by itself.",
          ),
        );
      } else send(pending);
    }
    const worker = engine.current;
    return () => {
      narrow.removeEventListener("change", adjust);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      clearTimeout(timer.current);
      worker.close();
      controller.current?.abort();
      client.removeQueries({ queryKey: ["studio", project.id] });
    };
  }, []);
  useEffect(() => {
    function protectDraft(e: MouseEvent) {
      if (
        dirty &&
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !window.confirm("Leave this project and discard your unapplied script?")
      )
        e.preventDefault();
    }
    document.addEventListener("click", protectDraft, true);
    function guard(e: BeforeUnloadEvent) {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function keyboard(e: KeyboardEvent) {
      if (
        document.querySelector('[role="dialog"]') ||
        dialog ||
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest(
            "input,textarea,[contenteditable=true],select,[role=menu]",
          ))
      )
        return;
      const key = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (key === "z" || key === "y") {
          e.preventDefault();
          if (e.shiftKey || key === "y") redo();
          else undo();
        }
        if (key === "k") {
          e.preventDefault();
          document.getElementById("chat-input")?.focus();
        }
        return;
      }
      if (key === "/") {
        e.preventDefault();
        document.getElementById("chat-input")?.focus();
      }
      if (key === "f") v.set({ fit: v.fit + 1 });
      if (key === "escape") v.set({ selected: "", side: "" });
      const tool = (
        { v: "select", g: "translate", r: "rotate", s: "scale" } as Record<
          string,
          Tool
        >
      )[key];
      if (
        tool &&
        !dirty &&
        !blocked &&
        !window.matchMedia("(max-width: 680px)").matches
      )
        v.set({ tool });
    }
    window.addEventListener("beforeunload", guard);
    window.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("click", protectDraft, true);
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("beforeunload", guard);
    };
  });
  const transform: Transform = (tool, delta, center) => {
    if (version && v.selected)
      modify(
        () => gizmoScript(version, v.selected, tool, delta, center),
        tool === "translate"
          ? "Move " + v.selected
          : tool === "scale"
            ? "Scale " + v.selected
            : "Rotate " + v.selected,
      );
  };
  function changeName(name: string) {
    rename(false);
    if (!name.trim() || name.trim() === project.name) return;
    void task("Renaming", async () => {
      setProject(await api<Project>(path, { name: name.trim() }, "PATCH"));
      refresh();
    });
  }
  function show(d: typeof dialog) {
    fail(null);
    open(d);
  }
  useEffect(() => {
    if (!scene) return;
    const parts = new Set(scene.nodes.map((n) => n.part));
    const state = useView.getState();
    state.set({
      selected: parts.has(state.selected) ? state.selected : "",
      locked: state.locked.filter((n) => parts.has(n)),
      hidden: state.hidden.filter((n) => parts.has(n)),
      isolate: parts.has(state.isolate) ? state.isolate : "",
    });
  }, [scene]);
  const locked = blocked || dirty;
  return (
    <main
      className={
        "studio " + (v.tab === "Script" ? "coding " : "") + "side-" + v.side
      }
    >
      <header className="bar row">
        <Brand compact />
        <Link className="icon back" aria-label="Back to projects" to="/app">
          <ArrowLeft />
        </Link>
        {editName ? (
          <input
            autoFocus
            className="name"
            aria-label="Project name"
            defaultValue={project.name}
            maxLength={120}
            onBlur={(e) => changeName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = project.name;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            className="row title"
            aria-label={"Rename project · " + project.name}
            disabled={busy}
            onClick={() => rename(true)}
          >
            <strong>{project.name}</strong>
            <ChevronDown />
          </button>
        )}
        {version && (
          <span className="version mono" title={version.label}>
            v{items.length}
          </span>
        )}
        <div className="row top-history">
          <Icon label="Undo" disabled={!canUndo} onClick={undo}>
            <Undo2 />
          </Icon>
          <Icon label="Redo" disabled={!canRedo} onClick={redo}>
            <Redo2 />
          </Icon>
        </div>
        <Icon
          label="Version history"
          disabled={!version || locked}
          onClick={() => show("history")}
        >
          <History />
        </Icon>
        <div className="row push">
          <span className="status row" role="status">
            {busy ? (
              <LoaderCircle className="spin" />
            ) : dirty ? (
              <i className="changed" />
            ) : (
              <Check />
            )}
            {status || (dirty ? "Unsaved script" : version ? "Saved" : "Ready")}
          </span>
          <UsagePill />
          <Button
            className="export"
            disabled={!version || busy || offline || dirty}
            onClick={() => show("export")}
          >
            <Download />
            Export
          </Button>
          <Account />
        </div>
      </header>
      <div className="workspace">
        {v.side && (
          <button
            className="dismiss"
            aria-label="Close panel"
            onClick={() => v.set({ side: "" })}
          />
        )}
        <aside className="outliner" aria-label="Scene parts">
          <PartTree
            nodes={scene?.nodes ?? emptyNodes}
            busy={locked}
            rename={(name, next) =>
              modify(() => renamePart(code, name, next), "Rename " + name, next)
            }
            remove={(name) =>
              modify(() => deletePart(code, name), "Delete " + name, "")
            }
          />
        </aside>
        <section className="center" aria-label="Modeling workspace">
          <div className="stage">
            <Suspense fallback={<Loading label="Loading 3D viewport" />}>
              <Viewport
                data={scene}
                onTransform={transform}
                disabled={locked}
                undo={undo}
                redo={redo}
                canUndo={canUndo}
                canRedo={canRedo}
              />
            </Suspense>
            <div className="mobile-tools row">
              <Icon label="Scene parts" onClick={() => v.set({ side: "tree" })}>
                <Layers3 />
              </Icon>
              <Button
                variant="secondary"
                onClick={() => v.set({ side: "inspector", tab: "Parameters" })}
              >
                <SlidersHorizontal />
                Parameters
              </Button>
            </div>
            {version && !scene && !error && (
              <div className="stage-loader">
                <Loading label="Checking geometry" />
              </div>
            )}
            {scene &&
              v.tool !== "select" &&
              (!v.selected || v.locked.includes(v.selected)) && (
                <span className="tool-note">
                  {v.selected
                    ? "Unlock this part to transform it."
                    : "Select a part to " + v.tool + " it."}
                </span>
              )}
          </div>
          <div className={"dock" + (!version ? " initial" : "")}>
            {(offline || lost) && (
              <div role="status" className="offline row">
                <WifiOff />
                {offline
                  ? "Offline · waiting for a connection"
                  : "Reconnecting to this run…"}
              </div>
            )}
            {error != null && !dialog && (
              <div className="row issue">
                <Failure error={error} retry={retry.current} />
                <Icon label="Dismiss error" onClick={() => fail(undefined)}>
                  <X />
                </Icon>
              </div>
            )}
            {(!version || !dirty) && (
              <Composer
                landscape={version?.metadata.kind === "landscape"}
                level={
                  version?.metadata.detail ?? original?.detail ?? "standard"
                }
                full={full}
                cancel={active ? () => void cancelRun() : undefined}
                qualityToggle={
                  version?.metadata.lod
                    ? () =>
                        void task("Loading", async () => {
                          await load(version, !full);
                          setFull(!full);
                        })
                    : undefined
                }
                initialPrompt={
                  original?.missingReference ? original.prompt : ""
                }
                turns={turns}
                send={send}
                clear={() => v.select("")}
                selected={v.selected}
                empty={!version}
                busy={busy}
                blocked={blocked || dirty}
                review={proposal ? () => show("review") : undefined}
              />
            )}
            {dirty && (
              <button className="link" onClick={() => v.set({ tab: "Script" })}>
                Apply or discard your script to continue
              </button>
            )}
            <small className="phone-note">
              Full manual editing works best on a larger screen.
            </small>
          </div>
        </section>
        <aside className="inspector" aria-label="Inspector">
          <Inspector
            scene={scene}
            code={code}
            draft={draft}
            setDraft={(s) => {
              type(s);
              mark("");
            }}
            error={scriptError}
            apply={() => commit(draft, "Edit script")}
            params={params}
            defaults={defaults.current}
            change={change}
            busy={blocked}
          />
        </aside>
      </div>
      {dialog === "history" && items.length > 0 && (
        <HistoryDialog
          items={items}
          path={path}
          restore={restore}
          close={() => show(undefined)}
          busy={busy}
          error={error}
        />
      )}
      {dialog === "export" && version && (
        <ExportDialog
          path={path}
          selected={v.selected}
          version={version}
          close={() => show(undefined)}
        />
      )}
      {dialog === "review" && proposal && version && (
        <Review
          current={version}
          proposal={proposal}
          close={() => show(undefined)}
          decide={decide}
          busy={busy}
          error={error}
        />
      )}
    </main>
  );
}
