const entryDialog = $("#entryDialog");
const entryForm = $("#entryForm");
let recording;
const runStatus = $("#runStatus");
const runElapsed = $("#runElapsed");
const startTaskButton = $("#startTaskButton");
const pauseTaskButton = $("#pauseTaskButton");
const finishTaskButton = $("#finishTaskButton");
const runFeedback = $("#runFeedback");
const entryTiming = $("#entryTiming");
const timingFeedback = $("#entryTimingFeedback");
const entryEditFields = ["minutes", "progress", "category", "content", "output", "blocker", "next", "share"]
  .map(name => entryForm.elements[name]);
let entryBaseline;
let executionLinkLabel = row => row.share === true && row.content.trim() ? "联动状态待核对" : "仅本地";

function renderExecutionLinkLabel(element, row) {
  element.hidden = !row;
  const label = row ? executionLinkLabel(row) : "";
  element.textContent = label;
  element.toggleAttribute("data-written", label === "已写入共享文件");
  element.title = label === "已写入共享文件" ? "按最近一次文件核对显示，不代表工记已导入。" : "";
}

function refreshExecutionLinkLabels() {
  const entries = new Map(state.entries.map(row => [row.id, row]));
  $$("[data-execution-link]").forEach(el => renderExecutionLinkLabel(el, entries.get(el.dataset.executionLink)));
}

function executionLinkMarkup(row) {
  if (!row.id) return "";
  const saved = row.liveStartedAt ? Daily.entry(state, row.taskId, row.date) : row;
  const label = executionLinkLabel(saved);
  return `<small class="entry-link-state" data-execution-link="${escapeHtml(row.id)}"${label === "已写入共享文件" ? ' data-written title="按最近一次文件核对显示，不代表工记已导入。"' : ""}>${escapeHtml(label)}</small>`;
}
$("#editTaskFromEntry").addEventListener("click", () => {
  if (!recording || !canDiscardDraft()) return;
  const task = recording;
  entryDialog.close();
  openTaskModal(task);
});

function showScope() {
  const fields = form.elements;
  const project = getProject(fields.project.value);
  fields.sync.disabled = fields.private.checked;
  $("#scopeHint").textContent = fields.private.checked ? "私密任务不会参与同步。"
    : project && !project.sync ? "所属项目已关闭同步。" : "";
}

function entryMarkup(row, compact = false) {
  const editable = row.id && state.tasks.some(t => t.id === row.taskId);
  const tag = editable ? "button" : "div";
  const displayedTime = formatActualTime(Daily.milliseconds(row));
  const label = compact ? `${row.content || "已开始计时，尚未填写工作内容"}` : Daily.describe(row);
  const info = compact
    ? `<small>${escapeHtml(row.date)} · 当天 ${displayedTime} · 进度 ${row.progress}%</small>`
    : `<small>${escapeHtml(row.project || "未关联项目")} · ${escapeHtml(row.category)}${row.liveStartedAt ? " · 计时中" : editable ? "" : " · 已归档"}</small>`;
  return `<${tag} class="entry-row" ${editable ? `type="button" data-entry="${escapeHtml(row.id)}"` : ""}>
    <span>${info}${escapeHtml(label)}${executionLinkMarkup(row)}</span>${compact ? "" : `<b>${displayedTime} · ${row.progress}%</b>`}</${tag}>`;
}

function renderHistory(task) {
  const area = $("#taskHistory");
  area.hidden = !task;
  area.replaceChildren();
  if (!task) return;
  const rows = Daily.activity(state, task);
  area.innerHTML = `<div class="entry-tools"><strong>执行记录 · ${rows.length}</strong>
    <button class="secondary-button" id="addEntry" type="button"><i data-lucide="pen-line"></i>记进度</button></div>
    <div class="entry-history">${rows.map(row => entryMarkup(row, true)).join("") || '<p class="empty-history">还没有按天记录</p>'}</div>`;
  $("#addEntry").onclick = () => openEntry(task, taskRecordDay(task, activeView === "today" ? activeDate : DAY_KEY));
  renderIcons();
}

