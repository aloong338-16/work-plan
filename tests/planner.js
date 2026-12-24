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
const testPassword = "test-password-1";
const accountStore = page => page.evaluate(() => JSON.parse(localStorage.getItem(
  `lumen-work-plan-v2:${JSON.parse(sessionStorage.getItem("lumen-work-plan-session-v1"))[0]}`)));
const selectUtility = async (page, action) => {
  await page.locator(".top-avatar").click();
  await page.locator(`[data-utility-action="${action}"]`).click();
};
const readRecoveryDownload = async (pending, username) => {
  const download = await pending;
  assert.equal(download.suggestedFilename(), `work-plan-recovery-${username}.txt`);
  const contents = fs.readFileSync(await download.path(), "utf8");
  assert.ok(contents.includes(`用户名：${username}\n`));
  const match = contents.match(/^恢复密钥：((?:[A-F0-9]{4}-){7}[A-F0-9]{4})$/m);
  assert.ok(match, "download includes a formatted recovery key");
  return match[1];
};
const assertRecoveryNotExposed = async (page, secret) => {
  assert.ok(await page.evaluate(secret => {
    const values = [
      document.documentElement.outerHTML, ...Array.from(document.querySelectorAll("input"), input => input.value),
      ...Object.values(localStorage), ...Object.values(sessionStorage),
    ];
    const plain = secret.replaceAll("-", "").toLowerCase();
    return values.every(value => {
      const content = value.toLowerCase();
      return !content.includes(secret.toLowerCase()) && !content.includes(plain);
    });
  }, secret), "recovery key stays out of the document and browser storage");
};
const register = async (page, username, displayName) => {
  if (await page.locator("#authGate").isVisible()) {
    await page.fill("#authUsername", username);
    await page.fill("#authDisplayName", displayName || username);
    await page.fill("#authPassword", testPassword);
    await page.fill("#authConfirm", testPassword);
    await page.click("#authForm button[type=submit]");
  }
  await page.locator("#appShell").waitFor({ state: "visible" });
};

async function test(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  const requests = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:/, route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
  const click = selector => page.locator(selector).first().click();
  const field = name => page.locator(`#entryForm [name=${name}]`);
  const store = () => accountStore(page);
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
  await register(page, "planner-main", "主计划");
  assert.equal(await page.inputValue("#workNote"), "个人小记");
  assert.equal(await page.textContent("#syncToggle"), "同步这条小记");
  await click('[data-view="projects"]');
  await click("[data-new-project]");
  await page.fill("#projectForm [name=name]", "独立计划");
  await page.check("#projectForm [name=sync]");
  for (const [index, value] of [22, 93, 181].entries()) {
    await page.locator(`[data-rgb="${index}"]`).fill(String(value));
  }
  assert.equal(await page.textContent("#colorPreview"), "#165DB5");
  await click("#saveProjectColor");
  if (process.env.PLAN_SHOTS) {
    await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, "project-colors.png") });
  }
  await click("#projectSubmitLabel");
  assert.equal((await store()).projects[0].color, "#165db5");
  assert.equal(await page.locator(".project-tone").first().evaluate(el => el.style.getPropertyValue("--project-color")), "#165db5");
  await click("[data-add-task]");
  await page.fill("#taskForm [name=title]", "交付确认");
  await page.fill("#taskForm [name=note]", "内部备注");
  await page.fill("#taskForm [name=duration]", "180");
  assert.equal(await page.inputValue("#taskForm [name=end]"), "12:00");
  await page.fill("#taskForm [name=end]", "12:17");
  assert.equal(await page.inputValue("#taskForm [name=duration]"), "197");
  await click("#submitTaskLabel");
  assert.equal((await store()).tasks[0].durationMinutes, 197);
  await click("#previewSync");
  assert.match(await page.textContent("#linkCounts"), /允许同步的任务：1 项 · 已授权的执行记录：0 条/);
  await click("#closeSyncModal");
  await click('[data-view="today"]');
  await click(".task-surface");
  assert.equal(await page.textContent("#entryName"), "交付确认");
  assert.equal(await page.locator("#entryDialog").isVisible(), true);
  await click("#entryDialog [data-dismiss]");
  await click('[data-task-action="edit"]');
  assert.equal(await page.locator("#modalTitle").textContent(), "编辑任务");
  await click("#addEntry");
  await field("minutes").fill("43");
  await field("progress").fill("40");
  await field("content").fill("整理差异");
  await field("output").fill("对照表");
  await field("blocker").fill("等待验收");
  await field("next").fill("确认交付");
  assert.ok(await field("share").isChecked(), "a new record inherits the task's permission");
  await click("#saveEntry");
  assert.equal(await page.locator("#entryDialog").isVisible(), false);
  assert.match(await page.textContent("#taskHistory"), /整理差异/);
  await click("#cancelModal");
  await click("#previewSync");
  assert.match(await page.textContent("#linkCounts"), /已授权的执行记录：1 条/);
  assert.equal(await page.locator("#checkLinkFile").isDisabled(), true);
  const first = (await store()).entries[0];
  await click("#closeSyncModal");
  const recordButton = page.locator('[data-task-action="record"]');
  assert.equal(await recordButton.textContent(), "编辑记录");
  await recordButton.click();
  assert.equal(await page.textContent("#entryMode"), "编辑执行记录");
  assert.equal(await page.textContent("#saveEntryLabel"), "保存修改");
  assert.equal(await field("content").inputValue(), "整理差异");
  await field("progress").fill("100");
  await field("content").fill("已交付");
  await click("#saveEntry");
  assert.equal(await page.locator("#entryDialog").isVisible(), false);
  await click("#syncToggle");
  assert.match(await page.textContent("#linkCounts"), /已授权的执行记录：1 条 · 已发布的小记：0 条/);
  const second = (await store()).entries[0];
  assert.equal(second.id, first.id);
  assert.ok(second.updatedAt > first.updatedAt);
  assert.equal(second.progress, 100);
  assert.deepEqual(requests, []);
  await click("#closeSyncModal");
  console.log("PASS custom project color, arbitrary duration, execution counts and stable history");

  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  await click('[data-task-action="edit"]');
  await click("#addEntry");
  await field("date").fill("2028-02-29");
  await field("content").fill("月底整理");
  await field("progress").fill("25");
  await field("minutes").fill("20");
  assert.ok(await field("share").isChecked(), "a different day has its own default");
  await field("share").uncheck();
  await checkWidth();
  await click("#saveEntry");
  await click("#cancelModal");
  assert.equal((await store()).tasks[0].progress, 100);
  await click('[data-view="logs"]');
  await click('[data-month-nav="-1"]');
  await checkWidth();
  assert.match(await page.textContent(".report-summary"), /20 分钟/);
  const report = await download("[data-secondary-action=export-report]");
  assert.match(report, /月底整理/);
  assert.doesNotMatch(report, /100%|已交付/);
  const previousDay = (await store()).entries.find(row => row.date === "2028-02-29");
  await click(`[data-entry="${previousDay.id}"]`);
  assert.equal(await field("date").inputValue(), "2028-02-29");
  assert.equal(await field("content").inputValue(), "月底整理");
  assert.equal(await field("share").isChecked(), false, "a saved opt-out stays off");
  await field("content").fill("月底整理已修订");
  await click("#saveEntry");
  const updatedDay = (await store()).entries.find(row => row.id === previousDay.id);
  assert.equal((await store()).entries.length, 2);
  assert.equal(updatedDay.content, "月底整理已修订");
  assert.equal(updatedDay.share, false);
  await click("#previewSync");
  await checkWidth();
  await click("#closeSyncModal");
  await click("[data-log-date]");
  assert.ok(await page.isDisabled("#syncToggle"));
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
  await click('[data-view="projects"]');
  await click("[data-edit-project]");
  assert.equal(await page.locator('#savedColors [data-color="#165db5"]').getAttribute("aria-pressed"), "true");
  await click("#removeProjectColor");
  assert.equal(await page.locator("#savedPalette").isVisible(), false);
  assert.equal(await page.textContent("#colorPreview"), "#165DB5");
  await click('[data-close-project]');
  await page.close();
  assert.deepEqual(errors, []);
  console.log("PASS mobile, cross-month history, v3 upgrade, backup and restore, unrelated storage preserved");
}

