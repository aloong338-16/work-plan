const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const executablePath = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((file) => file && existsSync(file));
const url = pathToFileURL(join(__dirname, "..", "index.html")).href;
const checkWidth = async (page) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `page overflow at ${page.viewportSize().width}px`);
};

async function exercise(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 820 } });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(4000);
  await page.route(/^https?:/, (route) => route.abort());
  await page.clock.setFixedTime(new Date(2028, 1, 29, 10, 30));
  await page.goto(url);
  const el = (selector) => page.locator(selector);
  const click = (selector) => el(selector).first().click();
  const project = (name) => el(`#projectForm [name="${name}"]`);
  const task = (name) => el(`#taskForm [name="${name}"]`);
  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem("lumen-work-plan-v2")));
  const screenshot = async (view) => {
    if (process.env.PLAN_SHOTS) {
      await page.screenshot({ path: join(process.env.PLAN_SHOTS, `${view}-${width}.png`), fullPage: true });
    }
  };
  const add = async (title, day, start, value) => {
    await click("[data-add-task]");
    assert.ok(await task("project").inputValue());
    await task("title").fill(title);
    await task("date").fill(day);
    await task("start").fill(start);
    await task("duration").selectOption({ label: "1 小时 30 分钟" });
    await task("progress").fill(String(value));
    await click("#submitTaskLabel");
    assert.equal(await el("#modalBackdrop").isVisible(), false);
    assert.equal((await store()).tasks.at(-1).progress, value, `${title}: saved progress`);
  };
  try {
    await click('[data-view="projects"]');
    assert.equal(await el(".project-board h1").textContent(), "管理项目");
    assert.equal(await el(".g-row").count(), 0);
    await click("[data-new-project]");
    await project("name").fill("产品体验优化与交付");
    await project("startDate").fill("2028-02-27");
    await project("dueDate").fill("2028-02-23");
    await click("#projectSubmitLabel");
    assert.ok(await el("#projectDialog").isVisible());
    await project("dueDate").fill("2028-03-01");
    await click("#projectSubmitLabel");
    await add("整理调研笔记", "2028-02-28", "09:00", 100);
    await add("设计评审与反馈", "2028-02-29", "10:15", 40);
    await add("发布准备", "2028-03-02", "14:00", 10);
    assert.equal(new Set((await store()).tasks.map(({ id }) => id)).size, 3, "unique IDs with a fixed clock");
    assert.equal((await store()).tasks[1].end, "11:45");
    assert.equal(await el(".g-task").count(), 3);
    assert.equal(await el(".g-task .plan-warning").count(), 1);
    assert.match(await el(".g-group .board-copy").textContent(), /50%/);
    const span = await el(".project-bar").boundingBox();
    const tick = await el(".g-ticks button").first().boundingBox();
    assert.ok(Math.abs(span.width - 3 * tick.width) < 1, "project clipped to visible days");
    for (const index of [2, 0]) {
      await el("[data-locate]").nth(index).click();
      const rowLabel = await el(".g-task-label").nth(index).boundingBox();
      const visibleBar = await el(".task-bar").nth(index).boundingBox();
      const viewport = await el(".g-scroll").boundingBox();
      assert.ok(visibleBar.x >= rowLabel.x + rowLabel.width - 1, "located bar clears pinned column");
      assert.ok(visibleBar.x + visibleBar.width <= viewport.x + viewport.width + 1, "located bar fits viewport");
      assert.equal(await el("#modalBackdrop").isVisible(), false);
    }
    await checkWidth(page);
    await screenshot("gantt");
    await click("[data-unfinished]");
    assert.equal(await el(".g-task").count(), 2);
    assert.match(await el(".g-group .board-copy").textContent(), /50%/);
    await click("[data-unfinished]");
    await click('[data-zoom="2028-02-29"]');
    assert.equal(await el(".g-ticks span").count(), 24);
    const bar = await el(".task-bar").boundingBox();
    const hour = await el(".g-ticks span").first().boundingBox();
    assert.ok(Math.abs(bar.x - hour.x - 10.25 * hour.width) < 1);
    assert.ok(Math.abs(bar.width - 1.5 * hour.width) < 1);
    await click(".task-bar");
    assert.equal(await task("title").inputValue(), "设计评审与反馈");
    await task("progress").fill("64");
    await click("#submitTaskLabel");
    await click('[data-scale="month"]');
    assert.equal(await el(".g-ticks button").count(), 29);
    await click('[data-step="1"]');
    assert.equal(await el(".g-ticks button").count(), 31);
    assert.equal(await el(".g-task").count(), 1);
    await click('[data-mode="tree"]');
    assert.equal(await el(".board-task").count(), 3);
    await click("[data-limit]");
    assert.equal(await el(".board-task").count(), 1);
    await click("[data-limit]");
    await click("[data-fold]");
    assert.equal(await el(".board-task").count(), 0);
    await click("[data-fold]");
    await checkWidth(page);
    await screenshot("tree");
    await el(".board-task").nth(1).click();
    assert.equal(await task("progress").inputValue(), "64");
    await task("private").check({ force: true });
    await click("#submitTaskLabel");
    assert.match(await el(".board-task").nth(1).textContent(), /仅自己可见/);
    await click(".board-project");
    assert.equal(await el(".project-board h1").textContent(), "产品体验优化与交付");
    await click('[data-mode="list"]');
    await click("#openCreate");
    assert.ok(await task("project").inputValue());
    await click("#cancelModal");
    await click("[data-edit-project]");
    await project("name").fill("交付 & 验收");
    await click("#projectSubmitLabel");
    await page.reload();
    await click("#projectPulseBody button");
    assert.equal(await el(".project-board h1").textContent(), "交付 & 验收");
    assert.match(await el(".g-task").nth(1).textContent(), /64%/);
    await click("[data-edit-project]");
    page.once("dialog", (dialog) => dialog.accept());
    await click("[data-delete-project]");
    assert.equal((await store()).projects.length, 0);
    assert.equal(await el(".g-task").count(), 3);
    await click("[data-inbox]");
    assert.equal(await el(".secondary-task").count(), 3);
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px: empty workspace, project dates, Gantt geometry, filters, tree, editing, storage, inbox`);
  } catch (error) {
    console.error("Browser errors:", errors);
    throw error;
  } finally {
    await page.close();
  }
}

async function run() {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [1440, 390]) await exercise(browser, width);
  } finally {
    await browser.close();
  }
}
run().catch((err) => { console.error(err); process.exitCode = 1; });