function renderEntryHistory(task) {
  const area = $("#entryHistory");
  const rows = Daily.activity(state, task);
  area.hidden = false;
  area.innerHTML = `<div class="entry-tools"><strong>每天的执行记录 · ${rows.length}</strong><span class="entry-tools-hint">按日期独立保存</span></div>
    <div class="entry-history">${rows.map(row => `
      <article class="entry-day">
        <header><button type="button" class="text-button entry-date" data-entry-day="${row.date}" aria-current="${row.date === entryDay ? "date" : "false"}" aria-label="编辑 ${row.date} 的记录" title="编辑当天记录"><i data-lucide="pencil"></i>${escapeHtml(row.date)} · ${escapeHtml(weekdayLabel(row.date))}</button><span>当天 ${formatActualTime(Daily.milliseconds(row))} · 进度 ${row.progress}%</span></header>
        ${executionLinkMarkup(row)}
        ${row.sessions?.length ? `<small>实际时段：${row.sessions.map(session => `${clockLabel(session.start)}–${clockLabel(session.end, row.date)}`).join("、")}</small>` : ""}
        <p>${escapeHtml(row.content || "尚未填写工作内容")}</p>
        ${row.output ? `<small>成果：${escapeHtml(row.output)}</small>` : ""}
        ${row.blocker ? `<small>阻碍：${escapeHtml(row.blocker)}</small>` : ""}
        ${row.next ? `<small>下一步：${escapeHtml(row.next)}</small>` : ""}
      </article>`).join("") || '<p class="empty-history">开始任务后，这里会按天显示你的工作记录。</p>'}</div>`;
  renderIcons();
}

function formatActualTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${formatMinutes(minutes)}${seconds % 60 ? ` ${seconds % 60} 秒` : ""}` : `${seconds} 秒`;
}

const clockLabel = (stamp, day = Daily.localDate(stamp)) => (Daily.localDate(stamp) !== day ? "次日 " : "")
  + new Date(stamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const localTimeInput = stamp => {
  const date = new Date(stamp);
  return `${Daily.localDate(stamp)}T${[date.getHours(), date.getMinutes(), date.getSeconds()].map(value => String(value).padStart(2, "0")).join(":")}`;
};
const normalizeTimeInput = value => value.length === 16 ? `${value}:00` : value;
const readSessionEnd = value => {
  const stamp = new Date(value).getTime();
  return Number.isFinite(stamp) && localTimeInput(stamp) === normalizeTimeInput(value) ? stamp : NaN;
};
const endFields = () => $$("[data-session-start]", entryTiming);
const captureEndEdits = () => endFields().filter(field =>
  normalizeTimeInput(field.value) !== localTimeInput(Number(field.dataset.previousEnd))).map(field => ({
  start: Number(field.dataset.sessionStart), previousEnd: Number(field.dataset.previousEnd), value: field.value,
}));
function fillSessionEnds(row) {
  const sessions = row?.sessions || [];
  entryTiming.hidden = !sessions.length;
  entryTiming.open = false;
  timingFeedback.textContent = "";
  $("#entrySessions").innerHTML = sessions.map((session, index) => `
    <div class="entry-session">
      <time datetime="${new Date(session.start).toISOString()}">第 ${index + 1} 段开始：${clockLabel(session.start)}</time>
      <label class="field-label">第 ${index + 1} 段结束<input type="datetime-local" step="1" value="${localTimeInput(session.end)}"
        data-session-start="${escapeHtml(session.start)}" data-previous-end="${escapeHtml(session.end)}" /></label>
    </div>`).join("");
}
function refreshEntryTime(row = Daily.entry(state, recording.id, entryDay)) {
  $("#entryActualTime").textContent = formatActualTime((row ? Daily.milliseconds(row) : 0) + Daily.activeMilliseconds(recording, entryDay));
}

function refreshRunControls() {
  if (!recording) {
    runStatus.textContent = "任务已删除";
    runElapsed.textContent = "";
    startTaskButton.hidden = pauseTaskButton.hidden = true;
    finishTaskButton.disabled = true;
    return;
  }
  runElapsed.textContent = `累计 ${formatActualTime(Daily.taskMilliseconds(state, recording))}`;
  if (recording.timerStartedAt) {
    runStatus.textContent = `进行中 · 本次开始 ${new Date(recording.timerStartedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;
    startTaskButton.hidden = true;
    pauseTaskButton.hidden = false;
    finishTaskButton.disabled = false;
  } else if (recording.completed) {
    runStatus.textContent = recording.completedAt ? `已完成 · ${new Date(recording.completedAt).toLocaleString("zh-CN")}` : "已完成";
    startTaskButton.hidden = true;
    pauseTaskButton.hidden = true;
    finishTaskButton.disabled = true;
  } else if (recording.firstStartedAt) {
    runStatus.textContent = "已暂停，可继续任务";
    startTaskButton.hidden = false;
    $("#startTaskLabel").textContent = "继续任务";
    pauseTaskButton.hidden = true;
    finishTaskButton.disabled = false;
  } else {
    runStatus.textContent = "尚未开始";
    startTaskButton.hidden = false;
    $("#startTaskLabel").textContent = "开始任务";
    pauseTaskButton.hidden = true;
    finishTaskButton.disabled = false;
  }
}

