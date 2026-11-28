import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router";
import { AgentChart } from "./chart";
import { AgentTurn, UserMessage } from "./transcripts";
import { parseChart, type ChartSpec } from "~/data/chart";
import type { Tone } from "~/data/library";
import { baseName } from "~/data/library";

/* Mirrors AgentStreamEvent in app/.server/agent.ts (kept separate so no server code reaches the client). */
type StreamEvent =
  | { type: "session"; id: string; agentVersion?: number; restarted?: string; notice?: string }
  | { type: "status"; text: string }
  | { type: "step"; id: string; tool: string; target: string; state: "running" | "done" | "error"; detail?: string }
  | { type: "text_delta"; id: string; index: number; text: string }
  | { type: "text"; id: string; text: string }
  | { type: "file_created"; path: string }
  | { type: "chart"; id: string; spec: ChartSpec }
  | { type: "error"; message: string }
  | { type: "done" };

/** One agent message: streamed as a preview, then replaced by the final text. */
type Segment = { id: string; parts: string[]; final: boolean };

type Step = { id: string; tool: string; target: string; state: "running" | "done" | "error"; detail?: string };

export type LiveTurn = {
  id: number;
  message: string;
  files: string[];
  status: string;
  steps: Step[];
  segments: Segment[];
  charts: { id: string; spec: ChartSpec }[];
  /** Text segments and charts in the order they arrived: "t:<id>" or "c:<id>". */
  order: string[];
  created: string[];
  error?: string;
  /** e.g. "The agent was updated. This chat continues in a new session." */
  notice?: string;
  done: boolean;
  /** Loaded from a saved chat: show at once, no typing effect. */
  restored?: boolean;
};

/** Saved form of a turn (mirrors SavedTurn in app/.server/chats.ts). */
export type SavedTurn = {
  id: number;
  message: string;
  files: string[];
  steps: Step[];
  answer: string;
  /** Text and charts in order. Older saved chats only have `answer`. */
  blocks?: SavedBlock[];
  created: string[];
  error?: string;
  stopped?: boolean;
  notice?: string;
};
export type SavedBlock = { type: "text"; text: string } | { type: "chart"; spec: ChartSpec };

const segText = (s: Segment) => s.parts.filter(Boolean).join("\n\n");

export const turnAnswer = (t: LiveTurn) => t.segments.map(segText).filter(Boolean).join("\n\n");

export function fromSaved(t: SavedTurn): LiveTurn {
  const segments: Segment[] = [];
  const charts: LiveTurn["charts"] = [];
  const order: string[] = [];
  const blocks: SavedBlock[] = t.blocks ?? (t.answer ? [{ type: "text", text: t.answer }] : []);
  blocks.forEach((b, i) => {
    const id = `saved-${t.id}-${i}`;
    if (b.type === "text") {
      segments.push({ id, parts: [b.text], final: true });
      order.push(`t:${id}`);
    } else {
      const parsed = parseChart(b.spec);
      if ("spec" in parsed) {
        charts.push({ id, spec: parsed.spec });
        order.push(`c:${id}`);
      }
    }
  });
  return {
    id: t.id,
    message: t.message,
    files: t.files,
    status: t.stopped ? "Stopped" : "",
    steps: t.steps,
    segments,
    charts,
    order,
    created: t.created,
    error: t.error,
    notice: t.notice,
    done: true,
    restored: true,
  };
}

function toSaved(t: LiveTurn): SavedTurn {
  return {
    id: t.id,
    message: t.message,
    files: t.files,
    steps: t.steps.map((s) => (s.state === "running" ? { ...s, state: "error", detail: "Stopped" } : s)),
    answer: turnAnswer(t),
    blocks: t.order.flatMap((key): SavedBlock[] => {
      const id = key.slice(2);
      if (key.startsWith("c:")) {
        const c = t.charts.find((x) => x.id === id);
        return c ? [{ type: "chart", spec: c.spec }] : [];
      }
      const seg = t.segments.find((x) => x.id === id);
      const text = seg ? segText(seg) : "";
      return text ? [{ type: "text", text }] : [];
    }),
    created: t.created,
    error: t.error,
    stopped: t.status === "Stopped" || undefined,
    notice: t.notice,
  };
}