async function testProfile(browser) {
  const source = await browser.newPage();
  const destination = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const errors = [];
  for (const page of [source, destination]) page.on("pageerror", error => errors.push(error.message));
  const store = page => accountStore(page);
  const importFile = (backup) => destination.setInputFiles("#backupInput", {
    name: "plan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });
  const answerRestore = async (answer, backup) => {
    const waiting = destination.waitForEvent("dialog");
    const upload = importFile(backup);
    const dialog = await waiting;
    const message = dialog.message();
    await dialog[answer]();
    await upload;
    return message;
  };
  const waitForIdentity = id => destination.waitForFunction(
    id => JSON.parse(localStorage.getItem(`lumen-work-plan-v2:${id}`)).profile.id === id, id);
  const day = "2028-03-01";
  const legacy = {
    version: 5, day, projects: [], logs: { [day]: "原有工作小记" },
    tasks: [{ id: "old-task", title: "原有计划", date: day, start: "09:00", end: "10:00", durationMinutes: 60 }],
  };
  try {
    for (const page of [source, destination]) {
      await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
      await page.goto(url);
    }
    await register(destination, "profile-destination", "资料目标");
    await source.evaluate(({ k, legacy }) => localStorage.setItem(k, JSON.stringify(legacy)), { k: key, legacy });
    await source.reload();
    await register(source, "profile-source", "资料来源");
    const migrated = await store(source);
    const id = migrated.profile.id;
    assert.match(id, /^user-[0-9a-f]{32}$/);
    assert.equal(migrated.tasks[0].id, "old-task");
    assert.deepEqual(migrated.logs, legacy.logs);
    await source.reload();
    assert.equal((await store(source)).profile.id, id);

    await selectUtility(source, "profile");
    const displayName = source.locator('#profileForm [name="displayName"]');
    await displayName.fill("  林同学  ");
    await source.locator("#profileForm [type=submit]").click();
    assert.equal(await source.locator("#sidebarProfileName").textContent(), "林同学");
    assert.equal(await source.locator(".top-avatar").textContent(), "林");
    assert.deepEqual((await store(source)).profile, { id, displayName: "林同学" });
    const pending = source.waitForEvent("download");
    await selectUtility(source, "export-backup");
    const backup = JSON.parse(fs.readFileSync(await (await pending).path(), "utf8"));
    assert.deepEqual(backup.profile, { id, displayName: "林同学" });

    const original = (await store(destination)).profile.id;
    assert.notEqual(original, id);
    assert.match(await answerRestore("dismiss", backup), /个人标识不会替换当前账号/);
    assert.equal((await store(destination)).profile.id, original);
    await destination.fill("#workNote", "目标工作区原有小记");
    const beforeFailedRestore = await store(destination);
    await destination.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("lumen-work-plan-v2:")) {
          Storage.prototype.setItem = write;
          throw new DOMException("Storage is full", "QuotaExceededError");
        }
        return write.call(this, key, value);
      };
    });
    await answerRestore("accept", backup);
    await destination.locator("#toast").getByText(/数据保存失败/).waitFor();
    assert.deepEqual(await store(destination), beforeFailedRestore);
    assert.match(await answerRestore("accept", backup), /覆盖当前计划数据/);
    await waitForIdentity(original);
    assert.equal((await store(destination)).tasks[0].id, "old-task");
    assert.equal(await destination.inputValue("#workNote"), "原有工作小记");
    await destination.reload();
    await selectUtility(destination, "profile");
    assert.equal(await destination.locator("#profileId").inputValue(), original);
    assert.equal(await destination.locator('#profileForm [name="displayName"]').inputValue(), "资料目标");
    assert.equal(await destination.locator("#profileId").getAttribute("readonly"), "");
    assert.ok(await destination.locator("#profileDialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.PLAN_SHOTS) {
      await destination.screenshot({ path: path.join(process.env.PLAN_SHOTS, "profile-320.png") });
    }
    await destination.locator("#cancelProfile").click();
    const checkpointDownload = destination.waitForEvent("download");
    await selectUtility(destination, "export-checkpoint");
    const checkpoint = JSON.parse(fs.readFileSync(await (await checkpointDownload).path(), "utf8"));
    assert.equal(checkpoint.logs[day], "目标工作区原有小记");
    assert.equal(checkpoint.profile.id, original);
    assert.equal(checkpoint.restorePoint, undefined, "checkpoints do not recursively include older backups");
    destination.once("dialog", dialog => dialog.accept());
    await selectUtility(destination, "restore-checkpoint");
    assert.equal(await destination.inputValue("#workNote"), "目标工作区原有小记");
    assert.equal((await store(destination)).tasks.length, 0);
    assert.match(await answerRestore("accept", { ...legacy, logs: { [day]: "从旧备份恢复" } }), /当前账号的个人标识会保留/);
    await destination.waitForFunction(() => document.querySelector("#workNote").value === "从旧备份恢复");
    assert.deepEqual((await store(destination)).profile, { id: original, displayName: "资料目标" });
    for (const invalid of [{ ...backup, profile: { id: "bad" } }, { type: "work-link", version: 1 }]) {
      await importFile(invalid);
      await destination.locator("#toast").getByText("备份文件格式不正确").waitFor();
      assert.equal((await store(destination)).profile.id, original);
    }
    assert.deepEqual(errors, []);
    console.log("PASS account-preserving restore in isolated profiles, persistent pre-restore backup and legacy imports");
  } finally {
    await source.close();
    await destination.close();
  }
}

async function testAccountIsolation(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const login = async (username, password) => {
    await page.fill("#authUsername", username);
    await page.fill("#authPassword", password);
    await page.click("#authForm button[type=submit]");
  };
  const lock = async () => {
    await page.click(".top-avatar");
    await page.click('[data-utility-action="lock"]');
    await page.locator("#authGate").waitFor();
  };
  try {
    await page.goto(url);
    assert.equal(await page.locator("#appShell").isVisible(), false);
    assert.equal(await page.evaluate(() => localStorage.getItem("lumen-work-plan-accounts-v1")), null);
    const recoveryDownload = page.waitForEvent("download");
    await register(page, "account-one", "成员甲");
    const registrationKey = await readRecoveryDownload(recoveryDownload, "account-one");
    await assertRecoveryNotExposed(page, registrationKey);
    const first = (await accountStore(page)).profile.id;
    await page.fill("#workNote", "账号甲的工作记录");
    await page.click("#openCreate");
    await page.fill('#taskForm [name=title]', "账号甲的任务");
    await page.click("#submitTaskLabel");

    const otherTab = await context.newPage();
    await otherTab.goto(url);
    assert.equal(await otherTab.locator("#appShell").isVisible(), false);
    await otherTab.fill("#authUsername", "account-one");
    await otherTab.fill("#authPassword", testPassword);
    await otherTab.click("#authForm button[type=submit]");
    await otherTab.locator("#appShell").waitFor();
    await lock();
    await otherTab.locator("#authGate").waitFor();
    await otherTab.close();
    assert.equal(await page.getByText("账号甲的任务", { exact: true }).count(), 0);
    await page.keyboard.press("n");
    assert.equal(await page.locator("#modalBackdrop").isVisible(), false);
    await login("account-one", "wrong-password");
    await page.getByText("用户名或密码不正确").waitFor();
    assert.equal(await page.locator("#appShell").isVisible(), false);

    await page.click("#authRegisterTab");
    await register(page, "account-two", "成员乙");
    const second = (await accountStore(page)).profile.id;
    assert.notEqual(second, first);
    assert.equal(await page.inputValue("#workNote"), "");
    assert.equal(await page.locator(".task-block").count(), 0);
    await page.fill("#workNote", "账号乙的工作记录");
    await lock();
    await login("account-one", testPassword);
    await page.locator("#appShell").waitFor();
    assert.equal((await accountStore(page)).profile.id, first);
    assert.equal(await page.inputValue("#workNote"), "账号甲的工作记录");
    assert.equal(await page.locator(".task-title").textContent(), "账号甲的任务");
    assert.deepEqual(errors, []);
    console.log("PASS login gate, incorrect password, cross-tab lock and independent accounts on a shared browser");
  } finally {
    await context.close();
  }
}

