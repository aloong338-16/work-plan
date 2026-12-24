// A work day is local calendar time. No UTC conversion for report boundaries.
const Daily = (() => {
  const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const text = value => typeof value === "string" ? value.trim() : "";
  const nextStamp = previous => Math.max(Date.now(), (previous || 0) + 1);
  const entry = (state, id, date) => state.entries.find(row => row.taskId === id && row.date === date);
  const history = (state, id) => state.entries.filter(row => row.taskId === id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const validStamp = value => Number.isSafeInteger(value) && value > 0
    && Number.isFinite(new Date(value).getTime());
  const localDate = (stamp = Date.now()) => {
    const date = new Date(stamp);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const sessionMilliseconds = row => (row.sessions || []).reduce((sum, session) => sum + session.end - session.start, 0);
  const milliseconds = row => (row.adjustmentMs ?? row.minutes * 60000) + sessionMilliseconds(row)
    + (row.liveMilliseconds || 0);
  const dayBounds = day => {
    const start = new Date(`${day}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setHours(0, 0, 0, 0);
    return [+start, +end];
  };
  function activeMilliseconds(task, day, now = Date.now()) {
    if (!task.timerStartedAt) return 0;
    const [start, end] = dayBounds(day);
    return Math.max(0, Math.min(end, now) - Math.max(start, task.timerStartedAt));
  }

  function slices(start, end) {
    const result = [];
    while (start < end) {
      const date = new Date(start);
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
      const stop = Math.min(end, midnight);
      result.push({ date: localDate(start), start, end: stop });
      start = stop;
    }
    return result;
  }

  function ensureRow(state, task, date, makeId) {
    let row = entry(state, task.id, date);
    if (!row) {
      const project = state.projects.find(p => p.id === task.projectId);
      const stamp = nextStamp();
      row = {
        id: makeId("run"), taskId: task.id, createdAt: stamp, updatedAt: stamp, date,
        title: task.title, projectId: task.projectId || "", project: project?.name || "",
        projectStart: project?.startDate || "", projectDue: project?.dueDate || "",
        plannedDate: task.date, start: task.start, end: task.end, plannedMinutes: task.durationMinutes,
        minutes: 0, progress: task.progress || 0, category: "其他", content: "", output: "", blocker: "", next: "",
      };
      state.entries.push(row);
    }
    row.adjustmentMs ??= row.minutes * 60000;
    row.sessions ||= [];
    return row;
  }

  function activity(state, task, now = Date.now()) {
    const rows = history(state, task.id).map(row => ({ ...row }));
    if (task.timerStartedAt) {
      for (const slice of slices(task.timerStartedAt, now)) {
        let row = rows.find(item => item.date === slice.date);
        if (!row) {
          row = { taskId: task.id, title: task.title, date: slice.date, minutes: 0,
            plannedDate: task.date, start: task.start, end: task.end,
            project: state.projects.find(project => project.id === task.projectId)?.name || "",
            category: "其他", progress: task.progress || 0, content: "", sessions: [] };
          rows.push(row);
        }
        row.liveMilliseconds = slice.end - slice.start;
        row.liveStartedAt = slice.start;
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }

  function taskMilliseconds(state, task, now = Date.now()) {
    return history(state, task.id).reduce((sum, row) => sum + milliseconds(row), 0)
      + (task.timerStartedAt ? Math.max(0, now - task.timerStartedAt) : 0);
  }

  function pause(state, task, makeId, now = Date.now(), reason = "paused") {
    if (!task.timerStartedAt) return;
    if (now < task.timerStartedAt) throw new Error("系统时间早于开始时间，请检查系统时钟");
    for (const slice of slices(task.timerStartedAt, now)) {
      const row = ensureRow(state, task, slice.date, makeId);
      row.sessions.push({ start: slice.start, end: slice.end, reason: slice.end < now ? "midnight" : reason });
      row.minutes = Math.round(milliseconds(row) / 60000);
      row.updatedAt = nextStamp(row.updatedAt);
    }
    task.timerStartedAt = null;
    task.lastStoppedAt = now;
    task.updatedAt = new Date(now).toISOString();
  }

  function countsLiveTime(task, date, now = Date.now()) {
    return !!task?.timerStartedAt && date >= localDate(task.timerStartedAt)
      && date <= localDate(Math.max(now, task.timerStartedAt));
  }

  function removeEntry(state, taskId, date, makeId, now = Date.now()) {
    const task = state.tasks.find(item => item.id === taskId);
    const matches = row => row.taskId === taskId && row.date === date;
    const live = countsLiveTime(task, date, now);
    if (!live && !state.entries.some(matches)) return false;
    if (live) pause(state, task, makeId, now);
    state.entries = state.entries.filter(row => !matches(row));
    return true;
  }

  function start(state, task, makeId, now = Date.now()) {
    if (task.timerStartedAt) return [];
    const paused = state.tasks.filter(item => item.timerStartedAt && item.id !== task.id);
    paused.forEach(item => pause(state, item, makeId, now));
    task.progress = Math.min(task.progress || 0, 99);
    task.completed = false;
    task.completedAt = null;
    task.firstStartedAt ||= now;
    task.timerStartedAt = now;
    task.progressDate = localDate(now);
    task.updatedAt = new Date(now).toISOString();
    const row = ensureRow(state, task, localDate(now), makeId);
    row.progress = task.progress;
    row.updatedAt = nextStamp(row.updatedAt);
    return paused;
  }

  function finish(state, task, makeId, now = Date.now()) {
    pause(state, task, makeId, now, "completed");
    const row = ensureRow(state, task, localDate(now), makeId);
    row.progress = 100;
    row.updatedAt = nextStamp(row.updatedAt);
    Object.assign(task, { progress: 100, completed: true, completedAt: now,
      progressDate: localDate(now), updatedAt: new Date(now).toISOString() });
  }

  function syncRestriction(state, task, snapshotProject = task?.projectId) {
    if (!task) return "missing";
    if (task.private) return "private";
    if (task.sync !== true) return "task";
    if ([task.projectId, snapshotProject].some(id =>
      id && !state.projects.some(p => p.id === id && p.sync === true))) return "project";
    return null;
  }

  const allowed = (state, task, snapshotProject) => !syncRestriction(state, task, snapshotProject);

  function reviseSessionEnds(state, task, row, edits, now) {
    const sessions = row?.sessions || [];
    const byStart = new Map(sessions.map(session => [session.start, session]));
    const changes = new Map();
    const [dayStart, dayEnd] = dayBounds(row?.date);
    for (const { start, previousEnd, end } of edits) {
      const session = byStart.get(start);
      if (!session || session.end !== previousEnd || changes.has(start)) {
        throw new Error("计时时段已变化，请重新核对后修改。");
      }
      if (end === previousEnd) continue;
      if (!validStamp(end) || end <= start || end > now || start < dayStart || end > dayEnd) {
        throw new Error("结束时间须晚于开始，不得超出当日或晚于现在。午夜可填次日 00:00。");
      }
      changes.set(start, end);
    }
    const revised = sessions.map(session => changes.has(session.start) ? {
      ...session, end: changes.get(session.start), reason: session.reason === "midnight" ? "paused" : session.reason,
    } : session);
    const overlaps = (session, others) => others.some(other => session.start < other.end && other.start < session.end);
    for (const session of revised) {
      if (!changes.has(session.start)) continue;
      if (overlaps(session, revised.filter(other => other !== session))
        || state.entries.some(other => other !== row && overlaps(session, other.sessions || []))
        || state.tasks.some(other => other.timerStartedAt && session.end > other.timerStartedAt)) {
        throw new Error("调整后的时段与其他已记录或进行中的计时重叠。");
      }
    }
    if (!changes.size) return;
    row.sessions = revised;
    const { lastStoppedAt, completedAt } = task;
    for (const [start, end] of changes) {
      const before = byStart.get(start);
      if (before.end === lastStoppedAt) task.lastStoppedAt = end;
      if (before.reason === "completed" && before.end === completedAt) task.completedAt = end;
    }
    if (lastStoppedAt !== task.lastStoppedAt || completedAt !== task.completedAt) task.updatedAt = new Date(now).toISOString();
  }

  function record(state, task, input, makeId, now = Date.now()) {
    const { date, minutes, adjustmentMinutes, progress, endEdits } = input;
    const validMinutes = value => value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= 1440);
    if (!validDate(date) || date > localDate(now) || (!input.allowDraft && !text(input.content))
      || !validMinutes(minutes) || !validMinutes(adjustmentMinutes)
      || !Number.isInteger(progress) || progress < 0 || progress > 100) {
      throw new Error("请检查日期、实际用时、进度和工作内容");
    }
    const rows = history(state, task.id);
    const latest = (!rows.length || date >= rows[0].date) && (!task.progressDate || date >= task.progressDate);
    if (endEdits?.length) reviseSessionEnds(state, task, entry(state, task.id, date), endEdits, now);
    if (latest && progress === 100 && task.timerStartedAt) pause(state, task, makeId, now, "completed");
    const row = ensureRow(state, task, date, makeId);
    if (adjustmentMinutes !== undefined) row.adjustmentMs = adjustmentMinutes * 60000;
    else if (minutes !== undefined) {
      row.adjustmentMs = Math.max(0, minutes * 60000 - sessionMilliseconds(row) - activeMilliseconds(task, date, now));
    }
    const updatedAt = nextStamp(row.updatedAt);
    const content = text(input.content);
    const share = allowed(state, task, row.projectId) ? (input.share ?? row.share ?? true) === true
      : content || row.share != null ? false : undefined;
    Object.assign(row, {
      minutes: Math.round(milliseconds(row) / 60000), progress, updatedAt, content, category: text(input.category) || "其他",
      output: text(input.output), blocker: text(input.blocker), next: text(input.next), share,
    });
    if (latest) {
      Object.assign(task, { progress, completed: progress === 100, progressDate: date,
        completedAt: progress === 100 ? task.completedAt || now : null, updatedAt: new Date(updatedAt).toISOString() });
    }
    return row;
  }

  function month(state, prefix) {
    const timedIds = new Set(state.tasks.filter(task => task.timerStartedAt).map(task => task.id));
    const entries = [...state.entries.filter(row => !timedIds.has(row.taskId)),
      ...state.tasks.filter(task => timedIds.has(task.id)).flatMap(task => activity(state, task))]
      .filter(row => row.date.startsWith(prefix)).map(row => ({ ...row, minutes: Math.round(milliseconds(row) / 60000) }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const latest = new Map(entries.map(row => [row.taskId, row]));
    const days = new Set(entries.map(row => row.date));
    for (const [day, note] of Object.entries(state.logs)) {
      if (day.startsWith(prefix) && text(note)) days.add(day);
    }
    const actualMilliseconds = entries.reduce((total, row) => total + milliseconds(row), 0);
    return {
      entries, days: [...days].sort(), actualMilliseconds, minutes: Math.round(actualMilliseconds / 60000),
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
    const { days } = month(state, prefix);
    const entries = state.entries.filter(row => row.date.startsWith(prefix));
    const logs = entries.filter(row => row.share === true && text(row.content) && allowed(state, tasks.get(row.taskId), row.projectId))
      .map(row => ({
        id: row.id, taskId: row.taskId, date: row.date, project: row.project, category: row.category,
        content: describe(row), durationSeconds: Math.floor(milliseconds(row) / 1000), progress: row.progress,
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
      || !Array.isArray(data.entries ?? []) || (data.version || 0) > 6) throw new Error("备份版本或格式不支持");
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
      for (const field of ["timerStartedAt", "firstStartedAt", "lastStoppedAt", "completedAt"]) {
        if (t[field] != null && !validStamp(t[field])) throw new Error("任务计时数据无效");
      }
      if (t.timerStartedAt && t.completed) throw new Error("已完成任务的计时数据无效");
    }
    if (data.tasks.filter(t => t.timerStartedAt).length > 1) throw new Error("备份包含多个同时计时的任务");
    for (const row of data.entries || []) {
      const pair = `${row.taskId}:${row.date}`;
      if (!unique(row.id) || pairs.has(pair) || !validId(row.taskId) || !validDate(row.date)
        || !text(row.title) || typeof row.content !== "string" || (!text(row.content) && !Array.isArray(row.sessions))
        || !Number.isSafeInteger(row.updatedAt) || row.updatedAt <= 0
        || !Number.isSafeInteger(row.minutes) || row.minutes < 0
        || !Number.isSafeInteger(row.minutes * 60000)
        || !Number.isInteger(row.progress) || row.progress < 0 || row.progress > 100
        || !["project", "category", "output", "blocker", "next"].every(k => typeof row[k] === "string")) {
        throw new Error("执行记录无效或同日重复");
      }
      if (row.sessions !== undefined) {
        if (!Array.isArray(row.sessions) || !Number.isSafeInteger(row.adjustmentMs)
          || !Number.isSafeInteger(milliseconds(row)) || milliseconds(row) < 0) throw new Error("计时明细无效");
        let previousEnd = 0;
        for (const session of row.sessions) {
          if (!validStamp(session.start) || !validStamp(session.end) || session.start >= session.end
            || session.start < previousEnd) throw new Error("计时时段无效或重叠");
          previousEnd = session.end;
        }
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

  return { allowed, syncRestriction, entry, record, history, month, describe, workLogs, nextStamp, validate, validId,
    localDate, activity, milliseconds, taskMilliseconds, activeMilliseconds, start, pause, finish, countsLiveTime, removeEntry };
})();
if (typeof module !== "undefined") module.exports = Daily;
