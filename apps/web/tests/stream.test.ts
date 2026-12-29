import { expect, it, vi, afterEach } from "vitest";
import { streamRun } from "@/lib/api";
afterEach(() => vi.unstubAllGlobals());
it("reconnects at the last complete event without repeating a paid request", async () => {
  const frames = (data: string) =>
    new Response(data, { headers: { "Content-Type": "text/event-stream" } });
  const transport = vi
    .fn()
    .mockResolvedValueOnce(
      frames(
        'id: 1\nevent: planning\ndata: {"step":"planning"}\n\nid: 2\ndata: {"step":',
      ),
    )
    .mockResolvedValueOnce(
      frames(': keepalive\n\nid: 2\ndata: {"step":"done"}\n\n'),
    );
  vi.stubGlobal("fetch", transport);
  const connection = vi.fn(),
    update = vi.fn();
  await streamRun(
    "/api/projects/camera",
    "edit",
    {},
    new AbortController().signal,
    update,
    connection,
  );
  expect(update.mock.calls.map(([data]) => data.step)).toEqual([
    "planning",
    "done",
  ]);
  expect(connection.mock.calls).toEqual([[true], [false], [true]]);
  expect(transport.mock.calls[1][0]).toMatch(/\/runs\/[\da-f-]+\?after=1$/);
  expect(transport.mock.calls.map(([, options]) => options.method)).toEqual([
    "POST",
    "GET",
  ]);
});
