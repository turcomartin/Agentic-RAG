// Evidence run for "Import from Claude Platform".
//
// The Claude Platform is replaced by a recorded fixture (LUPI_PLATFORM_FIXTURE),
// and /api/agent is stubbed with page.route, so no API key is needed. The
// server, import, chat storage and UI are real.
//   cp tests/fixtures/platform-sessions.json /tmp/fixture.json
//   LUPI_PLATFORM_FIXTURE=/tmp/fixture.json LUPI_AGENT_ID=agent_lupi_test \
//   LUPI_ENVIRONMENT_ID=env_test ANTHROPIC_API_KEY=unused \
//   LUPI_LIBRARY_DIR=/tmp/lib LUPI_DATA_DIR=/tmp/data npm run dev
//   FIXTURE=/tmp/fixture.json DATA_DIR=/tmp/data node scripts/e2e-evidence-import.cjs
const { chromium, devices } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots-import");
const FIXTURE = process.env.FIXTURE;
const DATA_DIR = process.env.DATA_DIR;
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5173";
let n = 0;
const errors = [];
const agentBodies = [];

async function main() {
  const original = fs.readFileSync(FIXTURE, "utf8");
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: path.join(OUT, "video"), size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const shot = async (name, p = page) => {
    n++;
    await p.waitForTimeout(500);
    await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}.png`) });
  };
  const step = async (label, fn) => {
    try {
      await fn();
      console.log("PASS", label);
    } catch (e) {
      console.log("FAIL", label, e.message.split("\n")[0]);
      process.exitCode = 1;
    }
  };
  const expect = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  await page.route("**/api/agent", async (route) => {
    const body = JSON.parse(route.request().postData());
    agentBodies.push(body);
    const sid = body.sessionId ?? "sesn_new_after_end";
    const ev = [
      { type: "session", id: sid },
      { type: "step", id: `s${agentBodies.length}`, tool: "Read", target: "Research/Q3 Market Study/q3-market-report.md", state: "done" },
      { type: "text", id: `m${agentBodies.length}`, text: "Onboarding issues were concentrated in the first two weeks [Research/Q3 Market Study/q3-market-report.md]." },
      { type: "done" },
    ];
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });

  await step("history menu shows import entry and not-imported sessions", async () => {
    await page.goto(`${BASE}/agent/new`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Conversation history" }).click();
    await page.getByText("On Claude Platform, not imported").waitFor();
    expect(await page.getByRole("menuitem", { name: /Import from Claude Platform/ }).isVisible(), "no import entry");
    expect((await page.getByText("Not ours").count()) === 0, "other agent's session shown");
    await shot("history-menu-import");
  });

  await step("import page lists this agent's sessions only", async () => {
    await page.getByRole("menuitem", { name: /Import from Claude Platform/ }).click();
    await page.getByRole("heading", { name: "Import from Claude Platform" }).waitFor();
    const rows = page.locator(".import-row");
    expect((await rows.count()) === 3, `expected 3 rows, got ${await rows.count()}`);
    expect((await page.getByText("Not ours").count()) === 0, "other agent's session shown");
    await shot("import-list");
  });

  let chatUrl;
  await step("import opens the chat with steps, chart and citations", async () => {
    await page.locator(".import-row", { hasText: "Q3 churn reasons" }).getByRole("button", { name: "Import" }).click();
    await page.waitForURL(/\/agent\/p-[0-9a-f]{24}$/);
    chatUrl = page.url();
    await page.locator(".viz-root, figure").first().waitFor();
    await page.locator("details.steps").first().evaluate((d) => (d.open = true));
    const steps = await page.locator("details.steps").first().locator("li").allInnerTexts();
    expect(steps.length === 4, `expected 4 steps, got ${steps.length}`);
    expect(steps[0].includes("Read") && steps[2].includes("missing.md"), "step labels");
    expect((await page.locator("a.cite").count()) >= 2, "citations not linked");
    expect(await page.getByText("Why did customers churn in Q3?").isVisible(), "user message");
    expect((await page.getByText("Files in context").count()) === 0, "footer not stripped");
    await page.locator("details.steps").first().scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelector(".transcript").scrollBy(0, -120));
    await shot("imported-chat-steps-citations");
    await page.locator(".viz-root, figure").first().scrollIntoViewIfNeeded();
    await shot("imported-chat-chart");
  });

  await step("re-import is idempotent (same chat, one file)", async () => {
    await page.goto(`${BASE}/agent/import`);
    await page.waitForLoadState("networkidle");
    const row = page.locator(".import-row", { hasText: "Q3 churn reasons" });
    await row.getByRole("button", { name: "Re-import" }).waitFor();
    await shot("import-list-after-import");
    await row.getByRole("button", { name: "Re-import" }).click();
    await page.waitForURL(chatUrl);
    const files = fs.readdirSync(path.join(DATA_DIR, "chats"));
    expect(files.length === 1, `expected 1 chat file, got ${files.join(",")}`);
  });

  await step("files the session already has are shown locked", async () => {
    await page.locator(".composer .chip-locked").nth(1).waitFor();
    expect((await page.locator(".composer .chip-locked").count()) === 2, "expected 2 locked file chips");
    await shot("imported-files-locked");
  });

  await step("follow-up reuses the platform session id", async () => {
    await page.locator("#composer").fill("What went wrong with onboarding?");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Onboarding issues were concentrated").waitFor();
    const body = agentBodies.at(-1);
    expect(body.sessionId === "sesn_01ChurnQ3abc", `sessionId was ${body.sessionId}`);
    expect(body.model === "claude-sonnet-5-5", `model was ${body.model}`);
    // The earlier turns always go along; the server uses them only when it must start a new session.
    expect(Array.isArray(body.prior), "prior missing");
    expect(Array.isArray(body.context) && body.context.length === 0, `files sent again: ${body.context}`);
    await page.waitForTimeout(800);
    const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "chats", path.basename(chatUrl) + ".json"), "utf8"));
    expect(saved.sessionId === "sesn_01ChurnQ3abc" && saved.importedFrom === "sesn_01ChurnQ3abc" && saved.turns.length === 3, "saved chat");
    await shot("follow-up-same-session");
  });

  await step("terminated session opens read-only; continue starts a new session", async () => {
    await page.goto(`${BASE}/agent/import`);
    await page.waitForLoadState("networkidle");
    await page.locator(".import-row", { hasText: "Pricing tiers" }).getByRole("button", { name: "Import" }).click();
    await page.getByText("This session has ended on the Claude Platform.").waitFor();
    expect((await page.locator("#composer").count()) === 0, "composer shown on ended session");
    expect(await page.getByText("Which tier had the biggest increase?").isVisible(), "prefix not stripped");
    await shot("ended-session-read-only");
    await page.getByRole("button", { name: "Continue in a new session" }).click();
    await page.locator("#composer").fill("And for Starter?");
    await shot("ended-session-continue");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Onboarding issues were concentrated").waitFor();
    const body = agentBodies.at(-1);
    expect(!body.sessionId, "old session id reused");
    expect(body.prior.length === 1 && body.prior[0].message === "Which tier had the biggest increase?", "prior missing");
    await page.waitForTimeout(800);
    await page.goto(`${BASE}/agent/import`);
    await page.waitForLoadState("networkidle");
    await page.locator(".import-row", { hasText: "Pricing tiers" }).getByText("Continued in a new session").waitFor();
  });

  await step("empty list and API error show clear messages", async () => {
    fs.writeFileSync(FIXTURE, JSON.stringify({ sessions: [], events: {} }));
    await page.goto(`${BASE}/agent/import`);
    await page.waitForLoadState("networkidle");
    await page.getByText("No platform sessions for this app's agent yet.").waitFor();
    await shot("import-empty");
    fs.writeFileSync(FIXTURE, "{ broken");
    await page.goto(`${BASE}/agent/import`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("alert").waitFor();
    await shot("import-error");
    fs.writeFileSync(FIXTURE, original);
  });

  await step("phone layout", async () => {
    const phone = await browser.newContext({ ...devices["iPhone 13"] });
    const p = await phone.newPage();
    await p.goto(`${BASE}/agent/import`);
    await p.locator(".import-row").first().waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await shot("phone-import-list", p);
    expect(!overflow, "horizontal scroll on phone");
    await phone.close();
  });

  fs.writeFileSync(FIXTURE, original);
  await ctx.close();
  await browser.close();
  console.log("console/page errors:", errors.length ? errors : "none");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
