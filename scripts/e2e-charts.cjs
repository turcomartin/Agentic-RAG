// Evidence run for Vega-Lite charts in answers.
//
// Run against a dev server on a copy of the library:
//   LUPI_LIBRARY_DIR=/tmp/lib LUPI_DATA_DIR=/tmp/data npm run dev
//   LUPI_DATA_DIR=/tmp/data node scripts/e2e-charts.cjs
// The agent stream (/api/agent) is STUBBED: no API key is needed and the chart
// specs below are fixed test data, not model output. Everything else is real
// (validation in the browser, rendering, saving, reloading).
const { chromium, devices } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots-charts");
const DATA_DIR = process.env.LUPI_DATA_DIR;
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE ?? "http://localhost:5173";
let n = 0;
const errors = [];

/* ---------- Chart specs the stub sends (test data) ---------- */

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep"];
const LINE = {
  title: "Monthly churn by plan, 2026",
  subtitle: "Share of accounts that cancelled in the month (%)",
  vegaLite: {
    data: {
      values: months.flatMap((m, i) => [
        { month: m, plan: "Starter", churn: +(3.6 + i * 0.22 + (i % 2) * 0.15).toFixed(2) },
        { month: m, plan: "Team", churn: +(3.1 + Math.sin(i) * 0.2).toFixed(2) },
        { month: m, plan: "Enterprise", churn: +(1.2 - i * 0.03).toFixed(2) },
      ]),
    },
    mark: "line",
    encoding: {
      x: { field: "month", type: "ordinal", sort: null, title: "Month" },
      y: { field: "churn", type: "quantitative", title: "Churn (%)" },
      color: { field: "plan", type: "nominal", title: null, sort: null },
      tooltip: [
        { field: "month", title: "Month" },
        { field: "plan", title: "Plan" },
        { field: "churn", type: "quantitative", title: "Churn (%)", format: ".2f" },
      ],
    },
  },
  sources: ["Datasets/churn-by-plan.csv"],
};

// Deterministic pseudo-random sample for the distribution charts.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const normal = (mu, sd) => mu + sd * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const tickets = Array.from({ length: 240 }, (_, i) => {
  const team = ["Billing", "Onboarding", "Technical"][i % 3];
  const mu = team === "Technical" ? 9 : team === "Billing" ? 5 : 6.5;
  return { team, hours: +Math.max(0.5, normal(mu, 2.2)).toFixed(1) };
});
const HIST = {
  title: "Time to first reply, support tickets",
  subtitle: "240 tickets, hours, 1-hour bins",
  vegaLite: {
    data: { values: tickets },
    mark: "bar",
    encoding: {
      x: { field: "hours", type: "quantitative", bin: { step: 1 }, title: "Hours to first reply" },
      y: { aggregate: "count", type: "quantitative", title: "Tickets" },
    },
  },
  sources: ["Datasets/support-tickets.csv"],
};
const BOX = {
  title: "Time to first reply by team",
  subtitle: "Hours; box = middle half, line = median",
  vegaLite: {
    data: { values: tickets },
    mark: "boxplot",
    encoding: {
      x: { field: "team", type: "nominal", title: "Team" },
      y: { field: "hours", type: "quantitative", title: "Hours to first reply" },
    },
  },
  sources: ["Datasets/support-tickets.csv"],
};
const DONUT = {
  title: "Revenue by plan, Q3",
  subtitle: "Share of recurring revenue",
  vegaLite: {
    data: {
      values: [
        { plan: "Enterprise", share: 52 },
        { plan: "Team", share: 31 },
        { plan: "Starter", share: 17 },
      ],
    },
    mark: { type: "arc", innerRadius: 60 },
    encoding: {
      theta: { field: "share", type: "quantitative", title: "Share (%)" },
      color: { field: "plan", type: "nominal", title: null, sort: null },
      tooltip: [{ field: "plan", title: "Plan" }, { field: "share", title: "Share (%)" }],
    },
  },
  sources: ["Datasets/revenue-q3.csv"],
};
const BASC_SCORES = [
  ["Hyperactivity", 58], ["Aggression", 52], ["Conduct Problems", 49], ["Anxiety", 73], ["Depression", 66],
  ["Somatization", 61], ["Atypicality", 47], ["Withdrawal", 64], ["Attention Problems", 71],
].map(([scale, t]) => ({ scale, t }));
const BASC = {
  title: "BASC-3 clinical scales, parent rating",
  subtitle: "T-scores (mean 50, SD 10); shaded bands are the report's ranges",
  vegaLite: {
    layer: [
      {
        data: {
          values: [
            { band: "Average", from: 40, to: 59.5 },
            { band: "At-Risk", from: 59.5, to: 69.5 },
            { band: "Clinically Significant", from: 69.5, to: 100 },
          ],
        },
        mark: { type: "rect", tooltip: false },
        encoding: {
          x: { field: "from", type: "quantitative", scale: { domain: [20, 100] }, title: "T-score" },
          x2: { field: "to" },
          color: { field: "band", type: "ordinal", title: null, sort: ["Average", "At-Risk", "Clinically Significant"] },
        },
      },
      {
        data: { values: BASC_SCORES },
        mark: { type: "point", filled: true },
        encoding: {
          y: { field: "scale", type: "nominal", sort: null, title: null },
          x: { field: "t", type: "quantitative", title: "T-score" },
          tooltip: [{ field: "scale", title: "Scale" }, { field: "t", title: "T-score" }],
        },
      },
    ],
  },
  sources: ["Reports/basc3-parent-report.pdf"],
};
const EVIL = {
  title: "Should never render",
  vegaLite: { data: { url: "https://example.com/steal.json" }, mark: "bar" },
  sources: [],
};

