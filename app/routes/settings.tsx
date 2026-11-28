import { Link } from "react-router";
import type { Route } from "./+types/settings";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { ThemeToggle } from "~/components/theme-toggle";
import { agentHealth } from "~/.server/agent";
import { AGENT_NAME, DEFAULT_MODEL, MODELS, TOOLS } from "~/.server/agent-definition";
import { READABLE_TYPES } from "~/.server/documents";
import { DATA_DIR, MAX_UPLOAD_BYTES } from "~/.server/files";
import { LIBRARY_ROOT } from "~/.server/library";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Lupi — Settings" }];
}

/** Read-only view of how this server is configured. Secrets are never sent to the browser. */
export async function loader() {
  const health = await agentHealth();
  const cents = process.env.LUPI_SESSION_BUDGET_CENTS ?? "200";
  return {
    apiKey: Boolean(process.env.ANTHROPIC_API_KEY),
    agentId: process.env.LUPI_AGENT_ID ?? "",
    environmentId: process.env.LUPI_ENVIRONMENT_ID ?? "",
    budget: /^[1-9]\d*$/.test(cents) ? `$${(Number(cents) / 100).toFixed(2)}` : "$2.00",
    library: LIBRARY_ROOT,
    dataDir: DATA_DIR,
    agentName: AGENT_NAME,
    models: MODELS.map((m) => `${m.label}${m.id === DEFAULT_MODEL ? " (default)" : ""}`).join(", "),
    readable: READABLE_TYPES,
    tools: TOOLS.map((t) => t.name),
    maxUpload: `${MAX_UPLOAD_BYTES / 1024 / 1024} MB`,
    health: {
      state: health.state,
      version: "version" in health ? health.version : undefined,
      missing: "missing" in health ? health.missing : [],
      extra: "extra" in health ? health.extra : [],
      changed: "changed" in health ? health.changed : [],
      systemChanged: "systemChanged" in health ? health.systemChanged : false,
    },
  };
}

function Status({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={ok ? "pill pill-green" : "pill pill-orange"}>
      <span aria-hidden="true" className={ok ? "dot-swatch swatch-success" : "dot-swatch swatch-orange"} />
      {ok ? yes : no}
    </span>
  );
}

export default function Settings({ loaderData: s }: Route.ComponentProps) {
  const ready = s.apiKey && Boolean(s.agentId) && Boolean(s.environmentId);
  const h = s.health;
  const stale = h.state === "stale";
  return (
    <div className="viewer-app">
      <header className="viewer-bar">
        <Link to="/files" aria-label="Back to files" className="icon-btn">
          <Icon name="back" size={20} strokeWidth={2.2} />
        </Link>
        <Link to="/files" aria-label="Lupi home">
          <LupiMark size={30} />
        </Link>
        <div className="viewer-title">
          <h1 className="display-sm">Settings</h1>
        </div>
        <div className="viewer-actions">
          <ThemeToggle className="btn btn-outline btn-square btn-sm" />
        </div>
      </header>
      <main className="viewer-body settings">
        <section className="card settings-card">
          <div className="settings-head">
            <h2 className="display-sm">Agent</h2>
            {stale ? <Status ok={false} yes="" no="Out of date" /> : <Status ok={ready} yes="Ready" no="Not set up" />}
          </div>
          <dl className="meta-list">
            <dt>Anthropic API key</dt>
            <dd>
              <Status ok={s.apiKey} yes="Set" no="Missing" />
            </dd>
            <dt>Agent</dt>
            <dd className="mono small">
              {s.agentId || "—"}
              {h.version ? ` (version ${h.version})` : ""}
            </dd>
            <dt>Environment</dt>
            <dd className="mono small">{s.environmentId || "—"}</dd>
            <dt>Name</dt>
            <dd>{s.agentName}</dd>
            <dt>Models</dt>
            <dd>{s.models}. Pick one per chat in the chat header.</dd>
            <dt>Agent can read</dt>
            <dd className="small">{s.readable}</dd>
            <dt>Tools</dt>
            <dd className="mono small">{s.tools.join(", ")}</dd>
            <dt>Spend cap per chat</dt>
            <dd>{s.budget}</dd>
          </dl>
          {stale && (
            <div role="status" className="setup-banner small">
              <p>
                The deployed agent doesn't match this app's agent definition. Run <code>npm run agent:setup</code> to update the
                agent, then restart the server.
              </p>
              <ul>
                {h.missing.length > 0 && <li>Missing tools: {h.missing.join(", ")}</li>}
                {h.extra.length > 0 && <li>Old tools: {h.extra.join(", ")}</li>}
                {h.changed.length > 0 && <li>Changed tool descriptions: {h.changed.join(", ")}</li>}
                {h.systemChanged && <li>Changed system prompt</li>}
              </ul>
            </div>
          )}
          {ready && h.state === "unreachable" && (
            <p className="small muted">Couldn't read the deployed agent from the Anthropic API, so its version wasn't checked.</p>
          )}
          {!ready && (
            <p className="setup-banner small">
              Add <code>ANTHROPIC_API_KEY</code> to <code>.env</code>, run <code>npm run agent:setup</code>, then restart the server.
            </p>
          )}
        </section>
        <section className="card settings-card">
          <div className="settings-head">
            <h2 className="display-sm">Storage</h2>
          </div>
          <dl className="meta-list">
            <dt>Library folder</dt>
            <dd className="mono small">{s.library}</dd>
            <dt>App data (chats, trash, stars)</dt>
            <dd className="mono small">{s.dataDir}</dd>
            <dt>Upload limit</dt>
            <dd>{s.maxUpload} per file</dd>
          </dl>
          <p className="small muted">
            Change these with <code>LUPI_LIBRARY_DIR</code> and <code>LUPI_DATA_DIR</code> in <code>.env</code>. The agent can only see the library folder.
          </p>
        </section>
      </main>
    </div>
  );
}
