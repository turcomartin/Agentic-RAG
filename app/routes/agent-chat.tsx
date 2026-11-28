import { useEffect, useRef, useState } from "react";
import { data, Link } from "react-router";
import type { Route } from "./+types/agent-chat";
import { FileNavigator } from "~/components/file-navigator";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import {
  AgentTurn,
  ChurnTranscript,
  CompareTranscript,
  EmptyTranscript,
  UserMessage,
  useAgentSimulation,
} from "~/components/transcripts";
import { getChat, type Chat } from "~/data/chats";
import { toneOf } from "~/data/library";

export function loader({ params }: Route.LoaderArgs) {
  const chat = getChat(params.chatId);
  if (!chat) throw data("Conversation not found", { status: 404 });
  return { chat };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Lupi — ${loaderData?.chat.title ?? "Agent"}` }];
}

export default function AgentChat({ loaderData }: Route.ComponentProps) {
  // Remount per conversation so its local state starts fresh.
  return <ChatScreen key={loaderData.chat.id} chat={loaderData.chat} />;
}

type Sent = { id: number; text: string; files: string[] };

function ChatScreen({ chat }: { chat: Chat }) {
  const sim = useAgentSimulation(chat.id === "churn-findings");
  const [open, setOpen] = useState(() => new Set(chat.openFolders));
  const [context, setContext] = useState(chat.initialContext);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<Sent[]>([]);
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
    if (sent.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [sent.length]);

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
    if (!text || sim.running) return;
    setSent((prev) => [...prev, { id: Date.now(), text, files: context }]);
    setDraft("");
  }

  const navigatorProps = {
    open,
    onToggleFolder: toggleFolder,
    context,
    onToggleFile: toggleFile,
    readingFile: sim.readingFile,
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
            {chat.id === "new" && sent.length === 0 && <EmptyTranscript onSuggest={suggest} />}
            {sent.map((m) => (
              <SentTurn key={m.id} message={m} />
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
            <div className="composer-context">
              <span className="small muted">In context</span>
              {context.map((name) => (
                <span key={name} className={`chip chip-removable mono tone-${toneOf(name) ?? "gray"}`}>
                  {name}
                  <button type="button" aria-label={`Remove ${name}`} onClick={() => toggleFile(name)}>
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
              <span className="small muted composer-note">Agent may create or edit files in this folder</span>
              {sim.running ? (
                <button type="button" aria-label="Stop" className="send-btn send-btn-stop" onClick={sim.stop}>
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

function SentTurn({ message }: { message: Sent }) {
  return (
    <>
      <UserMessage files={message.files.map((name) => ({ name, tone: toneOf(name) ?? "gray" }))}>
        {message.text}
      </UserMessage>
      <AgentTurn>
        <p className="prose-p muted">
          This preview isn't connected to an agent backend yet, so new questions can't be answered.
        </p>
      </AgentTurn>
    </>
  );
}