const answers = {
  line: [{ text: "Starter churn rose most months [Datasets/churn-by-plan.csv]." }, { chart: LINE }, { text: "Enterprise is flat." }],
  dist: [{ text: "Most tickets get a first reply within 4 to 9 hours [Datasets/support-tickets.csv]." }, { chart: HIST }, { chart: BOX }, { chart: EVIL }, { text: "Technical takes longest." }],
  pie: [{ chart: DONUT }, { text: "Enterprise brings half of the revenue." }],
  basc: [{ text: "Anxiety and Attention Problems are in the Clinically Significant range [Reports/basc3-parent-report.pdf#page=3]." }, { chart: BASC }],
};

function stubAgent(page) {
  let k = 0;
  return page.route("**/api/agent", async (route) => {
    const body = JSON.parse(route.request().postData());
    const msg = String(body.message ?? "").toLowerCase();
    const key = msg.includes("distribution") ? "dist" : msg.includes("revenue") ? "pie" : msg.includes("basc") ? "basc" : "line";
    const ev = [{ type: "session", id: `sesn_${key}` }];
    for (const part of answers[key]) {
      k++;
      if (part.text) ev.push({ type: "text", id: `m${k}`, text: part.text });
      else {
        ev.push({ type: "step", id: `c${k}`, tool: "Charted", target: part.chart.title, state: "done" });
        ev.push({ type: "chart", id: `c${k}`, spec: part.chart });
      }
    }
    ev.push({ type: "done" });
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });
}

