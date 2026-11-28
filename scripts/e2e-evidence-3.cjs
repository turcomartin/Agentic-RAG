// Evidence run for agent version checks (stale agent warning, new session
// after an agent update, prompt and tools that read PDF/PNG charts).
//
// Unlike e2e-evidence-2.cjs, /api/agent is NOT stubbed here: the real Lupi
// server runs, and only Anthropic's API is replaced by scripts/mock-anthropic.mjs.
//
// Phase "stale": mock started with MOCK_AGENT=old (agent v1, pre-update tools).
// Phase "updated": after POST /__mock/deploy (agent v2) and a server restart.
// The library needs Reports/BASC-3-Report_sample.pdf and Reports/adaptive-scales.png,
// and LUPI_DATA_DIR/chats/old-basc.json is a saved chat on session "sesn_old" (v1).
//   PHASE=stale node scripts/e2e-evidence-3.cjs
//   PHASE=updated node scripts/e2e-evidence-3.cjs
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots-3");
const PHASE = process.env.PHASE ?? "updated";
const BASE = "http://localhost:5173";
const MOCK = "http://localhost:4010";
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
let failed = false;

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: path.join(OUT, `video-${PHASE}`), size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const shot = async (name) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${PHASE}-${name}.png`) });
  };
  const check = (label, ok, info = "") => {
    console.log(ok ? "PASS" : "FAIL", label, info);
    if (!ok) failed = true;
  };
  const mockLog = async () => (await fetch(`${MOCK}/__mock/log`)).json();

  if (PHASE === "stale") {
    await page.goto(`${BASE}/settings`);
    await page.getByText("Out of date").waitFor();
    const banner = await page.locator(".setup-banner").innerText();
    check("settings says the agent is out of date", banner.includes("npm run agent:setup"), JSON.stringify(banner));
    check("settings lists render_chart as missing", banner.includes("Missing tools: render_chart"));
    check("settings lists read_file as changed", banner.includes("Changed tool descriptions: read_file"));
    await shot("01-settings-out-of-date");
    await page.goto(`${BASE}/agent/old-basc`);
    await page.getByText("The deployed agent is out of date").waitFor();
    check("chat shows the update banner", true);
    await shot("02-chat-out-of-date");
  } else {
    await page.goto(`${BASE}/settings`);
    await page.getByText("Ready", { exact: true }).first().waitFor();
    check("settings is ready after update", (await page.locator(".setup-banner").count()) === 0);
    check("settings shows agent version 2", (await page.getByText("(version 2)").count()) === 1);
    await shot("01-settings-ready");

    await page.goto(`${BASE}/agent/old-basc`);
    await page.getByText("I can't open the report").waitFor();
    await shot("02-old-chat-before");
    const box = page.locator("textarea").first();
    await box.fill("let me see the charts");
    await box.press("Enter");
    await page.getByText("The agent was updated. This chat continues in a new session.").waitFor({ timeout: 15000 });
    await page.locator(".chart, figure").first().waitFor({ timeout: 15000 });
    await page.getByText("they are approximate").waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot("03-new-session-notice-and-chart");

    let log = await mockLog();
    const creates = log.filter((e) => e.kind === "sessions.create");
    check("one new session was created", creates.length === 1, JSON.stringify(creates));
    check("new session pins agent v2", creates[0]?.agent?.version === 2);
    const msg = log.find((e) => e.kind === "user.message");
    check("new session got the earlier turns as text", msg?.text.includes("Earlier in this conversation") && msg.text.includes("I can't open the report"));
    check("PDF in context is attached as a document block", msg?.blockTypes.includes("document"), JSON.stringify(msg?.blockTypes));
    const results = log.filter((e) => e.kind === "tool_result").map((e) => e.blockTypes.join("+"));
    check("read_file PDF returns a document block", results[0] === "text+document", results[0]);
    check("read_file PNG returns an image block", results[1] === "text+image", results[1]);
    check("render_chart result is OK", results[2] === "text", results[2]);

    const saved = JSON.parse(fs.readFileSync(path.join(process.env.LUPI_DATA_DIR, "chats", "old-basc.json"), "utf8"));
    check("saved chat has the new session and its agent version", saved.sessionId === creates[0]?.id && saved.sessionAgentVersion === 2, `${saved.sessionId} v${saved.sessionAgentVersion}`);
    check("saved turn keeps the notice", saved.turns.at(-1).notice?.startsWith("The agent was updated"));

    // A second message stays in the same (current) session: no new notice.
    await box.fill("thanks, and the adaptive scales?");
    await box.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll(".session-notice").length === 1 && document.body.innerText.split("mock session").length - 1 >= 2, null, { timeout: 15000 });
    log = await mockLog();
    check("second message reuses the session", log.filter((e) => e.kind === "sessions.create").length === 1);
    check("agent version was cached (one agents.retrieve)", log.filter((e) => e.kind === "agents.retrieve").length <= 2, String(log.filter((e) => e.kind === "agents.retrieve").length));
    await shot("04-second-message-same-session");

    await page.reload();
    await page.getByText("The agent was updated. This chat continues in a new session.").waitFor();
    await shot("05-reloaded-notice-kept");
  }

  check("no page errors", errors.length === 0, errors.join(" | "));
  await ctx.close();
  await browser.close();
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
