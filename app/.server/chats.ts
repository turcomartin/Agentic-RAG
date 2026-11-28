import fs from "node:fs/promises";
import path from "node:path";
import { parseChart, type ChartSpec } from "~/data/chart";
import { isModelId } from "./agent-definition";
import { DATA_DIR } from "./files";

/**
 * Saved conversations: one JSON file per chat in LUPI_DATA_DIR/chats.
 * The browser sends the finished turns after each reply; the Managed Agents
 * session id is kept so a reopened chat continues the same agent session.
 */

const CHATS_DIR = path.join(DATA_DIR, "chats");
const MAX_BYTES = 2 * 1024 * 1024;

export type SavedStep = { id: string; tool: string; target: string; state: "running" | "done" | "error"; detail?: string };
export type SavedTurn = {
  id: number;
  message: string;
  files: string[];
  steps: SavedStep[];
  answer: string;
  blocks?: ({ type: "text"; text: string } | { type: "chart"; spec: ChartSpec })[];
  created: string[];
  error?: string;
  stopped?: boolean;
  /** Shown above the answer, e.g. when the chat moved to a new agent session. */
  notice?: string;
};
export type SavedChat = {
  id: string;
  title: string;
  /** Model picked for the next message. */
  model?: string;
  sessionId?: string;
  /** Model the saved agent session runs on. */
  sessionModel?: string;
  /** Agent version the saved session was created on. */
  sessionAgentVersion?: number;
  /** The session can't take new messages (terminated or archived on the platform). */
  sessionEnded?: boolean;
  /** Set when the chat was imported from a Claude Platform session (that session's id). */
  importedFrom?: string;
  context: string[];
  turns: SavedTurn[];
  updatedAt: string;
};

export const isChatId = (id: string) => /^[a-z0-9-]{3,64}$/.test(id) && id !== "new";

function file(id: string) {
  if (!isChatId(id)) throw new Error("Invalid chat id");
  return path.join(CHATS_DIR, `${id}.json`);
}

export async function loadChat(id: string): Promise<SavedChat | undefined> {
  if (!isChatId(id)) return undefined;
  try {
    return JSON.parse(await fs.readFile(file(id), "utf8")) as SavedChat;
  } catch {
    return undefined;
  }
}

export type ChatSummary = Pick<SavedChat, "id" | "title" | "updatedAt" | "sessionId" | "importedFrom">;

export async function listChats(): Promise<ChatSummary[]> {
  let names: string[];
  try {
    names = await fs.readdir(CHATS_DIR);
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    const c = await loadChat(n.slice(0, -5));
    if (c) out.push({ id: c.id, title: c.title, updatedAt: c.updatedAt, sessionId: c.sessionId, importedFrom: c.importedFrom });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const s = (v: unknown, max = 100_000) => (typeof v === "string" ? v.slice(0, max) : "");
const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 100) : []);

/** Validate untrusted JSON from the browser into a SavedChat. */
export function parseChat(id: string, body: unknown): SavedChat {
  const b = (body ?? {}) as Record<string, unknown>;
  const turns = Array.isArray(b.turns) ? b.turns.slice(0, 200) : [];
  return {
    id,
    title: s(b.title, 120).trim() || "Untitled chat",
    sessionId: typeof b.sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(b.sessionId) ? b.sessionId : undefined,
    model: isModelId(b.model) ? b.model : undefined,
    sessionModel: isModelId(b.sessionModel) ? b.sessionModel : undefined,
    sessionAgentVersion:
      typeof b.sessionAgentVersion === "number" && Number.isInteger(b.sessionAgentVersion) && b.sessionAgentVersion > 0
        ? b.sessionAgentVersion
        : undefined,
    sessionEnded: b.sessionEnded === true || undefined,
    context: arr(b.context),
    updatedAt: new Date().toISOString(),
    turns: turns.map((raw) => {
      const t = (raw ?? {}) as Record<string, unknown>;
      return {
        id: typeof t.id === "number" ? t.id : Date.now(),
        message: s(t.message, 8000),
        files: arr(t.files),
        answer: s(t.answer),
        blocks: Array.isArray(t.blocks)
          ? t.blocks.slice(0, 100).flatMap((rb): NonNullable<SavedTurn["blocks"]> => {
              const b = (rb ?? {}) as Record<string, unknown>;
              if (b.type === "text") return [{ type: "text", text: s(b.text) }];
              if (b.type === "chart") {
                const parsed = parseChart(b.spec);
                return "spec" in parsed ? [{ type: "chart", spec: parsed.spec }] : [];
              }
              return [];
            })
          : undefined,
        created: arr(t.created),
        error: t.error ? s(t.error, 2000) : undefined,
        stopped: t.stopped === true || undefined,
        notice: t.notice ? s(t.notice, 300) : undefined,
        steps: (Array.isArray(t.steps) ? t.steps.slice(0, 200) : []).map((rs) => {
          const st = (rs ?? {}) as Record<string, unknown>;
          const state = st.state === "error" ? "error" : "done";
          return { id: s(st.id, 200), tool: s(st.tool, 60), target: s(st.target, 1024), state, detail: st.detail ? s(st.detail, 2000) : undefined };
        }),
      };
    }),
  };
}

export async function saveChat(chat: SavedChat) {
  const json = JSON.stringify(chat);
  if (Buffer.byteLength(json) > MAX_BYTES) throw new Error("Conversation is too large to save.");
  await fs.mkdir(CHATS_DIR, { recursive: true });
  await fs.writeFile(file(chat.id), json);
}

export async function deleteChat(id: string) {
  await fs.rm(file(id), { force: true });
}