async function main() {
  // A chat saved before this change, with the old chart shape.
  if (DATA_DIR) {
    fs.mkdirSync(path.join(DATA_DIR, "chats"), { recursive: true });
    fs.writeFileSync(
      path.join(DATA_DIR, "chats", "old-chart-chat.json"),
      JSON.stringify({
        id: "old-chart-chat",
        title: "Old chart chat",
        context: [],
        updatedAt: new Date().toISOString(),
        turns: [
          {
            id: 1,
            message: "What are the main churn reasons?",
            files: [],
            steps: [],
            answer: "Pricing is the top reason.",
            created: [],
            blocks: [
              { type: "text", text: "Pricing is the top reason." },
              {
                type: "chart",
                spec: {
                  chartType: "bar",
                  title: "Churn reasons, Q3 survey (saved before Vega-Lite)",
                  subtitle: "Respondents who left, by main reason",
                  categories: ["Pricing", "Onboarding", "Missing features", "Support", "Other"],
                  series: [{ name: "Respondents", values: [41, 27, 18, 9, 5] }],
                  valueFormat: "number",
                  sources: ["Research/Q3 Market Study/survey-responses.csv"],
                },
              },
              {
                type: "chart",
                spec: {
                  chartType: "stacked_bar",
                  title: "Accounts by plan and region (saved before Vega-Lite)",
                  categories: ["EMEA", "Americas", "APAC"],
                  series: [
                    { name: "Starter", values: [120, 180, 60] },
                    { name: "Team", values: [80, 110, 40] },
                    { name: "Enterprise", values: [20, 35, 9] },
                  ],
                  valueFormat: "number",
                  sources: [],
                },
              },
            ],
          },
        ],
      }),
    );
  }

  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
    recordVideo: { dir: path.join(OUT, "video"), size: { width: 1280, height: 860 } },
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  const shot = async (name, p = page, opts = {}) => {
    n++;
    await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}.png`), ...opts });
  };
  const shotEl = async (name, loc) => {
    n++;
    await loc.page().waitForTimeout(400);
    await loc.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}.png`) });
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
  const chart = (title) => page.locator("figure.agent-chart", { hasText: title });
  const ask = async (text) => {
    await page.locator("#composer:not([disabled])").waitFor();
    await page.locator("#composer").fill(text);
    await page.locator("#composer").press("Enter");
  };
  // Hover a mark until the tooltip shows the text (a layout change can re-draw the chart under the pointer).
  const hoverTip = async (loc, text, at, pg = page) => {
    for (let i = 0; i < 6; i++) {
      await loc.evaluate((el) => el.closest("figure").scrollIntoView({ block: "center" }));
      if (at) {
        const p = await at();
        await pg.mouse.move(p.x, p.y);
      } else await loc.hover({ force: true });
      try {
        await pg.locator("#vg-tooltip-element.visible", { hasText: text }).waitFor({ timeout: 2000 });
        return;
      } catch {
        await pg.mouse.move(2, 2);
      }
    }
    throw new Error(`no tooltip with "${text}"`);
  };
  // Page screenshot around a chart, so the floating tooltip is in the picture.
  const shotAround = async (name, loc) => {
    const b = await loc.boundingBox();
    n++;
    await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}.png`), clip: { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: Math.min(b.height + 16, 860 - Math.max(0, b.y - 8)) } });
  };
  const drawn = async (title) => {
    await chart(title).locator(".chart-vega svg .mark-group, .chart-vega svg g").first().waitFor();
  };

  await stubAgent(page);
  let chatUrl;

  await step("line chart: 3 series, legend, hover tooltip", async () => {
    await page.goto(`${BASE}/agent/new`);
    await page.waitForLoadState("networkidle");
    await ask("How did churn by plan change this year? Chart it.");
    await drawn(LINE.title);
    await page.waitForURL(/\/agent\/c-/);
    chatUrl = page.url();
    const c = chart(LINE.title);
    const legend = await c.locator(".role-legend-label text").allTextContents();
    for (const s of ["Starter", "Team", "Enterprise"]) if (!legend.includes(s)) throw new Error(`legend: ${legend}`);
    // The line has invisible hover points; hover the 5th Starter point.
    await hoverTip(c.locator(".mark-symbol.role-mark path").nth(4), "Churn (%)");
    await shotAround("line-chart-hover", c);
    await shot("line-chart-page");
  });

  await step("line chart: table view and CSV download", async () => {
    const c = chart(LINE.title);
    await page.mouse.move(5, 5);
    await c.getByRole("button", { name: "Show table" }).click();
    await c.locator(".chart-table th", { hasText: "Churn (%)" }).waitFor();
    await c.locator(".chart-table td", { hasText: "Enterprise" }).first().waitFor();
    await shotEl("line-chart-table", c);
    const [dl] = await Promise.all([page.waitForEvent("download"), c.getByRole("link", { name: "Download CSV" }).click()]);
    const csv = fs.readFileSync(await dl.path(), "utf8");
    if (!csv.startsWith("Month,Churn (%),Plan")) throw new Error(`csv head: ${csv.split("\n")[0]}`);
    if (csv.trim().split("\n").length !== 28) throw new Error(`csv rows: ${csv.trim().split("\n").length}`);
    fs.writeFileSync(path.join(OUT, "line-chart.csv"), csv);
    await c.getByRole("button", { name: "Show chart" }).click();
  });

  await step("histogram and box plot; a spec with url data is dropped", async () => {
    await ask("Show the distribution of time to first reply.");
    await drawn(HIST.title);
    await drawn(BOX.title);
    const bars = await chart(HIST.title).locator(".mark-rect.role-mark path").count();
    if (bars < 8) throw new Error(`histogram bins: ${bars}`);
    await hoverTip(chart(HIST.title).locator(".mark-rect.role-mark path").nth(6), "Tickets");
    await shotAround("histogram-hover", chart(HIST.title));
    await page.mouse.move(5, 5);
    await shotEl("box-plot", chart(BOX.title));
    await page.getByText("Technical takes longest.").waitFor();
    if (await chart(EVIL.title).count()) throw new Error("url-data chart was rendered");
    if (requests.some((u) => u.includes("example.com"))) throw new Error("external data was fetched");
  });

  await step("donut chart", async () => {
    await ask("How is revenue split by plan?");
    await drawn(DONUT.title);
    const slices = await chart(DONUT.title).locator(".mark-arc.role-mark path").count();
    if (slices !== 3) throw new Error(`slices: ${slices}`);
    // Point at 3 o'clock on the ring: inside the first (Enterprise, 52%) slice, not in the hole.
    const arcs = chart(DONUT.title).locator(".mark-arc.role-mark");
    await hoverTip(arcs, "Enterprise", async () => {
      const b = await arcs.boundingBox();
      return { x: b.x + b.width / 2 + b.width / 2 - 20, y: b.y + b.height / 2 };
    });
    await shotAround("donut-hover", chart(DONUT.title));
    await page.mouse.move(5, 5);
  });

  await step("BASC-style T-score profile: bands + points", async () => {
    await ask("Chart the BASC clinical scale T-scores.");
    await drawn(BASC.title);
    const c = chart(BASC.title);
    if ((await c.locator(".mark-rect.role-mark path").count()) !== 3) throw new Error("bands");
    if ((await c.locator(".mark-symbol.role-mark path").count()) !== BASC_SCORES.length) throw new Error("points");
    await hoverTip(c.locator(".mark-symbol.role-mark path").nth(3), "Anxiety");
    await shotAround("basc-profile-hover", c);
    await page.mouse.move(5, 5);
    await c.getByRole("button", { name: "Show table" }).click();
    await c.locator(".chart-table td", { hasText: "Attention Problems" }).waitFor();
    await shotEl("basc-profile-table", c);
    await c.getByRole("button", { name: "Show chart" }).click();
  });

  await step("reload restores all charts in order", async () => {
    await page.waitForTimeout(800); // let the chat save
    await page.goto(chatUrl);
    for (const t of [LINE.title, HIST.title, BOX.title, DONUT.title, BASC.title]) await drawn(t);
    const titles = await page.locator("figure.agent-chart .chart-title").allTextContents();
    const want = [LINE.title, HIST.title, BOX.title, DONUT.title, BASC.title];
    if (JSON.stringify(titles) !== JSON.stringify(want)) throw new Error(`order: ${titles}`);
    await shot("reloaded-chat", page, { fullPage: true });
  });

  await step("dark theme re-renders with the dark palette", async () => {
    const c = chart(LINE.title);
    const before = await c.locator(".mark-line.role-mark path").first().getAttribute("stroke");
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await page.waitForFunction(
      ([t, b]) => {
        const f = [...document.querySelectorAll("figure.agent-chart")].find((x) => x.textContent.includes(t));
        const p = f?.querySelector(".mark-line.role-mark path");
        return p && p.getAttribute("stroke") !== b;
      },
      [LINE.title, before],
    );
    const after = await c.locator(".mark-line.role-mark path").first().getAttribute("stroke");
    if (after.toLowerCase() !== "#338ced") throw new Error(`dark series-1: ${after}`);
    await shotEl("dark-line", c);
    await chart(BASC.title).scrollIntoViewIfNeeded();
    await shotEl("dark-basc", chart(BASC.title));
    await shotEl("dark-histogram", chart(HIST.title));
    await shotEl("dark-donut", chart(DONUT.title));
    await hoverTip(c.locator(".mark-symbol.role-mark path").nth(4), "Churn");
    await shotAround("dark-line-hover", c);
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  });

  await step("old saved chart (previous format) still renders after reload", async () => {
    await page.goto(`${BASE}/agent/old-chart-chat`);
    await drawn("saved before Vega-Lite");
    await page.reload();
    const a = chart("Churn reasons, Q3 survey");
    const b = chart("Accounts by plan and region");
    await a.locator(".mark-rect.role-mark path").first().waitFor();
    if ((await a.locator(".mark-rect.role-mark path").count()) !== 5) throw new Error("old bar count");
    if ((await b.locator(".mark-rect.role-mark path").count()) !== 9) throw new Error("old stacked count");
    const w = await a.locator(".mark-rect.role-mark path").first().evaluate((el) => el.getBBox().width);
    if (w > 24.5) throw new Error(`bar too wide: ${w}`);
    await shotEl("old-bar-chart", a);
    await shotEl("old-stacked-chart", b);
  });

  await ctx.close(); // flush the video

  await step("phone width: no horizontal page scroll", async () => {
    const m = await browser.newContext({ ...devices["iPhone 13"] });
    const p = await m.newPage();
    p.on("pageerror", (e) => errors.push(String(e)));
    await p.goto(chatUrl);
    await p.locator("figure.agent-chart .chart-vega svg").nth(4).waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) throw new Error(`page scrolls sideways by ${overflow}px`);
    for (const t of [LINE.title, BASC.title]) {
      const f = p.locator("figure.agent-chart", { hasText: t });
      await f.scrollIntoViewIfNeeded();
      const box = await f.locator("svg").first().boundingBox();
      if (box.x + box.width > 390) throw new Error(`${t} svg too wide: ${box.x + box.width}`);
    }
    await p.locator("figure.agent-chart", { hasText: LINE.title }).scrollIntoViewIfNeeded();
    await shot("phone-line", p);
    await p.locator("figure.agent-chart", { hasText: BASC.title }).scrollIntoViewIfNeeded();
    await shot("phone-basc", p);
    await m.close();
  });

  await step("charts render under a strict CSP without unsafe-eval", async () => {
    const c2 = await browser.newContext({ viewport: { width: 1100, height: 800 } });
    const p = await c2.newPage();
    const cspErrors = [];
    p.on("console", (m) => /Content Security Policy|unsafe-eval|EvalError/i.test(m.text()) && cspErrors.push(m.text()));
    p.on("pageerror", (e) => /eval|Content Security/i.test(String(e)) && cspErrors.push(String(e)));
    await p.route(/\/agent\/c-[^/?]+$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        headers: { ...res.headers(), "content-security-policy": "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'" },
      });
    });
    await p.goto(chatUrl);
    await p.locator("figure.agent-chart", { hasText: BASC.title }).locator(".mark-symbol.role-mark path").first().waitFor();
    await hoverTip(p.locator("figure.agent-chart", { hasText: LINE.title }).locator(".mark-symbol.role-mark path").nth(2), "Churn", null, p);
    if (cspErrors.length) throw new Error(cspErrors[0]);
    await c2.close();
  });

  await browser.close();
  const real = errors.filter((e) => !/Failed to load resource|favicon/.test(e));
  console.log(real.length ? `Console errors:\n${real.join("\n")}` : "No console errors.");
  if (real.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
