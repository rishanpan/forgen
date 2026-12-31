import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Code2,
  Download,
  History,
  ImagePlus,
  MessageSquareText,
  RotateCcw,
} from "lucide-react";
import type { HistoryItem, Job, Version, Proposal } from "@forgen/shared";
import { Modal, Button, Failure, Loading } from "@/components/ui";
import { Preview } from "@/components/Preview";
import { api, request } from "@/lib/api";
import { cn, formatLabel, formats, time } from "@/lib/utils";
export function Diff({ diff }: { diff: string }) {
  return (
    <pre className="diff" role="region" aria-label="Script changes">
      {diff.split("\n").map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith("+") ? "add" : line.startsWith("-") ? "removed" : ""
          }
        >
          {line + "\n"}
        </span>
      ))}
    </pre>
  );
}
function Compare({
  before,
  after,
  diff,
}: {
  before: string;
  after: string;
  diff?: string;
}) {
  return (
    <>
      <div className="comparison">
        {[before, after].map((src, i) => (
          <figure key={i}>
            <Preview path={src} alt={i ? "Proposed model" : "Current model"} />
            <figcaption>{i ? "Preview" : "Current"}</figcaption>
          </figure>
        ))}
      </div>
      {diff && <Diff diff={diff} />}
    </>
  );
}
export function Review({
  proposal,
  current,
  decide,
  close,
  busy,
  error,
}: {
  proposal: Proposal;
  current: Version;
  decide: (accept: boolean) => void;
  close: () => void;
  busy: boolean;
  error: unknown;
}) {
  const partial = proposal.checks.some((check) => !check.applied);
  return (
    <Modal wide title="Review edit" close={close} busy={busy}>
      {partial && (
        <p role="alert">
          Some changes could not be applied. Review the result before accepting.
        </p>
      )}
      <ul className="edit-checks" aria-label="Requested changes">
        {proposal.checks.map(({ label, applied }, index) => (
          <li key={index}>
            <strong data-applied={applied}>
              {applied ? "Applied" : "Not applied"}
            </strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <Compare
        before={current.preview}
        after={proposal.preview}
        diff={proposal.diff}
      />
      <small>
        {proposal.stats.parts} parts · {proposal.stats.tris.toLocaleString()}{" "}
        triangles · Watertight
      </small>
      {!!error && <Failure error={error} />}
      <div className="row end">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => decide(false)}
        >
          Reject
        </Button>
        <Button busy={busy} onClick={() => decide(true)}>
          {partial ? "Accept partial edit" : "Accept edit"}
        </Button>
      </div>
    </Modal>
  );
}
const origins = {
  manual: Code2,
  generate: ImagePlus,
  "ai-edit": MessageSquareText,
  restore: RotateCcw,
};
export function HistoryList({
  items,
  select,
  chosen,
}: {
  items: HistoryItem[];
  select: (id: string) => void;
  chosen: string;
}) {
  return (
    <div className="versions scroll" role="group" aria-label="Versions">
      {items.map((item, i) => {
        const Mark = origins[item.origin];
        return (
          <button
            key={item.id}
            className={cn("row", chosen === item.id && "chosen")}
            aria-pressed={chosen === item.id}
            onClick={() => select(item.id)}
          >
            <Preview alt="" loading="lazy" path={item.preview} />
            <span>
              <strong>
                v{items.length - i} · {item.label}
              </strong>
              <small className="row">
                <Mark aria-label={item.origin} />
                {time(item.createdAt)}
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}
export function HistoryDialog({
  items,
  path,
  restore,
  close,
  error,
  busy,
}: {
  items: HistoryItem[];
  path: string;
  restore: (id: string) => void;
  close: () => void;
  error: unknown;
  busy: boolean;
}) {
  const [id, select] = useState(items[1]?.id ?? items[0].id);
  const current = items[0],
    version = items.find((x) => x.id === id) ?? current;
  const [compare, set] = useState(false);
  const diff = useQuery({
    queryKey: ["diff", path, current.id, id],
    queryFn: () =>
      api<{ diff: string }>(path + "/compare?from=" + current.id + "&to=" + id),
    enabled: compare && id !== current.id,
  });
  return (
    <Modal wide title="Version history" close={close} busy={busy}>
      <div className="history-grid">
        <HistoryList
          items={items}
          chosen={id}
          select={(id) => {
            select(id);
            set(false);
          }}
        />
        <div className="history-details scroll">
          {compare && id !== current.id ? (
            <>
              <Compare
                before={current.preview}
                after={version.preview}
                diff={diff.data?.diff}
              />
              {diff.error && (
                <Failure error={diff.error} retry={diff.refetch} />
              )}
              {diff.isPending && <Loading />}
            </>
          ) : (
            <Preview
              className="old-preview"
              path={version.preview}

              alt={version.label}
            />
          )}
          <p>
            {version.label} · {version.origin}
          </p>
        </div>
      </div>
      {!!error && <Failure error={error} />}
      <div className="row end">
        <Button
          variant="secondary"
          disabled={id === current.id}
          onClick={() => set(!compare)}
        >
          {compare ? "View preview" : "Compare"}
        </Button>
        <Button
          disabled={id === current.id}
          busy={busy}
          onClick={() => restore(id)}
        >
          <History />
          Restore version
        </Button>
      </div>
    </Modal>
  );
}
export function ExportDialog({
  path,
  selected,
  version,
  close,
}: {
  path: string;
  selected: string;
  version: Version;
  close: () => void;
}) {
  const terrain = /^\s*landscape\s*\(/m.test(version.script);
  const extreme = version.metadata.detail === "extreme";
  const [game, setGame] = useState(extreme),
    [pivot, setPivot] = useState("base"),
    [budget, setBudget] = useState(20000),
    [merge, setMerge] = useState(false),
    [resolution, setResolution] = useState(extreme ? 2049 : 1025),
    [counts, setCounts] = useState<number[]>();
  const [format, setFormat] = useState<string>("glb"),
    [part, setPart] = useState(""),
    [units, setUnits] = useState<string>(version.metadata.units),
    [transparent, setTransparent] = useState(false);
  const [job, setJob] = useState<Job>(),
    [error, fail] = useState<unknown>(),
    [link, setLink] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  useEffect(
    () => () => {
      if (link) URL.revokeObjectURL(link);
    },
    [link],
  );
  const ext = game ? (terrain ? "zip" : "glb") : format;
  const busy = !!job && !error && !link;
  async function begin() {
    const signal = (controller.current = new AbortController()).signal;
    fail(undefined);
    setLink("");
    setJob({ status: "queued", id: "", download: null });
    try {
      let state = await api<Job>(path + "/export", {
        format: ext,
        game: game ? { pivot, budget, merge, resolution } : undefined,
        ...(!game && part ? { part } : { scene: true }),
        versionId: version.id,
        units,
        transparent,
      });
      let delay = 500;
      while (!state.download) {
        if (state.status === "failed")
          throw Error(state.error ?? "Could not export the model.");
        setJob(state);
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(4000, delay * 1.4);
        signal.throwIfAborted();
        state = await api<Job>(path + "/exports/" + state.id);
      }
      const blob = await (
        await request(state.download, undefined, "GET", signal)
      ).blob();
      signal.throwIfAborted();
      setJob(state);
      if (game && !terrain) {
        const n = new DataView(await blob.slice(0, 20).arrayBuffer()).getUint32(
          12,
          true,
        );
        const doc = JSON.parse(await blob.slice(20, n + 20).text());
        signal.throwIfAborted();
        setCounts(doc.asset.extras.counts);
      }
      setLink(URL.createObjectURL(blob));
    } catch (e) {
      if (!signal.aborted) fail(e);
    }
  }
  function reset() {
    setCounts(undefined);
    setJob(undefined);
    setLink("");
    fail(undefined);
  }
  return (
    <Modal title="Export model" close={close}>
      <fieldset disabled={busy} className="stack" onChange={reset}>
        <label>
          Preset
          <select
            value={game ? "game" : "print"}
            onChange={(e) => setGame(e.target.value === "game")}
          >
            <option value="game">Game asset</option>
            <option value="print">Print/CAD</option>
          </select>
        </label>
        {game ? (
          terrain ? (
            <>
              <label>
                Terrain heightmap
                <select
                  value={resolution}
                  onChange={(e) => setResolution(+e.target.value)}
                >
                  {[513, 1025, 2049, 4097].map((n) => (
                    <option key={n} value={n}>
                      {n} × {n} · 16-bit
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">
                ZIP with tiled meshes at four detail levels, heightmaps, biome
                layers, normals, water, flow, moisture and foliage transforms.
                Export custom landmarks separately.
              </p>
              {extreme && (
                <p className="hint">
                  64 tiles · 1,529 × 1,529 source samples. Larger heightmaps
                  interpolate the source.
                </p>
              )}
            </>
          ) : (
            <>
              <label>
                LOD0 triangle budget
                <select
                  value={budget}
                  onChange={(e) => setBudget(+e.target.value)}
                >
                  {[5000, 20000, 100000, 0].map((n) => (
                    <option key={n} value={n}>
                      {n ? n.toLocaleString() : "Unlimited"}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Pivot
                <select
                  value={pivot}
                  onChange={(e) => setPivot(e.target.value)}
                >
                  <option value="base">Base center</option>
                  <option value="center">Object center</option>
                </select>
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={merge}
                  onChange={(e) => setMerge(e.target.checked)}
                />
                Merge by material
              </label>
              <div className="lod-report" role="status">
                <p>{counts ? "Exported triangles" : "Target triangles"}</p>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i}>
                    LOD{i}
                    <strong>
                      {(
                        counts?.[i] ??
                        Math.floor(
                          Math.min(budget || Infinity, version.stats.tris) /
                            2 ** i,
                        )
                      ).toLocaleString()}
                    </strong>
                  </div>
                ))}
              </div>
              <p className="hint">
                GLB · meters · Y up. Includes UVs, base-color textures and a
                collision mesh. LOD0 opens by default.
              </p>
            </>
          )
        ) : (
          <>
            {extreme && (
              <p className="hint">
                Print/CAD uses the closed 192 × 192 preview surface. Choose Game
                asset for all 64 tiles.
              </p>
            )}
            <label>
              Format
              <select
                aria-label="Format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {formatLabel(f)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Geometry
              <select value={part} onChange={(e) => setPart(e.target.value)}>
                <option value="">Entire scene</option>
                {selected && (
                  <option value={selected}>Selected · {selected}</option>
                )}
              </select>
            </label>
            {!["png", "glb", "gltf", "usdz"].includes(format) && (
              <label>
                Units
                <select
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                >
                  {["mm", "cm", "m", "um", "in", "ft"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}
            {version.stats.tris > 80000 && (
              <p className="hint">
                Full resolution · {version.stats.tris.toLocaleString()}{" "}
                triangles. STEP, SVG and 3MF can exceed the output limit. Use
                GLB, binary STL or export a single part. Keep source units for
                dense assemblies except STL.
              </p>
            )}
            {format === "png" && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={transparent}
                  onChange={(e) => setTransparent(e.target.checked)}
                />
                Transparent background
              </label>
            )}
          </>
        )}
      </fieldset>
      {!!error && <Failure error={error} />}
      {link ? (
        <a
          className="btn primary"
          download={(ext === "zip" ? "forgen-world." : "forgen-model.") + ext}
          href={link}
        >
          <Download />
          Download {ext === "zip" ? "terrain ZIP" : formatLabel(ext)}
        </a>
      ) : (
        <Button busy={busy} onClick={begin}>
          {busy
            ? job?.status === "queued"
              ? "Queued"
              : "Preparing export"
            : error
              ? "Retry export"
              : "Prepare export"}
        </Button>
      )}
    </Modal>
  );
}