function persistActivity(change, feedbackElement = runFeedback) {
  const before = structuredClone(state);
  const notify = message => {
    if (!entryDialog.open) return showToast(message);
    feedbackElement.textContent = message;
    if (feedbackElement === timingFeedback) {
      entryTiming.open = true;
      timingFeedback.scrollIntoView({ block: "nearest" });
    }
  };
  try {
    change();
    if (!saveState()) {
      state = before;
      recording = state.tasks.find(task => task.id === recording?.id);
      if (entryDialog.open) notify("执行记录未保存，当前输入仍保留。");
      return false;
    }
  } catch (error) {
    state = before;
    recording = state.tasks.find(task => task.id === recording?.id);
    notify(error.message);
    return false;
  }
  renderTaskTimeline();
  updateSummary();
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
  return true;
}

function openTaskActivity(task, date = DAY_KEY, { focusContent = false } = {}) {
  if (!task) return;
  recording = task;
  $("#saveEntry").disabled = false;
  entryForm.elements.date.disabled = false;
  runFeedback.textContent = "";
  selectEntryDay(date > Daily.localDate() ? Daily.localDate() : date);
  $("#editTaskFromEntry").hidden = !modalBackdrop.hidden;
  entryDialog.showModal();
  entryDialog.scrollTop = 0;
  if (focusContent) entryForm.elements.content.focus({ preventScroll: true });
}

function fillEntry(date) {
  const fields = entryForm.elements;
  const row = Daily.entry(state, recording.id, date);
  fields.date.value = date;
  fields.date.max = Daily.localDate();
  const manualMs = row?.adjustmentMs ?? (row?.minutes || 0) * 60000;
  fields.minutes.value = manualMs ? Math.round(manualMs / 60000) : "";
  fields.progress.value = row?.progress ?? recording.progress;
  for (const name of ["category", "content", "output", "blocker", "next"]) fields[name].value = row?.[name] || "";
  fields.share.checked = (row?.share ?? Daily.allowed(state, recording, row?.projectId)) === true;
  $("#entryMode").textContent = row ? "编辑执行记录" : "新建执行记录";
  $("#saveEntryLabel").textContent = row ? "保存修改" : "保存记录";
  $("#entryName").textContent = recording.title;
  $("#entryDayLabel").textContent = `${dateLabel(date)} · ${weekdayLabel(date)}`;
  updateEntrySyncHint(row);
  const syncState = $("#entrySyncState");
  syncState.dataset.executionLink = row?.id || "";
  renderExecutionLinkLabel(syncState, row);
  refreshEntryTime(row);
  fillSessionEnds(row);
}

function updateEntrySyncHint(row = Daily.entry(state, recording.id, entryDay)) {
  const fields = entryForm.elements;
  const restriction = Daily.syncRestriction(state, recording, row?.projectId);
  fields.share.disabled = Boolean(restriction);
  if (restriction) fields.share.checked = false;
  const explanations = {
    private: "私密任务的记录不会同步。",
    task: "任务未授权同步。请在「编辑任务」中勾选「允许同步执行记录」。",
    project: "所属项目未开放同步，或该项目已不存在。",
  };
  $("#entryHint").textContent = explanations[restriction]
    || (!fields.content.value.trim() ? "还没有工作内容，计时草稿不会同步。"
      : !fields.share.checked ? "这条记录未授权同步。"
        : row?.share ? "此记录已授权同步。" : "保存后，这条记录可参与同步。");
}

