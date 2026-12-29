import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Box,
  Copy,
  Ellipsis,
  Library,
  PenLine,
  Plus,
  Trash2,
} from "lucide-react";
import { Shell, useStart } from "@/components/Shell";
import {
  Failure,
  Button,
  Modal,
  Menu,
  Action,
  Separator,
  Skeleton,
} from "@/components/ui";
import { all, api, refresh } from "@/lib/api";
import { time } from "@/lib/utils";
import type { ProjectCard } from "@forgen/shared";
import { Render, SearchBox } from "./Library";
type Dialog =
  { type: "new" } | { type: "rename" | "delete" | "duplicate"; p: ProjectCard };
export default function Projects() {
  const query = useQuery({
    queryKey: ["projects"],
    queryFn: () => all<ProjectCard>("/api/projects"),
  });
  const [q, search] = useState(""),
    [sort, order] = useState("updated"),
    [dialog, show] = useState<Dialog>(),
    [prompt, describe] = useState("");
  const start = useStart();
  const rows = (query.data ?? [])
    .filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : sort === "created"
          ? b.createdAt - a.createdAt
          : b.updatedAt - a.updatedAt,
    );
  const change = useMutation({
    mutationFn: async (name: string) => {
      if (!dialog || dialog.type === "new") return;
      const path = "/api/projects/" + dialog.p.id;
      if (dialog.type === "delete") await api(path, undefined, "DELETE");
      else if (dialog.type === "duplicate")
        await api(path + "/duplicate", { name });
      else await api(path, { name }, "PATCH");
    },
    onSuccess: () => {
      show(undefined);
      refresh();
    },
  });
  function open(d: Dialog) {
    change.reset();
    start.setError(null);
    show(d);
  }
  const create = (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void start.start({ prompt: prompt.trim() });
      }}
    >
      <textarea
        aria-label="Project prompt"
        placeholder="Describe what you want to create…"
        value={prompt}
        onChange={(e) => describe(e.target.value)}
        maxLength={6000}
        rows={3}
      />
      <div className="row between">
        <Link to="/library" className="row textlink">
          <Library />
          From library
        </Link>
        <Button type="submit" busy={start.busy}>
          {prompt.trim() ? "Create from prompt" : "Blank project"}
          <ArrowUpRight />
        </Button>
      </div>
      {start.error != null && <Failure error={start.error} />}
    </form>
  );
  return (
    <Shell>
      <div className="wrap page">
        <div className="row between">
          <h1>Projects</h1>
          <Button onClick={() => open({ type: "new" })}>
            <Plus />
            New project
          </Button>
        </div>
        {!!query.data?.length && (
          <div className="row filters">
            <SearchBox label="Search projects" value={q} onChange={search} />
            <select
              aria-label="Sort projects"
              value={sort}
              onChange={(e) => order(e.target.value)}
            >
              <option value="updated">Last edited</option>
              <option value="created">Date created</option>
              <option value="name">Name A–Z</option>
            </select>
            <small className="push">
              {rows.length} {rows.length === 1 ? "project" : "projects"}
            </small>
          </div>
        )}
        {query.isPending ? (
          <Skeleton />
        ) : query.error ? (
          <Failure error={query.error} retry={query.refetch} />
        ) : !query.data.length ? (
          <div className="empty">
            <Box />
            <h2>Start your first model</h2>
            {!dialog && create}
          </div>
        ) : !rows.length ? (
          <p>No projects match this search.</p>
        ) : (
          <div className="cards">
            {rows.map((p) => (
              <article key={p.id} className="project">
                <Link to={"/app/p/" + p.id}>
                  <div className="art">
                    {p.preview ? (
                      <Render id={p.reference} fallback={p.preview} />
                    ) : (
                      <Box />
                    )}
                  </div>
                  <div className="caption">
                    <strong>{p.name}</strong>
                    <small>{time(p.updatedAt)}</small>
                  </div>
                </Link>
                <Menu label={"Options for " + p.name} trigger={<Ellipsis />}>
                  <Action onSelect={() => open({ p, type: "rename" })}>
                    <PenLine />
                    Rename
                  </Action>
                  <Action onSelect={() => open({ p, type: "duplicate" })}>
                    <Copy />
                    Duplicate
                  </Action>
                  <Separator />
                  <Action
                    className="destructive"
                    onSelect={() => open({ p, type: "delete" })}
                  >
                    <Trash2 />
                    Delete
                  </Action>
                </Menu>
              </article>
            ))}
          </div>
        )}
        {dialog && (
          <Modal
            close={() => show(undefined)}
            busy={start.busy || change.isPending}
            title={
              {
                new: "New project",
                rename: "Rename project",
                duplicate: "Duplicate project",
                delete: "Delete project?",
              }[dialog.type]
            }
          >
            {dialog.type === "new" ? (
              create
            ) : (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  change.mutate(
                    String(
                      new FormData(e.currentTarget).get("name") ?? "",
                    ).trim(),
                  );
                }}
              >
                {dialog.type === "delete" ? (
                  <p>
                    Delete “{dialog.p.name}” and all its versions? This cannot
                    be undone.
                  </p>
                ) : (
                  <label>
                    Project name
                    <input
                      name="name"
                      required
                      maxLength={120}
                      defaultValue={
                        dialog.type === "duplicate"
                          ? dialog.p.name.slice(0, 115) + " copy"
                          : dialog.p.name
                      }
                    />
                  </label>
                )}
                {change.error && <Failure error={change.error} />}
                <div className="row end">
                  <Button variant="secondary" onClick={() => show(undefined)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant={dialog.type === "delete" ? "danger" : "primary"}
                    busy={change.isPending}
                  >
                    {dialog.type === "delete"
                      ? "Delete project"
                      : dialog.type === "duplicate"
                        ? "Duplicate"
                        : "Save changes"}
                  </Button>
                </div>
              </form>
            )}
          </Modal>
        )}
      </div>
    </Shell>
  );
}
