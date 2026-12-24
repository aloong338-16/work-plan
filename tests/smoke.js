const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const checks = [];
const check = (name, fn) => {
  fn();
  checks.push(name);
};

check("required app files exist", () => {
  for (const file of ["index.html", "styles.css", "app.js", "projects.css", "projects.js", "link.js", "package.json"]) {
    assert.equal(fs.existsSync(path.join(root, file)), true, `${file} is missing`);
  }
});

check("main interaction hooks are present", () => {
  const html = read("index.html");
  const app = read("app.js");
  for (const id of ["openCreate", "taskForm", "workNote", "syncToggle", "focusButton", "secondaryView", "projectNav", "taskEmptyState", "deleteTaskButton", "logCount", "taskFilterSelect", "moreActionsButton", "backupInput", "syncSettingsButton", "syncDialog", "checkLinkFile", "capacityLabel", "progressRing"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is not in the HTML`);
  }
  for (const id of ["profileDialog", "profileForm", "profileId", "copyProfileId"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is not in the HTML`);
  }
  assert.match(html, /name="end" type="time"/, "task end time input is not in the HTML");
  for (const hook of ["localStorage", "renderTaskTimeline", "updateSummary", "setView", "projectForm", "calendar-day", "logs", "log-entry", "deleteTaskButton", "task-note", "addEventListener", "export-report", "buildMonthlyReport", "downloadFile", "exportBackup", "importBackup", "syncSettings", "focusSeconds", "data-month-nav", "data-edit-project", "durationMinutes", "taskFilter", "current-time"]) {
    assert.match(app, new RegExp(hook), `${hook} is not wired`);
  }
  assert.match(app, /report-summary/, "monthly report summary is not rendered");
});

check("app scripts parse successfully", () => {
  for (const file of ["app.js", "projects.js", "entries.js", "link.js"]) assert.doesNotThrow(() => new Function(read(file)));
});

console.log(`PASS ${checks.length} smoke checks`);
