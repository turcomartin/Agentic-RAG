import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useFetcher, useLocation } from "react-router";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { ThemeToggle } from "~/components/theme-toggle";
import type { Route } from "./+types/agent-layout";
import type { loader as importLoader } from "./agent-import";
import { CHATS } from "~/data/chats";
import { listChats } from "~/.server/chats";

export async function loader() {
  return { saved: await listChats() };
}

/** Dark nav rail shared by every agent conversation. */
export default function AgentLayout({ loaderData }: Route.ComponentProps) {
  const saved = loaderData.saved.filter((c) => !CHATS.some((d) => d.id === c.id));
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => setHistoryOpen(false), [location.pathname]);

  // Platform sessions not in the app yet, loaded when the menu opens.
  const platform = useFetcher<typeof importLoader>();
  useEffect(() => {
    if (historyOpen && platform.state === "idle") platform.load("/agent/import");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyOpen]);
  const notImported = (platform.data?.sessions ?? []).filter((s) => !s.chatId);

  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!historyRef.current?.contains(e.target as Node)) setHistoryOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setHistoryOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [historyOpen]);

  return (
    <div className="app agent-app">
      <nav aria-label="Main" className="rail">
        <Link to="/files" className="rail-logo" aria-label="Lupi home">
          <LupiMark size={36} inverse />
        </Link>
        <NavLink to="/files" aria-label="My files" className="rail-btn">
          <Icon name="folder" size={20} />
        </NavLink>
        <NavLink to="/agent" aria-label="Agent" className="rail-btn">
          <Icon name="sparkle" size={20} />
        </NavLink>
        <div className="rail-history" ref={historyRef}>
          <button
            type="button"
            aria-label="Conversation history"
            aria-expanded={historyOpen}
            aria-controls="history-menu"
            className="rail-btn"
            onClick={() => setHistoryOpen((o) => !o)}
          >
            <Icon name="clock" size={20} />
          </button>
          {historyOpen && (
            <div id="history-menu" className="popover" role="menu" aria-label="Conversations">
              <NavLink to="/agent/new" role="menuitem" className="popover-item popover-new">
                <span className="strong">+ New chat</span>
              </NavLink>
              <span className="eyebrow">Your conversations</span>
              {saved.length === 0 && <span className="small muted popover-empty">Chats you start are saved here.</span>}
              {saved.map((c) => (
                <NavLink key={c.id} to={`/agent/${c.id}`} role="menuitem" className="popover-item">
                  <span className="strong truncate">{c.title}</span>
                  <span className="small muted">
                    {new Date(c.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </span>
                </NavLink>
              ))}
              {notImported.length > 0 && (
                <>
                  <span className="eyebrow">On Claude Platform, not imported</span>
                  {notImported.slice(0, 3).map((s) => (
                    <Link key={s.id} to="/agent/import" role="menuitem" className="popover-item">
                      <span className="strong truncate">{s.title}</span>
                      <span className="small muted">
                        {new Date(s.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    </Link>
                  ))}
                </>
              )}
              <NavLink to="/agent/import" role="menuitem" className="popover-item popover-import">
                <span className="strong">Import from Claude Platform</span>
                <span className="small muted">
                  {notImported.length > 0 ? `${notImported.length} session${notImported.length === 1 ? "" : "s"} not in the app yet` : "Open your platform sessions here"}
                </span>
              </NavLink>
              <span className="eyebrow">Examples</span>
              {CHATS.map((c) => (
                <NavLink key={c.id} to={`/agent/${c.id}`} role="menuitem" className="popover-item">
                  <span className="strong">{c.title}</span>
                  <span className="small muted">{c.workspace}</span>
                </NavLink>
              ))}
            </div>
          )}
        </div>
        <div className="rail-bottom">
          <ThemeToggle className="rail-btn" />
          <NavLink to="/settings" aria-label="Settings" className="rail-btn">
            <Icon name="settings" size={20} />
          </NavLink>
          <span aria-label="Your account" role="img" className="avatar avatar-solid">
            MR
          </span>
        </div>
      </nav>
      <Outlet />
    </div>
  );
}