let entryDirty = false;
let minutesDirty = false;
let entryDay;
const canDiscardDraft = () => !entryDirty || confirm("放弃尚未保存的执行记录？");
function selectEntryDay(date) {
  entryDay = date;
  entryDirty = minutesDirty = false;
  fillEntry(date);
  entryBaseline = readFields(entryEditFields);
  renderEntryHistory(recording);
  refreshRunControls();
}

function captureEntryEditor() {
  if (!entryDialog.open || !recording) return null;
  return { id: recording.id, day: entryDay, date: entryForm.elements.date.value,
    edits: fieldChanges(entryEditFields, entryBaseline), minutesDirty, entryDirty,
    endEdits: captureEndEdits(), timingOpen: entryTiming.open };
}

function reloadEntryEditor(draft) {
  if (!draft) return;
  recording = state.tasks.find(task => task.id === draft.id);
  if (!recording) {
    refreshRunControls();
    $("#entryHistory").replaceChildren();
    $("#saveEntry").disabled = true;
    $("#editTaskFromEntry").hidden = true;
    entryForm.elements.date.disabled = true;
    endFields().forEach(field => { field.disabled = true; });
    runFeedback.textContent = "此任务已被删除。输入仍保留，可复制到其他任务的执行记录。";
    return;
  }
  selectEntryDay(draft.day);
  applyFields(entryEditFields, draft.edits);
  updateEntrySyncHint();
  entryForm.elements.date.value = draft.date;
  entryDirty = draft.entryDirty;
  minutesDirty = draft.minutesDirty;
  if (draft.timingOpen && !entryTiming.hidden) entryTiming.open = true;
  let timingConflict = false;
  const byStart = new Map(endFields().map(field => [Number(field.dataset.sessionStart), field]));
  for (const edit of draft.endEdits) {
    const field = byStart.get(edit.start);
    if (Number(field?.dataset.previousEnd) === edit.previousEnd) field.value = edit.value;
    else timingConflict = true;
  }
  runFeedback.textContent = draftReloadedMessage;
  if (timingConflict) runFeedback.textContent += " 另一个页面修改了计时时段，请重新核对结束时间。";
}

function openEntry(task, date) {
  if (!modalBackdrop.hidden && taskDirty) {
    return showToast("请先保存任务修改，再记进度");
  }
  openTaskActivity(task, date);
}

let taskDirty = false;
form.addEventListener("input", () => { taskDirty = true; });
form.elements.project.addEventListener("change", () => {
  if (!form.elements.taskId.value) form.elements.sync.checked = !!getProject(form.elements.project.value)?.sync;
  showScope();
});
form.elements.private.addEventListener("change", showScope);
entryForm.addEventListener("input", e => {
  if (e.target !== entryForm.elements.date) entryDirty = true;
  if (e.target === entryForm.elements.minutes) minutesDirty = true;
  if (recording && ["share", "content"].includes(e.target.name)) updateEntrySyncHint();
  if (e.target.matches("[data-session-start]")) timingFeedback.textContent = "";
});
entryForm.elements.date.addEventListener("change", e => {
  if (!recording || !e.target.validity.valid || e.target.value === entryDay) return;
  if (!canDiscardDraft()) {
    e.target.value = entryDay;
    return;
  }
  selectEntryDay(e.target.value);
});
$$("[data-dismiss]", entryDialog).forEach(b => b.onclick = () => { if (canDiscardDraft()) entryDialog.close(); });
entryDialog.addEventListener("cancel", event => { if (!canDiscardDraft()) event.preventDefault(); });
$("#entryHistory").addEventListener("click", event => {
  const date = event.target.closest("[data-entry-day]")?.dataset.entryDay;
  if (!date || !recording) return;
  if (date !== entryDay) {
    if (!canDiscardDraft()) return;
    selectEntryDay(date);
  }
  $("#entryDayLabel").scrollIntoView({ block: "start" });
  entryForm.elements.content.focus({ preventScroll: true });
});

function formInput() {
  const input = Object.fromEntries(new FormData(entryForm));
  const { minutes, ...fields } = input;
  return { ...fields, adjustmentMinutes: minutesDirty ? Number(minutes) : undefined,
    progress: Number(input.progress), share: entryForm.elements.share.disabled ? undefined : input.share === "on",
    endEdits: captureEndEdits().map(({ start, previousEnd, value }) => ({ start, previousEnd, end: readSessionEnd(value) })) };
}

