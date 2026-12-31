import { expect, it, vi, afterEach } from "vitest";
import { bindToken, streamRun } from "@/lib/api";
afterEach(() => vi.unstubAllGlobals());
it("reconnects at the last complete event without repeating a paid request", async () => {
  let calls = 0;
  bindToken(async () => "local" + ++calls);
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
  expect(transport.mock.calls.map(([, o]) => o.headers.Authorization)).toEqual([
    "Bearer local1",
    "Bearer local2",
  ]);
  expect(connection.mock.calls).toEqual([[true], [false], [true]]);
  expect(transport.mock.calls[1][0]).toMatch(/\/runs\/[\da-f-]+\?after=1$/);
  expect(transport.mock.calls.map(([, options]) => options.method)).toEqual([
    "POST",
    "GET",
  ]);
});
