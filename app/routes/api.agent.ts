import Anthropic from "@anthropic-ai/sdk";
import { data } from "react-router";
import type { Route } from "./+types/api.agent";
import { AgentConfigError, isModelId, runAgentTurn, type AgentStreamEvent, type PriorTurn } from "~/.server/agent";

/**
 * POST /api/agent — runs one agent turn and streams progress back as
 * newline-delimited JSON (one AgentStreamEvent per line).
 *
 * Body: { message: string, sessionId?: string, sessionAgentVersion?: number, context?: string[], allContext?: string[],
 *         title?: string, model?: string, prior?: { message: string, answer: string }[] }
 * `model` applies when a new session starts; `prior` is the earlier conversation.
 * It is used only when a new session starts: after a model switch, after an
 * agent update (`npm run agent:setup`), or when the old session is gone.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") throw data("Method not allowed", { status: 405 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw data("Expected a JSON body", { status: 400 });
  }
  const b = body as Record<string, unknown>;
  const message = typeof b.message === "string" ? b.message.trim() : "";
  if (!message || message.length > 8000) throw data("message must be 1-8000 characters", { status: 400 });
  const sessionId =
    typeof b.sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(b.sessionId) ? b.sessionId : undefined;
  const paths = (v: unknown) =>
    Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && c.length < 1024).slice(0, 50) : [];
  const context = paths(b.context);
  // Every file in context; used instead of `context` when a new session starts.
  const allContext = Array.isArray(b.allContext) ? paths(b.allContext) : context;
  const sessionAgentVersion =
    typeof b.sessionAgentVersion === "number" && Number.isInteger(b.sessionAgentVersion) && b.sessionAgentVersion > 0
      ? b.sessionAgentVersion
      : undefined;
  const title = typeof b.title === "string" ? b.title : undefined;
  const model = isModelId(b.model) ? b.model : undefined;
  const prior: PriorTurn[] = Array.isArray(b.prior)
    ? b.prior.slice(-50).flatMap((t) => {
        const o = (t ?? {}) as Record<string, unknown>;
        return typeof o.message === "string" ? [{ message: o.message.slice(0, 8000), answer: typeof o.answer === "string" ? o.answer.slice(0, 20_000) : "" }] : [];
      })
    : [];

  const encoder = new TextEncoder();
  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const emit = (event: AgentStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          closed = true; // client went away
        }
      };
      try {
        await runAgentTurn({ sessionId, sessionAgentVersion, message, context, allContext, title, model, prior, signal: request.signal, emit });
      } catch (e) {
        emit({ type: "error", message: errorMessage(e) });
        emit({ type: "done" });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(body$, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

function errorMessage(e: unknown) {
  if (e instanceof AgentConfigError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.";
  if (e instanceof Anthropic.NotFoundError) return "The agent or its session wasn't found. Run `npm run agent:setup`, then start a new chat.";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API. Try again in a moment.";
  if (e instanceof Anthropic.BadRequestError) {
    console.error("[agent] bad request", e);
    return "The agent couldn't take that message right now. Try again, or start a new chat.";
  }
  if (e instanceof Anthropic.APIError) {
    console.error("[agent] API error", e);
    return `The Anthropic API returned an error (${e.status ?? "network"}). Try again.`;
  }
  console.error("[agent] unexpected error", e);
  return "Something went wrong talking to the agent.";
}