function runTaskAction(task, action, { draft, now = Date.now() } = {}) {
  if (task.completed || (action === "pause" && !task.timerStartedAt)
    || (action === "start" && task.timerStartedAt)) return false;
  const resuming = Boolean(task.firstStartedAt);
  let paused = [];
  if (!persistActivity(() => {
    if (action === "pause" || (action === "finish" && draft)) {
      Daily.pause(state, task, newId, now, action === "finish" ? "completed" : "paused");
    }
    if (draft) {
      const today = Daily.localDate(now);
      const progress = action === "finish" && draft.date === today ? 100
        : action === "pause" && draft.date === today ? Math.min(draft.progress, 99) : draft.progress;
      Daily.record(state, task, { ...draft, progress, allowDraft: true }, newId, now);
    }
    if (action === "start") paused = Daily.start(state, task, newId, now);
    if (action === "finish") Daily.finish(state, task, newId, now);
  }, draft?.endEdits.length ? timingFeedback : runFeedback)) return false;
  const message = action === "start"
    ? `${resuming ? "已继续任务" : "已开始计时"}${paused.length ? `，已自动暂停「${paused[0].title}」` : ""}`
    : action === "pause" ? "已暂停，实际用时已保存" : "已完成，实际用时已保存";
  if (entryDialog.open) runFeedback.textContent = message;
  else showToast(message);
  return true;
}

function applyRun(action) {
  if (!recording) return;
  const now = Date.now();
  const today = Daily.localDate(now);
  const keepDraft = entryDirty && action === "start" && entryDay === today;
  const draft = entryDirty && !keepDraft ? formInput() : undefined;
  if (draft && draft.date !== entryDay) {
    runFeedback.textContent = "请先确认工作记录日期";
    return;
  }
  if (draft && !entryForm.reportValidity()) return;
  if (!runTaskAction(recording, action, { draft, now })) return;
  if (keepDraft) {
    renderEntryHistory(recording);
    refreshRunControls();
  } else {
    selectEntryDay(action === "pause" ? entryDay : today);
  }
}

startTaskButton.addEventListener("click", () => {
  applyRun("start");
});
pauseTaskButton.addEventListener("click", () => {
  applyRun("pause");
});
finishTaskButton.addEventListener("click", () => {
  applyRun("finish");
});
document.addEventListener("click", e => {
  const button = e.target.closest("[data-entry]");
  if (!button) return;
  const row = state.entries.find(r => r.id === button.dataset.entry);
  if (row) openEntry(state.tasks.find(t => t.id === row.taskId), row.date);
});
entryForm.addEventListener("submit", e => {
  e.preventDefault();
  if (!recording) return;
  const input = formInput();
  const editing = Boolean(Daily.entry(state, recording.id, entryDay));
  if (!persistActivity(() => {
    if (input.date !== entryDay) throw new Error("请重新选择记录日期");
    Daily.record(state, recording, { ...input, allowDraft: true }, newId);
  }, input.endEdits.length ? timingFeedback : runFeedback)) return;
  entryDirty = minutesDirty = false;
  entryDialog.close();
  if (!modalBackdrop.hidden && form.elements.taskId.value === recording.id) {
    if (!taskDirty) {
      form.elements.progress.value = recording.progress;
      taskBaseline = readFields(taskEditFields);
    }
    renderHistory(recording);
    $("#addEntry").focus({ preventScroll: true });
  } else if (activeView === "today") {
    $(`.timeline [data-task-id="${CSS.escape(recording.id)}"] [data-task-action="record"]`)?.focus({ preventScroll: true });
  }
  showToast(`${input.date} 的执行记录${editing ? "已更新" : "已保存"}`);
});
let lastHistoryMinute = -1;
setInterval(() => {
  if (!entryDialog.open || !recording) return;
  entryForm.elements.date.max = Daily.localDate();
  refreshRunControls();
  refreshEntryTime();
  const minute = Math.floor(Date.now() / 60000);
  if (recording.timerStartedAt && minute !== lastHistoryMinute) {
    lastHistoryMinute = minute;
    renderEntryHistory(recording);
  }
}, 1000);
