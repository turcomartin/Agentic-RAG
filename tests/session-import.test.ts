// Unit tests for the platform session → chat conversion.
// Run: npm test (Node's test runner; no API key needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  chatFromEvents,
  chatIdForSession,
  isSessionId,
  parseUserText,
  type PlatformEvent,
  type PlatformSessionInfo,
} from "../app/.server/session-import.ts";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/platform-sessions.json", import.meta.url), "utf8")) as {
  sessions: PlatformSessionInfo[];
  events: Record<string, PlatformEvent[]>;
};
const session = (id: string) => fixture.sessions.find((s) => s.id === id)!;
const convert = (id: string) => chatFromEvents("p-test", session(id), fixture.events[id]);

test("user messages become turns without the files footer", () => {
  const chat = convert("sesn_01ChurnQ3abc");
  assert.equal(chat.turns.length, 2);
  assert.equal(chat.turns[0].message, "Why did customers churn in Q3? Show me the top reasons.");
  assert.deepEqual(chat.turns[0].files, [
    "Research/Q3 Market Study/survey-responses.csv",
    "Research/Q3 Market Study/q3-market-report.md",
  ]);
  assert.equal(chat.turns[1].message, "Save a short summary as notes.md");
  assert.deepEqual(chat.turns[1].files, []);
});

test("tool calls become steps with the live labels; failed calls keep their error", () => {
  const steps = convert("sesn_01ChurnQ3abc").turns[0].steps;
  assert.deepEqual(
    steps.map((s) => [s.tool, s.target, s.state]),
    [
      ["Read", "Research/Q3 Market Study/survey-responses.csv", "done"],
      ["Searched for", "“onboarding” in Research", "done"],
      ["Read", "Research/missing.md", "error"],
      ["Charted", "Churn reasons, Q3 survey", "done"],
    ],
  );
  assert.equal(steps[2].detail, "No file at Research/missing.md");
});

test("agent messages and charts keep their order; answer joins the text", () => {
  const t = convert("sesn_01ChurnQ3abc").turns[0];
  assert.deepEqual(t.blocks?.map((b) => b.type), ["text", "chart", "text"]);
  const chart = t.blocks![1];
  assert.ok(chart.type === "chart");
  // Old-style chart input is converted to Vega-Lite on import.
  const mark = chart.spec.vegaLite.mark as string | { type: string };
  assert.equal(typeof mark === "string" ? mark : mark.type, "bar");
  const rows = (chart.spec.vegaLite.data as { values: { value: number }[] }).values;
  assert.deepEqual(rows.map((r) => r.value), [41, 27, 18, 9]);
  assert.match(t.answer, /^Pricing was the main reason.*\n\nPricing alone explains/s);
});

test("write_file results are listed as created files", () => {
  assert.deepEqual(convert("sesn_01ChurnQ3abc").turns[1].created, ["notes.md"]);
});

test("session fields: id kept for follow-ups, model, title, context", () => {
  const chat = convert("sesn_01ChurnQ3abc");
  assert.equal(chat.sessionId, "sesn_01ChurnQ3abc");
  assert.equal(chat.importedFrom, "sesn_01ChurnQ3abc");
  assert.equal(chat.sessionModel, "claude-sonnet-5-5");
  assert.equal(chat.title, "Q3 churn reasons");
  assert.equal(chat.sessionEnded, undefined);
  // Each turn keeps only the files its own message listed; context is all files sent.
  assert.deepEqual(chat.context, [
    "Research/Q3 Market Study/survey-responses.csv",
    "Research/Q3 Market Study/q3-market-report.md",
  ]);
});

test("the 'Earlier in this conversation' prefix is removed; terminated session is marked ended", () => {
  const chat = convert("sesn_01PricingOld");
  assert.equal(chat.turns[0].message, "Which tier had the biggest increase?");
  assert.deepEqual(chat.turns[0].files, ["Research/Pricing 2026/pricing-notes.md"]);
  assert.equal(chat.sessionEnded, true);
  assert.equal(chat.sessionModel, "claude-opus-5-5");
  assert.equal(chat.turns[0].error, undefined); // the chat shows an "ended" banner instead
});

test("empty session imports as an empty chat with a fallback title", () => {
  const chat = convert("sesn_01EmptyOne");
  assert.equal(chat.turns.length, 0);
  assert.equal(chat.title, "Imported chat");
});

test("invalid chart input is dropped, not shown", () => {
  const events: PlatformEvent[] = [
    { type: "user.message", id: "e1", processed_at: "2026-01-01T00:00:00Z", content: [{ type: "text", text: "chart" }] },
    { type: "agent.custom_tool_use", id: "e2", name: "render_chart", input: { chart_type: "pie", title: "x" } },
    { type: "user.custom_tool_result", id: "e3", custom_tool_use_id: "e2", is_error: false, content: [] },
  ];
  const t = chatFromEvents("p-x", session("sesn_01ChurnQ3abc"), events).turns[0];
  assert.deepEqual(t.blocks, []);
  assert.equal(t.steps[0].state, "done");
});

test("a tool call without a result is shown as failed", () => {
  const events: PlatformEvent[] = [
    { type: "user.message", id: "e1", content: [{ type: "text", text: "hi" }] },
    { type: "agent.custom_tool_use", id: "e2", name: "list_dir", input: { path: "" } },
    { type: "user.interrupt", id: "e3" },
  ];
  const t = chatFromEvents("p-x", session("sesn_01ChurnQ3abc"), events).turns[0];
  assert.deepEqual([t.steps[0].tool, t.steps[0].target, t.steps[0].state, t.steps[0].detail], ["Opened folder", "My files", "error", "No result"]);
  assert.equal(t.stopped, true);
});

test("parseUserText leaves a normal message alone", () => {
  assert.deepEqual(parseUserText("Files in context: none\n- a"), { message: "Files in context: none\n- a", files: [] });
});

test("chat id is stable and valid; session ids are validated", async () => {
  const a = await chatIdForSession("sesn_01ChurnQ3abc");
  assert.equal(a, await chatIdForSession("sesn_01ChurnQ3abc"));
  assert.notEqual(a, await chatIdForSession("sesn_01churnq3abc"));
  assert.match(a, /^p-[0-9a-f]{24}$/);
  assert.equal(isSessionId("sesn_01ChurnQ3abc"), true);
  assert.equal(isSessionId("../etc/passwd"), false);
  assert.equal(isSessionId(""), false);
});
