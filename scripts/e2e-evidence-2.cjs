// Evidence run for drag and drop, inline rename, sorting, copy, folder upload,
// document reading, model selection and charts.
//
// Run against a dev server on a copy of the library that also has a "Board"
// folder with board-memo.docx, churn-by-plan.xlsx, q4-plan.pptx, contract.pdf
// and competitors.png, and DOCS_DIR pointing at a folder to upload:
//   LUPI_LIBRARY_DIR=/tmp/lib LUPI_DATA_DIR=/tmp/data npm run dev
//   DOCS_DIR=/tmp/docs node scripts/e2e-evidence-2.cjs
// The agent stream is stubbed (no API key needed); everything else is real.
const { chromium, devices } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots-2");
const DOCS_DIR = process.env.DOCS_DIR;
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5173";
let n = 0;
const errors = [];
const agentBodies = [];

const CHART = {
  chartType: "line",
  title: "Monthly churn by plan, Q3",
  subtitle: "Share of accounts that cancelled in the month (%)",
  categories: ["Jul", "Aug", "Sep"],
  series: [
    { name: "Starter", values: [4.1, 4.9, 5.3] },
    { name: "Team", values: [3.2, 3.4, 3.1] },
    { name: "Enterprise", values: [1.1, 1.0, 0.9] },
  ],
  valueFormat: "percent",
  sources: ["Board/churn-by-plan.xlsx"],
};
const BAR = {
  chartType: "bar",
  title: "Churn reasons, Q3 survey",
  subtitle: "Respondents who left, by main reason",
  categories: ["Pricing", "Onboarding", "Missing features", "Support", "Other"],
  series: [{ name: "Respondents", values: [41, 27, 18, 9, 5] }],
  valueFormat: "number",
  sources: ["Research/Q3 Market Study/survey-responses.csv"],
};

