import { useEffect, useMemo, useRef, useState } from "react";
import { data, Link, useLocation, useNavigate, useRevalidator } from "react-router";
import type { Route } from "./+types/agent-chat";
import { FileNavigator } from "~/components/file-navigator";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { useUpload } from "~/components/file-dialogs";
import { LiveAgentTurn, useAgentChat, type SavedTurn } from "~/components/live-agent";
import { ChurnTranscript, CompareTranscript, EmptyTranscript, useAgentSimulation } from "~/components/transcripts";
import { getChat, type Chat } from "~/data/chats";
import { baseName, fileKey, isFolder, toneOf, type TreeNode } from "~/data/library";
import { DEFAULT_MODEL, MODELS } from "~/.server/agent-definition";
import { agentHealth } from "~/.server/agent";
import { loadChat } from "~/.server/chats";
import { libraryTree } from "~/.server/library";

function fileKeys(nodes: TreeNode[], out: string[] = []) {
  for (const n of nodes) isFolder(n) ? fileKeys(n.children, out) : out.push(fileKey(n));
  return out;
}

/** Every folder above a file, e.g. "a/b/c.md" → ["a", "a/b"]. */
const parents = (key: string) => key.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));

export async function loader({ params, request }: Route.LoaderArgs) {
  const tree = await libraryTree();
  const keys = fileKeys(tree);
  const demo = getChat(params.chatId);
  const saved = params.chatId === "new" ? undefined : await loadChat(params.chatId);
  if (!demo && !saved) throw data("Conversation not found", { status: 404 });

  let chat: Chat;
  if (demo) {
    chat = demo;
  } else {
    chat = {
      id: saved!.id,
      title: saved!.title,
      shortTitle: saved!.title,
      workspace: "My files",
      initialContext: saved!.context.filter((k) => keys.includes(k)),
      openFolders: [...new Set(saved!.context.flatMap(parents))],
    };
  }
  if (chat.id === "new") {
    // "Ask about this file" opens a new chat with the file already in context.
    const wanted = new URL(request.url).searchParams.getAll("context").filter((k) => keys.includes(k));
    if (wanted.length) chat = { ...chat, initialContext: wanted, openFolders: [...new Set(wanted.flatMap(parents))] };
  }
  const agentReady = Boolean(
    process.env.ANTHROPIC_API_KEY && process.env.LUPI_AGENT_ID && process.env.LUPI_ENVIRONMENT_ID,
  );
  // The deployed agent no longer matches agent-definition.ts (cached for a minute).
  const agentStale = agentReady && (await agentHealth()).state === "stale";
  return {
    chat,
    saved: saved
      ? {
          turns: saved.turns as SavedTurn[],
          sessionId: saved.sessionId,
          sessionModel: saved.sessionModel,
          sessionAgentVersion: saved.sessionAgentVersion,
          model: saved.model,
          sessionEnded: saved.sessionEnded === true,
          imported: Boolean(saved.importedFrom),
        }
      : null,
    models: MODELS.map(({ id, label, note }) => ({ id, label, note })),
    defaultModel: DEFAULT_MODEL as string,
    isDemo: Boolean(demo),
    tree,
    agentReady,
    agentStale,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Lupi — ${loaderData?.chat.title ?? "Agent"}` }];
}

export default function AgentChat({ loaderData }: Route.ComponentProps) {
  const location = useLocation();
  // Remount per conversation so its local state starts fresh. A new chat keeps
  // its mount key when its URL changes to the saved id after the first reply.
  const mountKey: string =
    (location.state as { mountKey?: string } | null)?.mountKey ??
    (loaderData.chat.id === "new" ? `new:${location.key}:${location.search}` : loaderData.chat.id);
  return (
    <ChatScreen
      key={mountKey}
      mountKey={mountKey}
      chat={loaderData.chat}
      saved={loaderData.saved}
      models={loaderData.models}
      defaultModel={loaderData.defaultModel}
      isDemo={loaderData.isDemo}
      tree={loaderData.tree}
      agentReady={loaderData.agentReady}
      agentStale={loaderData.agentStale}
    />
  );
}

type MentionState = { query: string; index: number } | null;

function ChatScreen({
  mountKey,
  chat,
  saved,
  models,
  defaultModel,
  isDemo,
  tree,
  agentReady,
  agentStale,
}: {
  mountKey: string;
  chat: Chat;
  saved: {
    turns: SavedTurn[];
    sessionId?: string;
    sessionModel?: string;
    sessionAgentVersion?: number;
    model?: string;
    sessionEnded: boolean;
    imported: boolean;
  } | null;
  models: { id: string; label: string; note: string }[];
  defaultModel: string;
  isDemo: boolean;
  tree: TreeNode[];
  agentReady: boolean;
  agentStale: boolean;
}) {
  const sim = useAgentSimulation(chat.id === "churn-findings");
  const [open, setOpen] = useState(() => new Set(chat.openFolders));
  const [context, setContext] = useState(chat.initialContext);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const revalidator = useRevalidator();
  const navigate = useNavigate();
  const [chatId] = useState(() =>
    chat.id === "new" ? `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}` : chat.id,
  );
  const [model, setModel] = useState(() => saved?.model ?? saved?.sessionModel ?? defaultModel);
  const agent = useAgentChat({
    chatId,
    model,
    initialSessionModel: saved?.sessionModel ?? defaultModel,
    title: chat.title,
    initialTurns: saved?.turns,
    initialSessionId: saved?.sessionId,
    initialSessionAgentVersion: saved?.sessionAgentVersion,
    initialSessionEnded: saved?.sessionEnded,
    onFileCreated: () => revalidator.revalidate(),
    onSaved: () => {
      // The first reply in a new chat gives it a permanent URL.
      if (chat.id === "new") navigate(`/agent/${chatId}`, { replace: true, state: { mountKey } });
      else revalidator.revalidate();
    },
  });
  // An ended platform session is read-only until the user starts a new one.
  const [continueNew, setContinueNew] = useState(false);
  const readOnly = agent.sessionEnded && !continueNew;
  const keys = useMemo(() => fileKeys(tree), [tree]);
  const keySet = useMemo(() => new Set(keys), [keys]);
  const upload = useUpload("", (paths) => {
    setContext((prev) => [...prev, ...paths.filter((p) => !prev.includes(p))]);
  });

  // "@name" at the end of the draft opens the mention picker.
  const mentionMatch = draft.match(/(?:^|\s)@([^\s@]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentions =
    mentionQuery !== null && mentionDismissed !== draft
      ? keys.filter((k) => k.toLowerCase().includes(mentionQuery)).slice(0, 6)
      : [];
  const mention: MentionState = mentions.length ? { query: mentionQuery ?? "", index: Math.min(mentionIndex, mentions.length - 1) } : null;

  function pickMention(key: string) {
    setContext((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setDraft((d) => d.replace(/@([^\s@]*)$/, `@${baseName(key)} `));
    setMentionIndex(0);
    composerRef.current?.focus();
  }
  const busy = sim.running || agent.running;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // The agent expands folders it browses into.
  useEffect(() => {
    if (sim.agentOpenedFolders.length === 0) return;
    setOpen((prev) => {
      if (sim.agentOpenedFolders.every((id) => prev.has(id))) return prev;
      return new Set([...prev, ...sim.agentOpenedFolders]);
    });
  }, [sim.agentOpenedFolders.join()]);

  useEffect(() => {
    if (agent.turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [agent.turns]);

  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheetOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheetOpen]);

  const toggleFolder = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  // Files the agent already received in this session stay in context: they can't be taken back.
  const isLocked = (key: string) => agent.sentFiles.includes(key);
  const toggleFile = (name: string) => {
    if (isLocked(name)) return;
    setContext((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
  };
  // Show a file chip only on the message that added it (older saved chats repeat files on every turn).
  const turnFiles = useMemo(() => {
    const seen = new Set<string>();
    return agent.turns.map((t) => {
      const fresh = t.files.filter((f) => !seen.has(f));
      fresh.forEach((f) => seen.add(f));
      return fresh;
    });
  }, [agent.turns]);

  const suggest = (s: string) => {
    setDraft(s);
    composerRef.current?.focus();
  };

  function send() {
    const text = draft.trim();
    if (!text || busy) return;
    agent.send(text, context);
    setDraft("");
  }

  const toneFor = (key: string) => toneOf(key, tree) ?? "gray";
  const navigatorProps = {
    tree,
    open,
    onToggleFolder: toggleFolder,
    context,
    locked: agent.sentFiles,
    onToggleFile: toggleFile,
    readingFiles: [...(sim.readingFile ? [sim.readingFile] : []), ...agent.readingFiles],
  };

  return (
    <>
      <section aria-label="File navigator" className="navigator">
        <div className="navigator-head">
          <h2 className="display-sm">Files</h2>
          <button
            type="button"
            aria-label="Upload files"
            title="Upload files to My files and add them to this chat"
            className="icon-btn icon-btn-outline"
            onClick={upload.open}
            disabled={upload.busy}
          >
            <Icon name={upload.busy ? "spinner" : "upload"} size={16} className={upload.busy ? "spin" : undefined} />
          </button>
          {upload.input}
        </div>
        {upload.error && (
          <p role="alert" className="agent-error small">
            {upload.error}
          </p>
        )}
        <FileNavigator {...navigatorProps} idPrefix="side" />
      </section>

      <main className="chat">
        <header className="chat-header">
          <Link to="/files" aria-label="Back to files" className="icon-btn mobile-only">
            <Icon name="back" size={22} strokeWidth={2.2} />
          </Link>
          <span className="mobile-only">
            <LupiMark size={30} label="Lupi" />
          </span>
          <div className="chat-title">
            <h1 className="display-sm">
              <span className="desktop-only">{chat.title}</span>
              <span className="mobile-only">{chat.shortTitle}</span>
            </h1>
            <span className="small muted">
              <span className="desktop-only">Working in </span>
              {chat.workspace}
            </span>
          </div>
          <div className="chat-header-actions">
            <ModelPicker models={models} value={model} onChange={setModel} disabled={busy} />
            <span className="pill pill-green status-pill desktop-only">
              <span aria-hidden="true" className="dot-swatch swatch-success" />
              Can read &amp; write files
            </span>
            <Link to="/agent/new" className="btn btn-outline btn-sm desktop-only">
              New chat
            </Link>
            <button
              type="button"
              aria-label="Browse files"
              aria-expanded={sheetOpen}
              aria-controls="file-sheet"
              className="icon-btn icon-btn-tinted mobile-only"
              onClick={() => setSheetOpen(true)}
            >
              <Icon name="folder" size={20} />
              {context.length > 0 && <span className="badge">{context.length}</span>}
            </button>
          </div>
        </header>

        <div className="transcript">
          <div className="transcript-inner">
            {chat.id === "churn-findings" && (
              <ChurnTranscript step={sim.step} running={sim.running} onReplay={sim.replay} onSuggest={suggest} />
            )}
            {chat.id === "survey-q2-vs-q3" && <CompareTranscript onSuggest={suggest} />}
            {chat.id === "new" && agent.turns.length === 0 && <EmptyTranscript onSuggest={suggest} />}
            {isDemo && chat.id !== "new" && agent.turns.length === 0 && (
              <p className="demo-note small muted">
                Above is an example conversation. Anything you send from here goes to the live agent.
              </p>
            )}
            {agent.turns.map((t, i) => (
              <LiveAgentTurn key={t.id} turn={{ ...t, files: turnFiles[i] }} toneFor={toneFor} isFile={(k) => keySet.has(k)} />
            ))}
            <div ref={endRef} />
          </div>
        </div>

        {readOnly ? (
          <div className="composer-wrap">
            <div className="composer ended-banner" role="status">
              <p className="small">
                <span className="strong">This session has ended on the Claude Platform.</span>{" "}
                <span className="muted">You can read it here. To ask more, continue in a new session; it gets this conversation as context.</span>
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setContinueNew(true);
                  requestAnimationFrame(() => composerRef.current?.focus());
                }}
              >
                Continue in a new session
              </button>
            </div>
          </div>
        ) : (
        <form
          className="composer-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <div className="composer">
            {!agentReady && (
              <p role="status" className="setup-banner small">
                The agent isn't set up yet: add <code>ANTHROPIC_API_KEY</code> to <code>.env</code>, then run{" "}
                <code>npm run agent:setup</code> and restart the server.
              </p>
            )}
            {agentStale && (
              <p role="status" className="setup-banner small">
                The deployed agent is out of date. Run <code>npm run agent:setup</code> to update the agent.
              </p>
            )}
            {agent.sessionEnded && (
              <p role="status" className="small muted">
                Your next message starts a new session with this conversation as context.
              </p>
            )}
            <div className="composer-context">
              <span className="small muted">In context</span>
              {context.map((key) =>
                isLocked(key) ? (
                  <span key={key} title={`${key} — the agent already has this file in this chat`} className="chip chip-locked mono">
                    <Icon name="check" size={12} strokeWidth={2.6} />
                    {baseName(key)}
                  </span>
                ) : (
                  <span key={key} title={`${key} — sent with your next message`} className={`chip chip-removable mono tone-${toneFor(key)}`}>
                    {baseName(key)}
                    <button type="button" aria-label={`Remove ${baseName(key)}`} onClick={() => toggleFile(key)}>
                      <Icon name="close" size={12} strokeWidth={2.6} />
                    </button>
                  </span>
                ),
              )}
              {context.length === 0 && (
                <span className="small muted">Whole library — pick files on the left to narrow it</span>
              )}
            </div>
            {mention && (
              <ul id="mention-list" role="listbox" aria-label="Mention a file" className="mention-list card">
                {mentions.map((k, i) => (
                  <li key={k} role="option" aria-selected={i === mention.index}>
                    <button
                      type="button"
                      className="mention-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pickMention(k)}
                    >
                      <span aria-hidden="true" className={`dot-swatch swatch-${toneFor(k) === "gray" ? "blue" : toneFor(k)}`} />
                      <span className="mono">{baseName(k)}</span>
                      <span className="small muted truncate">{k.split("/").slice(0, -1).join(" / ") || "My files"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="sr" htmlFor="composer">
              Message the agent
            </label>
            <textarea
              id="composer"
              ref={composerRef}
              rows={2}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setMentionIndex(0);
              }}
              aria-autocomplete="list"
              aria-controls={mention ? "mention-list" : undefined}
              aria-expanded={Boolean(mention)}
              onKeyDown={(e) => {
                if (mention) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const d = e.key === "ArrowDown" ? 1 : -1;
                    setMentionIndex((mention.index + d + mentions.length) % mentions.length);
                    return;
                  }
                  if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    pickMention(mentions[mention.index]);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setMentionDismissed(draft);
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Ask about your files, or type @ to mention one…"
            />
            <div className="composer-actions">
              <button type="button" aria-label="Attach file" className="icon-btn icon-btn-soft" onClick={() => setSheetOpen(true)}>
                <Icon name="attach" />
              </button>
              <button
                type="button"
                aria-label="Mention a file"
                className="icon-btn icon-btn-soft at-btn"
                onClick={() => {
                  setDraft((d) => (d.endsWith(" ") || d === "" ? d + "@" : d + " @"));
                  composerRef.current?.focus();
                }}
              >
                @
              </button>
              <span className="small muted composer-note">Agent can read your library and create new files</span>
              {busy ? (
                <button
                  type="button"
                  aria-label="Stop"
                  className="send-btn send-btn-stop"
                  onClick={agent.running ? agent.stop : sim.stop}
                >
                  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24">
                    <rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" />
                  </svg>
                </button>
              ) : (
                <button type="submit" aria-label="Send" className="send-btn" disabled={!draft.trim()}>
                  <Icon name="send" strokeWidth={2.2} />
                </button>
              )}
            </div>
          </div>
        </form>
        )}
      </main>

      {sheetOpen && (
        <div className="sheet-backdrop" onClick={() => setSheetOpen(false)}>
          <div
            id="file-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Browse files"
            className="sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="navigator-head">
              <h2 className="display-sm">Add files to the chat</h2>
              <button type="button" aria-label="Upload files" className="icon-btn icon-btn-outline" onClick={upload.open}>
                <Icon name="upload" size={16} />
              </button>
              <button type="button" aria-label="Close" className="icon-btn" onClick={() => setSheetOpen(false)}>
                <Icon name="close" />
              </button>
            </div>
            <FileNavigator {...navigatorProps} idPrefix="sheet" />
            <button type="button" className="btn btn-primary btn-block" onClick={() => setSheetOpen(false)}>
              Done{context.length > 0 ? ` · ${context.length} in context` : ""}
            </button>
          </div>
        </div>
      )}
    </>
  );
}


/** Model menu in the chat header. Changing it applies to the next message. */
function ModelPicker({
  models,
  value,
  onChange,
  disabled,
}: {
  models: { id: string; label: string; note: string }[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = models.find((m) => m.id === value) ?? models[0];
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="model-picker" ref={ref}>
      <button
        type="button"
        className="btn btn-outline btn-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Model: ${current.label}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="sparkle" size={14} className="tone-orange-icon" />
        {current.label}
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div role="menu" aria-label="Model" className="menu card model-menu">
          {models.map((m) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={m.id === value}
              className="menu-item model-item"
              onClick={() => {
                onChange(m.id);
                setOpen(false);
              }}
            >
              <span className="model-item-text">
                <span className="strong">{m.label}</span>
                <span className="small muted">{m.note}</span>
              </span>
              {m.id === value && <Icon name="check" size={16} strokeWidth={2.4} />}
            </button>
          ))}
          <p className="small muted model-hint">Applies to your next message.</p>
        </div>
      )}
    </div>
  );
}