async function testConcurrentEdits(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 760 } });
  const primary = await context.newPage();
  const editor = await context.newPage();
  const errors = [];
  const click = selector => editor.locator(selector).click();
  const taskField = name => editor.locator(`#taskForm [name="${name}"]`);
  const entryField = name => editor.locator(`#entryForm [name="${name}"]`);
  const addTask = async (page, title) => {
    await page.click("#openCreate");
    await page.fill('#taskForm [name="title"]', title);
    await page.click("#submitTaskLabel");
  };
  const loadLatest = async () => {
    await editor.locator("#planConflict").waitFor();
    assert.ok(await editor.locator("#planConflict").evaluate(el => el.scrollWidth <= el.clientWidth));
    await click("#reloadPlan");
  };
  try {
    for (const page of [primary, editor]) {
      page.on("pageerror", error => errors.push(error.message));
      await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
    }
    await primary.goto(url);
    await register(primary, "concurrent-plans");
    await addTask(primary, "跨页编辑测试");
    await editor.goto(url);
    await editor.fill("#authUsername", "concurrent-plans");
    await editor.fill("#authPassword", testPassword);
    await editor.click("#authSubmitLabel");
    await editor.locator("#appShell").waitFor();

    await click('[data-task-action="edit"]');
    await taskField("note").fill("保留我的任务备注");
    await primary.click('[data-task-action="edit"]');
    await primary.fill('#taskForm [name="title"]', "另一个页面改名");
    await primary.click("#submitTaskLabel");
    await click("#submitTaskLabel");
    await loadLatest();
    assert.equal(await taskField("title").inputValue(), "另一个页面改名");
    assert.equal(await taskField("note").inputValue(), "保留我的任务备注");
    assert.equal((await accountStore(editor)).tasks[0].note, "");
    await click("#submitTaskLabel");
    assert.equal((await accountStore(editor)).tasks[0].note, "保留我的任务备注");

    await primary.reload();
    await click('[data-task-action="record"]');
    await entryField("content").fill("保留尚未保存的执行内容");
    await primary.click('[data-task-action="record"]');
    await primary.fill('#entryForm [name="output"]', "另一个页面已填成果");
    await primary.click("#saveEntry");
    await click("#saveEntry");
    await loadLatest();
    assert.equal(await entryField("content").inputValue(), "保留尚未保存的执行内容");
    assert.equal(await entryField("output").inputValue(), "另一个页面已填成果");
    await click("#saveEntry");
    const [entry] = (await accountStore(editor)).entries;
    assert.equal(entry.content, "保留尚未保存的执行内容");
    assert.equal(entry.output, "另一个页面已填成果");
    assert.equal(await editor.locator("#entryDialog").isVisible(), false);

    await primary.reload();
    await primary.fill("#workNote", "另一个页面的小记");
    await editor.fill("#workNote", "尚未保存的小记草稿");
    await loadLatest();
    await editor.locator('[data-view="logs"]').click();
    await editor.locator('[data-view="today"]').click();
    assert.equal(await editor.inputValue("#workNote"), "尚未保存的小记草稿");
    assert.equal((await accountStore(editor)).logs["2028-03-01"], "另一个页面的小记");
    await click("#saveNoteDraft");
    assert.equal((await accountStore(editor)).logs["2028-03-01"], "尚未保存的小记草稿");
    assert.deepEqual(errors, []);
    console.log("PASS cross-tab conflicts preserve task fields, execution drafts and work notes without implicit writes");
  } finally {
    await context.close();
  }
}

