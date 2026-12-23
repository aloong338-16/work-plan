const assert = require("node:assert/strict");
const Daily = require("../daily");
const task = { id: "task-1", title: "整理需求", projectId: "project-1", sync: true,
  date: "2026-01-31", start: "10:00", end: "11:00", durationMinutes: 60, note: "私密背景" };
const project = { id: task.projectId, name: "旧项目名", sync: true };
const state = { tasks: [task], projects: [project], entries: [], diary: {}, logs: {} };
let seq = 0;
const add = (date, minutes, progress) => Daily.record(state, task, {
  date, minutes, progress, content: "完成整理", output: "交付文档", blocker: "待审核", next: "排期", share: true,
}, () => `entry-${++seq}`);
const { id, updatedAt } = add("2026-01-31", 10, 20);
task.date = "2026-02-01";
task.title = "调整后的任务";
project.name = "新项目名";
add("2026-02-01", 65, 100);
const revised = add("2026-01-31", 32, 50);
assert.equal(revised.id, id);
assert.ok(revised.updatedAt > updatedAt);
assert.equal(revised.title, "整理需求");
assert.equal(revised.project, "旧项目名");
assert.equal(revised.plannedDate, "2026-01-31");
assert.equal(task.progress, 100);
assert.equal(state.entries.length, 2);
assert.equal(Daily.month(state, "2026-01").completed, 0);
assert.equal(Daily.month(state, "2026-02").completed, 1);
assert.equal(Daily.month(state, "2026-01").minutes, 32);
assert.equal(Daily.month(state, "2026-02").minutes, 65);
assert.throws(() => add("2026-02-29", 0, 20));
assert.throws(() => add("2026-02-02", -1, 20));
assert.throws(() => add("2026-02-02", 45, 110));
Daily.validate(state);
assert.throws(() => Daily.validate({ ...state, entries: [...state.entries, { ...revised, id: "new" }] }));
const logs = () => Daily.workLogs(state, "2026-01");
assert.equal(logs()[0].durationSeconds, 1920);
assert.equal(logs()[0].execution.next, "排期");
assert.doesNotMatch(JSON.stringify(logs()), /私密背景/);
for (const [object, field, value] of [[project, "sync", false], [task, "private", true],
  [task, "sync", false], [revised, "share", false]]) {
  object[field] = value;
  assert.equal(logs().length, 0);
  object[field] = !value;
}
state.projects = [];
task.projectId = "";
assert.equal(logs().length, 0);
state.tasks = [];
assert.equal(Daily.month(state, "2026-01").minutes, 32);
assert.equal(logs().length, 0);
console.log("PASS execution history, monthly totals, permission boundaries and invalid input");
