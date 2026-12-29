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
import { api, url, request } from "@/lib/api";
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
            <img
              crossOrigin="use-credentials"
              src={url(src)}
              alt={i ? "Proposed model" : "Current model"}
            />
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
  return (
    <Modal wide title="Review edit" close={close} busy={busy}>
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
          Accept edit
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
            <img
              alt=""
              loading="lazy"
              src={url(item.preview)}
              crossOrigin="use-credentials"
            />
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
            <img
              className="old-preview"
              src={url(version.preview)}
              crossOrigin="use-credentials"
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
  const busy = !!job && !error && !link;
  async function begin() {
    const signal = (controller.current = new AbortController()).signal;
    fail(undefined);
    setLink("");
    setJob({ status: "queued", id: "", download: null });
    try {
      let state = await api<Job>(path + "/export", {
        format,
        ...(part ? { part } : { scene: true }),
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
      setLink(URL.createObjectURL(blob));
    } catch (e) {
      if (!signal.aborted) fail(e);
    }
  }
  function reset() {
    setJob(undefined);
    setLink("");
    fail(undefined);
  }
  return (
    <Modal title="Export model" close={close}>
      <fieldset disabled={busy} className="stack" onChange={reset}>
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
            <select value={units} onChange={(e) => setUnits(e.target.value)}>
              {["mm", "cm", "m", "um", "in", "ft"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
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
      </fieldset>
      {!!error && <Failure error={error} />}
      {link ? (
        <a
          className="btn primary"
          download={"forgen-model." + format}
          href={link}
        >
          <Download />
          Download {formatLabel(format)}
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
