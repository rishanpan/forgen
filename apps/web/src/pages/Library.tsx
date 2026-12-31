import { useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { Shell, useStart } from "@/components/Shell";
import { Failure, Modal, Button, Skeleton } from "@/components/ui";
import { Preview } from "@/components/Preview";
import { useLibrary } from "@/lib/api";
import { num, pretty } from "@/lib/utils";
import type { CatalogItem } from "@forgen/shared";
const rendered = new Set(
  Object.keys(import.meta.glob("/public/objects/*.webp")).map(
    (p) => p.split("/").at(-1)?.split(".")[0],
  ),
);
export function Render({
  id,
  fallback,
  alt = "",
}: {
  id?: string | null;
  fallback: string;
  alt?: string;
}) {
  const [failed, set] = useState(false);
  const local = id && rendered.has(id) && !failed;
  if (!local) return <Preview path={fallback} alt={alt} loading="lazy" />;
  return (
    <img
      src={"/objects/" + id + ".webp"}
      alt={alt}
      loading="lazy"
      onError={() => set(true)}
    />
  );
}
export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (s: string) => void;
  label: string;
}) {
  return (
    <div className="search">
      <Search />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
export default function Library() {
  const query = useLibrary(),
    entries = query.data ?? [],
    [cat, category] = useState(""),
    [q, search] = useState(""),
    [item, open] = useState<CatalogItem>();
  const action = useStart();
  const rows = entries.filter(
    (e) =>
      (!cat || cat === e.category) &&
      [e.title, e.prompt, e.category, ...e.tags]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <Shell>
      <div className="wrap page">
        <h1>Library</h1>
        <div className="row filters">
          <SearchBox label="Search models" value={q} onChange={search} />
          <select
            value={cat}
            aria-label="Category"
            onChange={(e) => category(e.target.value)}
          >
            <option value="">All categories</option>
            {[...new Set(entries.map((e) => e.category))].sort().map((c) => (
              <option value={c} key={c}>
                {pretty(c)}
              </option>
            ))}
          </select>
          <small className="push">{rows.length} models</small>
        </div>
        {query.isPending ? (
          <Skeleton />
        ) : query.error ? (
          <Failure error={query.error} retry={query.refetch} />
        ) : !rows.length ? (
          <p>No matches. Try another name or category.</p>
        ) : (
          <div className="cards">
            {rows.map((e) => (
              <button
                className="model-card"
                key={e.id}
                onClick={() => {
                  action.setError(null);
                  open(e);
                }}
              >
                <div className="art">
                  <Render id={e.id} fallback={e.preview} />
                  <ArrowUpRight />
                </div>
                <div className="caption">
                  <strong>{e.title}</strong>
                  <small>{pretty(e.category)}</small>
                </div>
              </button>
            ))}
          </div>
        )}
        {item && (
          <Modal
            title={item.title}
            busy={action.busy}
            close={() => open(undefined)}
          >
            <div className="art">
              <Render id={item.id} fallback={item.preview} alt={item.title} />
            </div>
            <p>{item.prompt}</p>
            <small className="mono">
              {item.stats.parts} parts · {num(item.stats.tris)} triangles ·{" "}
              {item.units}
            </small>
            {action.error != null && <Failure error={action.error} />}
            <Button
              busy={action.busy}
              onClick={() => action.start({ example: item.id })}
            >
              Open as project
              <ArrowUpRight />
            </Button>
          </Modal>
        )}
      </div>
    </Shell>
  );
}
