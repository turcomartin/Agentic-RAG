/**
 * Pure checks for agent versions and deployed agent drift.
 *
 * A Managed Agents session keeps the agent version it was created with. When
 * `npm run agent:setup` pushes a new version, old sessions keep the old tools
 * and prompt. These helpers decide when a chat must move to a new session, and
 * whether the deployed agent matches `agent-definition.ts`.
 *
 * No path aliases, so `node --test` can import this file directly.
 */

export type RestartReason = "agent_updated" | "session_ended";

export const RESTART_NOTES: Record<RestartReason, string> = {
  agent_updated: "The agent was updated. This chat continues in a new session.",
  session_ended: "The earlier agent session ended. This chat continues in a new session.",
};

/**
 * Decide if the next turn needs a new session.
 * - `currentVersion`: latest agent version, or undefined when unknown (API error).
 * - `sessionVersion`: version the session runs on (from the API, else from the saved chat).
 * - `sessionStatus`: the session's status, or "missing" when the API says it is gone.
 */
export function restartReason(opts: {
  currentVersion?: number;
  sessionVersion?: number;
  sessionStatus?: string;
}): RestartReason | null {
  if (opts.sessionStatus === "missing" || opts.sessionStatus === "terminated") return "session_ended";
  if (opts.currentVersion === undefined) return null; // can't tell: keep the session
  if (opts.sessionVersion === undefined || opts.sessionVersion < opts.currentVersion) return "agent_updated";
  return null;
}

type ToolLike = { type?: string; name?: string; description?: string };

export type DefinitionDiff = {
  stale: boolean;
  /** Tools in agent-definition.ts that the deployed agent lacks. */
  missing: string[];
  /** Tools on the deployed agent that agent-definition.ts no longer has. */
  extra: string[];
  /** Tools whose description differs. (Schemas are not compared: the API may normalize them.) */
  changed: string[];
  systemChanged: boolean;
};

/** Compare the deployed agent with the local definition. */
export function diffDefinition(
  deployed: { system?: string | null; tools: ToolLike[] },
  local: { system: string; tools: ToolLike[] },
): DefinitionDiff {
  const custom = (tools: ToolLike[]) =>
    new Map(tools.filter((t) => t.type === "custom" && t.name).map((t) => [t.name!, t]));
  const d = custom(deployed.tools);
  const l = custom(local.tools);
  const missing = [...l.keys()].filter((n) => !d.has(n));
  const extra = [...d.keys()].filter((n) => !l.has(n));
  const changed = [...l.keys()].filter((n) => {
    const a = d.get(n);
    const b = l.get(n)!;
    return a !== undefined && a.description !== b.description;
  });
  const systemChanged = (deployed.system ?? "") !== local.system;
  return {
    stale: missing.length > 0 || extra.length > 0 || changed.length > 0 || systemChanged,
    missing,
    extra,
    changed,
    systemChanged,
  };
}
