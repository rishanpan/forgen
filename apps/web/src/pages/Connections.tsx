import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Check, ChevronDown, Plus } from "lucide-react";
import { Button, Failure, Loading, Modal } from "@/components/ui";
import { api } from "@/lib/api";
import { message } from "@/lib/utils";
import "./connections.css";

const route = "/api/account/mcp";
type Token = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  lastUsed: number | null;
  expiresAt: number;
};
type Account = { url: string | null; tokens: Token[] };
const date = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });

function CopyValue({ label, value }: { label: string; value: string }) {
  const [status, set] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      set("Copied");
    } catch {
      set("Select the text and copy it manually.");
    }
  }
  return (
    <div>
      <div className="copy-value">
        <code tabIndex={0} aria-label={label}>
          {value}
        </code>
        <Button variant="quiet" aria-label={"Copy " + label} onClick={copy}>
          {status === "Copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <small role="status">{status}</small>
    </div>
  );
}

function Setup({ url }: { url: string }) {
  const snippet = JSON.stringify(
    { mcpServers: { forgen: { type: "http", url } } },
    null,
    2,
  );
  return (
    <>
      <p>
        Use this MCP URL to work with your projects. Generation and edits share
        your Forgen budget.
      </p>
      <CopyValue label="MCP URL" value={url} />
      <div className="client-setup">
        <details>
          <summary>
            ChatGPT <ChevronDown />
          </summary>
          <ol>
            <li>
              On the web, open Settings → Apps (or Connectors) → Advanced
              settings. Turn on Developer mode if your workspace allows it.
            </li>
            <li>
              Choose Create app, name it Forgen, paste the MCP URL and select
              OAuth.
            </li>
            <li>
              Sign in with Forgen, approve access and choose Forgen from the
              tools menu in a chat.
            </li>
          </ol>
        </details>
        <details>
          <summary>
            Claude <ChevronDown />
          </summary>
          <ol>
            <li>Open Settings → Connectors → Add custom connector.</li>
            <li>
              Enter Forgen and paste the MCP URL. Save and choose Connect.
            </li>
            <li>
              Sign in with Forgen and approve access. Enable the connector in
              your conversation.
            </li>
          </ol>
        </details>
        <details>
          <summary>
            Claude Code and Cursor <ChevronDown />
          </summary>
          <p>
            Add the Forgen entry to <code>.mcp.json</code> for Claude Code or{" "}
            <code>.cursor/mcp.json</code> for Cursor. Keep any existing servers.
          </p>
          <CopyValue label="MCP configuration" value={snippet} />
          <p>
            Restart the client and authorize Forgen in <code>/mcp</code> or
            Cursor’s MCP settings. For clients without OAuth, store a personal
            token in the client’s secret manager and send it as a Bearer token.
          </p>
        </details>
      </div>
    </>
  );
}

export function Connections() {
  const account = useQuery({
    queryKey: ["account", "mcp"],
    queryFn: () => api<Account>(route),
    staleTime: 0,
  });
  const [modal, setModal] = useState<"create" | Token | null>(null);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function close() {
    setSecret("");
    setError("");
    setModal(null);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (modal === "create") {
        const result = await api<{ token: string }>(route, {
          name: String(fields.get("name")).trim(),
          scopes: ["read", ...fields.getAll("scope")],
          days: Number(fields.get("days")),
        });
        setSecret(result.token);
      } else {
        await api(route + "/" + modal.id, undefined, "DELETE");
        setNotice("Revoked " + modal.name + ".");
        close();
      }
      await account.refetch();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const data = account.data;
  return (
    <section className="connections" aria-labelledby="connect-title">
      <h2 id="connect-title">Connect to ChatGPT / Claude</h2>
      {account.error ? (
        <Failure error={account.error} retry={account.refetch} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {data.url ? (
            <Setup url={data.url} />
          ) : (
            <p>
              Connections are disabled. The server administrator must configure
              the public API URL.
            </p>
          )}
          <div className="token-heading">
            <div>
              <h3>Personal API tokens</h3>
              <p>
                For MCP clients without OAuth. Give each client its own token.
              </p>
            </div>
            <Button disabled={!data.url} onClick={() => setModal("create")}>
              <Plus />
              Create token
            </Button>
          </div>
          <div role="status">{notice}</div>
          {!data.tokens.length ? (
            <small>No tokens created.</small>
          ) : (
            <ul className="token-list">
              {data.tokens.map((t) => (
                <li key={t.id}>
                  <div>
                    <strong>{t.name}</strong>
                    <p>
                      {t.scopes.join(" · ")} ·{" "}
                      {t.expiresAt <= Date.now() ? "Expired" : "Expires"}{" "}
                      {date(t.expiresAt)}
                    </p>
                    <small>
                      {t.lastUsed
                        ? "Last used " + date(t.lastUsed)
                        : "Never used"}{" "}
                      · Created {date(t.createdAt)}
                    </small>
                  </div>
                  <Button
                    variant="secondary"
                    aria-label={"Revoke " + t.name}
                    onClick={() => setModal(t)}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {modal && (
        <Modal
          title={
            secret
              ? "Save your token"
              : modal === "create"
                ? "Create personal token"
                : "Revoke token?"
          }
          close={close}
          busy={busy}
        >
          {secret ? (
            <div className="stack">
              <p>
                Copy it now. You won’t be able to see it again. Keep it out of
                prompts and shared files.
              </p>
              <CopyValue label="personal token" value={secret} />
              <Button onClick={close}>Done</Button>
            </div>
          ) : (
            <form onSubmit={submit} className="stack token-form">
              {modal === "create" ? (
                <>
                  <label>
                    Token name
                    <input
                      name="name"
                      required
                      maxLength={60}
                      pattern=".*\S.*"
                      autoComplete="off"
                    />
                  </label>
                  <fieldset>
                    <legend>Permissions</legend>
                    <label>
                      <input type="checkbox" disabled checked />
                      Read projects, previews and usage
                    </label>
                    <label>
                      <input type="checkbox" name="scope" value="write" />
                      Generate and edit models
                    </label>
                    <label>
                      <input type="checkbox" name="scope" value="export" />
                      Export files
                    </label>
                  </fieldset>
                  <label>
                    Expires after
                    <select name="days" defaultValue="30">
                      {[30, 90, 365].map((n) => (
                        <option key={n} value={n}>
                          {n} days
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <p>
                  Clients using <strong>{modal.name}</strong> will lose access
                  immediately. Previously issued download links may work for up
                  to 15 minutes.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="row">
                <Button variant="secondary" onClick={close} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={modal === "create" ? "primary" : "danger"}
                  busy={busy}
                >
                  {modal === "create" ? "Generate token" : "Revoke token"}
                </Button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </section>
  );
}