async function testAccountSecurity(browser) {
  const { pbkdf2Sync } = require("node:crypto");
  const context = await browser.newContext({ viewport: { width: 320, height: 650 } });
  const page = await context.newPage();
  const other = await context.newPage();
  const errors = [];
  const downloads = [];
  for (const tab of [page, other]) tab.on("pageerror", error => errors.push(error.message));
  for (const tab of [page, other]) tab.on("download", download => downloads.push(download.suggestedFilename()));
  const username = "previous-version";
  const legacyPassword = "secret1";
  const newPassword = "replacement-one";
  const resetPassword = "replacement-two";
  const id = `user-${"a".repeat(32)}`;
  const salt = "b".repeat(32);
  const passwordHash = pbkdf2Sync(legacyPassword, Buffer.from(salt, "hex"), 600000, 32, "sha256").toString("hex");
  const login = async (tab, password) => {
    await tab.fill("#authUsername", username);
    await tab.fill("#authPassword", password);
    await tab.click("#authForm button[type=submit]");
  };
  const changePassword = async (current, next, confirm = next) => {
    await page.fill('#securityForm [name="currentPassword"]', current);
    await page.fill('#securityForm [name="newPassword"]', next);
    await page.fill('#securityForm [name="confirmPassword"]', confirm);
    await page.click("#saveSecurity");
  };
  const waitForStatus = (tab, selector, text) =>
    tab.waitForFunction(({ selector, text }) => document.querySelector(selector).textContent.includes(text), { selector, text });
  const setupRecovery = async (password) => {
    await page.fill('#securityForm [name="currentPassword"]', password);
    const pending = page.waitForEvent("download");
    await page.click("#saveSecurity");
    const key = await readRecoveryDownload(pending, username);
    await waitForStatus(page, "#securityFeedback", "恢复密钥已更新");
    await assertRecoveryNotExposed(page, key);
    return key;
  };
  const recover = async (key, password) => {
    if (await other.locator("#authRecoveryField").isHidden()) await other.click("#authRecoveryButton");
    await other.fill("#authUsername", username);
    await other.fill("#authRecoveryKey", key);
    await other.fill("#authPassword", password);
    await other.fill("#authConfirm", password);
    await other.click("#authForm button[type=submit]");
  };
  try {
    await page.goto(url);
    await page.evaluate(({ id, username, salt, passwordHash }) => {
      localStorage.setItem("lumen-work-plan-accounts-v1", JSON.stringify({
        version: 1, accounts: [{ id, username, salt, passwordHash }],
      }));
      localStorage.setItem(`lumen-work-plan-v2:${id}`, JSON.stringify({
        version: 6, tasks: [], projects: [], profile: { id, displayName: "旧账号" },
      }));
    }, { id, username, salt, passwordHash });
    await page.reload();
    await other.goto(url);
    await recover("0123456789abcdef0123456789abcdef", resetPassword);
    await waitForStatus(other, "#authHint", "恢复密钥不正确");
    await other.click("#authRecoveryButton");

    await login(page, legacyPassword);
    await page.locator("#appShell").waitFor();
    await page.fill("#workNote", "改密前的记录");
    const before = await accountStore(page);
    await login(other, legacyPassword);
    await other.locator("#appShell").waitFor();
    const staleSession = await other.evaluate(() => sessionStorage.getItem("lumen-work-plan-session-v1"));
    await selectUtility(page, "security");
    assert.ok(await page.locator("#securityDialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    await changePassword(legacyPassword, newPassword, resetPassword);
    await waitForStatus(page, "#securityFeedback", "两次输入的密码不一致");
    await changePassword("wrong-password", newPassword);
    await waitForStatus(page, "#securityFeedback", "当前密码不正确");
    assert.ok(await other.locator("#appShell").isVisible());
    await changePassword(legacyPassword, newPassword);
    await waitForStatus(page, "#securityFeedback", "密码已更新");
    await other.locator("#authGate").waitFor();
    await other.evaluate(session => sessionStorage.setItem("lumen-work-plan-session-v1", session), staleSession);
    await other.reload();
    await other.locator("#authGate").waitFor();
    assert.ok(await other.locator("#appShell").isHidden());
    await login(other, legacyPassword);
    await waitForStatus(other, "#authHint", "用户名或密码不正确");
    assert.deepEqual(await accountStore(page), before);

    await page.click("#recoveryMode");
    await page.fill('#securityForm [name="currentPassword"]', legacyPassword);
    await page.click("#saveSecurity");
    await waitForStatus(page, "#securityFeedback", "当前密码不正确");
    assert.equal(downloads.length, 0);
    const first = await setupRecovery(newPassword);
    await page.click("#closeSecurity");
    await selectUtility(page, "security");
    await page.click("#recoveryMode");
    await assertRecoveryNotExposed(page, first);
    assert.equal(downloads.length, 1);
    assert.match(await page.textContent("#recoveryStatus"), /已设置/);
    const second = await setupRecovery(newPassword);
    assert.ok(second !== first, "rotation generates a different key");
    const credentials = await page.evaluate(() => localStorage.getItem("lumen-work-plan-accounts-v1"));
    assert.match(JSON.parse(credentials).accounts[0].recoveryHash, /^[0-9a-f]{64}$/);
    for (const secret of [legacyPassword, newPassword, first, second, first.replaceAll("-", "").toLowerCase(), second.replaceAll("-", "").toLowerCase()]) {
      assert.ok(!credentials.includes(secret));
    }
    await page.click("#closeSecurity");
    await recover(first, resetPassword);
    await waitForStatus(other, "#authHint", "恢复密钥不正确");
    assert.equal(await other.inputValue("#authRecoveryKey"), "");
    const replacement = other.waitForEvent("download");
    await recover(second.toLowerCase().replaceAll("-", " "), resetPassword);
    await waitForStatus(other, "#authHint", "密码已重置");
    const third = await readRecoveryDownload(replacement, username);
    assert.ok(third !== second, "reset generates a replacement key");
    await assertRecoveryNotExposed(other, third);
    await page.locator("#authGate").waitFor();
    assert.equal(await other.inputValue("#authRecoveryKey"), "");
    assert.ok(await other.locator("#appShell").isHidden());
    await recover(second, "another-test-password");
    await waitForStatus(other, "#authHint", "恢复密钥不正确");
    await other.click("#authRecoveryButton");
    await login(other, newPassword);
    await waitForStatus(other, "#authHint", "用户名或密码不正确");
    await login(other, resetPassword);
    await other.locator("#appShell").waitFor();
    assert.deepEqual(await accountStore(other), before);
    assert.equal(downloads.length, 3);
    await selectUtility(other, "lock");
    await other.locator("#authGate").waitFor();
    const finalDownload = other.waitForEvent("download");
    await recover(third, newPassword);
    await waitForStatus(other, "#authHint", "密码已重置");
    const fourth = await readRecoveryDownload(finalDownload, username);
    await assertRecoveryNotExposed(other, fourth);
    assert.equal(downloads.length, 4);
    assert.deepEqual(errors, []);
    console.log("PASS legacy passwords, one-time recovery downloads without DOM exposure, reset rotation and account session revocation");
  } finally {
    await context.close();
  }
}

async function testLayout(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:/, route => route.abort());
  await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
  await page.goto(url);
  await register(page, "layout-user", "布局测试");
  await page.locator("#emptyCreate").click();
  assert.equal(await page.locator("#modalBackdrop").isVisible(), true);
  await page.locator("#cancelModal").click();
  await page.evaluate(k => {
    const times = ["21:30", "09:15", "07:30", "09:00", "09:15"];
    const [id] = JSON.parse(sessionStorage.getItem("lumen-work-plan-session-v1"));
    localStorage.setItem(`${k}:${id}`, JSON.stringify({
      version: 4,
      profile: { id, displayName: "布局测试" },
      projects: [{ id: "layout-project", name: "产品体验优化与交付", color: "cyan" },
        ...Array.from({ length: 24 }, (_, index) => ({ id: `extra-${index}`, name: `测试项目 ${index + 1}`, color: "slate" }))],
      tasks: times.map((start, index) => ({
        id: `layout-${index}`,
        title: index === 1 ? "整理项目评审反馈，确认本轮需要交付的修改内容与验收范围" : `工作安排 ${index + 1}`,
        date: "2028-03-01", start, end: `${start.slice(0, 2)}:${Number(start.slice(3)) + 15}`,
        duration: "15 分钟", durationMinutes: 15,
        progress: index * 20, projectId: "layout-project",
        note: index === 1 ? "补充会议结论与待确认事项。\nImplementationReviewWithoutSpacesToCheckTextWrappingAndLayout" : "",
      })),
      entries: [],
      logs: { "2028-03-01": "评审结论已整理，接下来确认验收范围。" },
    }));
  }, key);
  await page.reload();
  try {
    await page.setViewportSize({ width: 1440, height: 640 });
    const scrolled = await page.evaluate(() => {
      const main = document.querySelector(".workspace-scroll");
      const projects = document.querySelector("#projectNav");
      const nav = document.querySelector(".sidebar .profile");
      const topbar = document.querySelector(".topbar");
      const before = [nav.getBoundingClientRect().top, topbar.getBoundingClientRect().top];
      main.scrollTop = 500;
      projects.scrollTop = 500;
      const after = [nav.getBoundingClientRect().top, topbar.getBoundingClientRect().top];
      const result = {
        before, after, pageY: window.scrollY, profileVisible: nav.getBoundingClientRect().bottom <= innerHeight,
        main: main.scrollTop, projects: projects.scrollTop, scrollbar: getComputedStyle(projects).scrollbarWidth,
      };
      main.scrollTop = projects.scrollTop = 0;
      return result;
    });
    assert.ok(scrolled.main > 0 && scrolled.projects > 0);
    assert.deepEqual(scrolled.before, scrolled.after);
    assert.equal(scrolled.pageY, 0);
    assert.equal(scrolled.profileVisible, true);
    assert.equal(scrolled.scrollbar, "none");
    for (const width of [1440, 1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('[data-view="today"]').click();
      const inspect = async () => page.evaluate(() => {
        const tasks = [...document.querySelectorAll(".task-block")];
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          ordered: tasks.map(task => task.querySelector(".task-time strong").textContent),
          overlap: tasks.some((task, index) => index &&
            task.getBoundingClientRect().top < tasks[index - 1].getBoundingClientRect().bottom),
          clipped: [...document.querySelectorAll(".task-title, .task-note, .task-percent, .task-actions button, .intro-actions button")].some(element =>
            element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1),
          actionsFit: tasks.every(task => {
            const surface = task.querySelector(".task-surface").getBoundingClientRect();
            return [...task.querySelectorAll(".task-actions button")].every(button => {
              const box = button.getBoundingClientRect();
              return box.height >= 44 && box.left >= surface.left && box.right <= surface.right;
            });
          }),
          titleSize: parseFloat(getComputedStyle(document.querySelector(".task-title")).fontSize),
        };
      });
      for (const tab of ["timeline", "list"]) {
        await page.locator(`[data-tab="${tab}"]`).click();
        const layout = await inspect();
        assert.equal(layout.overflow, false, `${tab}: no page overflow at ${width}px`);
        assert.equal(layout.overlap, false, `${tab}: tasks do not overlap at ${width}px`);
        assert.equal(layout.clipped, false, `${tab}: full task content at ${width}px`);
        assert.equal(layout.actionsFit, true, `${tab}: shortcut buttons fit at ${width}px`);
        assert.ok(layout.titleSize >= 16, "task titles remain readable");
        assert.deepEqual(layout.ordered, ["07:30", "09:00", "09:15", "09:15", "21:30"]);
      }
      await page.locator('[data-tab="timeline"]').click();
      if (process.env.PLAN_SHOTS && [1440, 390].includes(width)) {
        await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, `today-${width}.png`), fullPage: true });
        await page.locator("#taskFilterSelect").click();
        await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, `task-filter-${width}.png`) });
        await page.keyboard.press("Escape");
      }
      await page.locator('[data-task-action="edit"]').first().click();
      const fieldBox = await page.locator('#taskForm [name="title"]').boundingBox();
      assert.ok(fieldBox.height >= 44, "task form fields have a larger click target");
      if (process.env.PLAN_SHOTS && [1440, 390].includes(width)) {
        await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, `task-form-${width}.png`) });
      }
      await page.locator("#cancelModal").click();
      for (const view of ["calendar", "inbox", "logs", "projects"]) {
        await page.locator(`[data-view="${view}"]`).click();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          `${view}: no page overflow at ${width}px`);
      }
      if (width <= 650) {
        assert.equal(await page.locator('[data-view="logs"] span').isVisible(), true, "mobile navigation has text");
      }
    }
    assert.deepEqual(errors, []);
    console.log("PASS 320-1440px layouts, long text, adjacent tasks, early/late times, list mode and larger form fields");
  } finally {
    await page.close();
  }
}

