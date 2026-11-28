import { parseChart } from "../data/chart.ts";
import { isModelId } from "./agent-definition.ts";
import { describeStep } from "./steps.ts";
import type { SavedChat, SavedStep, SavedTurn } from "./chats.ts";

/**
 * Rebuilds a saved chat from the events of a Claude Managed Agents session.
 * Pure: no API calls and no file access, so it is unit tested with recorded
 * events (tests/session-import.test.ts). Relative imports only, for Node.
 */

/** Text the live turn loop adds around the user's message (see agent.ts). */
export const PRIOR_HEADER = "Earlier in this conversation (from a previous session):";
/** Headers written by earlier versions of the app; still recognised on import. */
const OLD_PRIOR_HEADERS = ["Earlier in this conversation (with another model):"];
export const PRIOR_SPLIT = "\n\n---\n\nNew message:\n";
export const FILES_FOOTER = "\n\nFiles in context:\n";

/** The session fields the import needs (a subset of the SDK's session object). */
export type PlatformSessionInfo = {
  id: string;
  title: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
  agent?: { id?: string; model?: { id?: string } | string };
};

/** Loose event shape: the SDK event union and recorded JSON both fit. */
export type PlatformEvent = { type: string; id?: string; processed_at?: string | null } & Record<string, unknown>;

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const isSessionId = (v: unknown): v is string => typeof v === "string" && SESSION_ID.test(v);

/** True when the session can not take new messages. */
export const sessionEnded = (s: Pick<PlatformSessionInfo, "status" | "archived_at">) =>
  s.status === "terminated" || Boolean(s.archived_at);

export function sessionModel(s: PlatformSessionInfo): string | undefined {
  const m = s.agent?.model;
  const id = typeof m === "string" ? m : m?.id;
  return isModelId(id) ? id : undefined;
}

/** Split what the app sent into the user's own words and the files in context. */
export function parseUserText(raw: string): { message: string; files: string[] } {
  let text = raw;
  let files: string[] = [];
  const footer = text.lastIndexOf(FILES_FOOTER);
  if (footer >= 0) {
    const lines = text.slice(footer + FILES_FOOTER.length).split("\n");
    if (lines.length > 0 && lines.every((l) => l.startsWith("- "))) {
      files = lines.map((l) => l.slice(2));
      text = text.slice(0, footer);
    }
  }
  if ([PRIOR_HEADER, ...OLD_PRIOR_HEADERS].some((h) => text.startsWith(h))) {
    const split = text.lastIndexOf(PRIOR_SPLIT);
    if (split >= 0) text = text.slice(split + PRIOR_SPLIT.length);
  }
  return { message: text.trim(), files };
}

type Block = { type?: unknown; text?: unknown };
const textOf = (content: unknown) =>
  (Array.isArray(content) ? (content as Block[]) : [])
    .flatMap((b) => (b?.type === "text" && typeof b.text === "string" && b.text ? [b.text] : []))
    .join("\n\n");

const toolInput = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Stable chat id for an imported session (chat ids allow only a-z, 0-9 and "-"). */
export async function chatIdForSession(sessionId: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionId)));
  return `p-${Array.from(bytes.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Turn session events into a SavedChat. `user.message` starts a turn;
 * `agent.message` adds text; `agent.custom_tool_use` plus its result adds a
 * step; a valid `render_chart` input adds a chart at that point in the answer.
 */
export function chatFromEvents(chatId: string, session: PlatformSessionInfo, events: PlatformEvent[]): SavedChat {
  const turns: SavedTurn[] = [];
  const results = new Map<string, PlatformEvent>();
  for (const e of events) {
    if (e.type === "user.custom_tool_result" && typeof e.custom_tool_use_id === "string") results.set(e.custom_tool_use_id, e);
  }
  let turn: SavedTurn | undefined;
  const blocks = () => (turn!.blocks ??= []);

  for (const [i, e] of events.entries()) {
    switch (e.type) {
      case "user.message": {
        const { message, files } = parseUserText(textOf(e.content));
        const at = Date.parse(e.processed_at ?? "");
        const id = Number.isFinite(at) ? at : i;
        turn = { id: turns.some((t) => t.id === id) ? id + i : id, message, files, steps: [], answer: "", blocks: [], created: [] };
        turns.push(turn);
        break;
      }
      case "agent.message": {
        if (!turn) break;
        const text = textOf(e.content);
        if (text) blocks().push({ type: "text", text });
        break;
      }
      case "agent.custom_tool_use": {
        if (!turn || typeof e.name !== "string") break;
        const input = toolInput(e.input);
        const { label, target } = describeStep(e.name, input);
        const result = e.id ? results.get(e.id) : undefined;
        const isError = !result || result.is_error === true;
        const step: SavedStep = { id: e.id ?? `step-${i}`, tool: label, target, state: isError ? "error" : "done" };
        if (!result) step.detail = "No result";
        else if (isError) step.detail = textOf(result.content).slice(0, 2000) || undefined;
        turn.steps.push(step);
        if (!isError && e.name === "render_chart") {
          const parsed = parseChart(input);
          if ("spec" in parsed) blocks().push({ type: "chart", spec: parsed.spec });
        }
        if (!isError && e.name === "write_file" && target) turn.created.push(target);
        break;
      }
      case "user.interrupt":
        if (turn) turn.stopped = true;
        break;
      case "session.status_idle": {
        const reason = (e.stop_reason as { type?: string } | undefined)?.type;
        if (turn && reason === "budget_reached") turn.error = "This conversation reached its spending limit.";
        if (turn && reason === "retries_exhausted") turn.error = "The agent stopped after repeated errors.";
        break;
      }
    }
  }

  for (const t of turns) {
    t.answer = (t.blocks ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n");
  }
  const first = turns[0]?.message ?? "";
  const model = sessionModel(session);
  return {
    id: chatId,
    title: (session.title?.trim() || first.replace(/\s+/g, " ").slice(0, 60) || "Imported chat").slice(0, 120),
    model,
    sessionId: session.id,
    sessionModel: model,
    sessionEnded: sessionEnded(session) || undefined,
    importedFrom: session.id,
    // Every file the session received, so the composer shows them as already sent.
    context: [...new Set(turns.flatMap((t) => t.files))],
    turns,
    updatedAt: session.updated_at,
  };
}
