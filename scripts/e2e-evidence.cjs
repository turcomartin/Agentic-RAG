const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

// Run against a dev server on a copy of the library:
//   LUPI_LIBRARY_DIR=/tmp/lib LUPI_DATA_DIR=/tmp/data npm run dev
//   node scripts/e2e-evidence.cjs
// The agent stream is stubbed, so no API key is needed.
const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots");
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5173";
let n = 0;
const errors = [];

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: path.join(OUT, "video"), size: { width: 1440, height: 900 } },
  });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const shot = async (name) => {
    n++;
    const f = path.join(OUT, `${String(n).padStart(2, "0")}-${name}.png`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: f });
    console.log("shot", f);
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

  // Stub the Managed Agents stream (no API key in this environment).
  await page.route("**/api/agent", async (route) => {
    const body = JSON.parse(route.request().postData());
    const ev = [
      { type: "session", id: "sesn_demo123" },
      { type: "status", text: "Thinking" },
      { type: "step", id: "s1", tool: "Searched for", target: "“onboarding”", state: "done" },
      { type: "step", id: "s2", tool: "Read", target: "Research/Q3 Market Study/Interviews/interview-01.md", state: "done" },
      { type: "step", id: "s3", tool: "Read", target: "Research/Q3 Market Study/q3-market-report.md", state: "done" },
      {
        type: "text",
        id: "m1",
        text:
          `You asked: “${body.message}”.\n\n` +
          "- Customers say the setup checklist didn't match the app [Research/Q3 Market Study/Interviews/interview-01.md:10-11].\n" +
          "- The report names pricing as the main churn driver [Research/Q3 Market Study/q3-market-report.md:8] and does not cover onboarding [Research/Q3 Market Study/q3-market-report.md:28].",
      },
      { type: "done" },
    ];
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });

  await step("files root shows the real library", async () => {
    await page.goto(`${BASE}/files`);
    await page.getByRole("heading", { name: "My files", level: 1 }).waitFor();
    await page.locator(".subfolder", { hasText: "Research" }).waitFor();
    await shot("files-root");
  });

  await step("browse into a folder and select a file", async () => {
    await page.locator(".subfolder", { hasText: "Research" }).click();
    await page.locator(".subfolder", { hasText: "Q3 Market Study" }).click();
    await page.getByRole("heading", { name: "Q3 Market Study", level: 1 }).waitFor();
    await page.locator(".file-row", { hasText: "q3-market-report.md" }).click();
    await page.locator(".details-name", { hasText: "q3-market-report.md" }).waitFor();
    await page.locator(".file-preview").waitFor();
    await shot("folder-and-details");
  });

  await step("⌘K search finds file contents", async () => {
    await page.keyboard.press("Control+k");
    await page.keyboard.type("onboarding");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: /Results for/ }).waitFor();
    await page.locator(".file-row", { hasText: "line" }).first().waitFor();
    await shot("search-contents");
  });

  await step("create a folder from the New menu", async () => {
    await page.goto(`${BASE}/files`);
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "New folder" }).click();
    await page.getByRole("dialog").locator("input[name=name]").fill("Meeting notes");
    await shot("new-folder-dialog");
    await page.getByRole("button", { name: "Create folder" }).click();
    await page.getByRole("heading", { name: "Meeting notes", level: 1 }).waitFor();
  });

  await step("upload a file into the folder", async () => {
    await page.locator("[data-testid=upload-input]").first().setInputFiles({
      name: "kickoff.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Kickoff\n\n- Onboarding checklist needs a rewrite\n- Owner: Dana\n"),
    });
    await page.locator(".file-row", { hasText: "kickoff.md" }).waitFor();
    await page.locator(".details-name", { hasText: "kickoff.md" }).waitFor();
    await shot("uploaded-file");
  });

  await step("create a text file", async () => {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "New text file" }).click();
    await page.getByRole("dialog").locator("input[name=name]").fill("actions");
    await page.getByRole("dialog").locator("textarea[name=content]").fill("1. Fix onboarding checklist\n2. Review pricing\n");
    await page.getByRole("button", { name: "Create file" }).click();
    await page.locator(".details-name", { hasText: "actions.md" }).waitFor();
  });

  await step("star a file and see it under Starred", async () => {
    await page.getByRole("button", { name: "Star", exact: true }).click();
    await page.getByRole("button", { name: "Unstar" }).waitFor();
    await page.getByRole("link", { name: /Starred/ }).click();
    await page.getByRole("heading", { name: "Starred", level: 1 }).waitFor();
    await page.locator(".file-row", { hasText: "actions.md" }).waitFor();
    await shot("starred");
  });

  await step("rename a file", async () => {
    await page.goto(`${BASE}/files?path=Meeting%20notes&file=Meeting%20notes%2Fkickoff.md`);
    await page.getByRole("button", { name: "Rename", exact: true }).last().click();
    await page.getByRole("dialog").locator("input[name=name]").fill("kickoff-2026.md");
    await shot("rename-dialog");
    await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
    await page.locator(".details-name", { hasText: "kickoff-2026.md" }).waitFor();
  });

  await step("move a file to another folder", async () => {
    await page.getByRole("button", { name: "Move", exact: true }).last().click();
    await page.getByRole("dialog").locator("select").selectOption("Research");
    await page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
    await page.locator(".toast", { hasText: "Moved to Research" }).waitFor();
    await page.goto(`${BASE}/files?path=Research`);
    await page.locator(".file-row", { hasText: "kickoff-2026.md" }).waitFor();
  });

  await step("delete to Trash and restore", async () => {
    await page.goto(`${BASE}/files?path=Research&file=Research%2Fkickoff-2026.md`);
    await page.getByRole("button", { name: "Delete", exact: true }).last().click();
    await page.getByRole("button", { name: "Move to Trash" }).click();
    await page.locator(".toast", { hasText: "Moved to Trash" }).waitFor();
    await page.getByRole("link", { name: "Trash" }).click();
    await page.locator(".file-row", { hasText: "kickoff-2026.md" }).waitFor();
    await shot("trash");
    await page.getByRole("button", { name: "Restore" }).click();
    await page.locator(".empty", { hasText: "Trash is empty" }).waitFor();
    await page.goto(`${BASE}/files?path=Research`);
    await page.locator(".file-row", { hasText: "kickoff-2026.md" }).waitFor();
  });

  await step("open a Markdown file in the viewer", async () => {
    await page.goto(`${BASE}/files?path=Research%2FQ3%20Market%20Study&file=Research%2FQ3%20Market%20Study%2Fq3-market-report.md`);
    await page.getByRole("link", { name: "Open", exact: true }).click();
    await page.locator(".viewer-doc h1").first().waitFor();
    await shot("viewer-markdown");
  });

  await step("viewer shows CSV as a table", async () => {
    await page.goto(`${BASE}/files/view?path=Datasets%2Fsurvey-q3.csv`);
    await page.locator(".viewer-csv th").first().waitFor();
    await shot("viewer-csv");
  });

  await step("settings page", async () => {
    await page.goto(`${BASE}/settings`);
    await page.getByRole("heading", { name: "Agent" }).waitFor();
    await shot("settings");
  });

  await step("Ask about this file opens a chat with the file in context", async () => {
    await page.goto(`${BASE}/files?path=Research%2FQ3%20Market%20Study&file=Research%2FQ3%20Market%20Study%2Fq3-market-report.md`);
    await page.getByRole("link", { name: "Ask about this file" }).click();
    await page.locator(".composer-context .chip", { hasText: "q3-market-report.md" }).waitFor();
  });

  await step("@ mention picker adds a file to context", async () => {
    await page.locator("#composer").click();
    await page.keyboard.type("What do @interview-0");
    await page.locator("#mention-list").waitFor();
    await shot("mention-picker");
    await page.keyboard.press("Enter");
    await page.locator(".composer-context .chip", { hasText: "interview-01.md" }).waitFor();
    await page.keyboard.type("and the report say about onboarding?");
  });

  let chatUrl;
  await step("send: answer has linked citations; chat gets a saved URL", async () => {
    await page.keyboard.press("Enter");
    await page.locator(".markdown a.cite").first().waitFor();
    await page.waitForURL(/\/agent\/c-/);
    chatUrl = page.url();
    await page.locator(".steps summary").click();
    await shot("chat-citations");
  });

  await step("history menu lists the saved chat", async () => {
    await page.getByRole("button", { name: "Conversation history" }).click();
    await page.locator("#history-menu .popover-item", { hasText: "What do @interview-01.md" }).waitFor();
    await shot("history");
    await page.keyboard.press("Escape");
  });

  await step("citation opens the file at the cited lines", async () => {
    await page.locator(".markdown a.cite", { hasText: "interview-01.md:10-11" }).click();
    await page.locator("tr.line-hit").first().waitFor();
    await shot("citation-lines");
  });

  await step("reloading the chat restores the conversation", async () => {
    await page.goto(chatUrl);
    await page.locator(".markdown a.cite").first().waitFor();
    await page.locator(".bubble", { hasText: "What do @interview-01.md" }).waitFor();
    await shot("chat-restored");
  });

  await step("upload from the chat navigator adds the file to context", async () => {
    await page.locator(".navigator [data-testid=upload-input]").setInputFiles({
      name: "call-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Call with Acme: onboarding took three weeks.\n"),
    });
    await page.locator(".composer-context .chip", { hasText: "call-notes.txt" }).waitFor();
    await page.locator(".navigator .tree-file", { hasText: "call-notes.txt" }).waitFor();
    await shot("chat-upload");
  });

  await step("dark theme files screen", async () => {
    await page.goto(`${BASE}/files?path=Research%2FQ3%20Market%20Study&file=Research%2FQ3%20Market%20Study%2Fbrief.md`);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shot("files-dark");
  });

  const mobile = await browser.newContext({ ...require("playwright").devices["iPhone 13"] });
  const m = await mobile.newPage();
  await step("phone layout of the viewer with cited lines", async () => {
    await m.goto(`${BASE}/files/view?path=Research%2FQ3%20Market%20Study%2Fq3-market-report.md&lines=28`);
    await m.locator("tr.line-hit").waitFor();
    await m.waitForTimeout(300);
    const f = path.join(OUT, `${String(++n).padStart(2, "0")}-phone-viewer.png`);
    await m.screenshot({ path: f });
    console.log("shot", f);
  });
  await mobile.close();

  await ctx.close();
  await browser.close();
  console.log("console/page errors:", errors.length ? errors : "none");
}

main();
