import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

test("MCP Apps viewer loads a project GLB and returns to the studio", async ({
  page,
  request,
}) => {
  const base = "http://localhost:8787";
  const signed = await request.post(
    "http://localhost:8788/__forgen_test_token",
    {
      headers: { origin: "http://localhost:4173" },
      data: "viewer@example.org",
    },
  );
  const headers = { authorization: "Bearer " + (await signed.text()) };
  const data = async (path: string, body: object) => {
    const r = await request.post(base + path, { headers, data: body });
    expect(r.ok()).toBe(true);
    return r.json();
  };
  const { token } = await data("/api/account/mcp", {
    name: "Widget",
    scopes: ["read", "export"],
  });
  const { id } = await data("/api/projects", { name: "Angle cleat" });
  const entry = await (
    await request.get(base + "/api/library/angle-cleat")
  ).json();
  await data("/api/projects/" + id + "/versions", {
    script: entry.script,
    units: entry.units,
  });
  const client = new Client({ name: "widget-host", version: "0.2.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { authorization: "Bearer " + token } },
      }),
    );
    const tool = (await client.listTools()).tools.find(
      (t) => t.name === "get_project",
    )!;
    const uri = String(tool._meta?.["openai/outputTemplate"]);
    const resource = (await client.readResource({ uri })).contents[0];
    if (!("text" in resource)) throw Error("Expected a text widget resource");
    const result = await client.callTool({
      name: "get_project",
      arguments: { projectId: id },
    });
    expect(result.isError).toBeFalsy();
    await page.setContent(
      '<iframe sandbox="allow-scripts" width="600" height="490" title="Forgen"></iframe>',
    );
    await page.evaluate(
      ({ html, result }) => {
        const frame = document.querySelector("iframe")!;
        window.addEventListener("message", (e) => {
          if (e.source !== frame.contentWindow) return;
          const { method, id, params } = e.data;
          const send = (packet: object) =>
            frame.contentWindow!.postMessage(
              { jsonrpc: "2.0", ...packet },
              "*",
            );
          if (method === "ui/initialize")
            send({
              id,
              result: {
                protocolVersion: params.protocolVersion,
                hostInfo: { name: "Forgen test", version: "1.0.0" },
                hostCapabilities: { openLinks: {} },
                hostContext: {},
              },
            });
          if (method === "ui/notifications/initialized")
            send({ method: "ui/notifications/tool-result", params: result });
          if (method === "ui/open-link") {
            frame.dataset.target = params.url;
            send({ id, result: {} });
          }
        });
        frame.srcdoc = html;
      },
      { html: resource.text, result },
    );
    const frame = page.frameLocator("iframe");
    await expect(frame.locator("strong")).toHaveText("Angle cleat", {
      timeout: 20000,
    });
    await expect(frame.locator("canvas")).toBeVisible({ timeout: 15000 });
    await frame.getByRole("button", { name: "Reset view" }).click();
    await frame.getByRole("button", { name: "Open in Forgen" }).click();
    await expect(page.locator("iframe")).toHaveAttribute(
      "data-target",
      "http://localhost:4173/app/p/" + id,
    );
  } finally {
    await client.close();
  }
});
