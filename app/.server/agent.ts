import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MODEL, MODELS, SYSTEM_PROMPT, TOOLS, type ModelId, type ToolName } from "./agent-definition";
import { diffDefinition, RESTART_NOTES, restartReason, type DefinitionDiff, type RestartReason } from "./agent-version";
import { docKind, IMAGE_TYPES, readForAgent, type ResultBlock } from "./documents";
import { fileInfo, LibraryError, listDir, resolveExisting, search, writeFile } from "./library";
import { parseChart, type ChartSpec } from "~/data/chart";

/**
 * Drives one user turn of a Claude Managed Agents session.
 *
 * The agent loop runs on Anthropic's side. Our file-system tools are custom
 * tools: the session pauses on each `agent.custom_tool_use`, we run the tool
 * against the local library and send back `user.custom_tool_result`.
 * Everything the browser needs is reported through `emit` as small JSON events.
 */

export type AgentStreamEvent =
  /** The session for this turn. `restarted` is set when the chat moved to a new session. */
  | { type: "session"; id: string; agentVersion?: number; restarted?: RestartReason; notice?: string }
  | { type: "status"; text: string }
  | { type: "step"; id: string; tool: string; target: string; state: "running" | "done" | "error"; detail?: string }
  /** Live preview of an agent message; best effort, may stop early. */
  | { type: "text_delta"; id: string; index: number; text: string }
  /** The complete message; replaces any preview with the same id. */
  | { type: "text"; id: string; text: string }
  | { type: "file_created"; path: string }
  /** A chart the agent drew with render_chart, shown inline in the answer. */
  | { type: "chart"; id: string; spec: ChartSpec }
  | { type: "error"; message: string }
  | { type: "done" };

export class AgentConfigError extends Error {}

function config() {
  const agentId = process.env.LUPI_AGENT_ID;
  const environmentId = process.env.LUPI_ENVIRONMENT_ID;
  if (!agentId || !environmentId) {
    throw new AgentConfigError(
      "The agent isn't set up yet. Add ANTHROPIC_API_KEY to .env and run `npm run agent:setup`.",
    );
  }
  const cents = process.env.LUPI_SESSION_BUDGET_CENTS ?? "200";
  return { agentId, environmentId, budgetCents: /^[1-9]\d*$/.test(cents) ? cents : "200" };
}

let client: Anthropic | undefined;
function anthropic() {
  // Credentials come from the environment (ANTHROPIC_API_KEY), never from the browser.
  client ??= new Anthropic();
  return client;
}

/** Short cache for the deployed agent, so each turn doesn't call agents.retrieve. */
const AGENT_CACHE_MS = 60_000;
type DeployedAgent = { version: number; system: string | null; tools: { type: string; name?: string; description?: string }[] };
let agentCache: { at: number; value: Promise<DeployedAgent | undefined> } | undefined;

/** The deployed agent's latest version and definition, or undefined if it can't be read. */
export function deployedAgent(): Promise<DeployedAgent | undefined> {
  const agentId = process.env.LUPI_AGENT_ID;
  if (!agentId || !process.env.ANTHROPIC_API_KEY) return Promise.resolve(undefined);
  if (agentCache && Date.now() - agentCache.at < AGENT_CACHE_MS) return agentCache.value;
  const value = anthropic()
    .beta.agents.retrieve(agentId, {}, { timeout: 5000, maxRetries: 1 })
    .then((a) => ({
      version: a.version,
      system: a.system,
      tools: a.tools.map((t) => ({ type: t.type, name: "name" in t ? t.name : undefined, description: "description" in t ? t.description : undefined })),
    }))
    .catch((e) => {
      console.error("[agent] could not read the deployed agent", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
      agentCache = undefined; // retry on the next request
      return undefined;
    });
  agentCache = { at: Date.now(), value };
  return value;
}

export type AgentHealth =
  | { state: "no_key" | "not_setup" | "unreachable" }
  | ({ state: "ok" | "stale"; version: number } & DefinitionDiff);

/** Is the agent set up, and does the deployed agent match agent-definition.ts? */
export async function agentHealth(): Promise<AgentHealth> {
  if (!process.env.ANTHROPIC_API_KEY) return { state: "no_key" };
  if (!process.env.LUPI_AGENT_ID || !process.env.LUPI_ENVIRONMENT_ID) return { state: "not_setup" };
  const agent = await deployedAgent();
  if (!agent) return { state: "unreachable" };
  const diff = diffDefinition(agent, { system: SYSTEM_PROMPT, tools: TOOLS });
  return { state: diff.stale ? "stale" : "ok", version: agent.version, ...diff };
}

type ToolInput = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined);

type ToolOutcome = { content: ResultBlock[]; isError: boolean; chart?: ChartSpec };
const ok = (text: string): ToolOutcome => ({ content: [{ type: "text", text }], isError: false });
const fail = (text: string): ToolOutcome => ({ content: [{ type: "text", text }], isError: true });

