/**
 * One-time setup for the Lupi agent on Claude Managed Agents.
 *
 *   npm run agent:setup
 *
 * - Creates the environment and the agent the first time, then writes their
 *   IDs to .env (LUPI_ENVIRONMENT_ID, LUPI_AGENT_ID).
 * - On later runs, updates the existing agent in place (a new version) from
 *   app/.server/agent-definition.ts instead of creating another one.
 *
 * Reads ANTHROPIC_API_KEY from .env. Never prints the key.
 */
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { AGENT_MODEL, AGENT_NAME, SYSTEM_PROMPT, TOOLS } from "../app/.server/agent-definition.ts";

const ENV_FILE = ".env";

function setEnvVar(key: string, value: string) {
  const text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, "m");
  const next = re.test(text) ? text.replace(re, line) : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  fs.writeFileSync(ENV_FILE, next, { mode: 0o600 });
  process.env[key] = value;
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
    process.exit(1);
  }
  const client = new Anthropic();

  let environmentId = process.env.LUPI_ENVIRONMENT_ID;
  if (!environmentId) {
    // The agent only uses custom tools that run on this server, so the
    // container gets no network access at all.
    const env = await client.beta.environments.create({
      name: "lupi-file-agent",
      config: { type: "cloud", networking: { type: "limited" } },
    });
    environmentId = env.id;
    setEnvVar("LUPI_ENVIRONMENT_ID", environmentId);
    console.log(`Created environment ${environmentId}`);
  } else {
    console.log(`Using environment ${environmentId}`);
  }

  const definition = {
    name: AGENT_NAME,
    model: AGENT_MODEL,
    system: SYSTEM_PROMPT,
    tools: TOOLS,
  };

  const agentId = process.env.LUPI_AGENT_ID;
  if (agentId) {
    const agent = await client.beta.agents.update(agentId, definition);
    console.log(`Updated agent ${agent.id} (version ${agent.version})`);
  } else {
    const agent = await client.beta.agents.create(definition);
    setEnvVar("LUPI_AGENT_ID", agent.id);
    console.log(`Created agent ${agent.id} (version ${agent.version})`);
  }
  console.log("Done. Start the app with `npm run dev`.");
}

main().catch((e) => {
  if (e instanceof Anthropic.AuthenticationError) {
    console.error("The API key in .env was rejected.");
  } else if (e instanceof Anthropic.APIError) {
    console.error(`Anthropic API error ${e.status}: ${e.message}`);
  } else {
    console.error(e);
  }
  process.exit(1);
});
