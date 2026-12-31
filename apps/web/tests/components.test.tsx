// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "@radix-ui/react-tooltip";
import { MemoryRouter } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { HistoryItem, Version } from "@forgen/shared";
import { Parameters, PartTree } from "@/studio/Inspector";
import { HistoryList, ExportDialog } from "@/studio/Dialogs";
import { useView, gizmoScript } from "@/studio/state";
import Auth from "@/pages/Auth";
import { bindToken, client } from "@/lib/api";

afterEach(() => {
  cleanup();
  client.clear();
  useView.getState().reset();
  vi.unstubAllGlobals();
});
function mount(node: ReactNode) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <Provider>{node}</Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const user = () => userEvent.setup();
const p = {
  name: "width",
  min: 5,
  max: 34,
  unit: "mm",
  step: 1,
  label: "Width",
  value: 15,
  group: "Body",
};
it("previews ranges while dragging and commits on release, including reset", async () => {
  const change = vi.fn();
  mount(
    <Parameters
      params={[p]}
      defaults={[{ ...p, value: 8 }]}
      change={change}
      busy={false}
    />,
  );
  const slider = screen.getByRole("slider");
  fireEvent.change(slider, { target: { value: "23" } });
  expect(change).toHaveBeenCalledWith("width", 23, false);
  fireEvent.pointerUp(slider);
  expect(change).toHaveBeenLastCalledWith("width", 23, true);
  const input = screen.getByLabelText("Width");
  fireEvent.change(input, { target: { value: 52 } });
  expect(input).toBeInvalid();
  fireEvent.blur(input);
  expect(input).toHaveValue(15);
  expect(change).toHaveBeenCalledTimes(2);
  await user().click(screen.getByLabelText("Reset Width"));
  expect(change).toHaveBeenLastCalledWith("width", 8, true);
});
it("synchronizes nested scene rows, selection, visibility and locks", async () => {
  const u = user();
  mount(
    <PartTree
      nodes={[
        {
          node: "rim",
          part: "rim",
          index: 0,
          group: "body/lens",
          instance: false,
        },
      ]}
      busy={false}
      remove={vi.fn()}
      rename={vi.fn()}
    />,
  );
  await u.click(screen.getByText("Lens"));
  expect(screen.queryByText("rim")).toBeNull();
  await u.click(screen.getByText("Lens"));
  await u.click(screen.getByText("rim"));
  expect(useView.getState().selected).toBe("rim");
  await u.click(screen.getByLabelText("Lock rim"));
  await u.click(screen.getByLabelText("Hide rim"));
  expect(useView.getState()).toMatchObject({
    selected: "",
    hidden: ["rim"],
    locked: ["rim"],
  });
  await u.click(screen.getByLabelText("Show rim"));
  expect(useView.getState().hidden).toEqual([]);
});
it("keeps parametric transforms and comments intact", () => {
  const script = "x = 10\nbase = box(3,3,3) | move(x,0,0)  # mount";
  const next = gizmoScript(
    { script } as Version,
    "base",
    "translate",
    [2, 1, -1],
    [0, 0, 0],
  );
  expect(next).toContain("move(x,0,0) | move(2, 1, -1)");
  expect(next).toContain("# mount");
});
it("identifies history origins and chooses an immutable version", async () => {
  const select = vi.fn();
  const newest: HistoryItem = {
    id: "two",
    label: "Revised",
    projectId: "camera",
    preview: "/two.png",
    glb: "/two.glb",
    createdAt: 300,
    parentId: "one",
    origin: "manual",
  };
  mount(
    <HistoryList
      items={[
        newest,
        {
          ...newest,
          id: "one",
          parentId: null,
          label: "Original",
          origin: "generate",
        },
      ]}
      select={select}
      chosen="two"
    />,
  );
  expect(screen.getAllByRole("button")[0]).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await user().click(screen.getByText("v1 · Original"));
  expect(select).toHaveBeenCalledWith("one");
});
it("offers ten formats and submits the selected part with matching export options", async () => {
  const u = user();
  const transport = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: "Export is busy" }, { status: 429 }),
    );
  bindToken(async () => "local");
  vi.stubGlobal("fetch", transport);
  mount(
    <ExportDialog
      version={
        {
          metadata: { units: "mm" },
          stats: { tris: 213944 },
          id: "one",
        } as Version
      }
      selected="rim"
      path="/api/projects/camera"
      close={vi.fn()}
    />,
  );
  expect(
    screen.getByLabelText("Format").querySelectorAll("option"),
  ).toHaveLength(10);
  expect(screen.getByText(/STEP, SVG and 3MF/)).toBeVisible();
  await u.selectOptions(screen.getByLabelText("Format"), "stl");
  await u.selectOptions(screen.getByLabelText("Geometry"), "rim");
  await u.click(screen.getByText("Prepare export"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Export is busy");
  expect(JSON.parse(transport.mock.calls[0][1].body)).toEqual({
    format: "stl",
    part: "rim",
    units: "mm",
    transparent: false,
    versionId: "one",
  });
});
it.each(["signup", "signin"] as const)(
  "explains the missing publishable key on %s",
  (mode) => {
    mount(<Auth mode={mode} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "VITE_CLERK_PUBLISHABLE_KEY",
    );
  },
);

it("shares a private preview, then revokes the URL after the last viewer leaves", async () => {
  const { Preview } = await import("@/components/Preview");
  const make = vi.fn(() => "blob:preview"),
    revoke = vi.fn();
  class TestURL extends URL {
    static createObjectURL = make;
    static revokeObjectURL = revoke;
  }
  vi.stubGlobal("URL", TestURL);
  const transport = vi.fn(
    async (_path: string, _options: RequestInit) =>
      new Response(new Blob(["image"])),
  );
  vi.stubGlobal("fetch", transport);
  const read = vi.fn(async () => "private");
  const cleanupToken = bindToken(read);
  const image = <Preview path="/api/projects/one/preview" alt="Model" />;
  const first = mount(image),
    second = mount(image);
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(1));
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    headers: { Authorization: "Bearer private" },
  });
  first.unmount();
  expect(revoke).not.toHaveBeenCalled();
  second.unmount();
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:preview"));
  mount(<Preview path="/api/library/lamp/preview" alt="Lamp" />);
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
  expect(transport.mock.calls[1][1].headers).not.toHaveProperty(
    "Authorization",
  );
  expect(read).toHaveBeenCalledTimes(1);
  cleanupToken();
});