async function main() {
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
    await p.waitForTimeout(400);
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

  await page.route("**/api/agent", async (route) => {
    const body = JSON.parse(route.request().postData());
    agentBodies.push(body);
    const first = agentBodies.length === 1;
    const ev = first
      ? [
          { type: "session", id: "sesn_sonnet" },
          { type: "step", id: "s1", tool: "Read", target: "Board/churn-by-plan.xlsx", state: "done" },
          { type: "step", id: "s2", tool: "Read", target: "Board/contract.pdf", state: "done" },
          { type: "text", id: "m1", text: "Starter churn rose every month in Q3 [Board/churn-by-plan.xlsx:3-5], and the contract renews for 12 months [Board/contract.pdf#page=1]." },
          { type: "step", id: "s3", tool: "Charted", target: CHART.title, state: "done" },
          { type: "chart", id: "s3", spec: CHART },
          { type: "text", id: "m2", text: "Enterprise is flat; the increase comes from **Starter**." },
          { type: "done" },
        ]
      : [
          { type: "session", id: "sesn_opus" },
          { type: "step", id: "t1", tool: "Read", target: "Research/Q3 Market Study/survey-responses.csv", state: "done" },
          { type: "step", id: "t2", tool: "Charted", target: BAR.title, state: "done" },
          { type: "chart", id: "t2", spec: BAR },
          { type: "text", id: "n1", text: "Pricing is the top reason, then onboarding [Research/Q3 Market Study/survey-responses.csv]." },
          { type: "done" },
        ];
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });

  const Q3 = "Research%2FQ3%20Market%20Study";

  await step("drag a file onto a subfolder card moves it", async () => {
    await page.goto(`${BASE}/files?path=${Q3}`);
    await page.locator(".file-row", { hasText: "brief.md" }).waitFor();
    await page.locator(".file-row", { hasText: "brief.md" }).dragTo(page.locator(".subfolder", { hasText: "Interviews" }));
    await page.locator(".toast", { hasText: "Moved brief.md" }).waitFor();
    await shot("dnd-moved-into-subfolder");
    await page.locator(".file-row", { hasText: "brief.md" }).waitFor({ state: "detached" });
    await page.goto(`${BASE}/files?path=${Q3}%2FInterviews`);
    await page.locator(".file-row", { hasText: "brief.md" }).waitFor();
  });

  await step("drag a file onto a breadcrumb moves it up", async () => {
    await page.locator(".file-row", { hasText: "brief.md" }).dragTo(page.locator(".breadcrumb a", { hasText: "Q3 Market Study" }));
    await page.locator(".toast", { hasText: "Moved brief.md" }).waitFor();
    await page.goto(`${BASE}/files?path=${Q3}`);
    await page.locator(".file-row", { hasText: "brief.md" }).waitFor();
  });

  await step("drag a file onto a sidebar collection", async () => {
    await page.locator(".file-row", { hasText: "churn-model.py" }).dragTo(page.locator(".collection-link", { hasText: "Datasets" }));
    await page.locator(".toast", { hasText: "Moved churn-model.py to Datasets" }).waitFor();
  });

  await step("drag a file onto Trash deletes it", async () => {
    await page.goto(`${BASE}/files?path=Datasets`);
    await page.locator(".file-row", { hasText: "churn-model.py" }).dragTo(page.locator(".side-link", { hasText: "Trash" }));
    await page.locator(".toast", { hasText: "Moved to Trash" }).waitFor();
    await page.goto(`${BASE}/files?section=trash`);
    await page.locator(".file-row", { hasText: "churn-model.py" }).waitFor();
    await page.getByRole("button", { name: "Restore" }).click();
    await page.locator(".empty", { hasText: "Trash is empty" }).waitFor();
  });

  await step("drag a folder into another folder", async () => {
    await page.goto(`${BASE}/files?path=Research`);
    await page.locator(".subfolder", { hasText: "Pricing 2026" }).dragTo(page.locator(".subfolder", { hasText: "Q3 Market Study" }));
    await page.locator(".toast", { hasText: "Moved Pricing 2026" }).waitFor();
    await page.goto(`${BASE}/files?path=${Q3}`);
    await page.locator(".subfolder", { hasText: "Pricing 2026" }).waitFor();
    await page.locator(".subfolder", { hasText: "Pricing 2026" }).dragTo(page.locator(".breadcrumb a", { hasText: "Research" }));
    await page.locator(".toast", { hasText: "Moved Pricing 2026" }).waitFor();
  });

  await step("inline rename with double-click", async () => {
    await page.goto(`${BASE}/files?path=${Q3}`);
    await page.locator(".file-row .mono", { hasText: "brief.md" }).dblclick();
    const input = page.getByRole("textbox", { name: "Rename brief.md" });
    await input.waitFor();
    await shot("inline-rename");
    await input.fill("project-brief.md");
    await input.press("Enter");
    await page.locator(".file-row", { hasText: "project-brief.md" }).waitFor();
    await page.locator(".details-name", { hasText: "project-brief.md" }).waitFor();
  });

  await step("inline rename with F2, Escape cancels, duplicate name shows an error", async () => {
    await page.keyboard.press("F2");
    const input = page.getByRole("textbox", { name: "Rename project-brief.md" });
    await input.fill("q3-market-report.md");
    await input.press("Enter");
    await page.locator(".inline-rename-error", { hasText: "already exists" }).waitFor();
    await shot("rename-conflict");
    await input.press("Escape");
    await input.waitFor({ state: "detached" });
  });

  await step("sort by size", async () => {
    await page.getByRole("link", { name: "Size" }).click();
    await page.waitForURL(/sort=size/);
    await page.locator('[aria-sort="ascending"]', { hasText: "Size" }).waitFor();
    await page.getByRole("link", { name: "Size" }).click();
    await page.waitForURL(/dir=desc/);
    await page.locator('[aria-sort="descending"]', { hasText: "Size" }).waitFor();
    const first = await page.locator(".file-row:not(.file-row-head) .mono").first().textContent();
    if (!first.includes("survey-responses.csv")) throw new Error(`largest first expected, got ${first}`);
    await shot("sorted-by-size");
  });

  await step("make a copy", async () => {
    await page.goto(`${BASE}/files?path=${Q3}&file=${Q3}%2Fq3-market-report.md`);
    await page.getByRole("button", { name: "Make a copy" }).click();
    await page.locator(".file-row", { hasText: "q3-market-report copy.md" }).waitFor();
  });

  await step("upload a whole folder", async () => {
    if (!DOCS_DIR) throw new Error("DOCS_DIR not set");
    await page.goto(`${BASE}/files`);
    await page.locator("[data-testid=upload-folder-input]").setInputFiles(DOCS_DIR);
    await page.locator(".subfolder", { hasText: path.basename(DOCS_DIR) }).waitFor();
    await page.locator(".subfolder", { hasText: path.basename(DOCS_DIR) }).click();
    await page.locator(".file-row", { hasText: "board-memo.docx" }).waitFor();
    await shot("folder-upload-office-files");
  });

  await step("Office files: preview shows extracted text and search finds it", async () => {
    await page.goto(`${BASE}/files?path=Board&file=Board%2Fboard-memo.docx`);
    await page.locator(".pill", { hasText: "Agent reads its text" }).waitFor();
    await page.locator(".file-preview", { hasText: "Onboarding fixes ship" }).waitFor();
    await shot("docx-details");
    await page.goto(`${BASE}/files?q=reprice`);
    await page.locator(".file-row", { hasText: "q4-plan.pptx" }).first().waitFor();
    await shot("search-office-text");
  });

  await step("viewer: Excel text and PDF", async () => {
    await page.goto(`${BASE}/files/view?path=Board%2Fchurn-by-plan.xlsx&lines=3-5`);
    await page.locator("tr.line-hit").first().waitFor();
    await shot("viewer-xlsx-extracted");
    await page.goto(`${BASE}/files/view?path=Board%2Fcontract.pdf&page=2`);
    await page.locator(".pill", { hasText: "Cited page 2" }).waitFor();
    await page.locator("iframe.viewer-pdf").waitFor();
  });

  let chatUrl;
  await step("model picker defaults to Sonnet 5.5", async () => {
    await page.goto(`${BASE}/agent/new?context=Board%2Fchurn-by-plan.xlsx&context=Board%2Fcontract.pdf`);
    await page.waitForLoadState("networkidle"); // wait for hydration before clicking
    await page.getByRole("button", { name: "Model: Sonnet 5.5" }).click();
    await page.getByRole("menuitemradio", { name: /Opus 5.5/ }).waitFor();
    await shot("model-picker");
    await page.keyboard.press("Escape");
  });

  await step("answer with an inline line chart, sent with Sonnet", async () => {
    await page.locator("#composer").fill("How did churn by plan change in Q3? Chart it.");
    await page.keyboard.press("Enter");
    await page.locator("figure.agent-chart").waitFor();
    await page.waitForURL(/\/agent\/c-/);
    chatUrl = page.url();
    if (agentBodies[0].model !== "claude-sonnet-5-5") throw new Error(`model sent: ${agentBodies[0].model}`);
    // Charts are Vega-Lite now: hover a line point and wait for Vega's tooltip.
    const point = page.locator("figure.agent-chart .mark-symbol.role-mark path").nth(1);
    await point.waitFor();
    await point.hover({ force: true });
    await page.locator("#vg-tooltip-element.visible").waitFor();
    await shot("chat-line-chart-hover");
  });

  await step("chart table view and CSV download", async () => {
    await page.getByRole("button", { name: "Show table" }).click();
    await page.locator(".chart-table td", { hasText: "5.3" }).first().waitFor();
    await shot("chart-table-view");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download CSV" }).click()]);
    const csv = fs.readFileSync(await dl.path(), "utf8");
    if (!/Starter/.test(csv) || !/5\.3/.test(csv)) throw new Error(csv.slice(0, 80));
    await page.getByRole("button", { name: "Show chart" }).click();
  });

  await step("switch to Opus mid-chat: new session gets the earlier turns", async () => {
    await page.getByRole("button", { name: "Model: Sonnet 5.5" }).click();
    await page.getByRole("menuitemradio", { name: /Opus 5.5/ }).click();
    await page.getByRole("button", { name: "Model: Opus 5.5" }).waitFor();
    await page.locator("#composer").fill("What are the main churn reasons in the survey?");
    await page.keyboard.press("Enter");
    await page.locator("figure.agent-chart", { hasText: "Churn reasons" }).waitFor();
    const b = agentBodies[1];
    if (b.model !== "claude-opus-5-5") throw new Error(`model: ${b.model}`);
    if (b.sessionId) throw new Error("expected a new session");
    if (!b.prior?.length || !b.prior[0].answer.includes("Starter churn")) throw new Error("prior turns missing");
    await page.mouse.move(0, 0);
    await shot("chat-bar-chart-opus");
  });

  await step("reloading restores both charts, citations and the model", async () => {
    await page.goto(chatUrl);
    await page.locator("figure.agent-chart").nth(1).waitFor();
    await page.getByRole("button", { name: "Model: Opus 5.5" }).waitFor();
    await page.locator(".markdown a.cite", { hasText: "contract.pdf p.1" }).waitFor();
  });

  await step("PDF citation opens the cited page", async () => {
    await page.locator(".markdown a.cite", { hasText: "contract.pdf p.1" }).click();
    await page.locator(".pill", { hasText: "Cited page 1" }).waitFor();
  });

  await step("dark theme chart", async () => {
    await page.goto(chatUrl);
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await page.locator("figure.agent-chart").first().scrollIntoViewIfNeeded();
    await shot("chat-chart-dark");
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  });

  const mobile = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mobile.newPage();
  await step("phone layout of a chart", async () => {
    await m.goto(chatUrl);
    await m.locator("figure.agent-chart").first().scrollIntoViewIfNeeded();
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) throw new Error("horizontal page scroll on phone");
    await shot("phone-chart", m);
  });
  await mobile.close();

  await ctx.close();
  await browser.close();
  console.log("console/page errors:", errors.length ? errors : "none");
}

main();
