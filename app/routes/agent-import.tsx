import { data, Form, Link, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/agent-import";
import { Icon } from "~/components/icons";
import { importPlatformSession, listPlatformSessions, platformErrorMessage, type SessionRow } from "~/.server/platform";
import { isSessionId } from "~/.server/session-import";

/**
 * /agent/import lists this app's sessions on the Claude Platform. "Import"
 * rebuilds a session as a saved chat and opens it; "Open" goes to a chat that
 * already holds the session. All platform calls run on the server.
 */
export async function loader() {
  try {
    return { sessions: await listPlatformSessions(), error: null as string | null };
  } catch (e) {
    return { sessions: [] as SessionRow[], error: platformErrorMessage(e) };
  }
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const sessionId = form.get("sessionId");
  if (!isSessionId(sessionId)) throw data("Invalid session id", { status: 400 });
  try {
    return redirect(`/agent/${await importPlatformSession(sessionId)}`);
  } catch (e) {
    return { error: platformErrorMessage(e), sessionId };
  }
}

export function meta() {
  return [{ title: "Lupi — Import from Claude Platform" }];
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

const STATUS: Record<string, { label: string; tone: string }> = {
  idle: { label: "Idle", tone: "pill-green" },
  running: { label: "Running", tone: "pill-blue" },
  rescheduling: { label: "Rescheduling", tone: "pill-blue" },
  terminated: { label: "Ended", tone: "pill-gray" },
  archived: { label: "Archived", tone: "pill-gray" },
};

export default function AgentImport({ loaderData, actionData }: Route.ComponentProps) {
  const { sessions, error } = loaderData;
  const nav = useNavigation();
  const pending = nav.state !== "idle" ? nav.formData?.get("sessionId") : null;
  const newOnes = sessions.filter((s) => !s.chatId);
  const inApp = sessions.filter((s) => s.chatId);

  return (
    <main className="chat import-page">
      <header className="chat-header">
        <div className="chat-title">
          <h1 className="display-sm">Import from Claude Platform</h1>
          <span className="small muted">Sessions this app's agent ran on platform.claude.com</span>
        </div>
      </header>
      <div className="transcript">
        <div className="transcript-inner import-body">
          {error && (
            <p role="alert" className="agent-error">
              {error}
            </p>
          )}
          {actionData?.error && (
            <p role="alert" className="agent-error">
              Couldn't import that session: {actionData.error}
            </p>
          )}
          {!error && sessions.length === 0 && (
            <p className="muted">No platform sessions for this app's agent yet. Chats you start here also show up on the platform.</p>
          )}
          {newOnes.length > 0 && <SessionList title="Not in the app yet" rows={newOnes} pending={pending} />}
          {inApp.length > 0 && <SessionList title="Already in the app" rows={inApp} pending={pending} />}
        </div>
      </div>
    </main>
  );
}

function SessionList({ title, rows, pending }: { title: string; rows: SessionRow[]; pending: unknown }) {
  return (
    <section aria-label={title} className="import-section">
      <h2 className="eyebrow">{title}</h2>
      <ul className="import-list card">
        {rows.map((s) => {
          const st = STATUS[s.status] ?? { label: s.status, tone: "pill-gray" };
          const busy = pending === s.id;
          return (
            <li key={s.id} className="import-row">
              <div className="import-text">
                <span className="strong truncate">{s.title}</span>
                <span className="small muted">
                  Started {when(s.createdAt)} · Updated {when(s.updatedAt)}
                </span>
                <span className="small muted mono truncate">{s.id}</span>
              </div>
              <span className={`pill ${st.tone}`}>{st.label}</span>
              {s.origin === "app" && <span className="pill pill-gray">Started in app</span>}
              {s.movedOn && <span className="pill pill-gray">Continued in a new session</span>}
              <div className="import-actions">
                {s.chatId && (
                  <Link to={`/agent/${s.chatId}`} className="btn btn-outline btn-sm">
                    Open
                  </Link>
                )}
                {s.origin !== "app" && !s.movedOn && (
                  <Form method="post">
                    <button
                      type="submit"
                      name="sessionId"
                      value={s.id}
                      className={s.chatId ? "btn btn-outline btn-sm" : "btn btn-primary btn-sm"}
                      disabled={busy}
                      title={s.chatId ? "Load the latest events from the platform" : undefined}
                    >
                      {busy && <Icon name="spinner" size={14} className="spin" />}
                      {s.chatId ? "Re-import" : "Import"}
                    </button>
                  </Form>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