async function testSchedule(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 30));
  await page.goto(url);
  await register(page, "schedule-user", "排期测试");
  const field = name => page.locator(`#taskForm [name="${name}"]`);
  try {
    await page.locator("#openCreate").click();
    await field("title").fill("跨日任务");
    await field("start").fill("23:30");
    await field("duration").fill("150");
    assert.equal(await field("end").inputValue(), "02:00");
    assert.match(await page.textContent("#durationHint"), /2028-03-02 02:00/);
    await page.locator("#submitTaskLabel").click();
    assert.match(await page.textContent(".task-duration"), /2 小时 30 分钟/);
    await page.locator('[data-view="calendar"]').click();
    await page.locator('[data-calendar-date="2028-03-02"]').click();
    assert.equal(await page.locator(".task-block").count(), 1);
    assert.equal(await page.textContent(".task-time strong"), "00:00");
    assert.equal(await page.textContent(".task-time span"), "02:00");
    assert.match(await page.textContent("#todaySummary"), /2 小时/);

    await page.locator("#openCreate").click();
    await field("title").fill("多日任务");
    await field("start").fill("01:00");
    await field("duration").fill("45");
    let conflicts = 0;
    page.once("dialog", dialog => { conflicts++; return dialog.dismiss(); });
    await page.locator("#submitTaskLabel").click();
    assert.equal(conflicts, 1, "overnight conflicts require confirmation");
    assert.ok(await page.locator("#modalBackdrop").isVisible());
    await field("start").fill("03:00");
    await field("duration").fill("2880");
    assert.equal(await field("end").inputValue(), "03:00");
    assert.match(await page.textContent("#durationHint"), /2028-03-04 03:00/);
    await page.locator("#submitTaskLabel").click();
    await page.reload();
    await page.locator('[data-view="projects"]').click();
    const ticks = await page.locator(".g-ticks button").first().boundingBox();
    const bars = await page.locator(".task-bar").all();
    assert.equal(bars.length, 2);
    assert.ok(Math.abs((await bars[0].boundingBox()).width - ticks.width * 2) < 1);
    assert.ok(Math.abs((await bars[1].boundingBox()).width - ticks.width * 3) < 1);
    await page.locator('[data-zoom="2028-03-03"]').click();
    assert.equal(await page.locator(".g-task").count(), 1, "continuing task remains in the next day's chart");
    const track = await page.locator(".g-track").last().boundingBox();
    const fullDay = await page.locator(".task-bar").boundingBox();
    assert.ok(Math.abs(fullDay.width - track.width) < 1, "continuing task fills the day");
    await page.locator(".task-bar").click();
    assert.equal(await page.locator("#entryName").textContent(), "多日任务");
    await page.locator("#editTaskFromEntry").click();
    assert.equal(await field("duration").inputValue(), "2880");
    await field("title").fill("多日任务已编辑");
    await page.locator("#submitTaskLabel").click();
    const stored = await accountStore(page);
    assert.equal(stored.tasks[1].durationMinutes, 2880);
    assert.deepEqual(errors, []);
    console.log("PASS overnight and multi-day durations, continuation, conflicts, Gantt clipping and editing");
  } finally { await page.close(); }
}

