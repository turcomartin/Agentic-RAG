// Unit tests for the session restart and agent drift checks.
//   npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { diffDefinition, restartReason } from "../app/.server/agent-version.ts";
import { SYSTEM_PROMPT, TOOLS } from "../app/.server/agent-definition.ts";

test("keeps a session on the current agent version", () => {
  assert.equal(restartReason({ currentVersion: 3, sessionVersion: 3, sessionStatus: "idle" }), null);
});

test("restarts a session on an older agent version", () => {
  assert.equal(restartReason({ currentVersion: 4, sessionVersion: 3, sessionStatus: "idle" }), "agent_updated");
});

test("restarts an old chat that has no saved version", () => {
  assert.equal(restartReason({ currentVersion: 4, sessionVersion: undefined, sessionStatus: undefined }), "agent_updated");
});

test("restarts a session that is gone or terminated", () => {
  assert.equal(restartReason({ currentVersion: 4, sessionVersion: 4, sessionStatus: "missing" }), "session_ended");
  assert.equal(restartReason({ currentVersion: 4, sessionVersion: 4, sessionStatus: "terminated" }), "session_ended");
  assert.equal(restartReason({ currentVersion: undefined, sessionStatus: "missing" }), "session_ended");
});

test("keeps the session when the current version is unknown", () => {
  assert.equal(restartReason({ currentVersion: undefined, sessionVersion: 1, sessionStatus: "idle" }), null);
});

test("a deployed agent equal to the definition is not stale", () => {
  const d = diffDefinition({ system: SYSTEM_PROMPT, tools: TOOLS }, { system: SYSTEM_PROMPT, tools: TOOLS });
  assert.equal(d.stale, false);
});

test("the pre-update agent (no render_chart, old read_file text) is stale", () => {
  const old = TOOLS.filter((t) => t.name !== "render_chart").map((t) =>
    t.name === "read_file" ? { ...t, description: "Read a text file from the library." } : t,
  );
  const d = diffDefinition({ system: "old prompt", tools: [...old, { type: "agent_toolset_20260401" }] }, { system: SYSTEM_PROMPT, tools: TOOLS });
  assert.equal(d.stale, true);
  assert.deepEqual(d.missing, ["render_chart"]);
  assert.deepEqual(d.changed, ["read_file"]);
  assert.deepEqual(d.extra, []);
  assert.equal(d.systemChanged, true);
});

test("the prompt forbids text charts and asks for render_chart", () => {
  assert.match(SYSTEM_PROMPT, /Never draw a chart with text, ASCII art or a code block/);
  assert.match(SYSTEM_PROMPT, /approximate/);
});
