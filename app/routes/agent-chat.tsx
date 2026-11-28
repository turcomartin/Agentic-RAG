import { useEffect, useRef, useState } from "react";
import { data, Link, useRevalidator } from "react-router";
import type { Route } from "./+types/agent-chat";
import { FileNavigator } from "~/components/file-navigator";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { LiveAgentTurn, useAgentChat } from "~/components/live-agent";
import { ChurnTranscript, CompareTranscript, EmptyTranscript, useAgentSimulation } from "~/components/transcripts";
import { getChat, type Chat } from "~/data/chats";
import { baseName, toneOf, type TreeNode } from "~/data/library";
import { libraryTree } from "~/.server/library";

export async function loader({ params }: Route.LoaderArgs) {
  const chat = getChat(params.chatId);
  if (!chat) throw data("Conversation not found", { status: 404 });
  const agentReady = Boolean(
    process.env.ANTHROPIC_API_KEY && process.env.LUPI_AGENT_ID && process.env.LUPI_ENVIRONMENT_ID,
  );
  return { chat, tree: await libraryTree(), agentReady };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Lupi — ${loaderData?.chat.title ?? "Agent"}` }];
}

export default function AgentChat({ loaderData }: Route.ComponentProps) {
  // Remount per conversation so its local state starts fresh.
  return (
    <ChatScreen
      key={loaderData.chat.id}
      chat={loaderData.chat}
      tree={loaderData.tree}
      agentReady={loaderData.agentReady}
    />
  );
}

function ChatScreen({ chat, tree, agentReady }: { chat: Chat; tree: TreeNode[]; agentReady: boolean }) {
  const sim = useAgentSimulation(chat.id === "churn-findings");
  const [open, setOpen] = useState(() => new Set(chat.openFolders));
  const [context, setContext] = useState(chat.initialContext);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const revalidator = useRevalidator();
  const agent = useAgentChat({ title: chat.title, onFileCreated: () => revalidator.revalidate() });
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
  const toggleFile = (name: string) =>
    setContext((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));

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
    onToggleFile: toggleFile,
    readingFiles: [...(sim.readingFile ? [sim.readingFile] : []), ...agent.readingFiles],
  };

  return (
    <>
      <section aria-label="File navigator" className="navigator">
        <div className="navigator-head">
          <h2 className="display-sm">Files</h2>
          <button type="button" aria-label="Upload file" className="icon-btn icon-btn-outline">
            <Icon name="upload" size={16} />
          </button>
        </div>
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
            {chat.id !== "new" && agent.turns.length === 0 && (
              <p className="demo-note small muted">
                Above is an example conversation. Anything you send from here goes to the live agent.
              </p>
            )}
            {agent.turns.map((t) => (
              <LiveAgentTurn key={t.id} turn={t} toneFor={toneFor} />
            ))}
            <div ref={endRef} />
          </div>
        </div>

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
            <div className="composer-context">
              <span className="small muted">In context</span>
              {context.map((key) => (
                <span key={key} title={key} className={`chip chip-removable mono tone-${toneFor(key)}`}>
                  {baseName(key)}
                  <button type="button" aria-label={`Remove ${baseName(key)}`} onClick={() => toggleFile(key)}>
                    <Icon name="close" size={12} strokeWidth={2.6} />
                  </button>
                </span>
              ))}
              {context.length === 0 && (
                <span className="small muted">Whole library — pick files on the left to narrow it</span>
              )}
            </div>
            <label className="sr" htmlFor="composer">
              Message the agent
            </label>
            <textarea
              id="composer"
              ref={composerRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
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

