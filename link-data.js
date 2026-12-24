const LinkData = (() => {
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const text = value => typeof value === "string" && !!value.trim();
  const stamp = value => Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
  const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
  const reasons = ["paused", "completed", "midnight", "unknown"];
  const isNote = row => row.kind === "note" || (row.kind == null && row.id === row.taskId && row.category === "每日小记");
  const sameRecord = (a, b) => Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(key => key === "updatedAt" || JSON.stringify(a[key]) === JSON.stringify(b[key]));

  function parse(raw) {
    let doc;
    try { doc = raw.trim() ? JSON.parse(raw) : {}; }
    catch { throw new Error("联动文件的 JSON 已损坏，未写入。"); }
    if (isObject(doc) && !Object.keys(doc).length) return null;
    if (doc?.type !== "work-link" || doc.version !== 1 || !Daily.validId(doc.linkId)
      || !["workPlan", "gongji"].includes(doc.createdBy) || !isObject(doc.accounts)
      || !doc.accounts[doc.createdBy] || !text(doc.createdAt) || !Number.isFinite(Date.parse(doc.createdAt))
      || !Array.isArray(doc.workLogs) || (doc.workLogs.length && !doc.accounts.workPlan)) {
      throw new Error("不是支持的联动文件。请选择 work-link v1 文件，不要选择个人数据或备份。");
    }
    for (const key of ["workPlan", "gongji"]) {
      const account = doc.accounts[key];
      if (account != null && (!isObject(account) || !Daily.validId(account.userId) || !text(account.username))) {
        throw new Error("联动文件的账号信息无效，未写入。");
      }
    }
    const ids = new Set();
    for (const row of doc.workLogs) {
      if (!Daily.validId(row?.id) || ids.has(row.id) || !Daily.validId(row.taskId) || !date(row.date)
        || !text(row.content) || !Number.isSafeInteger(row.durationSeconds) || row.durationSeconds < 0
        || !Number.isFinite(row.progress) || row.progress < 0 || row.progress > 100
        || !["in_progress", "completed"].includes(row.status) || !stamp(row.updatedAt)
        || !["project", "category", "taskTitle"].every(key => row[key] == null || typeof row[key] === "string")
        || (row.kind != null && !["execution", "note"].includes(row.kind))) {
        throw new Error("联动记录格式不正确或 ID 重复，未写入。");
      }
      if (row.sessions != null) {
        let last = 0;
        if (!Array.isArray(row.sessions) || row.sessions.some(session => {
          if (!stamp(session?.startAt) || !stamp(session.endAt) || session.startAt < last
            || session.startAt >= session.endAt || !reasons.includes(session.endReason)) return true;
          last = session.endAt;
          return false;
        })) throw new Error("联动记录的实际工作时段无效，未写入。");
      }
      ids.add(row.id);
    }
    return doc;
  }

  const account = ({ id, username }) => ({ userId: id, username });
  const create = (linkId, owner, now = new Date()) => ({
    type: "work-link", version: 1, linkId, createdBy: "workPlan", createdAt: now.toISOString(),
    accounts: { workPlan: account(owner), gongji: null }, workLogs: [],
  });

  function executionScope(state) {
    const tasks = new Map(state.tasks.map(task => [task.id, task]));
    const included = [];
    const skipped = { task: 0, project: 0, share: 0, content: 0, private: 0, missing: 0 };
    for (const row of state.entries) {
      const reason = executionRestriction(state, tasks.get(row.taskId), row);
      if (reason) skipped[reason]++;
      else included.push(row);
    }
    return { included, skipped };
  }

  function executionRestriction(state, task, row) {
    return !text(row.content) ? "content" : Daily.syncRestriction(state, task, row.projectId)
      || (row.share !== true ? "share" : null);
  }

  function executionRecord(row) {
    return {
      id: row.id, taskId: row.taskId, kind: "execution", date: row.date,
      project: row.project, category: row.category, taskTitle: row.title, content: Daily.describe(row),
      durationSeconds: Math.floor(Daily.milliseconds(row) / 1000),
      progress: row.progress, status: row.progress === 100 ? "completed" : "in_progress",
      sessions: (row.sessions || []).map(({ start, end, reason }) => ({
        startAt: start, endAt: end, endReason: reasons.includes(reason) ? reason : "unknown",
      })),
      updatedAt: row.updatedAt,
    };
  }

  function note(state, day) {
    const meta = state.diary[day];
    const content = state.logs[day]?.trim();
    if (!meta || !content) return null;
    return {
      id: meta.id, taskId: meta.id, kind: "note", date: day, project: "", category: "每日小记", content,
      durationSeconds: 0, progress: 100, status: "completed", sessions: [], updatedAt: meta.updatedAt,
    };
  }

  function snapshot(doc, state, noteAction, revision) {
    const old = new Map(doc.workLogs.map(row => [row.id, row]));
    const versioned = row => {
      const previous = old.get(row.id);
      if (previous && sameRecord(row, previous)) return previous;
      return { ...row, updatedAt: Math.max(row.updatedAt, revision) };
    };
    const entries = executionScope(state).included.map(executionRecord);
    const notes = doc.workLogs.filter(row => isNote(row) && note(state, row.date)?.id === row.id);
    if (noteAction) {
      const row = note(state, noteAction.day);
      if (!row) throw new Error("请先保存这条小记。");
      const index = notes.findIndex(item => item.id === row.id);
      if (index !== -1) notes.splice(index, 1);
      if (!noteAction.retract) notes.push(versioned(row));
      const allowedIds = new Set(entries.map(entry => entry.id));
      return { ...doc, workLogs: [...doc.workLogs.filter(row => !isNote(row) && allowedIds.has(row.id)), ...notes] };
    }
    return { ...doc, workLogs: [...entries.map(versioned), ...notes] };
  }

  return { parse, create, account, executionScope, executionRestriction, executionRecord, sameRecord, note, isNote, snapshot };
})();
if (typeof module !== "undefined") module.exports = LinkData;
