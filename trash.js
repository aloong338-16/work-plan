const Trash = (() => {
  const day = 86400000;
  const days = 30;
  const labels = { project: "项目", task: "任务", entry: "执行记录", note: "每日小记" };
  const isLive = (item, now = Date.now()) => item.deletedAt + days * day > now;
  const remaining = (item, now = Date.now()) => Math.max(0, Math.min(days, Math.ceil((item.deletedAt + days * day - now) / day)));
  const live = (items, now = Date.now()) => (items || []).filter(item => isLive(item, now));
  const title = ({ kind, record }) => kind === "project" ? record.project.name
    : kind === "note" ? record.content : record.title;
  const details = ({ kind, record }) => kind === "entry" ? record.content : kind === "task" ? record.note : "";

  function add(state, kind, record, id, now = Date.now()) {
    state.trash.push({ id, kind, deletedAt: now, record });
  }

  function validate(items) {
    if (items === undefined) return;
    if (!Array.isArray(items)) throw new Error("回收站数据无效");
    const ids = new Set();
    for (const item of items) {
      if (!item || !Daily.validId(item.id) || ids.has(item.id) || !Object.hasOwn(labels, item.kind)
        || !Number.isSafeInteger(item.deletedAt) || item.deletedAt <= 0 || !Number.isFinite(new Date(item.deletedAt).getTime())
        || !item.record || typeof item.record !== "object") throw new Error("回收站数据无效");
      ids.add(item.id);
      const record = item.record;
      const check = { projects: [], tasks: [], entries: [], logs: {} };
      if (item.kind === "project") {
        check.projects.push(record.project);
        if (!Array.isArray(record.links) || record.links.some(link => !link || !Daily.validId(link.id)
          || typeof link.sync !== "boolean" || (link.updatedAt != null && typeof link.updatedAt !== "string"))) {
          throw new Error("回收站项目关联无效");
        }
      } else if (item.kind === "task") {
        if (record.timerStartedAt != null) throw new Error("回收站任务仍在计时");
        check.tasks.push(record);
      } else if (item.kind === "entry") check.entries.push(record);
      else {
        if (typeof record.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)
          || typeof record.content !== "string") throw new Error("回收站小记无效");
        check.logs[record.date] = record.content;
        if (record.meta) check.diary = { [record.date]: record.meta };
      }
      Daily.validate(check);
    }
  }

  function restore(state, selected) {
    const restored = new Set();
    const restoredProjects = [];
    // Restore parent projects first when the selection contains both project and task.
    const ordered = selected.slice().sort((a, b) => (b.kind === "project") - (a.kind === "project"));
    for (const { id, kind, record } of ordered) {
      if (kind === "project") {
        const { project, links } = record;
        if (state.projects.some(p => p.id === project.id)) continue;
        state.projects.push(project);
        restoredProjects.push({ project, links });
      } else if (kind === "task") {
        if (state.tasks.some(task => task.id === record.id)) continue;
        const task = { ...record, timerStartedAt: null };
        if (task.projectId && !state.projects.some(p => p.id === task.projectId)) {
          task.projectId = "";
          task.sync = false;
        }
        state.tasks.push(task);
      } else if (kind === "entry") {
        if (state.entries.some(row => row.id === record.id || (row.taskId === record.taskId && row.date === record.date))) continue;
        state.entries.push(record);
      } else {
        if (state.logs[record.date]?.trim()) continue;
        state.logs[record.date] = record.content;
        if (record.meta) state.diary[record.date] = record.meta;
        else delete state.diary[record.date];
      }
      restored.add(id);
    }
    for (const { project, links } of restoredProjects) {
      const byId = new Map(links.map(link => [link.id, link]));
      for (const task of state.tasks) {
        const link = byId.get(task.id);
        if (link && !task.projectId && task.updatedAt === link.updatedAt) {
          task.projectId = project.id;
          task.sync = link.sync && !task.private;
        }
      }
    }
    return restored;
  }

  return { days, labels, title, details, remaining, live, add, validate, restore };
})();
if (typeof module !== "undefined") module.exports = Trash;
