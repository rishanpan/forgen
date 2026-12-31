import { QueryClient, useQuery } from "@tanstack/react-query";
import type {
  Usage,
  Project,
  Version,
  ProgressEvent,
  Entry,
  CatalogItem,
} from "@forgen/shared";
const origin =
  (typeof document !== "undefined" &&
    document.querySelector<HTMLMetaElement>('meta[name="forgen-api"]')
      ?.content) ||
  "";
let getToken: () => Promise<string | null> = async () => null;
export function bindToken(read: typeof getToken) {
  getToken = read;
  return () => {
    if (getToken === read) getToken = async () => null;
  };
}
const url = (path: string) => origin + path;
export const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30000,
      retry: false,
      refetchOnWindowFocus: false,
      networkMode: "always",
    },
    mutations: { networkMode: "always" },
  },
});
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  signal?: AbortSignal,
) {
  if (!path.startsWith("/api/") || path.includes("\\"))
    throw new ApiError("Invalid API path", 400);
  const publicAsset =
    method === "GET" && /^\/api\/library(?:[/?]|$)/.test(path);
  const token = publicAsset
    ? null
    : await getToken().catch(() => {
        throw new ApiError("Session unavailable. Sign in again.", 401);
      });
  if (!publicAsset && !token) throw new ApiError("Sign in to continue", 401);
  const response = await fetch(url(path), {
    credentials: "omit",
    redirect: "error",
    method,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
  });
  if (!response.ok) {
    const json = await response.json().catch(() => null);
    throw new ApiError(
      json?.error ?? "The service is unavailable. Try again.",
      response.status,
    );
  }
  return response;
}
export async function api<T = void>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const response = await request(path, body, method);
  return response.status === 204 ? (undefined as T) : response.json();
}
export const useUsage = () =>
  useQuery({
    queryKey: ["usage"],
    queryFn: () => api<Usage>("/api/usage"),
    staleTime: 15000,
  });
export const useLibrary = () =>
  useQuery({
    queryKey: ["library"],
    queryFn: () => all<CatalogItem>("/api/library"),
    staleTime: 300000,
  });
export async function all<T>(path: string) {
  const rows: T[] = [];
  for (;;) {
    const batch = await api<T[]>(path + "?limit=100&offset=" + rows.length);
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
}
export const refresh = () => {
  for (const key of ["usage", "projects"])
    void client.invalidateQueries({ queryKey: [key] });
};
export type Start = {
  prompt?: string;
  image?: string;
  images?: string[];
  example?: string;
  name?: string;
  category?: string;
  detail?: import("@forgen/shared").Detail;
};
export async function createProject(start: Start) {
  const entry = start.example
    ? await api<Entry>("/api/library/" + start.example)
    : null;
  const name =
    start.name?.trim() ||
    entry?.title ||
    start.prompt?.trim().slice(0, 54) ||
    "Untitled project";
  const p = await api<Project>("/api/projects", { name });
  if (entry) {
    try {
      await api<Version>("/api/projects/" + p.id + "/versions", {
        script: entry.script,
        detail: entry.detail,
        kind:
          entry.category === "landscape"
            ? "landscape"
            : ["architecture", "interior"].includes(entry.category)
              ? "space"
              : ["mechanical", "gear-mechanism"].includes(entry.category)
                ? "engineering"
                : "model",
        units: entry.units,
        parentId: null,
        label: entry.title,
      });
    } catch (e) {
      refresh();
      throw e;
    }
  }
  if (start.prompt) {
    // Move the pending prompt without keeping two copies of a large reference.
    sessionStorage.removeItem("forgen.start");
    try {
      sessionStorage.setItem("forgen.prompt." + p.id, JSON.stringify(start));
    } catch {
      sessionStorage.setItem(
        "forgen.prompt." + p.id,
        JSON.stringify({
          ...start,
          image: undefined,
          images: undefined,
          missingReference: true,
        }),
      );
    }
  }
  refresh();
  return p.id;
}
export function remember(start: Start) {
  try {
    sessionStorage.setItem("forgen.start", JSON.stringify(start));
  } catch {
    throw Error("Browser storage is full. Remove the image and try again.");
  }
}
export function pending(): Start | null {
  return JSON.parse(sessionStorage.getItem("forgen.start") || "null");
}
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function streamRun(
  path: string,
  kind: "edit" | "generate",
  body: object,
  signal: AbortSignal,
  update: (data: ProgressEvent) => void,
  connection: (state: boolean) => void,
  runId = crypto.randomUUID(),
  resume = false,
) {
  let after = 0;
  for (let retry = 0; retry < 10; retry++) {
    signal.throwIfAborted();
    try {
      const res =
        retry || resume
          ? await request(
              path + "/runs/" + runId + "?after=" + after,
              undefined,
              "GET",
              signal,
            )
          : await request(
              path + "/" + kind,
              { ...body, runId },
              "POST",
              signal,
            );
      if (
        !res.body ||
        !res.headers.get("content-type")?.includes("text/event-stream")
      )
        throw new ApiError("The server did not return progress.", 502);
      connection(true);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop()!;
        for (const frame of frames) {
          const line = frame.match(/^data: (.+)$/m);
          if (!line) continue;
          const data: ProgressEvent = JSON.parse(line[1]);
          after = Number(frame.match(/^id: (\d+)/m)?.[1] ?? after + 1);
          if (data.step === "failed")
            throw new ApiError(data.error ?? "Modeling failed", 422);
          update(data);
          if (data.step === "done") return data;
        }
      }
    } catch (e) {
      if (
        signal.aborted ||
        (e instanceof ApiError && !(e.status === 404 && retry < 2))
      )
        throw e;
    }
    connection(false);
    await wait(Math.min(8000, 750 * 2 ** retry));
  }
  throw Error(
    "Connection lost. Reload to check the latest version before trying again.",
  );
}
