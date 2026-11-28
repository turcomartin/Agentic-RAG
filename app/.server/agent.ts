import Anthropic from "@anthropic-ai/sdk";
import type { ToolName } from "./agent-definition";
import { fileInfo, LibraryError, listDir, readFile, search, writeFile } from "./library";

/**
 * Drives one user turn of a Claude Managed Agents session.
 *
 * The agent loop runs on Anthropic's side. Our file-system tools are custom
 * tools: the session pauses on each `agent.custom_tool_use`, we run the tool
 * against the local library and send back `user.custom_tool_result`.
 * Everything the browser needs is reported through `emit` as small JSON events.
 */

export type AgentStreamEvent =
  | { type: "session"; id: string }
  | { type: "status"; text: string }
  | { type: "step"; id: string; tool: string; target: string; state: "running" | "done" | "error"; detail?: string }
  /** Live preview of an agent message; best effort, may stop early. */
  | { type: "text_delta"; id: string; index: number; text: string }
  /** The complete message; replaces any preview with the same id. */
  | { type: "text"; id: string; text: string }
  | { type: "file_created"; path: string }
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

type ToolInput = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined);

/** Validate the agent's tool input and run the tool. Returns [text, isError]. */
async function runTool(name: string, input: ToolInput): Promise<[string, boolean]> {
  try {
    switch (name as ToolName) {
      case "list_dir":
        return [await listDir({ path: str(input.path) ?? "" }), false];
      case "read_file": {
        const path = str(input.path);
        if (!path) return ["read_file needs a path.", true];
        return [await readFile({ path, start_line: int(input.start_line), end_line: int(input.end_line) }), false];
      }
      case "search": {
        const query = str(input.query);
        if (!query) return ["search needs a query.", true];
        return [await search({ query, path: str(input.path), regex: input.regex === true }), false];
      }
      case "file_info": {
        const path = str(input.path);
        if (path === undefined) return ["file_info needs a path.", true];
        return [await fileInfo({ path }), false];
      }
      case "write_file": {
        const path = str(input.path);
        const content = str(input.content);
        if (!path || content === undefined) return ["write_file needs a path and content.", true];
        return [await writeFile({ path, content }), false];
      }
      default:
        return [`Unknown tool: ${name}`, true];
    }
  } catch (e) {
    if (e instanceof LibraryError) return [e.message, true];
    console.error(`[agent] tool ${name} failed`, e);
    return [`The ${name} tool failed unexpectedly.`, true];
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
    default:
      return { label: name, target: "" };
  }
}

function userMessageText(message: string, context: string[]) {
  if (context.length === 0) return message;
  return `${message}\n\nFiles in context:\n${context.map((p) => `- ${p}`).join("\n")}`;
}

export async function runAgentTurn(opts: {
  sessionId?: string;
  message: string;
  context: string[];
  title?: string;
  signal: AbortSignal;
  emit: (event: AgentStreamEvent) => void;
}) {
  const { agentId, environmentId, budgetCents } = config();
  const api = anthropic();

  let sessionId = opts.sessionId;
  if (!sessionId) {
    const session = await api.beta.sessions.create({
      agent: agentId,
      environment_id: environmentId,
      title: opts.title?.slice(0, 120) || "Lupi chat",
      // Hard spend cap per conversation (minor units: "200" = $2.00).
      budget: { type: "limit", max_list_cost: { amount: budgetCents, currency: "USD" } },
    });
    sessionId = session.id;
    if (process.env.NODE_ENV !== "production") {
      console.log(`[agent] session ${sessionId}: https://platform.claude.com/workspaces/default/sessions/${sessionId}`);
    }
  }
  opts.emit({ type: "session", id: sessionId });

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
      events: [{ type: "user.message", content: [{ type: "text", text: userMessageText(opts.message, opts.context) }] }],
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
          const [result, isError] = await runTool(event.name, event.input);
          await api.beta.sessions.events.send(sessionId, {
            events: [
              {
                type: "user.custom_tool_result",
                custom_tool_use_id: event.id,
                content: [{ type: "text", text: result }],
                is_error: isError,
              },
            ],
          });
          opts.emit({ type: "step", id: event.id, tool: label, target, state: isError ? "error" : "done", detail: isError ? result : undefined });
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
