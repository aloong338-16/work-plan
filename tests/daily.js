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

const sharedTask = { ...task, id: "shared-task", sync: true, projectId: "" };
const sharing = { tasks: [sharedTask], projects: [], entries: [], diary: {}, logs: {} };
const saveDay = (date, fields) => Daily.record(sharing, sharedTask, {
  date, progress: 25, content: "记录内容", ...fields,
}, () => `entry-${++seq}`);
const firstDay = saveDay("2026-01-31");
assert.equal(firstDay.share, true);
assert.equal(saveDay(firstDay.date, { share: false }).id, firstDay.id);
assert.equal(saveDay(firstDay.date).share, false, "editing preserves the opt-out");
assert.equal(saveDay("2026-02-01").share, true, "another day inherits independently");
saveDay("2026-02-02", { allowDraft: true, content: "", share: true });
assert.deepEqual(Daily.workLogs(sharing, "2026-02").map(row => row.date), ["2026-02-01"]);
sharedTask.private = true;
assert.equal(saveDay("2026-02-03", { share: true }).share, false);
assert.equal(Daily.workLogs(sharing, "2026-02").length, 0);
console.log("PASS default record sharing, saved opt-outs and private/draft exclusions");

const timerTask = { id: "timer-task", title: "跨日交付", projectId: "", date: "2026-01-31",
  start: "09:00", end: "10:00", durationMinutes: 60, progress: 0, completed: false };
const timerState = { tasks: [timerTask], projects: [], entries: [], logs: {}, diary: {} };
let timerId = 0;
const makeId = kind => `${kind}-${++timerId}`;
const localStamp = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute).getTime();
Daily.start(timerState, timerTask, makeId, localStamp(2026, 1, 31, 23, 30));
assert.equal(timerTask.progress, 0);
assert.equal(Daily.activity(timerState, timerTask, localStamp(2026, 2, 1, 0, 30)).length, 2);
Daily.pause(timerState, timerTask, makeId, localStamp(2026, 2, 1, 1, 30));
assert.deepEqual(timerState.entries.map(row => [row.date, row.minutes]), [
  ["2026-01-31", 30], ["2026-02-01", 90],
]);
Daily.start(timerState, timerTask, makeId, localStamp(2026, 2, 1, 9, 0));
Daily.pause(timerState, timerTask, makeId, localStamp(2026, 2, 1, 9, 30));
assert.equal(Daily.history(timerState, timerTask.id).find(row => row.date === "2026-02-01").minutes, 120);
Daily.finish(timerState, timerTask, makeId, localStamp(2026, 2, 1, 10, 0));
assert.equal(timerTask.completed, true);
assert.equal(timerTask.progress, 100);
assert.equal(Daily.taskMilliseconds(timerState, timerTask, localStamp(2026, 2, 1, 10, 0)), 9000000);
Daily.validate(timerState);
assert.equal(Daily.month(timerState, "2026-02").minutes, 120);
console.log("PASS resumable task timer, local-midnight split, daily totals and completion");

const corrected = structuredClone(timerState);
const correctedTask = corrected.tasks[0];
const firstOfDay = corrected.entries.find(row => row.date === "2026-02-01").sessions[0];
const editDay = (day, edit, fields = {}) => Daily.record(corrected, correctedTask, {
  date: day, progress: 100, content: "纠正时间", endEdits: [edit], ...fields,
}, makeId, localStamp(2026, 2, 2, 10, 0));
const changeEnd = (session, end) => ({ start: session.start, previousEnd: session.end, end });
const beforeCorrection = structuredClone(corrected);
assert.throws(() => editDay("2026-02-01", changeEnd(firstOfDay, localStamp(2026, 2, 1, 9, 15))), /重叠/);
assert.throws(() => editDay("2026-02-01", changeEnd(firstOfDay, localStamp(2026, 2, 2, 0, 1))), /超出当日/);
assert.throws(() => editDay("2026-02-01", changeEnd(firstOfDay, firstOfDay.start)), /晚于开始/);
assert.deepEqual(corrected, beforeCorrection);
const earlier = corrected.entries.find(row => row.date === "2026-01-31");
const secondDay = editDay("2026-02-01", changeEnd(firstOfDay, localStamp(2026, 2, 1, 1, 0)), { adjustmentMinutes: 5 });
assert.equal(secondDay.id, beforeCorrection.entries[1].id);
assert.equal(Daily.milliseconds(secondDay), 95 * 60000);
assert.equal(Daily.milliseconds(earlier), 30 * 60000, "the neighboring date is unchanged");
assert.throws(() => editDay("2026-02-01", changeEnd(firstOfDay, localStamp(2026, 2, 1, 1, 0))), /时段已变化/);
const midnight = earlier.sessions[0];
editDay("2026-01-31", changeEnd(midnight, localStamp(2026, 1, 31, 23, 45)));
assert.equal(earlier.sessions[0].reason, "paused");
assert.equal(Daily.milliseconds(secondDay), 95 * 60000);
Daily.validate(corrected);
console.log("PASS correcting one stopped session, validating bounds and overlap, and preserving other dates");

const removalState = structuredClone(timerState);
const removalTask = removalState.tasks[0];
Daily.start(removalState, removalTask, makeId, localStamp(2026, 2, 2, 23, 30));
const removeAt = localStamp(2026, 2, 3, 1, 30);
assert.equal(Daily.removeEntry(removalState, removalTask.id, "2026-02-01", makeId, removeAt), true);
assert.ok(removalTask.timerStartedAt, "removing older history does not interrupt today's timer");
assert.equal(Daily.removeEntry(removalState, removalTask.id, "2026-02-03", makeId, removeAt), true);
assert.equal(removalTask.timerStartedAt, null);
assert.deepEqual(Daily.history(removalState, removalTask.id).map(row => [row.date, row.minutes]), [
  ["2026-02-02", 30], ["2026-01-31", 30],
]);
Daily.validate(removalState);
console.log("PASS deleting a single execution date, including a live record spanning midnight");
