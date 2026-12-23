const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium",
  "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find(p => p && fs.existsSync(p));
const url = pathToFileURL(path.join(__dirname, "..", "index.html")).href;
const key = "lumen-work-plan-v2";

async function test(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  const requests = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:/, async route => {
    const req = route.request();
    requests.push(req.url());
    if (req.url() !== "https://test.invalid/records") return route.abort();
    if (req.method() === "POST") requests.push(req.postDataJSON());
    return route.fulfill({ status: 200, body: "{}", headers: {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    } });
  });
  await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
  const click = selector => page.locator(selector).first().click();
  const field = name => page.locator(`#entryForm [name=${name}]`);
  const store = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  const checkWidth = async () => assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth), "no horizontal page overflow");
  const download = async selector => {
    const pending = page.waitForEvent("download");
    await click(selector);
    return fs.readFileSync(await (await pending).path(), "utf8");
  };

  await page.goto(url);
  assert.equal(page.frames().length, 1);
  assert.equal(await page.locator(".task-block").count(), 0);
  await page.evaluate(k => {
    localStorage.setItem("unrelated-app", "untouched");
    localStorage.setItem(`${k}:other`, "separate account");
    localStorage.setItem(k, JSON.stringify({
      version: 3, tasks: [], projects: [], logs: { "2028-03-01": "个人小记" }, sync: true,
      syncSettings: { endpoint: "https://example.invalid", token: "legacy-token" },
    }));
  }, key);
  await page.reload();
  assert.equal(await page.inputValue("#workNote"), "个人小记");
  assert.equal(await page.getAttribute("#syncToggle", "aria-pressed"), "false");
  await click('[data-view="projects"]');
  await click("[data-new-project]");
  await page.fill("#projectForm [name=name]", "独立计划");
  await page.check("#projectForm [name=sync]");
  await click("#projectSubmitLabel");
  await click("[data-add-task]");
  await page.fill("#taskForm [name=title]", "交付确认");
  await page.fill("#taskForm [name=note]", "内部备注");
  await click("#submitTaskLabel");
  await click('[data-view="today"]');
  await click('[data-task-action="edit"]');
  await click("#addEntry");
  await field("minutes").fill("43");
  await field("progress").fill("40");
  await field("content").fill("整理差异");
  await field("output").fill("对照表");
  await field("blocker").fill("等待验收");
  await field("next").fill("确认交付");
  await field("share").check();
  await click("#saveEntry");
  await click("#previewSync");
  assert.deepEqual(await page.locator("[name=target] option").allTextContents(), ["工记联动文件", "自定义接口"]);
  assert.equal(await page.locator("#sendSelected").isDisabled(), true);
  await click("#selectAll");
  const first = JSON.parse(await download("#sendSelected"));
  assert.equal(first.type, "work-link");
  assert.equal(first.version, 1);
  assert.equal(first.accounts.gongji, null);
  assert.equal(first.workLogs.length, 1);
  assert.equal(first.workLogs[0].durationSeconds, 2580);
  assert.equal(first.workLogs[0].execution.next, "确认交付");
  assert.doesNotMatch(JSON.stringify(first), /内部备注|个人小记|legacy-token/);
  await click("#cancelSyncModal");
  await click('[data-task-action="edit"]');
  await click("[data-entry]");
  await field("progress").fill("100");
  await field("content").fill("已交付");
  await click("#saveEntry");
  await click("#syncToggle");
  await click("#previewSync");
  assert.equal(await page.locator("#syncPreview input").count(), 2);
  await page.locator("#syncPreview input").first().check();
  const second = JSON.parse(await download("#sendSelected"));
  assert.equal(second.linkId, first.linkId);
  assert.equal(second.workLogs.length, 1);
  assert.equal(second.workLogs[0].id, first.workLogs[0].id);
  assert.ok(second.workLogs[0].updatedAt > first.workLogs[0].updatedAt);
  assert.equal(second.workLogs[0].status, "completed");
  assert.deepEqual(requests, []);
  await page.selectOption("[name=target]", "api");
  await page.fill("[name=endpoint]", "https://test.invalid/records");
  await page.locator("#syncPreview input").first().check();
  await click("#sendSelected");
  await page.getByText("接口已接收 1 条记录").waitFor();
  assert.deepEqual(requests.at(-1).payload.workLogs, second.workLogs);
  await click("#cancelSyncModal");
  console.log("PASS standalone operation, file export, stable identities, selection, mocked API");

  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  await click('[data-task-action="edit"]');
  await click("#addEntry");
  await field("date").fill("2028-02-29");
  await field("content").fill("月底整理");
  await field("progress").fill("25");
  await field("minutes").fill("20");
  await checkWidth();
  await click("#saveEntry");
  assert.equal((await store()).tasks[0].progress, 100);
  await click('[data-view="logs"]');
  await click('[data-month-nav="-1"]');
  await checkWidth();
  assert.match(await page.textContent(".report-summary"), /20 分钟/);
  const report = await download("[data-secondary-action=export-report]");
  assert.match(report, /月底整理/);
  assert.doesNotMatch(report, /100%|已交付/);
  await click("#previewSync");
  assert.equal(await page.locator("#syncPreview input").count(), 0);
  await checkWidth();
  await click("#cancelSyncModal");
  await click("[data-log-date]");
  assert.equal(await page.getAttribute("#syncToggle", "aria-pressed"), "false");
  await click('[data-view="today"]');
  await click(".top-avatar");
  const backup = await download('[data-utility-action="export-backup"]');
  assert.doesNotMatch(backup, /legacy-token|example.invalid|test.invalid/);
  await page.fill("#workNote", "本地修改");
  page.once("dialog", dialog => dialog.accept());
  await page.setInputFiles("#backupInput", { name: "plan.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await page.waitForFunction(() => document.querySelector("#workNote").value === "个人小记");
  await page.reload();
  assert.equal((await store()).entries.length, 2);
  assert.deepEqual(await page.evaluate(k => [localStorage.getItem("unrelated-app"), localStorage.getItem(`${k}:other`)], key),
    ["untouched", "separate account"]);
  assert.deepEqual(errors, []);
  console.log("PASS mobile, cross-month history, v3 upgrade, backup and restore, unrelated storage preserved");
}

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try { await test(browser); } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