/** Validate the agent's tool input and run the tool. */
async function runTool(name: string, input: ToolInput): Promise<ToolOutcome> {
  try {
    switch (name as ToolName) {
      case "list_dir":
        return ok(await listDir({ path: str(input.path) ?? "" }));
      case "read_file": {
        const path = str(input.path);
        if (!path) return fail("read_file needs a path.");
        return { content: await readForAgent({ path, start_line: int(input.start_line), end_line: int(input.end_line) }), isError: false };
      }
      case "search": {
        const query = str(input.query);
        if (!query) return fail("search needs a query.");
        return ok(await search({ query, path: str(input.path), regex: input.regex === true }));
      }
      case "file_info": {
        const path = str(input.path);
        if (path === undefined) return fail("file_info needs a path.");
        return ok(await fileInfo({ path }));
      }
      case "write_file": {
        const path = str(input.path);
        const content = str(input.content);
        if (!path || content === undefined) return fail("write_file needs a path and content.");
        return ok(await writeFile({ path, content }));
      }
      case "render_chart": {
        const parsed = parseChart(input);
        if ("error" in parsed) return fail(`Chart not shown: ${parsed.error}`);
        return { ...ok("The chart is now shown to the user. Do not repeat all of its numbers in text; point out what matters."), chart: parsed.spec };
      }
      default:
        return fail(`Unknown tool: ${name}`);
    }
  } catch (e) {
    if (e instanceof LibraryError) return fail(e.message);
    console.error(`[agent] tool ${name} failed`, e);
    return fail(`The ${name} tool failed unexpectedly.`);
  }
}

function describeStep(name: string, input: ToolInput) {
  const p = str(input.path);
  switch (name) {
    case "list_dir":
      return { label: "Opened folder", target: p || "My files" };
    case "read_file":
      return { label: "Read", target: p ?? "" };
    case "search":
      return { label: "Searched for", target: `“${str(input.query) ?? ""}”${p ? ` in ${p}` : ""}` };
    case "file_info":
      return { label: "Checked", target: p ?? "" };
    case "write_file":
      return { label: "Created", target: p ?? "" };
    case "render_chart":
      return { label: "Charted", target: str(input.title) ?? "" };
    default:
      return { label: name, target: "" };
  }
}

export type PriorTurn = { message: string; answer: string };

/** Max size of PDFs and images attached directly to one message. */
const MAX_ATTACH_BYTES = 20 * 1024 * 1024;

/**
 * The user message. Files in context are listed by path; PDFs and images in
 * context are also attached, so the agent sees them without a tool call.
 * When the model changed mid-chat, a new session starts and gets the earlier
 * conversation as text.
 */
async function userMessageContent(message: string, context: string[], prior: PriorTurn[]) {
  const blocks: ResultBlock[] = [];
  let text = message;
  if (prior.length) {
    const transcript = prior
      .map((t) => `User: ${t.message}\n\nAssistant: ${t.answer || "(no answer)"}`)
      .join("\n\n---\n\n")
      .slice(-60_000);
    text = `Earlier in this conversation (from a previous session):\n\n${transcript}\n\n---\n\nNew message:\n${message}`;
  }
  if (context.length) text += `\n\nFiles in context:\n${context.map((p) => `- ${p}`).join("\n")}`;
  blocks.push({ type: "text", text });

  let budget = MAX_ATTACH_BYTES;
  for (const p of context) {
    const kind = docKind(p);
    if (kind !== "pdf" && kind !== "image") continue;
    try {
      const { rel, abs } = await resolveExisting(p);
      const size = (await fs.stat(abs)).size;
      if (size > budget || (kind === "image" && size > 5 * 1024 * 1024)) continue; // the agent can still read_file it
      budget -= size;
      const data = (await fs.readFile(abs)).toString("base64");
      blocks.push(
        kind === "pdf"
          ? { type: "document", source: { type: "base64", media_type: "application/pdf", data }, title: rel }
          : { type: "image", source: { type: "base64", media_type: IMAGE_TYPES[path.extname(rel).toLowerCase()], data } },
      );
    } catch {
      // Missing files are reported by the agent's own tools.
    }
  }
  return blocks;
}

export { isModelId } from "./agent-definition";