async function testTaskTimer(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const time = (day, hour, minute) => new Date(2028, 2, day, hour, minute);
  const store = () => accountStore(page);
  const click = selector => page.locator(selector).first().click();
  const field = name => page.locator(`#entryForm [name=${name}]`);
  const shortcut = (action, scope = ".timeline") => `${scope} [data-task-action="${action}"]`;
  try {
    await page.clock.setFixedTime(time(1, 10, 30));
    await page.goto(url);
    await register(page, "timer-user", "计时测试");
    await click("#openCreate");
    await page.locator('#taskForm [name="title"]').fill("三天交付");
    await click("#submitTaskLabel");
    await click(shortcut("start"));
    assert.equal(await page.locator("#entryDialog").isVisible(), false);
    assert.equal((await store()).tasks[0].firstStartedAt, +time(1, 10, 30));
    assert.equal((await store()).tasks[0].start, "09:00");
    await page.clock.setFixedTime(time(1, 11, 0));
    await page.reload();
    await click(shortcut("record"));
    assert.equal(await field("date").inputValue(), "2028-03-01");
    assert.equal(await field("content").evaluate(el => el === document.activeElement), true);
    assert.match(await page.textContent("#runStatus"), /进行中/);
    assert.match(await page.textContent("#runElapsed"), /30 分钟/);
    await field("progress").fill("35");
    await field("content").fill("第一天完成需求梳理");
    await click("#pauseTaskButton");
    assert.equal(await field("content").inputValue(), "第一天完成需求梳理");
    assert.equal((await store()).entries[0].minutes, 30);
    assert.equal((await store()).tasks[0].completed, false);

    await page.clock.setFixedTime(time(2, 9, 0));
    await page.waitForSelector("#carryoverList button");
    await click("#entryDialog [data-dismiss]");
    assert.equal(await page.locator(shortcut("start", "#carryoverList")).textContent(), "继续");
    await click(shortcut("start", "#carryoverList"));
    assert.equal(await page.locator("#entryDialog").isVisible(), false);
    await click(shortcut("record", "#carryoverList"));
    assert.equal(await field("date").inputValue(), "2028-03-02");
    assert.equal(await field("content").inputValue(), "");
    assert.match(await page.textContent("#runStatus"), /进行中/);
    await page.clock.setFixedTime(time(2, 9, 45));
    await field("progress").fill("70");
    await field("blocker").fill("待确认验收数据");
    await click("#saveEntry");
    await click(shortcut("pause", "#carryoverList"));
    assert.equal(await page.locator("#entryDialog").isVisible(), false);

    await page.clock.setFixedTime(time(3, 9, 10));
    await page.reload();
    await click(shortcut("start", "#carryoverList"));
    await page.clock.setFixedTime(time(3, 9, 30));
    await click(shortcut("finish", "#carryoverList"));
    assert.equal(await page.locator("#entryDialog").isVisible(), false);
    assert.equal(await page.locator(shortcut("start", "#carryoverList")).count(), 0);
    assert.equal(await page.locator(shortcut("finish", "#carryoverList")).count(), 0);
    await click(shortcut("record", "#carryoverList"));
    assert.equal(await field("date").inputValue(), "2028-03-03");
    await field("content").fill("第三天完成交付");
    await click("#saveEntry");
    const result = await store();
    assert.equal(result.tasks[0].timerStartedAt, null);
    assert.equal(result.tasks[0].completedAt, +time(3, 9, 30));
    assert.equal(result.entries[2].content, "第三天完成交付");
    assert.deepEqual(result.entries.map(({ date, minutes, progress }) => [date, minutes, progress]), [
      ["2028-03-01", 30, 35], ["2028-03-02", 45, 70], ["2028-03-03", 20, 100],
    ]);
    assert.equal(await page.locator("#entryDialog").isVisible(), false);
    await click(shortcut("record", "#carryoverList"));
    assert.equal(await field("content").inputValue(), "第三天完成交付");
    assert.match(await page.textContent("#runElapsed"), /1 小时 35 分钟/);
    assert.equal(await page.locator(".entry-day").count(), 3);
    assert.match(await page.textContent("#entryHistory"), /待确认验收数据/);
    if (process.env.PLAN_SHOTS) {
      await page.locator("#entryHistory").scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, "task-daily-history.png") });
    }
    await click('[data-entry-day="2028-03-01"]');
    assert.equal(await field("content").inputValue(), "第一天完成需求梳理");
    assert.equal(await field("progress").inputValue(), "35");
    assert.ok(await page.locator("#entryDialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    await click("#entryDialog [data-dismiss]");
    page.once("dialog", dialog => dialog.dismiss());
    await click(shortcut("delete", "#carryoverList"));
    assert.equal((await store()).tasks.length, 1);
    await click(shortcut("edit", "#carryoverList"));
    assert.equal(await page.locator("#deleteTaskButton").isVisible(), true);
    await click("#cancelModal");
    page.once("dialog", dialog => dialog.accept());
    await click(shortcut("delete", "#carryoverList"));
    assert.equal((await store()).tasks.length, 0);
    assert.deepEqual((await store()).entries, result.entries);
    await page.reload();
    await click('[data-view="trash"]');
    assert.match(await page.textContent("#trashSummary"), /30 天/);
    await click('[aria-label="恢复任务"]');
    assert.deepEqual((await store()).tasks, result.tasks);
    assert.deepEqual((await store()).entries, result.entries);
    await click('[data-view="today"]');
    page.once("dialog", dialog => dialog.accept());
    await click(shortcut("delete", "#carryoverList"));
    await page.fill("#workNote", "当天另有一篇小记");
    await click('[data-view="logs"]');
    const archived = '[data-delete-entry][data-entry-date="2028-03-02"]';
    assert.match(await page.locator(archived).locator("..").textContent(), /已归档/);
    page.once("dialog", dialog => dialog.dismiss());
    await click(archived);
    assert.deepEqual((await store()).entries, result.entries);
    page.once("dialog", dialog => dialog.accept());
    await click(archived);
    const kept = result.entries.filter(row => row.date !== "2028-03-02");
    assert.deepEqual((await store()).entries, kept);
    assert.match(await page.textContent(".report-summary"), /50 分钟/);
    assert.equal(await page.textContent("#logCount"), "2");
    await click('[data-view="trash"]');
    await click('[aria-label="恢复执行记录"]');
    assert.deepEqual((await store()).entries.sort((a, b) => a.date.localeCompare(b.date)), result.entries);
    await click('[data-view="logs"]');
    assert.match(await page.textContent(".report-summary"), /1 小时 35 分钟/);
    page.once("dialog", dialog => dialog.accept());
    await click(archived);
    page.once("dialog", dialog => dialog.accept());
    await click('[data-delete-note="2028-03-03"]');
    assert.deepEqual((await store()).entries, kept);
    assert.equal((await store()).logs["2028-03-03"], undefined);
    assert.equal((await store()).diary["2028-03-03"], undefined);
    await click('[data-view="trash"]');
    await click('[aria-label="恢复每日小记"]');
    assert.equal((await store()).logs["2028-03-03"], "当天另有一篇小记");
    await click('[data-view="logs"]');
    page.once("dialog", dialog => dialog.accept());
    await click('[data-delete-note="2028-03-03"]');
    await page.reload();
    await click('[data-view="logs"]');
    assert.equal(await page.locator(archived).count(), 0);
    assert.equal(await page.locator("[data-delete-entry]").count(), 2);

    await click('[data-view="inbox"]');
    await click('[data-secondary-action="new-task"]');
    await page.locator('#taskForm [name="title"]').fill("收集箱测试任务");
    await click("#submitTaskLabel");
    const inboxTask = (await store()).tasks[0];
    await click(".secondary-task");
    assert.equal(await page.textContent("#entryName"), inboxTask.title);
    await click("#startTaskButton");
    await click("#entryDialog [data-dismiss]");
    await page.clock.setFixedTime(time(3, 9, 45));
    await click('[data-view="logs"]');
    const liveRow = `[data-delete-entry="${inboxTask.id}"]`;
    let confirmMessage;
    page.once("dialog", dialog => {
      confirmMessage = dialog.message();
      return dialog.accept();
    });
    await click(liveRow);
    assert.match(confirmMessage, /会暂停/);
    assert.equal((await store()).tasks[0].timerStartedAt, null);
    assert.deepEqual((await store()).entries, kept);
    await click('[data-view="trash"]');
    await page.locator(".trash-row").filter({ hasText: inboxTask.title }).getByRole("button", { name: "恢复执行记录" }).click();
    const restored = await store();
    assert.equal(restored.tasks[0].timerStartedAt, null);
    assert.equal(restored.entries.find(row => row.taskId === inboxTask.id).minutes, 15);
    await click('[data-view="logs"]');
    page.once("dialog", dialog => dialog.accept());
    await click(liveRow);
    await click('[data-view="inbox"]');
    page.once("dialog", dialog => dialog.dismiss());
    await click("[data-delete-inbox-task]");
    assert.equal(await page.textContent("#inboxCount"), "1");
    page.once("dialog", dialog => dialog.accept());
    await click("[data-delete-inbox-task]");
    assert.equal(await page.textContent("#inboxCount"), "0");
    assert.equal(await page.locator(".secondary-task").count(), 0);
    assert.equal((await store()).tasks.length, 0);
    assert.deepEqual((await store()).entries, kept);
    await click('[data-view="trash"]');
    assert.equal((await store()).trash.length, 5);
    assert.ok(await page.locator(".trash-panel").evaluate(el => el.scrollWidth <= el.clientWidth));
    await click('[data-view="today"]');
    await page.fill("#workNote", "删除后重新填写的小记");
    await click('[data-view="trash"]');
    const row = page.locator(".trash-row").filter({ hasText: "当天另有一篇小记" });
    await row.locator("[data-trash-select]").check();
    const taskRow = page.locator(".trash-row").filter({ has: page.getByRole("button", { name: "恢复任务", exact: true }) }).filter({ hasText: inboxTask.title });
    await taskRow.locator("[data-trash-select]").check();
    await click('.trash-toolbar [data-trash-action="restore"]');
    assert.equal((await store()).logs["2028-03-03"], "删除后重新填写的小记");
    assert.equal((await store()).tasks[0].id, inboxTask.id);
    assert.ok(await row.isVisible(), "a conflicting note remains in the trash");
    await click('[data-view="inbox"]');
    page.once("dialog", dialog => dialog.accept());
    await click("[data-delete-inbox-task]");
    await click('[data-view="trash"]');
    await page.locator("#selectAllTrash").check();
    const purge = '.trash-toolbar [data-trash-action="purge"]';
    page.once("dialog", dialog => dialog.dismiss());
    await click(purge);
    assert.equal((await store()).trash.length, 5);
    page.once("dialog", dialog => dialog.accept());
    await row.getByRole("button", { name: "彻底删除" }).click();
    assert.equal((await store()).trash.length, 4);
    const trashBackup = page.waitForEvent("download");
    await selectUtility(page, "export-backup");
    const snapshot = JSON.parse(fs.readFileSync(await (await trashBackup).path(), "utf8"));
    assert.equal(snapshot.trash.length, 4);
    const times = snapshot.trash.map(item => item.deletedAt);
    await page.clock.setFixedTime(Math.min(...times) + 30 * 86400000 - 1);
    await page.reload();
    await click('[data-view="trash"]');
    assert.equal(await page.locator(".trash-row").count(), 4);
    assert.match(await page.locator(".trash-row").last().textContent(), /1 天后清除/);
    await page.clock.setFixedTime(Math.max(...times) + 30 * 86400000);
    await page.reload();
    await click('[data-view="trash"]');
    assert.equal((await store()).trash.length, 0);
    assert.ok(await page.getByText("回收站为空", { exact: true }).isVisible());
    page.once("dialog", dialog => dialog.accept());
    await page.setInputFiles("#backupInput", { name: "trash-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(snapshot)) });
    await page.getByText("备份已恢复，覆盖前副本已保留", { exact: true }).waitFor();
    assert.equal((await store()).trash.length, 0, "expired trash cannot be revived by import");
    assert.deepEqual(errors, []);
    console.log("PASS task shortcuts, timer recovery, overnight carryover and three independent workdays");
    console.log("PASS trash recovery, work time, purge confirmation, backup and 30-day expiration");
  } finally { await page.close(); }
}

async function testLink(browser) {
  const http = require("node:http");
  const root = path.join(__dirname, "..");
  const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1).split("?")[0] || "index.html";
    const file = path.join(root, name);
    if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": `${types[path.extname(file)] || "text/plain"}; charset=utf-8` });
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // Browser-owned file handles exercise real IndexedDB structured cloning.
  // The native picker and permission prompts are simulated for automation.
  await page.addInitScript(() => {
    const proto = FileSystemFileHandle.prototype;
    const getFile = proto.getFile;
    proto.getFile = function () {
      if (localStorage.getItem("missing")) return Promise.reject(new DOMException("Missing", "NotFoundError"));
      return getFile.call(this);
    };
    proto.queryPermission = async () => localStorage.getItem("permission") || "granted";
    proto.requestPermission = async () => {
      localStorage.setItem("permission", "granted");
      return "granted";
    };
    const createWritable = proto.createWritable;
    proto.createWritable = async function (...args) {
      const change = localStorage.getItem("change-before-write");
      if (change) {
        localStorage.removeItem("change-before-write");
        const external = await createWritable.call(this);
        await external.write(change);
        await external.close();
      }
      return createWritable.apply(this, args);
    };
    const pick = async name => {
      if (localStorage.getItem("cancel")) throw new DOMException("Cancelled", "AbortError");
      return (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    };
    window.showSaveFilePicker = () => pick("plan-link.json");
    window.showOpenFilePicker = async () => [await pick("existing-link.json")];
    FileSystemDirectoryHandle.prototype.queryPermission = async () => localStorage.getItem("personal-permission") || "granted";
    FileSystemDirectoryHandle.prototype.requestPermission = async () => {
      localStorage.removeItem("personal-permission");
      return "granted";
    };
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle("personal", { create: true });
    };
  });
  const waitIdle = () => page.waitForFunction(() => !document.querySelector("#bindLinkFile").disabled);
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.click("#authPersonalFiles");
    await page.click("#choosePersonalDirectory");
    await page.waitForFunction(() => document.querySelector("#personalFilesLocation").textContent === "personal");
    await page.click("#closePersonalFiles");
    await register(page, "link-user", "联动测试");
    await page.locator("#previewSync").click();
    await waitIdle();
    await page.locator("#createLinkFile").click();
    await waitIdle();
    assert.equal(await page.textContent("#linkFileName"), "plan-link.json");
    assert.match(await page.textContent("#syncStatusText"), /等待工记绑定/);
    assert.match(await page.textContent("#syncFeedback"), /同一份「plan-link\.json」/);
    const contents = (name = "plan-link.json") => page.evaluate(async name => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name);
      return (await handle.getFile()).text();
    }, name);
    const put = (doc, name = "plan-link.json") => page.evaluate(async ({ doc, name }) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
      const out = await handle.createWritable();
      await out.write(JSON.stringify(doc));
      await out.close();
    }, { doc, name });
    const file = async () => JSON.parse(await contents());
    const initial = await file();
    assert.equal(initial.type, "work-link");
    assert.equal(initial.version, 1);
    assert.deepEqual(initial.accounts.workPlan, { userId: (await accountStore(page)).profile.id, username: "link-user" });
    assert.equal(initial.accounts.gongji, null);
    assert.deepEqual(initial.workLogs, []);
    const peer = { userId: "gj-test", username: "gj-test" };
    await put({ ...initial, accounts: { ...initial.accounts, gongji: peer } });
    page.once("dialog", prompt => prompt.dismiss());
    await page.locator("#checkLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncStatusText"), /等待确认工记账号/);
    assert.deepEqual((await file()).workLogs, []);
    page.once("dialog", prompt => prompt.accept());
    await page.locator("#checkLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /「plan-link\.json」，可同步的执行记录为 0 条/);
    const checkTime = await page.textContent("#linkLastCheck");
    await page.locator("#linkAutoCheck").uncheck();
    await waitIdle();
    await page.reload();
    await waitIdle();
    await page.locator("#previewSync").click();
    assert.equal(await page.textContent("#linkFileName"), "plan-link.json");
    assert.equal(await page.isChecked("#linkAutoCheck"), false);
    assert.equal(await page.textContent("#linkLastCheck"), checkTime);
    await page.evaluate(() => localStorage.setItem("permission", "prompt"));
    await page.locator("#linkAutoCheck").check();
    await waitIdle();
    await page.reload();
    await waitIdle();
    assert.match(await page.textContent("#syncStatusText"), /需要重新授权/);
    assert.match(await page.getAttribute("#previewSync", "aria-label"), /需要重新授权/);
    assert.equal(await page.textContent("#linkLastCheck"), checkTime);
    await page.locator("#previewSync").click();
    assert.match(await page.textContent("#linkStatus"), /需要重新授权/);
    await page.locator("#checkLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /可同步的执行记录为 0 条/);
    assert.equal(await page.getAttribute("#previewSync", "aria-label"), "工作记录同步");
    await page.click("#closeSyncModal");
    await page.clock.setFixedTime(new Date(2028, 2, 1, 9));
    await page.reload();
    await waitIdle();
    await page.click("#openCreate");
    await page.fill("#taskForm [name=title]", "独立短任务");
    assert.equal(await page.isChecked("#taskForm [name=sync]"), false);
    await page.click("#submitTaskLabel");
    const shortAction = name => page.locator(`.timeline [data-task-action="${name}"]`);
    const startedAt = new Date(2028, 2, 1, 9).getTime();
    const endedAt = startedAt + 23000;
    await shortAction("start").click();
    await page.clock.setFixedTime(endedAt);
    await shortAction("finish").click();
    await shortAction("record").click();
    await page.fill("#entryForm [name=content]", "已完成短计时测试");
    assert.ok(await page.isDisabled("#entryForm [name=share]"));
    assert.match(await page.textContent("#entryHint"), /任务未授权同步/);
    await page.click("#saveEntry");
    const syncShortTask = async () => {
      await page.click("#previewSync");
      await page.click("#checkLinkFile");
      await waitIdle();
    };
    await syncShortTask();
    assert.match(await page.textContent("#linkSkipped"), /任务未授权 1 条/);
    assert.deepEqual((await file()).workLogs, []);
    await page.click("#closeSyncModal");
    await shortAction("edit").click();
    await page.check("#taskForm [name=sync]");
    await page.click("#submitTaskLabel");
    await syncShortTask();
    assert.match(await page.textContent("#linkSkipped"), /记录未授权 1 条/);
    assert.deepEqual((await file()).workLogs, []);
    await page.click("#closeSyncModal");
    await shortAction("record").click();
    const consent = page.locator("#entryForm [name=share]");
    const desktop = page.viewportSize();
    for (const viewport of [desktop, { width: 390, height: 720 }]) {
      await page.setViewportSize(viewport);
      const checkbox = await consent.boundingBox();
      const dialog = await page.locator("#entryDialog").boundingBox();
      assert.ok(checkbox.y >= dialog.y && checkbox.y + checkbox.height <= Math.min(dialog.y + dialog.height, viewport.height),
        `sync consent is visible without scrolling at ${viewport.width}px`);
    }
    await page.setViewportSize(desktop);
    await consent.check();
    assert.match(await page.textContent("#entryHint"), /保存后/);
    await page.click("#saveEntry");
    await shortAction("record").click();
    assert.equal(await page.textContent("#entryActualTime"), "23 秒");
    assert.equal(await page.inputValue("#entryForm [name=minutes]"), "");
    assert.equal(await page.textContent("#entrySyncState"), "待同步");
    await page.click("#entryDialog [data-dismiss]");
    await syncShortTask();
    assert.match(await page.textContent("#syncFeedback"), /「plan-link\.json」中有 1 条已同步的执行记录/);
    const [short] = (await file()).workLogs;
    assert.deepEqual({ project: short.project, duration: short.durationSeconds, status: short.status, sessions: short.sessions },
      { project: "", duration: 23, status: "completed", sessions: [{ startAt: startedAt, endAt: endedAt, endReason: "completed" }] });
    assert.match(short.content, /已完成短计时测试/);
    await page.click("#closeSyncModal");
    await shortAction("record").click();
    assert.equal(await page.textContent("#entrySyncState"), "已写入共享文件");
    await page.locator("#entryTiming summary").click();
    const endField = page.locator("#entrySessions [data-session-start]");
    await page.setViewportSize({ width: 390, height: 720 });
    assert.ok(await page.locator("#entryDialog").evaluate(el => el.scrollWidth <= el.clientWidth),
      "the timing correction fits in the mobile dialog");
    await page.setViewportSize(desktop);
    await endField.fill("2028-03-01T09:00:24");
    await page.click("#saveEntry");
    assert.match(await page.textContent("#entryTimingFeedback"), /晚于现在/);
    assert.equal((await accountStore(page)).entries[0].sessions[0].end, endedAt);
    await endField.fill("2028-03-01T09:00:17");
    await page.click("#saveEntry");
    assert.equal(await page.locator("#entryDialog").isVisible(), false);
    assert.equal((await file()).workLogs[0].durationSeconds, 23, "local correction is not yet written");
    await shortAction("record").click();
    assert.equal(await page.textContent("#entryActualTime"), "17 秒");
    assert.equal(await page.textContent("#entrySyncState"), "待同步");
    await page.click("#entryDialog [data-dismiss]");
    await syncShortTask();
    const [correction] = (await file()).workLogs;
    assert.equal(correction.id, short.id);
    assert.equal(correction.durationSeconds, 17);
    assert.equal(correction.sessions[0].endAt, startedAt + 17000);
    assert.ok(correction.updatedAt > short.updatedAt);
    assert.equal((await accountStore(page)).tasks[0].completedAt, startedAt + 17000);
    await page.click("#closeSyncModal");
    await page.click('[data-view="logs"]');
    const shortRow = page.locator(`#secondaryView [data-entry="${short.id}"]`);
    const shortStatus = shortRow.locator("[data-execution-link]");
    assert.equal(await shortStatus.textContent(), "已写入共享文件");
    await shortRow.click();
    await consent.uncheck();
    await page.click("#saveEntry");
    assert.equal(await shortStatus.textContent(), "待从共享文件移除");
    await syncShortTask();
    assert.deepEqual((await file()).workLogs, []);
    await page.click("#closeSyncModal");
    assert.equal(await shortStatus.textContent(), "仅本地");
    await page.click('[data-view="today"]');
    page.once("dialog", prompt => prompt.accept());
    await shortAction("delete").click();
    console.log("PASS exact short-session times, corrected updates under the same ID, and per-record link states");

    await page.clock.setFixedTime(new Date(2028, 2, 1, 10, 20));
    await page.reload();
    await waitIdle();
    await page.click("#openCreate");
    await page.fill("#taskForm [name=title]", "独立扫码调试");
    await page.check("#taskForm [name=sync]");
    await page.click("#submitTaskLabel");
    await page.locator('[data-task-action="start"]').click();
    await page.clock.setFixedTime(new Date(2028, 2, 1, 13, 18));
    await page.locator('[data-task-action="pause"]').click();
    await page.locator('[data-task-action="record"]').click();
    await page.fill("#entryForm [name=content]", "已完成设备连接");
    await page.fill("#entryForm [name=progress]", "40");
    assert.ok(await page.isChecked("#entryForm [name=share]"), "a timed record also inherits permission");
    await page.click("#saveEntry");
    await page.fill("#workNote", "先发布的小记");
    await page.click("#previewSync");
    await page.click("#checkLinkFile");
    await waitIdle();
    const [execution] = (await file()).workLogs;
    assert.equal((await file()).workLogs.length, 1, "bulk sync does not send the note");
    assert.equal(execution.project, "");
    assert.equal(execution.taskTitle, "独立扫码调试");
    assert.equal(execution.progress, 40);
    assert.equal(execution.durationSeconds, 10680);
    assert.deepEqual(execution.sessions, [{ startAt: new Date(2028, 2, 1, 10, 20).getTime(),
      endAt: new Date(2028, 2, 1, 13, 18).getTime(), endReason: "paused" }]);
    assert.doesNotMatch(execution.content, /阻碍|下一步/);
    await page.click("#closeSyncModal");
    await page.click("#syncToggle");
    await waitIdle();
    const note = (await file()).workLogs.find(row => row.kind === "note");
    assert.equal(note.content, "先发布的小记");
    await page.fill("#workNote", "修改后的小记");
    await page.clock.setFixedTime(new Date(2028, 2, 1, 14));
    await page.locator('[data-task-action="start"]').click();
    await page.clock.setFixedTime(new Date(2028, 2, 1, 15));
    await page.locator('[data-task-action="finish"]').click();
    await page.reload();
    await waitIdle();
    const published = (await file()).workLogs;
    assert.equal(published.length, 2);
    assert.equal(published[0].id, execution.id);
    assert.equal(published[0].durationSeconds, 14280);
    assert.equal(published[0].status, "completed");
    assert.equal(published[0].sessions[1].endReason, "completed");
    assert.ok(published[0].updatedAt > execution.updatedAt);
    assert.deepEqual(published[1], note, "startup sync leaves published note text unchanged");
    await page.click("#syncToggle");
    await waitIdle();
    const edited = (await file()).workLogs[1];
    assert.equal(edited.content, "修改后的小记");
    assert.ok(edited.updatedAt > note.updatedAt);
    const beforeUnchanged = await contents();
    await page.click("#syncToggle");
    await waitIdle();
    assert.equal(await contents(), beforeUnchanged, "repeating the same publication does not bump its revision");
    await page.click("#retractNoteSync");
    await waitIdle();
    assert.deepEqual((await file()).workLogs, [published[0]]);
    await page.reload();
    await waitIdle();
    await page.click("#syncToggle");
    await waitIdle();
    const republished = (await file()).workLogs[1];
    assert.equal(republished.id, note.id);
    assert.ok(republished.updatedAt > edited.updatedAt, "republishing uses a higher revision even at the same clock time");
    await page.click("#retractNoteSync");
    await waitIdle();
    await page.click("#previewSync");
    const paired = await file();
    const wrong = { ...paired, accounts: { ...paired.accounts, gongji: { ...peer, userId: "other-gj" } } };
    await put(wrong);
    await page.click("#checkLinkFile");
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /与已配对的账号不符/);
    assert.deepEqual(await file(), wrong);
    await put({ ...paired, workLogs: [] });
    const changed = JSON.stringify({ ...paired, workLogs: [], externalChange: true });
    await page.evaluate(value => localStorage.setItem("change-before-write", value), changed);
    await page.click("#checkLinkFile");
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /刚被修改/);
    assert.equal(await contents(), changed, "failed write cannot overwrite a changed file");
    await page.evaluate(() => localStorage.setItem("missing", "1"));
    await page.reload();
    await waitIdle();
    assert.match(await page.getAttribute("#previewSync", "aria-label"), /找不到联动文件/);
    await page.click("#previewSync");
    await page.locator("#checkLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /找不到联动文件/);
    await page.evaluate(() => localStorage.removeItem("missing"));
    await put({ type: "personal-backup" }, "existing-link.json");
    await page.locator("#bindLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /不是支持的联动文件/);
    assert.equal(await page.textContent("#linkFileName"), "plan-link.json");
    const gongjiFirst = { ...initial, createdBy: "gongji", linkId: "gj-first",
      accounts: { gongji: peer }, workLogs: [] };
    await put(gongjiFirst, "existing-link.json");
    page.once("dialog", prompt => prompt.accept());
    await page.locator("#bindLinkFile").click();
    await waitIdle();
    assert.equal(await page.textContent("#linkFileName"), "existing-link.json");
    assert.equal(JSON.parse(await contents("existing-link.json")).accounts.workPlan.userId, initial.accounts.workPlan.userId);
    if (process.env.PLAN_SHOTS) {
      await page.screenshot({ path: path.join(process.env.PLAN_SHOTS, "link-dialog.png") });
    }
    await page.evaluate(() => localStorage.setItem("cancel", "1"));
    await page.locator("#bindLinkFile").click();
    await waitIdle();
    assert.equal(await page.textContent("#linkFileName"), "existing-link.json");
    await page.evaluate(() => localStorage.removeItem("cancel"));
    await page.locator("#createLinkFile").click();
    await waitIdle();
    assert.match(await page.textContent("#syncFeedback"), /此文件已有内容/);
    assert.equal(await contents(), changed, "creating cannot replace existing contents");
    await page.locator("#unbindLinkFile").click();
    await waitIdle();
    await page.reload();
    await waitIdle();
    await page.locator("#previewSync").click();
    assert.equal(await page.textContent("#linkFileName"), "未绑定");
    assert.ok(await page.isDisabled("#checkLinkFile"));
    assert.equal(await contents(), changed, "unlinking preserves the file");
    await page.click("#closeSyncModal");
    await page.reload();
    await selectUtility(page, "export-backup");
    await page.getByText("备份已保存到 personal/backups", { exact: true }).waitFor();
    await page.click('[data-view="logs"]');
    await page.click('[data-secondary-action="export-report"]');
    await page.getByText("月报已保存到 personal/reports", { exact: true }).waitFor();
    const filesIn = folder => page.evaluate(async folder => {
      const root = await navigator.storage.getDirectory();
      const personal = await root.getDirectoryHandle("personal");
      const directory = await personal.getDirectoryHandle(folder);
      const files = [];
      for await (const file of directory.values()) files.push(file.name);
      return files;
    }, folder);
    assert.match((await filesIn("recovery"))[0], /^work-plan-recovery-link-user-.+\.txt$/);
    assert.match((await filesIn("backups"))[0], /^lumen-backup-.+\.json$/);
    assert.match((await filesIn("reports"))[0], /^work-report-.+\.md$/);

    const accountRaw = () => page.evaluate(() => localStorage.getItem("lumen-work-plan-accounts-v1"));
    const credentialBefore = await accountRaw();
    await page.evaluate(() => localStorage.setItem("personal-permission", "prompt"));
    await selectUtility(page, "security");
    await page.click("#recoveryMode");
    await page.fill('#securityForm [name="currentPassword"]', testPassword);
    await page.click("#saveSecurity");
    await page.locator("#securityFeedback").getByText(/个人目录需要重新授权/).waitFor();
    assert.equal(await accountRaw(), credentialBefore, "failed save leaves old recovery key active");
    assert.equal((await filesIn("recovery")).length, 1);
    await page.click("#closeSecurity");
    await selectUtility(page, "personal-files");
    await page.click("#authorizePersonalDirectory");
    await page.locator("#personalFilesStatus").getByText(/已恢复写入权限/).waitFor();
    await page.click("#closePersonalFiles");
    await selectUtility(page, "security");
    await page.click("#recoveryMode");
    await page.fill('#securityForm [name="currentPassword"]', testPassword);
    await page.click("#saveSecurity");
    await page.locator("#securityFeedback").getByText(/新密钥已保存/).waitFor();
    assert.equal((await filesIn("recovery")).length, 2);
    assert.ok(await accountRaw() !== credentialBefore);
    assert.deepEqual(errors, []);
    console.log("PASS personal folder binding across reload, save routing, permission recovery and old-key preservation");
    console.log("PASS shared file pairing, actual work sessions, startup sync, manual notes, stale writes, permissions and unbinding");
  } finally {
    await page.close();
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    await test(browser);
    await testProfile(browser);
    await testAccountIsolation(browser);
    await testConcurrentEdits(browser);
    await testAccountSecurity(browser);
    await testLayout(browser);
    await testSchedule(browser);
    await testTaskTimer(browser);
    await testLink(browser);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
