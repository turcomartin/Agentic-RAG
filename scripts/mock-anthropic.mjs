// A small fake of the Claude Managed Agents API, for evidence runs only.
// It lets the real Lupi server run end to end without an API key:
//   node scripts/mock-anthropic.mjs            (listens on :4010)
//   ANTHROPIC_BASE_URL=http://localhost:4010 ANTHROPIC_API_KEY=test \
//   LUPI_AGENT_ID=agent_mock LUPI_ENVIRONMENT_ID=env_mock npm run dev
//
// MOCK_AGENT=old serves the agent as it was before round 2 (version 1: no
// render_chart, old read_file text). POST /__mock/deploy acts like
// `npm run agent:setup`: it moves the agent to version 2 with the current
// definition. Session "sesn_old" exists on version 1. GET /__mock/log shows
// what the server sent (message text, tool result block types).
import http from "node:http";
import { SYSTEM_PROMPT, TOOLS } from "../app/.server/agent-definition.ts";

const PORT = Number(process.env.MOCK_PORT ?? 4010);
const OLD_TOOLS = TOOLS.filter((t) => t.name !== "render_chart").map((t) =>
  t.name === "read_file" ? { ...t, description: "Read a text file from the library as numbered lines." } : t,
);
let agent = process.env.MOCK_AGENT === "old"
  ? { version: 1, system: "You are Lupi (old prompt).", tools: OLD_TOOLS }
  : { version: 2, system: SYSTEM_PROMPT, tools: TOOLS };

const sessions = new Map([["sesn_old", { version: 1, status: "idle", stream: null, step: 0 }]]);
const log = [];
let n = 0;

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((r) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => r(b ? JSON.parse(b) : {}));
  });
const sessionObj = (id, s) => ({
  id,
  type: "session",
  status: s.status,
  agent: { id: "agent_mock", type: "agent", version: s.version, tools: [], name: "Lupi file agent" },
});
function push(s, ev) {
  ev.id ??= `ev_${++n}`;
  s.stream?.write(`event: message\ndata: ${JSON.stringify(ev)}\n\n`);
}

const CHART = {
  chartType: "bar",
  title: "BASC-3 clinical scales (T-scores)",
  subtitle: "Values read from the PDF chart; approximate",
  categories: ["Hyperactivity", "Aggression", "Anxiety", "Depression", "Attention"],
  series: [{ name: "T-score", values: [72, 65, 58, 61, 70] }],
  valueFormat: "number",
  sources: ["Reports/BASC-3-Report_sample.pdf"],
};

/** Scripted agent: read the PDF, read the PNG, draw a chart, answer. */
function next(id, s) {
  s.step++;
  if (s.step === 1) push(s, { type: "agent.custom_tool_use", name: "read_file", input: { path: "Reports/BASC-3-Report_sample.pdf" } });
  else if (s.step === 2) push(s, { type: "agent.custom_tool_use", name: "read_file", input: { path: "Reports/adaptive-scales.png" } });
  else if (s.step === 3) push(s, { type: "agent.custom_tool_use", name: "render_chart", input: CHART });
  else {
    push(s, {
      type: "agent.message",
      content: [{ type: "text", text: `Hyperactivity (about 72) and Attention (about 70) are the highest scales [Reports/BASC-3-Report_sample.pdf#page=1]. I read the values from the chart in the PDF, so they are approximate. (mock session ${id}, agent v${s.version})` }],
    });
    push(s, { type: "session.status_idle", stop_reason: { type: "end_turn" } });
    s.step = 0;
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__mock/log") return json(res, 200, log);
    if (p === "/__mock/deploy" && req.method === "POST") {
      agent = { version: agent.version + 1, system: SYSTEM_PROMPT, tools: TOOLS };
      return json(res, 200, { version: agent.version });
    }
    if (p === "/v1/agents/agent_mock" && req.method === "GET") {
      log.push({ kind: "agents.retrieve" });
      return json(res, 200, { id: "agent_mock", type: "agent", name: "Lupi file agent", version: agent.version, system: agent.system, tools: agent.tools });
    }
    if (p === "/v1/sessions" && req.method === "POST") {
      const body = await readBody(req);
      const id = `sesn_new_${++n}`;
      const s = { version: body.agent?.version ?? agent.version, status: "idle", stream: null, step: 0 };
      sessions.set(id, s);
      log.push({ kind: "sessions.create", id, agent: body.agent });
      return json(res, 200, sessionObj(id, s));
    }
    const m = p.match(/^\/v1\/sessions\/([^/]+)(\/events(\/stream)?)?$/);
    if (m) {
      const [, id, events, stream] = m;
      const s = sessions.get(id);
      if (!s) return json(res, 404, { type: "error", error: { type: "not_found_error", message: "session not found" } });
      if (!events && req.method === "GET") {
        log.push({ kind: "sessions.retrieve", id, version: s.version });
        return json(res, 200, sessionObj(id, s));
      }
      if (stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.flushHeaders();
        s.stream = res;
        req.on("close", () => s.stream === res && (s.stream = null));
        return;
      }
      if (req.method === "POST") {
        const body = await readBody(req);
        for (const ev of body.events ?? []) {
          if (ev.type === "user.message") {
            const text = ev.content.find((b) => b.type === "text")?.text ?? "";
            log.push({ kind: "user.message", id, text, blockTypes: ev.content.map((b) => b.type) });
            s.status = "running";
            setTimeout(() => next(id, s), 150);
          } else if (ev.type === "user.custom_tool_result") {
            log.push({ kind: "tool_result", id, blockTypes: (ev.content ?? []).map((b) => b.type), isError: ev.is_error });
            setTimeout(() => next(id, s), 300);
          }
        }
        return json(res, 200, { data: [] });
      }
    }
    json(res, 404, { type: "error", error: { type: "not_found_error", message: `no mock for ${req.method} ${p}` } });
  })
  .listen(PORT, () => console.log(`mock Anthropic API on :${PORT} (agent v${agent.version})`));