export async function runAgentTurn(opts: {
  sessionId?: string;
  /** Agent version the chat's session was created on (saved with the chat). */
  sessionAgentVersion?: number;
  message: string;
  /** Files new to this session. */
  context: string[];
  /** All files in context; sent instead of `context` when a new session starts. */
  allContext?: string[];
  title?: string;
  model?: ModelId;
  prior?: PriorTurn[];
  signal: AbortSignal;
  emit: (event: AgentStreamEvent) => void;
}) {
  const { agentId, environmentId, budgetCents } = config();
  const api = anthropic();

  // A session keeps the agent version it was created on. If the agent was
  // updated since (npm run agent:setup), or the session is gone, continue in a
  // new session and give it the earlier turns as text.
  const current = await deployedAgent();
  let sessionId = opts.sessionId;
  let restarted: RestartReason | null = null;
  if (sessionId) {
    let sessionStatus: string | undefined;
    let sessionVersion = opts.sessionAgentVersion;
    try {
      const s = await api.beta.sessions.retrieve(sessionId);
      sessionStatus = s.status;
      sessionVersion = s.agent.version;
    } catch (e) {
      if (e instanceof Anthropic.NotFoundError) sessionStatus = "missing";
      else throw e;
    }
    restarted = restartReason({ currentVersion: current?.version, sessionVersion, sessionStatus });
    if (restarted) sessionId = undefined;
  }

  let agentVersion = opts.sessionAgentVersion;
  if (!sessionId) {
    const model = MODELS.find((m) => m.id === (opts.model ?? DEFAULT_MODEL)) ?? MODELS[0];
    const session = await api.beta.sessions.create({
      // The model is fixed per session; the chat's choice overrides the agent's default.
      // Pin the version we checked against, when we know it.
      agent: {
        type: "agent_with_overrides",
        id: agentId,
        ...(current ? { version: current.version } : {}),
        model: { id: model.id, effort: model.effort },
      },
      environment_id: environmentId,
      title: opts.title?.slice(0, 120) || "Lupi chat",
      // Hard spend cap per conversation (minor units: "200" = $2.00).
      budget: { type: "limit", max_list_cost: { amount: budgetCents, currency: "USD" } },
    });
    sessionId = session.id;
    agentVersion = session.agent.version;
    if (process.env.NODE_ENV !== "production") {
      console.log(`[agent] session ${sessionId} (agent v${agentVersion}${restarted ? `, ${restarted}` : ""}): https://platform.claude.com/workspaces/default/sessions/${sessionId}`);
    }
  }
  const isNewSession = sessionId !== opts.sessionId;
  opts.emit({
    type: "session",
    id: sessionId,
    agentVersion,
    ...(restarted ? { restarted, notice: RESTART_NOTES[restarted] } : {}),
  });

  // Stream first, then send, so no early events are missed.
  // Opt in to live previews so text streams while the model writes it.
  const stream = await api.beta.sessions.events.stream(sessionId, { event_deltas: ["agent.message"] });
  const onAbort = () => {
    api.beta.sessions.events
      .send(sessionId!, { events: [{ type: "user.interrupt" }] })
      .catch((e) => console.error("[agent] interrupt failed", e));
    stream.controller.abort();
  };
  opts.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await api.beta.sessions.events.send(sessionId, {
      events: [{ type: "user.message", content: await userMessageContent(opts.message, isNewSession ? opts.allContext ?? opts.context : opts.context, isNewSession ? opts.prior ?? [] : []) }],
    });
    opts.emit({ type: "status", text: "Thinking" });

    const handled = new Set<string>();
    for await (const event of stream) {
      if (opts.signal.aborted) break;
      switch (event.type) {
        case "agent.thinking":
          opts.emit({ type: "status", text: "Thinking" });
          break;
        case "event_delta":
          if (event.delta.type === "content_delta" && event.delta.content.type === "text" && event.delta.content.text) {
            opts.emit({ type: "text_delta", id: event.event_id, index: event.delta.index ?? 0, text: event.delta.content.text });
          }
          break;
        case "agent.message": {
          const text = event.content
            .flatMap((b) => (b.type === "text" && b.text ? [b.text] : []))
            .join("\n\n");
          opts.emit({ type: "text", id: event.id, text });
          break;
        }
        case "agent.custom_tool_use": {
          if (handled.has(event.id)) break;
          handled.add(event.id);
          const { label, target } = describeStep(event.name, event.input);
          opts.emit({ type: "status", text: event.name === "read_file" ? "Reading files" : "Working in your files" });
          opts.emit({ type: "step", id: event.id, tool: label, target, state: "running" });
          const { content, isError, chart } = await runTool(event.name, event.input);
          if (chart) opts.emit({ type: "chart", id: event.id, spec: chart });
          await api.beta.sessions.events.send(sessionId, {
            events: [
              {
                type: "user.custom_tool_result",
                custom_tool_use_id: event.id,
                content,
                is_error: isError,
              },
            ],
          });
          opts.emit({ type: "step", id: event.id, tool: label, target, state: isError ? "error" : "done", detail: isError ? content.map((b) => (b.type === "text" ? b.text : "")).join(" ") : undefined });
          if (!isError && event.name === "write_file" && target) opts.emit({ type: "file_created", path: target });
          opts.emit({ type: "status", text: "Thinking" });
          break;
        }
        case "session.error":
          console.error("[agent] session error", event);
          break;
        case "session.status_idle": {
          const reason = event.stop_reason.type;
          if (reason === "requires_action") break; // waiting on a tool result we are sending
          if (reason === "budget_reached") {
            opts.emit({ type: "error", message: "This conversation reached its spending limit. Start a new chat to continue." });
          } else if (reason === "retries_exhausted") {
            opts.emit({ type: "error", message: "The agent stopped after repeated errors. Try again." });
          }
          return;
        }
        case "session.status_terminated":
          opts.emit({ type: "error", message: "The agent session ended. Start a new chat to continue." });
          return;
      }
    }
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    opts.emit({ type: "done" });
  }
}
