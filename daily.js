// A work day is local calendar time. No UTC conversion for report boundaries.
const Daily = (() => {
  const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const text = value => typeof value === "string" ? value.trim() : "";
  const nextStamp = previous => Math.max(Date.now(), (previous || 0) + 1);
  const history = (state, id) => state.entries.filter(row => row.taskId === id)
    .sort((a, b) => b.date.localeCompare(a.date));

  function allowed(state, task, snapshotProject = task?.projectId) {
    if (!task || task.private || task.sync !== true) return false;
    return [task.projectId, snapshotProject].every(id =>
      !id || state.projects.some(p => p.id === id && p.sync === true));
  }

  function record(state, task, input, makeId) {
    const { date, minutes, progress } = input;
    if (!validDate(date) || !text(input.content) || !Number.isInteger(minutes) || minutes < 0
      || minutes > 1440 || !Number.isInteger(progress) || progress < 0 || progress > 100) {
      throw new Error("请检查日期、实际用时、进度和工作内容");
    }
    const rows = history(state, task.id);
    const old = rows.find(row => row.date === date);
    const project = state.projects.find(p => p.id === task.projectId);
    const updatedAt = nextStamp(old?.updatedAt);
    const row = old || {
      id: makeId("run"), taskId: task.id, createdAt: updatedAt, date,
      title: task.title, projectId: task.projectId || "", project: project?.name || "",
      projectStart: project?.startDate || "", projectDue: project?.dueDate || "",
      plannedDate: task.date, start: task.start, end: task.end, plannedMinutes: task.durationMinutes,
    };
    Object.assign(row, {
      minutes, progress, updatedAt, content: text(input.content), category: text(input.category) || "其他",
      output: text(input.output), blocker: text(input.blocker), next: text(input.next),
      share: input.share === true && allowed(state, task, row.projectId),
    });
    if (!old) state.entries.push(row);
    if ((!rows.length || date >= rows[0].date) && (!task.progressDate || date >= task.progressDate)) {
      Object.assign(task, { progress, completed: progress === 100, progressDate: date,
        updatedAt: new Date(updatedAt).toISOString() });
    }
    return row;
  }

  function month(state, prefix) {
    const entries = state.entries.filter(row => row.date.startsWith(prefix))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const latest = new Map(entries.map(row => [row.taskId, row]));
    const days = new Set(entries.map(row => row.date));
    for (const [day, note] of Object.entries(state.logs)) {
      if (day.startsWith(prefix) && text(note)) days.add(day);
    }
    return {
      entries, days: [...days].sort(), minutes: entries.reduce((n, row) => n + row.minutes, 0),
      completed: [...latest.values()].filter(row => row.progress === 100).length, count: latest.size,
    };
  }

  function describe(row) {
    return [row.title, row.content, row.output && `成果：${row.output}`,
      row.blocker && `阻碍：${row.blocker}`, row.next && `下一步：${row.next}`].filter(Boolean).join("\n");
  }

  // Only explicitly listed fields can leave the planner.
  function workLogs(state, prefix) {
    const tasks = new Map(state.tasks.map(t => [t.id, t]));
    const { entries, days } = month(state, prefix);
    const logs = entries.filter(row => row.share === true && allowed(state, tasks.get(row.taskId), row.projectId))
      .map(row => ({
        id: row.id, taskId: row.taskId, date: row.date, project: row.project, category: row.category,
        content: describe(row), durationSeconds: row.minutes * 60, progress: row.progress,
        status: row.progress === 100 ? "completed" : "in_progress", updatedAt: row.updatedAt,
        execution: {
          title: row.title, projectId: row.projectId, projectStart: row.projectStart, projectDue: row.projectDue,
          plannedDate: row.plannedDate, start: row.start, end: row.end, plannedMinutes: row.plannedMinutes,
          work: row.content, output: row.output, blocker: row.blocker, next: row.next, createdAt: row.createdAt,
        },
      }));
    for (const date of days) {
      const meta = state.diary[date];
      if (meta?.share !== true || !text(state.logs[date])) continue;
      logs.push({
        id: meta.id, taskId: meta.id, date, project: "", category: "每日小记", content: text(state.logs[date]),
        durationSeconds: 0, progress: 100, status: "completed", updatedAt: meta.updatedAt,
      });
    }
    return logs.sort((a, b) => b.date.localeCompare(a.date));
  }

  function validate(data) {
    if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.projects)
      || !data.logs || typeof data.logs !== "object" || Array.isArray(data.logs)
      || !Array.isArray(data.entries ?? []) || (data.version || 0) > 4) throw new Error("备份版本或格式不支持");
    const ids = new Set();
    const unique = id => validId(id) && !ids.has(id) && ids.add(id);
    const pairs = new Set();
    for (const p of data.projects) {
      if (!unique(p.id) || !text(p.name) || (p.startDate && !validDate(p.startDate))
        || (p.dueDate && !validDate(p.dueDate))) throw new Error("项目数据无效");
    }
    for (const t of data.tasks) {
      if (!unique(t.id) || !text(t.title) || !validDate(t.date || data.day)
        || !/^\d\d:\d\d$/.test(t.start) || !/^\d\d:\d\d$/.test(t.end)) throw new Error("任务数据无效");
    }
    for (const row of data.entries || []) {
      const pair = `${row.taskId}:${row.date}`;
      if (!unique(row.id) || pairs.has(pair) || !validId(row.taskId) || !validDate(row.date)
        || !text(row.title) || !text(row.content) || !Number.isSafeInteger(row.updatedAt) || row.updatedAt <= 0
        || !Number.isInteger(row.minutes) || row.minutes < 0 || row.minutes > 1440
        || !Number.isInteger(row.progress) || row.progress < 0 || row.progress > 100
        || !["project", "category", "output", "blocker", "next"].every(k => typeof row[k] === "string")) {
        throw new Error("执行记录无效或同日重复");
      }
      pairs.add(pair);
    }
    for (const [date, value] of Object.entries(data.logs)) {
      if (!validDate(date) || typeof value !== "string") throw new Error("小记数据无效");
    }
    for (const [date, meta] of Object.entries(data.diary || {})) {
      if (!validDate(date) || !unique(meta.id) || !Number.isSafeInteger(meta.updatedAt) || meta.updatedAt <= 0) {
        throw new Error("小记标识无效");
      }
    }
  }

  return { allowed, record, history, month, describe, workLogs, nextStamp, validate, validId };
})();
if (typeof module !== "undefined") module.exports = Daily;