/**
 * Sends messages to /api/agent and folds the streamed events into turns.
 * One Managed Agents session per conversation; its id is kept here and saved
 * with the conversation after every reply.
 */
export function useAgentChat({
  chatId,
  title,
  initialTurns = [],
  initialSessionId,
  initialSessionModel,
  initialSessionAgentVersion,
  initialSessionEnded = false,
  model,
  onFileCreated,
  onSaved,
}: {
  chatId: string;
  title: string;
  initialTurns?: SavedTurn[];
  initialSessionId?: string;
  /** The model the saved session runs on. */
  initialSessionModel?: string;
  /** The agent version the saved session was created on. */
  initialSessionAgentVersion?: number;
  /** The saved session was terminated or archived; the next message starts a new one. */
  initialSessionEnded?: boolean;
  /** The model picked in the UI for the next message. */
  model: string;
  onFileCreated?: () => void;
  onSaved?: () => void;
}) {
  const [turns, setTurnsState] = useState<LiveTurn[]>(() => initialTurns.map(fromSaved));
  const turnsRef = useRef(turns);
  const [running, setRunning] = useState(false);
  const sessionId = useRef<string | undefined>(initialSessionId);
  // A session's model is fixed. Changing model starts a new session that gets the earlier turns as text.
  const sessionModel = useRef<string | undefined>(initialSessionId ? initialSessionModel : undefined);
  const sessionAgentVersion = useRef<number | undefined>(initialSessionId ? initialSessionAgentVersion : undefined);
  const [sessionEnded, setSessionEnded] = useState(Boolean(initialSessionId && initialSessionEnded));
  const endedRef = useRef(sessionEnded);
  // Files the current session has already received. Each file is sent once per session,
  // so a PDF is not attached again with every message.
  const [sentFiles, setSentFiles] = useState<string[]>(() =>
    // An ended session gets nothing more; the next message starts a new one that gets every file.
    initialSessionId && !initialSessionEnded ? [...new Set(initialTurns.flatMap((t) => t.files))] : [],
  );
  const sentRef = useRef(sentFiles);
  const abortRef = useRef<AbortController | null>(null);
  const cbRef = useRef({ onFileCreated, onSaved });
  cbRef.current = { onFileCreated, onSaved };

  useEffect(() => () => abortRef.current?.abort(), []);

  const update = (id: number, fn: (t: LiveTurn) => LiveTurn) => {
    turnsRef.current = turnsRef.current.map((t) => (t.id === id ? fn(t) : t));
    setTurnsState(turnsRef.current);
  };

  const save = async (context: string[]) => {
    const all = turnsRef.current;
    const first = all[0]?.message ?? "";
    const chatTitle = title === "New chat" ? first.replace(/\s+/g, " ").slice(0, 60) + (first.length > 60 ? "…" : "") : title;
    try {
      const res = await fetch(`/api/chats/${chatId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: chatTitle,
          sessionId: sessionId.current,
          sessionModel: sessionModel.current,
          sessionAgentVersion: sessionAgentVersion.current,
          sessionEnded: endedRef.current,
          model,
          context,
          turns: all.map(toSaved),
        }),
      });
      if (res.ok) cbRef.current.onSaved?.();
    } catch {
      // Saving is best effort; the chat still works.
    }
  };

  const send = useCallback(
    async (message: string, context: string[]) => {
      const id = Date.now();
      // The earlier turns go along with every message. The server uses them only
      // when it starts a new session: after a model switch, an agent update, an
      // ended (imported) session, or when the old session is gone.
      const prior = turnsRef.current.map((t) => ({ message: t.message, answer: turnAnswer(t) }));
      if (sessionId.current && (sessionModel.current !== model || endedRef.current)) {
        sessionId.current = undefined;
        sessionAgentVersion.current = undefined;
      }
      // A new session has seen nothing yet; send it every file in context.
      if (!sessionId.current) sentRef.current = [];
      const newFiles = context.filter((f) => !sentRef.current.includes(f));
      turnsRef.current = [
        ...turnsRef.current,
        { id, message, files: newFiles, status: "Thinking", steps: [], segments: [], charts: [], order: [], created: [], done: false },
      ];
      setTurnsState(turnsRef.current);
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;

      const apply = (ev: StreamEvent) => {
        switch (ev.type) {
          case "session":
            if (ev.id !== sessionId.current) sessionModel.current = model;
            sessionId.current = ev.id;
            sessionAgentVersion.current = ev.agentVersion ?? sessionAgentVersion.current;
            if (ev.notice) update(id, (t) => ({ ...t, notice: ev.notice }));
            endedRef.current = false;
            setSessionEnded(false);
            // The message reached the session. After a server-side restart the new
            // session got every file in context, not only the new ones.
            sentRef.current = [...new Set([...(ev.restarted ? [] : sentRef.current), ...(ev.restarted ? context : newFiles)])];
            setSentFiles(sentRef.current);
            break;
          case "chart": {
            // The server already checked the spec; check again so the page never trusts the stream alone.
            const parsed = parseChart(ev.spec);
            if (!("spec" in parsed)) break;
            update(id, (t) =>
              t.charts.some((c) => c.id === ev.id)
                ? t
                : { ...t, charts: [...t.charts, { id: ev.id, spec: parsed.spec }], order: [...t.order, `c:${ev.id}`] },
            );
            break;
          }
          case "status":
            update(id, (t) => ({ ...t, status: ev.text }));
            break;
          case "step":
            update(id, (t) => {
              const exists = t.steps.some((s) => s.id === ev.id);
              const step: Step = { id: ev.id, tool: ev.tool, target: ev.target, state: ev.state, detail: ev.detail };
              return { ...t, steps: exists ? t.steps.map((s) => (s.id === ev.id ? step : s)) : [...t.steps, step] };
            });
            break;
          case "text_delta":
            update(id, (t) => {
              const seg = t.segments.find((s) => s.id === ev.id);
              if (seg?.final) return t;
              const parts = [...(seg?.parts ?? [])];
              parts[ev.index] = (parts[ev.index] ?? "") + ev.text;
              const next: Segment = { id: ev.id, parts, final: false };
              return seg
                ? { ...t, segments: t.segments.map((s) => (s.id === ev.id ? next : s)) }
                : { ...t, segments: [...t.segments, next], order: [...t.order, `t:${ev.id}`] };
            });
            break;
          case "text":
            update(id, (t) => {
              const next: Segment = { id: ev.id, parts: [ev.text], final: true };
              const exists = t.segments.some((s) => s.id === ev.id);
              return exists
                ? { ...t, segments: t.segments.map((s) => (s.id === ev.id ? next : s)) }
                : { ...t, segments: [...t.segments, next], order: [...t.order, `t:${ev.id}`] };
            });
            break;
          case "file_created":
            update(id, (t) => ({ ...t, created: [...t.created, ev.path] }));
            cbRef.current.onFileCreated?.();
            break;
          case "error":
            update(id, (t) => ({ ...t, error: ev.message }));
            break;
          case "done":
            update(id, (t) => ({ ...t, done: true }));
            break;
        }
      };

      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message,
            // Only files this session hasn't seen. `allContext` is used if the
            // server must start a new session (agent update, session gone).
            context: newFiles,
            allContext: context,
            sessionId: sessionId.current,
            sessionAgentVersion: sessionAgentVersion.current,
            title,
            model,
            prior,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`Request failed (${res.status})`);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let nl: number;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line) apply(JSON.parse(line) as StreamEvent);
          }
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          update(id, (t) => ({ ...t, error: t.error ?? "Couldn't reach the agent. Check that the server is running." }));
        } else {
          update(id, (t) => ({ ...t, status: "Stopped" }));
        }
      } finally {
        update(id, (t) => ({ ...t, done: true }));
        setRunning(false);
        abortRef.current = null;
        void save(context);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [title, chatId, model],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  /** Files the agent is reading right now (for the navigator highlight). */
  const last = turns.at(-1);
  const readingFiles =
    running && last ? last.steps.filter((s) => s.state === "running" && s.tool === "Read").map((s) => s.target) : [];

  return { turns, running, send, stop, readingFiles, sentFiles, sessionEnded };
}

/**
 * Reveals `target` a few characters per frame so text that arrives in one big
 * chunk still reads as typing. Speeds up with the backlog, so it never lags far
 * behind; shows everything at once for reduced-motion users.
 */
function useSmoothText(target: string, instant = false) {
  const [shown, setShown] = useState(instant ? target.length : 0);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    if (shown >= target.length) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(target.length);
      return;
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      // Time-based so a throttled (background) tab doesn't fall behind.
      const frames = Math.max(1, (now - last) / 16.7);
      last = now;
      setShown((n) => {
        const backlog = targetRef.current.length - n;
        if (backlog <= 0) return n;
        if (document.hidden) return targetRef.current.length;
        // ~3 chars/frame minimum; large backlogs drain in well under a second.
        return n + Math.ceil(Math.max(3, backlog / 12) * frames);
      });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // Restart only when there is new text to reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, shown >= target.length]);

  return target.slice(0, Math.min(shown, target.length));
}

const TOOL_ICON: Record<string, string> = {
  "Opened folder": "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  Read: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  "Searched for": "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4",
  Checked: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 8h.01M11 12h1v4h1",
  Created: "M12 5v14M5 12h14",
  Charted: "M4 20V10M10 20V4M16 20v-8M22 20H2",
};
const TOOL_TONE: Record<string, Tone> = {
  "Opened folder": "gray",
  Read: "blue",
  "Searched for": "gray",
  Checked: "gray",
  Created: "orange",
  Charted: "blue",
};

export const viewHref = (path: string, lines?: string) =>
  `/files/view?path=${encodeURIComponent(path)}${lines ? `&lines=${lines}` : ""}`;

/**
 * Turn the agent's [path] and [path:line] citations into links that open the
 * file at the cited lines. Only paths that exist in the library are linked.
 */
export function linkCitations(text: string, isFile: (key: string) => boolean) {
  return text.replace(
    /\[([^\[\]\n#]+?)(?::(\d+)(?:[-–](\d+))?|#page=(\d+))?\](?!\()/g,
    (all, rawPath: string, a?: string, b?: string, page?: string) => {
      const key = rawPath.trim().replace(/^`|`$/g, "").replace(/^\/+/, "");
      if (!isFile(key)) return all;
      const lines = a ? (b ? `${a}-${b}` : a) : undefined;
      const label = `${baseName(key)}${lines ? `:${lines}` : page ? ` p.${page}` : ""}`;
      return `[${label}](${viewHref(key, lines)}${page ? `&page=${page}` : ""})`;
    },
  );
}

/** Markdown with in-app links rendered as citation chips. */
export function AgentMarkdown({ text, toneFor }: { text: string; toneFor: (key: string) => Tone }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href = "", children }) => {
          if (href.startsWith("/files/view?")) {
            const p = new URLSearchParams(href.split("?")[1]).get("path") ?? "";
            return (
              <Link to={href} className={`cite tone-${toneFor(p)}`}>
                {children}
              </Link>
            );
          }
          return (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          );
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

/** One agent message, revealed smoothly while it streams. */
function TextBlock({
  text,
  live,
  instant,
  isFile,
  toneFor,
}: {
  text: string;
  live: boolean;
  instant?: boolean;
  isFile: (key: string) => boolean;
  toneFor: (key: string) => Tone;
}) {
  const visible = useSmoothText(text, instant);
  const streaming = live || visible.length < text.length;
  if (!visible) return null;
  return (
    <div className={streaming ? "prose markdown streaming" : "prose markdown rise"} aria-busy={streaming}>
      <AgentMarkdown text={streaming ? visible : linkCitations(visible, isFile)} toneFor={toneFor} />
    </div>
  );
}

export function LiveAgentTurn({
  turn,
  toneFor,
  isFile = () => false,
}: {
  turn: LiveTurn;
  toneFor: (key: string) => Tone;
  isFile?: (key: string) => boolean;
}) {
  const active = !turn.done;
  const answer = turnAnswer(turn);
  const hasContent = Boolean(answer) || turn.charts.length > 0;
  return (
    <>
      <UserMessage files={turn.files.map((key) => ({ name: baseName(key), tone: toneFor(key) }))}>{turn.message}</UserMessage>
      {turn.notice && (
        <p role="status" className="session-notice small muted">
          {turn.notice}
        </p>
      )}
      <AgentTurn scanning={active} live>
        {(active || turn.steps.length === 0) && !hasContent && (
          <div className="status-line">
            <span className={active ? "status shimmer" : "status"}>{active ? turn.status : turn.status === "Stopped" ? "Stopped" : ""}</span>
            {active && (
              <span aria-hidden="true" className="dots">
                <span className="dot" />
                <span className="dot" />
                <span className="dot" />
              </span>
            )}
          </div>
        )}
        {turn.steps.length > 0 && (
          <details open={active} className="steps card">
            <summary>
              {active ? "Working in your files" : `Worked through ${turn.steps.length} step${turn.steps.length === 1 ? "" : "s"} in your files`}
            </summary>
            <ol className="step-list">
              {turn.steps.map((s) => (
                <li key={s.id} className="rise">
                  <span aria-hidden="true" className={`tile tile-xs tone-${TOOL_TONE[s.tool] ?? "gray"}`}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d={TOOL_ICON[s.tool] ?? TOOL_ICON.Checked} />
                    </svg>
                  </span>
                  <span className={s.state === "running" ? "step-active" : "muted"} title={s.detail}>
                    {s.tool}{" "}
                    {(s.tool === "Read" || s.tool === "Created" || s.tool === "Checked") && isFile(s.target) ? (
                      <Link to={viewHref(s.target)} className="mono small step-link">
                        {s.target}
                      </Link>
                    ) : (
                      <span className="mono small">{s.target}</span>
                    )}
                    {s.state === "error" && s.detail ? <span className="step-error"> — {s.detail}</span> : null}
                  </span>
                  {s.state === "running" ? (
                    <svg className="spin step-state" role="img" aria-label="In progress" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-strong)" strokeWidth="2.6" strokeLinecap="round">
                      <path d="M12 3a9 9 0 1 1-9 9" />
                    </svg>
                  ) : s.state === "error" ? (
                    <svg className="step-state" role="img" aria-label="Failed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--orange-fg)" strokeWidth="2.6" strokeLinecap="round">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  ) : (
                    <svg className="step-state" role="img" aria-label="Done" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12l5 5 9-10" />
                    </svg>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
        {turn.order.map((key) => {
          const id = key.slice(2);
          if (key.startsWith("c:")) {
            const c = turn.charts.find((x) => x.id === id);
            return c ? <AgentChart key={key} spec={c.spec} /> : null;
          }
          const seg = turn.segments.find((x) => x.id === id);
          return seg ? (
            <TextBlock key={key} text={segText(seg)} live={active && !seg.final} instant={turn.restored} isFile={isFile} toneFor={toneFor} />
          ) : null;
        })}
        {turn.created.map((p) => (
          <Link key={p} to={viewHref(p)} className="file-result card">
            <span aria-hidden="true" className="tile tile-lg tone-blue">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" />
              </svg>
            </span>
            <span className="file-result-text">
              <span className="mono">{baseName(p)}</span>
              <span className="small muted">{p.split("/").slice(0, -1).join(" / ") || "My files"}</span>
            </span>
            <span className="pill pill-green">Saved</span>
          </Link>
        ))}
        {turn.error && (
          <p role="alert" className="agent-error">
            {turn.error}
          </p>
        )}
      </AgentTurn>
    </>
  );
}
