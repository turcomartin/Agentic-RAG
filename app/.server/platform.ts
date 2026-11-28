import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import { listChats, loadChat, saveChat } from "./chats";
import {
  chatFromEvents,
  chatIdForSession,
  isSessionId,
  sessionEnded,
  type PlatformEvent,
  type PlatformSessionInfo,
} from "./session-import";

/**
 * Read access to this app's sessions on the Claude Platform (Managed Agents).
 * Server only: the API key stays in process.env and never reaches the browser.
 *
 * For tests without an API key, LUPI_PLATFORM_FIXTURE can point at a JSON file
 * { sessions: PlatformSessionInfo[], events: { [sessionId]: PlatformEvent[] } }.
 * It is ignored when NODE_ENV is "production".
 */

export interface PlatformSource {
  listSessions(agentId: string): Promise<PlatformSessionInfo[]>;
  getSession(sessionId: string): Promise<PlatformSessionInfo>;
  listEvents(sessionId: string): Promise<PlatformEvent[]>;
}

export class PlatformSetupError extends Error {}
export class PlatformNotFoundError extends Error {}

/** Upper bounds so one huge session can't exhaust memory. */
const MAX_SESSIONS = 200;
const MAX_EVENTS = 5000;

function sdkSource(): PlatformSource {
  const api = new Anthropic();
  return {
    async listSessions(agentId) {
      const out: PlatformSessionInfo[] = [];
      for await (const s of api.beta.sessions.list({ agent_id: agentId, include_archived: true, order: "desc", limit: 50 })) {
        // The filter is server side; check again so other agents' sessions never show.
        if (s.agent.id === agentId) out.push(s);
        if (out.length >= MAX_SESSIONS) break;
      }
      return out;
    },
    async getSession(sessionId) {
      try {
        return await api.beta.sessions.retrieve(sessionId);
      } catch (e) {
        if (e instanceof Anthropic.NotFoundError) throw new PlatformNotFoundError("That session no longer exists on the platform.");
        throw e;
      }
    },
    async listEvents(sessionId) {
      const out: PlatformEvent[] = [];
      for await (const e of api.beta.sessions.events.list(sessionId, { limit: 1000, order: "asc" })) {
        out.push(e as unknown as PlatformEvent);
        if (out.length >= MAX_EVENTS) break;
      }
      return out;
    },
  };
}

type Fixture = { sessions: PlatformSessionInfo[]; events: Record<string, PlatformEvent[]> };

function fixtureSource(file: string): PlatformSource {
  const load = async () => JSON.parse(await fs.readFile(file, "utf8")) as Fixture;
  const find = async (id: string) => {
    const s = (await load()).sessions.find((x) => x.id === id);
    if (!s) throw new PlatformNotFoundError("That session no longer exists on the platform.");
    return s;
  };
  return {
    async listSessions(agentId) {
      return (await load()).sessions.filter((s) => s.agent?.id === agentId);
    },
    getSession: find,
    async listEvents(id) {
      await find(id);
      return (await load()).events[id] ?? [];
    },
  };
}

let source: PlatformSource | undefined;

/** The configured source plus this app's agent id; throws PlatformSetupError with a user-facing message. */
export function platform(): { source: PlatformSource; agentId: string } {
  const fixture = process.env.NODE_ENV !== "production" ? process.env.LUPI_PLATFORM_FIXTURE : undefined;
  if (!fixture && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    throw new PlatformSetupError("No Anthropic API key is set. Add ANTHROPIC_API_KEY to .env and restart the server.");
  }
  const agentId = process.env.LUPI_AGENT_ID;
  if (!agentId) throw new PlatformSetupError("The agent isn't set up yet. Run `npm run agent:setup`, then restart the server.");
  source ??= fixture ? fixtureSource(fixture) : sdkSource();
  return { source, agentId };
}

/** A short, safe message for any error from the platform. */
export function platformErrorMessage(e: unknown): string {
  if (e instanceof PlatformSetupError || e instanceof PlatformNotFoundError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key can't read Managed Agents sessions in its workspace.";
  if (e instanceof Anthropic.NotFoundError) return "That session no longer exists on the platform.";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API. Try again in a moment.";
  if (e instanceof Anthropic.APIError) {
    console.error("[platform] API error", e);
    return `The Anthropic API returned an error (${e.status ?? "network"}). Try again.`;
  }
  console.error("[platform] unexpected error", e);
  return "Something went wrong reading the Claude Platform.";
}

export type SessionRow = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  ended: boolean;
  /** Chat in this app that holds the session, if any. */
  chatId?: string;
  /** "imported": made by an import (can re-import). "app": started in this app. */
  origin?: "imported" | "app";
  /** The imported chat continued in a newer session, so re-import would change nothing. */
  movedOn?: boolean;
};

/** This app's platform sessions, newest first, each marked with its chat in the app. */
export async function listPlatformSessions(): Promise<SessionRow[]> {
  const { source, agentId } = platform();
  const [sessions, chats] = await Promise.all([source.listSessions(agentId), listChats()]);
  return sessions.map((s) => {
    const imported = chats.find((c) => c.importedFrom === s.id);
    const native = imported ? undefined : chats.find((c) => c.sessionId === s.id);
    return {
      id: s.id,
      title: s.title?.trim() || "Untitled session",
      status: s.archived_at ? "archived" : s.status,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
      ended: sessionEnded(s),
      chatId: (imported ?? native)?.id,
      origin: imported ? "imported" : native ? "app" : undefined,
      movedOn: imported ? imported.sessionId !== s.id : undefined,
    };
  });
}

/**
 * Import (or re-import) one session as a saved chat and return the chat id.
 * Idempotent: the same session always maps to the same chat. A chat that was
 * started in this app, or that has moved on to a newer session, is left as is.
 */
export async function importPlatformSession(sessionId: string): Promise<string> {
  if (!isSessionId(sessionId)) throw new PlatformNotFoundError("That isn't a valid session id.");
  const { source, agentId } = platform();
  const session = await source.getSession(sessionId);
  if (session.agent?.id !== agentId) throw new PlatformNotFoundError("That session wasn't created by this app's agent.");

  const chats = await listChats();
  const imported = chats.find((c) => c.importedFrom === sessionId);
  if (imported && imported.sessionId !== sessionId) return imported.id; // continued in a new session
  const native = chats.find((c) => c.sessionId === sessionId && !c.importedFrom);
  if (native) return native.id;

  const id = imported?.id ?? (await chatIdForSession(sessionId));
  const chat = chatFromEvents(id, session, await source.listEvents(sessionId));
  const previous = await loadChat(id);
  if (previous?.model) chat.model = previous.model;
  await saveChat(chat);
  return id;
}
