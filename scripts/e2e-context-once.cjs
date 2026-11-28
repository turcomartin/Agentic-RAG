// Files in context are sent once per session and shown only on the message that added them.
// Run against a dev server (see scripts/e2e-evidence.cjs). The agent stream is stubbed.
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");
const OUT = process.env.OUT ?? path.join(process.cwd(), "e2e-shots-3");
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5173";
const bodies = [];
const errors = [];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("**/api/agent", async (route) => {
    const b = JSON.parse(route.request().postData());
    bodies.push(b);
    const sid = b.sessionId ?? `sesn_${bodies.length}`;
    const ev = [{ type: "session", id: sid }, { type: "text", id: `m${bodies.length}`, text: `Answer ${bodies.length}.` }, { type: "done" }];
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });
  let ok = true;
  const step = async (label, fn) => {
    try { await fn(); console.log("PASS", label); } catch (e) { ok = false; console.log("FAIL", label, e.message.split("\n")[0]); }
  };
  const Q3 = "Research%2FQ3%20Market%20Study%2Fq3-market-report.md";
  const send = async (text) => {
    const expected = `Answer ${bodies.length + 1}.`; // read before the request is sent
    await page.locator("#composer").fill(text);
    await page.keyboard.press("Enter");
    await page.locator(".prose", { hasText: expected }).waitFor();
  };

  await step("first message sends the file and shows its chip", async () => {
    await page.goto(`${BASE}/agent/new?context=${Q3}`);
    await page.waitForLoadState("networkidle");
    await send("Summarize the report.");
    if (JSON.stringify(bodies[0].context) !== JSON.stringify(["Research/Q3 Market Study/q3-market-report.md"])) throw new Error(JSON.stringify(bodies[0].context));
    await page.waitForURL(/\/agent\/c-/);
  });

  await step("composer shows the file as locked (no remove button)", async () => {
    await page.locator(".composer-context .chip-locked", { hasText: "q3-market-report.md" }).waitFor();
    if (await page.getByRole("button", { name: "Remove q3-market-report.md" }).count()) throw new Error("remove button still shown");
  });

  await step("clicking the file in the tree does not remove it", async () => {
    // force: the row is aria-disabled, so Playwright would wait for it to become enabled.
    await page.locator(".navigator .tree-file", { hasText: "q3-market-report.md" }).click({ force: true });
    await page.locator(".composer-context .chip-locked", { hasText: "q3-market-report.md" }).waitFor();
  });

  await step("second message does not resend the file or repeat the chip", async () => {
    await send("And the main risk?");
    if (bodies[1].context.length !== 0) throw new Error(`resent: ${bodies[1].context}`);
    const chips = await page.locator(".msg-user-files .chip").count();
    if (chips !== 1) throw new Error(`expected 1 chip in the transcript, got ${chips}`);
  });

  await step("a newly added file is sent once, can be removed before sending", async () => {
    if (!(await page.locator(".navigator .tree-file", { hasText: "interview-01.md" }).isVisible())) {
      await page.locator(".navigator .tree-folder", { hasText: "Interviews" }).click();
    }
    await page.locator(".navigator .tree-file", { hasText: "interview-01.md" }).click();
    await page.getByRole("button", { name: "Remove interview-01.md" }).waitFor();
    await page.screenshot({ path: path.join(OUT, "01-locked-and-new-file.png") });
    await send("What does interview 1 add?");
    if (JSON.stringify(bodies[2].context) !== JSON.stringify(["Research/Q3 Market Study/Interviews/interview-01.md"])) throw new Error(JSON.stringify(bodies[2].context));
    await page.locator(".composer-context .chip-locked", { hasText: "interview-01.md" }).waitFor();
    await page.screenshot({ path: path.join(OUT, "02-transcript-chips-once.png") });
  });

  await step("after a reload, sent files stay locked and are not resent", async () => {
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.locator(".composer-context .chip-locked", { hasText: "interview-01.md" }).waitFor();
    await send("Anything else?");
    if (bodies[3].context.length !== 0) throw new Error(`resent: ${bodies[3].context}`);
  });

  await step("switching model starts a new session that gets all files again", async () => {
    await page.getByRole("button", { name: /Model:/ }).click();
    await page.getByRole("menuitemradio", { name: /Opus 5.5/ }).click();
    await send("Re-check with Opus.");
    const b = bodies[4];
    if (b.sessionId) throw new Error("expected a new session");
    if (b.context.length !== 2) throw new Error(`expected both files, got ${b.context}`);
  });

  await browser.close();
  console.log("page errors:", errors.length ? errors : "none");
  process.exitCode = ok ? 0 : 1;
})();
