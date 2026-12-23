const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STORAGE_KEY = "lumen-work-plan-v2";
const STORAGE_VERSION = 4;
const dateKey = (date) => {
  const value = date instanceof Date ? date : new Date(`${date}T12:00:00`);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const DAY_KEY = dateKey(new Date());
const palette = ["cyan", "violet", "amber", "slate"];
// Several records may be created in the same clock tick.
let nextLocalId = 0;
const newId = (kind) => `${kind}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${++nextLocalId}`}`;
const emptyState = () => ({
  version: STORAGE_VERSION,
  day: DAY_KEY,
  tasks: [],
  projects: [],
  logs: {},
  entries: [],
  diary: {},
  linkId: newId("plan"),
  focus: false,
  focusStartedAt: null,
  focusElapsed: 0,
  syncSettings: { endpoint: "" },
});

const normalizeState = (stored) => {
    if (stored && Array.isArray(stored.tasks) && Array.isArray(stored.projects)) {
      const next = { ...emptyState(), ...stored };
      next.version = STORAGE_VERSION;
      next.day = DAY_KEY;
      next.syncSettings = { endpoint: String(stored.syncSettings?.endpoint || "") };
      if (!Daily.validId(next.linkId)) next.linkId = newId("plan");
      delete next.sync;
      delete next.note;
      next.diary = { ...stored.diary };
      next.entries = stored.entries || [];
      next.logs = { ...(stored.logs || {}) };
      const fallbackDate = stored.note && stored.day ? stored.day : DAY_KEY;
      if (stored.note && !Object.keys(next.logs).length) next.logs[fallbackDate] = stored.note;
      next.tasks = next.tasks.map((task) => ({
        ...task,
        date: task.date || stored.day || DAY_KEY,
        progress: task.completed ? 100 : Math.max(0, Math.min(100, Number(task.progress) || 0)),
        durationMinutes: Number(task.durationMinutes) || null,
        updatedAt: task.updatedAt || null,
      }));
      next.projects = next.projects.map((project, index) => ({
        ...project,
        id: project.id || `project-migrated-${index}`,
        name: project.name || "未命名项目",
        color: palette.includes(project.color) ? project.color : palette[index % palette.length],
        startDate: project.startDate || "",
        dueDate: project.dueDate || "",
        updatedAt: project.updatedAt || null,
      }));
      return next;
    }
  return emptyState();
};

let lastSaved;
let state = emptyState();
try {
  lastSaved = localStorage.getItem(STORAGE_KEY);
  if (lastSaved) state = normalizeState(JSON.parse(lastSaved));
} catch {
  lastSaved = undefined;
}
let activeView = "today";
let activeProjectId = null;
let activeDate = DAY_KEY;
let taskFilter = "all";
const saveState = () => {
  state.version = STORAGE_VERSION;
  state.day = DAY_KEY;
  try {
    if (lastSaved === undefined || localStorage.getItem(STORAGE_KEY) !== lastSaved) {
      throw new Error("存储不可用或数据已在别处修改，请备份后刷新");
    }
    const raw = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, raw);
    lastSaved = raw;
    return true;
  } catch (err) {
    showToast(err.name === "Error" ? err.message : "数据保存失败，请先导出备份");
    return false;
  }
};

const toast = $("#toast");
let toastTimer;
const showToast = (message) => {
  toast.querySelector("span").textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
};

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const renderIcons = () => {
  if (window.lucide) lucide.createIcons();
};

const dateObject = (date) => new Date(`${date}T12:00:00`);
const dateLabel = (date) => {
  const value = dateObject(date);
  return `${value.getFullYear()}年 ${String(value.getMonth() + 1).padStart(2, "0")}月 ${String(value.getDate()).padStart(2, "0")}日`;
};
const weekdayLabel = (date) => new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(dateObject(date));
const mondayOf = (date) => {
  const value = dateObject(date);
  const day = value.getDay() || 7;
  value.setDate(value.getDate() - day + 1);
  return value;
};
const dayTasks = (date = activeDate) => state.tasks
  .filter((task) => (task.date || DAY_KEY) === date)
  .filter((task) => taskFilter === "all" || (taskFilter === "incomplete" ? !(task.completed || Number(task.progress) >= 100) : taskFilter === "completed" ? (task.completed || Number(task.progress) >= 100) : taskFilter === task.projectId));
const monthPrefix = (date = activeDate) => date.slice(0, 7);
const monthTasks = (date = activeDate) => state.tasks.filter((task) => (task.date || DAY_KEY).startsWith(monthPrefix(date)));
const monthLogs = (date = activeDate) => Object.entries(state.logs)
  .filter(([key, value]) => key.startsWith(monthPrefix(date)) && String(value || "").trim())
  .sort(([a], [b]) => a.localeCompare(b));
const markdownLine = (value) => String(value || "")
  .replace(/\r\n/g, "\n")
  .replace(/\r/g, "\n")
  .replace(/\|/g, "\\|")
  .trim();
const buildMonthlyReport = (date = activeDate) => {
  const logs = new Map(monthLogs(date));
  const actual = Daily.month(state, monthPrefix(date));
  const tasks = monthTasks(date);
  const dates = [...new Set([
    ...actual.days,
    ...tasks.map((task) => task.date || DAY_KEY),
  ])].sort();
  const monthName = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(dateObject(date));
  const totalMinutes = tasks.reduce((sum, task) => sum + taskMinutes(task), 0);
  const lines = [
    `# ${monthName}工作汇报`,
    "",
    `- 有记录的工作日：${actual.days.length}`,
    `- 按月内最后一次记录完成：${actual.completed}/${actual.count}`,
    `- 实际投入：${formatMinutes(actual.minutes)}`,
    `- 计划投入：${Math.floor(totalMinutes / 60)}h${totalMinutes % 60 ? ` ${totalMinutes % 60}m` : ""}`,
    "",
  ];

  if (!dates.length) {
    lines.push("本月还没有工作记录或任务安排。");
    return lines.join("\n");
  }

  dates.forEach((day) => {
    const dayTasksForReport = tasks
      .filter((task) => (task.date || DAY_KEY) === day)
      .sort((a, b) => (a.start || "").localeCompare(b.start || ""));
    lines.push(`## ${dateLabel(day)}（${weekdayLabel(day)}）`, "");
    const rows = actual.entries.filter(row => row.date === day);
    if (rows.length) {
      lines.push("### 当日执行", "");
      for (const row of rows) {
        lines.push(`- **${markdownLine(row.title)}** · ${markdownLine(row.project || "未关联项目")} · ${markdownLine(row.category)} · ${row.progress}% · 实际 ${formatMinutes(row.minutes)}`,
          `  - 原计划：${row.plannedDate} ${row.start}-${row.end}`,
          `  - ${markdownLine(row.content)}`);
        for (const [label, value] of [["成果", row.output], ["阻碍", row.blocker], ["下一步", row.next]]) {
          if (value) lines.push(`  - ${label}：${markdownLine(value)}`);
        }
      }
      lines.push("");
    }
    if (logs.has(day)) {
      lines.push("### 工作记录", "", markdownLine(logs.get(day)), "");
    }
    if (dayTasksForReport.length) {
      lines.push("### 当前计划（不计入实际投入）", "");
      dayTasksForReport.forEach((task) => {
        const project = getProject(task.projectId);
        const details = [
          task.start && task.end ? `${task.start}-${task.end}` : "",
          task.duration || "",
          project ? `项目：${markdownLine(project.name)}` : "未关联项目",
        ].filter(Boolean).join(" · ");
        lines.push(`- **${markdownLine(task.title)}**（${details}）`);
      });
      lines.push("");
    }
  });

  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
};

const durationToMinutes = (duration) => {
  const custom = /^(\d+) 小时(?: (\d+) 分钟)?$/.exec(duration);
  if (custom) return Number(custom[1]) * 60 + Number(custom[2] || 0);
  const minutes = /^(\d+) 分钟$/.exec(duration);
  if (minutes) return Number(minutes[1]);
  return ({
  "30 分钟": 30,
  "1 小时": 60,
  "1 小时 30 分钟": 90,
  "2 小时": 120,
  "1h": 60,
  "1h 20m": 80,
  "1h 30m": 90,
  "2h": 120,
  }[duration] || 60);
};

const taskMinutes = (task) => Number(task.durationMinutes) || durationToMinutes(task.duration);
const timeToMinutes = (time) => {
  const [hours, minutes] = String(time || "00:00").split(":").map(Number);
  return (hours * 60) + minutes;
};
const minutesToTime = (minutes) => {
  const safeMinutes = Math.max(0, Math.min((24 * 60) - 1, minutes));
  return `${String(Math.floor(safeMinutes / 60)).padStart(2, "0")}:${String(safeMinutes % 60).padStart(2, "0")}`;
};
const formatMinutes = (minutes) => {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${remainder} 分钟`;
  if (!remainder) return `${hours} 小时`;
  return `${hours} 小时 ${remainder} 分钟`;
};
const formatEndTime = (start, duration) => {
  const [hours, minutes] = start.split(":").map(Number);
  return minutesToTime((hours * 60) + minutes + durationToMinutes(duration));
};
const getProject = (projectId) => state.projects.find((project) => project.id === projectId);
const projectColor = (projectId) => getProject(projectId)?.color || "slate";

const showTaskMeta = (task) => {
  if (task.private) return '<span class="private-label"><i data-lucide="lock-keyhole"></i>仅自己可见</span>';
  const project = getProject(task.projectId);
  if (!project) return '<span class="private-label"><i data-lucide="circle-off"></i>未关联项目</span>';
  const shared = Daily.allowed(state, task);
  return `<span class="project-pill ${project.color}-pill"><span class="project-dot ${project.color}"></span>${escapeHtml(project.name)}</span><span class="${shared ? "sync-label" : ""}"><i data-lucide="${shared ? "send" : "link-2"}"></i>${shared ? "允许同步" : "已关联"}</span>`;
};

const taskMarkup = (task) => {
  const progress = Math.max(0, Math.min(100, Number(task.progress) || 0));
  return `
    <div class="task-time">${escapeHtml(task.start)} — ${escapeHtml(task.end)} <span>${escapeHtml(task.duration)}</span></div>
    <div class="task-main">
      <button class="check-button ${task.completed ? "done" : ""}" aria-label="完成任务" data-task-action="complete"><i data-lucide="check"></i></button>
      <div class="task-info">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <div class="task-meta">${showTaskMeta(task)}</div>
        ${task.note ? `<div class="task-note"><i data-lucide="file-text"></i>${escapeHtml(task.note)}</div>` : ""}
      </div>
      <button class="icon-button task-menu" aria-label="编辑任务" data-task-action="edit"><i data-lucide="pencil"></i></button>
    </div>
    <div class="task-progress"><span style="width: ${progress}%"></span><em>${progress}%</em></div>
  `;
};

const taskElement = (task) => {
  const article = document.createElement("article");
  article.className = `task-block task-${projectColor(task.projectId)}`;
  article.dataset.taskId = task.id;
  const startOffset = Math.max(0, timeToMinutes(task.start) - (9 * 60));
  article.style.setProperty("--task-top", `${22 + (startOffset * 0.5)}px`);
  article.style.setProperty("--task-height", `${Math.max(86, (taskMinutes(task) * 0.5) + 38)}px`);
  article.innerHTML = taskMarkup(task);
  return article;
};

const renderTaskTimeline = () => {
  $$(".task-block").forEach((element) => element.remove());
  dayTasks().sort((a, b) => a.start.localeCompare(b.start)).forEach((task) => $(".timeline").append(taskElement(task)));
  $("#taskEmptyState").hidden = dayTasks().length > 0;
  renderIcons();
};

const updateProjectPulse = () => {
  const body = $("#projectPulseBody");
  if (!state.projects.length) {
    body.className = "empty-card-copy";
    body.textContent = "还没有项目。先创建一个项目，再把任务归档进去。";
    return;
  }
  body.className = "project-pulse-list";
  body.innerHTML = state.projects.slice(0, 3).map((project) => {
    const tasks = state.tasks.filter((task) => task.projectId === project.id);
    const progress = tasks.length ? Math.round(tasks.reduce((sum, task) => sum + Number(task.progress || 0), 0) / tasks.length) : 0;
    return `<button class="pulse-project" data-project-id="${escapeHtml(project.id)}"><span class="project-name"><span class="project-dot ${project.color}"></span><strong>${escapeHtml(project.name)}</strong></span><span>${progress}%</span></button>`;
  }).join("");
};

const updateSummary = () => {
  const tasks = dayTasks();
  const allTasks = state.tasks.filter((task) => (task.date || DAY_KEY) === activeDate);
  const total = allTasks.length;
  const completed = allTasks.filter((task) => task.completed || Number(task.progress) >= 100).length;
  const minutes = allTasks.reduce((sum, task) => sum + taskMinutes(task), 0);
  const communication = allTasks.filter((task) => task.communication).reduce((sum, task) => sum + taskMinutes(task), 0);
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const planned = remainder ? `${hours}h ${remainder}m` : `${hours}h`;
  $("#todayCount").textContent = allTasks.length;
  $("#inboxCount").textContent = state.tasks.filter((task) => !task.projectId).length;
  $("#logCount").textContent = Daily.month(state, "").days.length;
  $("#completionPercent").textContent = percent;
  $("#plannedHours").textContent = planned;
  $("#focusHours").textContent = planned;
  $("#communicationMinutes").textContent = `${communication}m`;
  $("#freeHours").textContent = `${Math.max(0, 8 - Math.ceil(minutes / 60))}h`;
  $("#capacityLabel").textContent = `${planned} / 8h`;
  const ringProgress = Math.min(100, Math.round((minutes / (8 * 60)) * 100));
  $("#progressRing").style.background = `conic-gradient(var(--cyan) 0 ${ringProgress}%, #e8eded ${ringProgress}% 100%)`;
  $("#dateLabel").textContent = dateLabel(activeDate);
  $("#dateEyebrow").innerHTML = `<span class="live-dot"></span>${weekdayLabel(activeDate)} · ${activeDate === DAY_KEY ? "今天" : "计划日"}`;
  $("#workNote").value = state.logs[activeDate] || "";
  $("#syncToggle").classList.toggle("is-on", !!state.diary[activeDate]?.share);
  $("#syncToggle").setAttribute("aria-pressed", !!state.diary[activeDate]?.share);
  $("#saveState").textContent = "本地保存";
  $("#todaySummary").innerHTML = total
    ? `有 <strong>${total} 个任务</strong>，预计投入 <strong>${planned}</strong>。留一点空白，给意外留位置。`
    : "还没有安排任务。先把今天最重要的一件事放进来。";
  updateProjectPulse();
  renderIcons();
};

const renderProjectNav = () => {
  const container = $("#projectNav");
  if (!state.projects.length) {
    container.innerHTML = '<div class="empty-nav">暂无项目</div>';
    return;
  }
  container.innerHTML = state.projects.map((project) => {
    const count = state.tasks.filter((task) => task.projectId === project.id).length;
    return `<button class="nav-item project-link ${activeProjectId === project.id ? "active" : ""}" data-view="project" data-project-id="${escapeHtml(project.id)}" aria-label="${escapeHtml(project.name)}" title="${escapeHtml(project.name)}"><span class="project-dot ${project.color}"></span><span>${escapeHtml(project.name)}</span><b>${count}</b></button>`;
  }).join("");
  renderIcons();
};

const populateProjectSelect = () => {
  const select = $("#taskProjectSelect");
  select.innerHTML = '<option value="">不关联项目</option>';
  state.projects.forEach((project) => {
    select.add(new Option(project.name, project.id));
  });
};

const populateTaskFilter = () => {
  const select = $("#taskFilterSelect");
  const current = taskFilter;
  select.innerHTML = '<option value="all">全部任务</option><option value="incomplete">未完成</option><option value="completed">已完成</option>';
  state.projects.forEach((project) => {
    select.add(new Option(project.name, project.id));
  });
  select.value = [...select.options].some((option) => option.value === current) ? current : "all";
  taskFilter = select.value;
};

const modalBackdrop = $("#modalBackdrop");
const form = $("#taskForm");
const setDurationField = (value) => {
  const select = form.elements.duration;
  if (![...select.options].some((option) => option.value === value)) {
    select.add(new Option(value, value));
  }
  select.value = value;
};
const recalculateEnd = () => {
  const { start, end, duration } = form.elements;
  if (start.value) end.value = formatEndTime(start.value, duration.value);
};
form.elements.start.addEventListener("change", recalculateEnd);
form.elements.duration.addEventListener("change", recalculateEnd);
form.elements.end.addEventListener("change", () => {
  const { start, end } = form.elements;
  const minutes = timeToMinutes(end.value) - timeToMinutes(start.value);
  if (minutes > 0) setDurationField(formatMinutes(minutes));
});
const openTaskModal = (task) => {
  taskDirty = false;
  const editing = Boolean(task?.id);
  $("#modalTitle").textContent = editing ? "编辑任务" : "安排一个新任务";
  $(".section-kicker", modalBackdrop).textContent = editing ? "EDIT TASK" : "NEW TASK";
  form.elements.taskId.value = editing ? task.id : "";
  form.elements.title.value = editing ? task.title : "";
  form.elements.date.value = editing ? task.date || activeDate : task?.date || activeDate;
  form.elements.start.value = editing ? task.start : "09:00";
  form.elements.end.value = editing ? task.end || formatEndTime(task.start || "09:00", task.duration || "1 小时") : "10:00";
  setDurationField(editing ? formatMinutes(taskMinutes(task)) : "1 小时");
  form.elements.project.value = task?.projectId || "";
  form.elements.progress.value = editing ? String(task.completed ? 100 : task.progress) : "0";
  form.elements.sync.checked = editing ? task.sync : !!getProject(task?.projectId)?.sync;
  form.elements.private.checked = editing ? task.private : false;
  form.elements.note.value = editing ? task.note || "" : "";
  renderHistory(editing ? task : null);
  showScope();
  $("#deleteTaskButton").hidden = !editing;
  $("#submitTaskLabel").textContent = editing ? "保存修改" : "添加任务";
  modalBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
  form.elements.title.focus({ preventScroll: true });
  $(".modal", modalBackdrop).scrollTop = 0;
};
const closeModal = () => {
  modalBackdrop.hidden = true;
  document.body.style.overflow = "";
};

const downloadFile = (content, filename, type = "text/plain;charset=utf-8") => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

const exportBackup = () => {
  const backup = { ...state, syncSettings: {}, exportedAt: new Date().toISOString() };
  downloadFile(JSON.stringify(backup, null, 2), `lumen-backup-${DAY_KEY}.json`, "application/json;charset=utf-8");
  showToast("已导出全部数据备份");
};

const importBackup = (file) => {
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    try {
      const imported = JSON.parse(String(reader.result || ""));
      Daily.validate(imported);
      if (!window.confirm(`将 ${imported.tasks.length} 个任务、${imported.entries?.length || 0} 条执行记录恢复到本地工作区，覆盖此工作区原有内容？`)) return;
      const previous = state;
      state = normalizeState({ ...imported, syncSettings: {}, focus: false, focusStartedAt: null });
      if (!saveState()) { state = previous; return; }
      renderFocusButton();
      updateSyncStatus();
      renderProjectNav();
      populateProjectSelect();
      populateTaskFilter();
      renderTaskTimeline();
      updateSummary();
      if (activeView === "project" && !getProject(activeProjectId)) setView("projects");
      else if (activeView !== "today") setView(activeView, activeProjectId);
      showToast("备份已恢复");
    } catch {
      showToast("备份文件格式不正确");
    }
  });
  reader.readAsText(file);
};

const updateSyncStatus = () => {
  const status = $("#syncStatusText");
  if (!status) return;
  status.textContent = "预览与导出";
};

const syncModalBackdrop = $("#syncModalBackdrop");
const syncForm = $("#syncForm");
const closeSyncModal = () => {
  syncForm.elements.token.value = "";
  syncModalBackdrop.hidden = true;
  document.body.style.overflow = "";
};
const configureSync = () => {
  syncForm.elements.endpoint.value = state.syncSettings.endpoint || "";
  syncForm.elements.month.value = monthPrefix();
  syncForm.elements.target.value = "file";
  renderPreview();
  syncModalBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
  syncForm.elements.month.focus();
};

const focusSeconds = () => {
  if (!state.focus || !state.focusStartedAt) return Number(state.focusElapsed) || 0;
  return (Number(state.focusElapsed) || 0) + Math.max(0, Math.floor((Date.now() - state.focusStartedAt) / 1000));
};
const formatFocusTime = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
};
const renderFocusButton = () => {
  const button = $("#focusButton");
  if (!button) return;
  button.innerHTML = state.focus
    ? `<i data-lucide="pause"></i><span>专注 ${formatFocusTime(focusSeconds())}</span>`
    : '<i data-lucide="play"></i><span>进入专注</span>';
  renderIcons();
};

const openUtilityMenu = (anchor) => {
  $(".utility-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "utility-menu";
  menu.innerHTML = `
    <button data-utility-action="export-backup"><i data-lucide="download"></i>导出数据备份</button>
    <button data-utility-action="import-backup"><i data-lucide="upload"></i>恢复数据备份</button>
    <button data-utility-action="clear-filter"><i data-lucide="list-filter"></i>清除任务筛选</button>
  `;
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 12, box.bottom + 8)}px`;
  menu.style.right = `${Math.max(12, window.innerWidth - box.right)}px`;
  renderIcons();
  menu.addEventListener("click", (event) => {
    const action = event.target.closest("[data-utility-action]")?.dataset.utilityAction;
    if (!action) return;
    if (action === "export-backup") exportBackup();
    if (action === "import-backup") $("#backupInput").click();
    if (action === "clear-filter") {
      taskFilter = "all";
      $("#taskFilterSelect").value = "all";
      renderTaskTimeline();
      updateSummary();
    }
    menu.remove();
  });
  setTimeout(() => document.addEventListener("click", function closeMenu(event) {
    if (!menu.contains(event.target) && event.target !== anchor) {
      menu.remove();
      document.removeEventListener("click", closeMenu);
    }
  }), 0);
};

const secondaryView = $("#secondaryView");
const setView = (view, projectId = null) => {
  activeView = view;
  activeProjectId = projectId;
  if (view === "projects" || view === "project") projectBoard.enter(projectId);
  const isToday = view === "today";
  $(".page-intro").hidden = !isToday;
  $(".workspace-grid").hidden = !isToday;
  secondaryView.hidden = isToday;
  if (isToday) {
    $(".timeline").classList.remove("list-mode");
    $$(".toolbar-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === "timeline"));
    renderTaskTimeline();
    updateSummary();
  }
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view && (view !== "project" || item.dataset.projectId === projectId)));
  const label = view === "today" ? "今日" : view === "calendar" ? "日历" : view === "inbox" ? "收集箱" : view === "logs" ? "工作记录" : view === "projects" ? "管理项目" : getProject(projectId)?.name || "项目";
  $(".breadcrumbs strong").textContent = label;
  if (!isToday) renderSecondaryView(view, projectId);
  updateCurrentTime();
};

const renderSecondaryView = (view, projectId) => {
  if (view === "calendar") {
    const weekStart = mondayOf(activeDate);
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + index);
      return dateKey(date);
    });
    secondaryView.innerHTML = `
      <section class="secondary-panel">
        <div class="secondary-header"><div><span class="section-kicker">CALENDAR</span><h1>日历</h1><p>${dateLabel(days[0])} — ${dateLabel(days[6])}</p></div><div class="calendar-actions"><button class="icon-button" data-calendar-nav="-7" aria-label="上一周"><i data-lucide="chevron-left"></i></button><button class="secondary-button" data-calendar-today>今天</button><button class="icon-button" data-calendar-nav="7" aria-label="下一周"><i data-lucide="chevron-right"></i></button><button class="primary-button" data-secondary-action="new-task"><i data-lucide="plus"></i>新建任务</button></div></div>
        <div class="calendar-grid">${days.map((date) => {
          const tasks = dayTasks(date);
          const value = dateObject(date);
          const label = `${new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(value)} ${value.getDate()}`;
          return `<button class="calendar-day ${date === activeDate ? "today" : ""}" data-calendar-date="${date}"><strong>${label}</strong>${tasks.length ? `<div class="calendar-task-list">${tasks.slice(0, 3).map((task) => `<span class="calendar-task"><i class="task-dot ${projectColor(task.projectId)}"></i>${escapeHtml(task.title)}</span>`).join("")}${tasks.length > 3 ? `<small>+${tasks.length - 3} 个任务</small>` : ""}</div>` : '<span class="calendar-empty">暂无安排</span>'}</button>`;
        }).join("")}</div>
      </section>`;
  } else if (view === "logs") {
    const actual = Daily.month(state, monthPrefix());
    const entries = actual.days.slice().reverse();
    const tasks = monthTasks();
    const plannedMinutes = tasks.reduce((sum, task) => sum + taskMinutes(task), 0);
    const monthName = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(dateObject(activeDate));
    secondaryView.innerHTML = `
      <section class="secondary-panel"><div class="secondary-header"><div><span class="section-kicker">WORK LOG</span><h1>工作记录</h1><p>${monthName} · 把每天留下的内容集中起来，月底复盘时不再靠回忆。</p></div><div class="calendar-actions"><button class="icon-button" data-month-nav="-1" aria-label="上个月"><i data-lucide="chevron-left"></i></button><button class="secondary-button" data-secondary-action="export-report"><i data-lucide="download"></i>导出本月汇报</button><button class="secondary-button" data-month-nav="0">本月</button><button class="icon-button" data-month-nav="1" aria-label="下个月"><i data-lucide="chevron-right"></i></button><button class="primary-button" data-secondary-action="log-today"><i data-lucide="pen-line"></i>记录今天</button></div></div>
      <div class="report-summary"><div><strong>${entries.length}</strong><span>有记录的工作日</span></div><div><strong>${actual.completed}/${actual.count}</strong><span>按月内最后记录完成</span></div><div><strong>${formatMinutes(actual.minutes)}</strong><span>实际投入</span></div><div><strong>${formatMinutes(plannedMinutes)}</strong><span>计划投入</span></div></div>
      <div class="log-list">${entries.length ? entries.map(date => `<button class="log-entry" data-log-date="${date}"><span class="log-date"><strong>${dateLabel(date)}</strong><small>${weekdayLabel(date)}</small></span><span class="log-content">${escapeHtml(state.logs[date] || "")}</span><i data-lucide="arrow-up-right"></i></button>${actual.entries.filter(row => row.date === date).map(row => entryMarkup(row)).join("")}`).join("") : '<div class="empty-state large"><i data-lucide="notebook-pen"></i><strong>还没有工作记录</strong></div>'}</div></section>`;
  } else if (view === "inbox") {
    const tasks = state.tasks.filter((task) => !task.projectId);
    secondaryView.innerHTML = `
      <section class="secondary-panel"><div class="secondary-header"><div><span class="section-kicker">INBOX</span><h1>收集箱</h1><p>暂时还没有归属项目的任务。</p></div><button class="primary-button" data-secondary-action="new-task"><i data-lucide="plus"></i>新建任务</button></div>
      <div class="secondary-list">${tasks.length ? tasks.map((task) => `<button class="secondary-task" data-task-id="${task.id}"><span class="task-dot"></span><span>${escapeHtml(task.title)}</span><b>${task.progress}%</b></button>`).join("") : '<div class="empty-state large"><i data-lucide="inbox"></i><strong>收集箱是空的</strong><span>不确定归到哪个项目的任务，可以先放在这里。</span></div>'}</div></section>`;
  } else {
    projectBoard.render(secondaryView, projectId);
  }
  renderIcons();
};

const createTask = (projectId = activeProjectId) => {
  const date = ["project", "projects"].includes(activeView) ? projectBoard.taskDate() : activeDate;
  openTaskModal({ projectId, date });
};
$("#openCreate").addEventListener("click", () => createTask());
$("#closeModal").addEventListener("click", closeModal);
$("#cancelModal").addEventListener("click", closeModal);
modalBackdrop.addEventListener("click", (event) => { if (event.target === modalBackdrop) closeModal(); });
document.addEventListener("keydown", (event) => {
  if ($("dialog[open]")) return;
  if (event.key.toLowerCase() === "n" && !event.ctrlKey && !event.metaKey && !event.altKey && modalBackdrop.hidden && syncModalBackdrop.hidden && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) createTask();
  if (event.key === "Escape") {
    closeModal();
    closeSyncModal();
  }
});

$(".timeline").addEventListener("click", (event) => {
  const card = event.target.closest("[data-task-id]");
  if (!card) return;
  const task = state.tasks.find((item) => item.id === card.dataset.taskId);
  if (!task) return;
  const action = event.target.closest("[data-task-action]")?.dataset.taskAction;
  if (action === "complete") {
    task.completed = !task.completed;
    task.progress = task.completed ? 100 : Math.min(Number(task.progress), 99);
    task.progressDate = DAY_KEY;
    task.updatedAt = new Date().toISOString();
    saveState();
    renderTaskTimeline();
    updateSummary();
    showToast(task.completed ? "任务已完成" : "已恢复到计划中");
    return;
  }
  openTaskModal(task);
});

$("#taskForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const id = data.get("taskId");
  const projectId = data.get("project") || "";
  const duration = data.get("duration");
  const progress = Number(data.get("progress"));
  const existing = state.tasks.find((task) => task.id === id);
  const nextDate = data.get("date") || activeDate;
  const nextStart = data.get("start") || "09:00";
  const enteredEnd = data.get("end") || "";
  const nextEnd = enteredEnd || formatEndTime(nextStart, duration);
  const nextStartMinutes = timeToMinutes(nextStart);
  const plannedMinutes = timeToMinutes(nextEnd) - nextStartMinutes;
  if (!plannedMinutes || plannedMinutes < 0 || plannedMinutes > 24 * 60) {
    showToast("结束时间必须晚于开始时间");
    return;
  }
  const nextEndMinutes = nextStartMinutes + plannedMinutes;
  const scheduleChanged = !existing || existing.date !== nextDate || existing.start !== nextStart || existing.end !== nextEnd;
  const conflict = scheduleChanged && state.tasks.find((task) => {
    if (task.id === id || (task.date || DAY_KEY) !== nextDate) return false;
    const startMinutes = timeToMinutes(task.start);
    const endMinutes = startMinutes + taskMinutes(task);
    return nextStartMinutes < endMinutes && startMinutes < nextEndMinutes;
  });
  if (conflict && !window.confirm(`这会与“${conflict.title}”的时间重叠，仍然保存吗？`)) return;
  const title = String(data.get("title")).trim();
  if (!title) return showToast("请填写任务名称");
  const task = existing || { id: newId("task"), completed: false };
  task.title = title;
  task.date = nextDate;
  task.start = nextStart;
  task.duration = formatMinutes(plannedMinutes);
  task.durationMinutes = plannedMinutes;
  task.end = nextEnd;
  task.projectId = projectId;
  if (existing && task.progress !== progress) task.progressDate = DAY_KEY;
  task.progress = progress;
  task.sync = data.get("sync") === "on" && data.get("private") !== "on";
  task.private = data.get("private") === "on";
  task.note = String(data.get("note") || "").trim();
  task.completed = progress >= 100;
  task.updatedAt = new Date().toISOString();
  if (!existing) state.tasks.push(task);
  saveState();
  renderProjectNav();
  renderTaskTimeline();
  updateSummary();
  closeModal();
  showToast(existing ? "任务已更新" : "任务已添加");
  if (["projects", "project"].includes(activeView)) projectBoard.reveal(task);
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
});

$("#deleteTaskButton").addEventListener("click", () => {
  const id = form.elements.taskId.value;
  if (!id) return;
  const task = state.tasks.find((item) => item.id === id);
  if (!task || !window.confirm(`确定删除“${task.title}”吗？已写入月报的执行记录将保留并停止同步。`)) return;
  state.tasks = state.tasks.filter((item) => item.id !== id);
  saveState();
  renderProjectNav();
  renderTaskTimeline();
  updateSummary();
  closeModal();
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
  showToast("任务已删除");
});

const diaryMeta = () => state.diary[activeDate] ||= { id: newId("note"), share: false, updatedAt: Date.now() };
$("#workNote").addEventListener("input", () => {
  state.logs[activeDate] = $("#workNote").value;
  const meta = diaryMeta();
  meta.updatedAt = Daily.nextStamp(meta.updatedAt);
  if (!state.logs[activeDate].trim()) {
    meta.share = false;
    $("#syncToggle").classList.remove("is-on");
    $("#syncToggle").setAttribute("aria-pressed", false);
  }
  $("#saveState").textContent = saveState() ? "刚刚保存" : "保存失败";
  $("#logCount").textContent = Daily.month(state, "").days.length;
});

$("#syncToggle").addEventListener("click", (event) => {
  const meta = diaryMeta();
  meta.share = !meta.share;
  event.currentTarget.classList.toggle("is-on", meta.share);
  event.currentTarget.setAttribute("aria-pressed", meta.share);
  if (saveState()) showToast(meta.share ? "已允许本日小记出现在同步预览中" : "已排除本日小记");
});

$("#focusButton").addEventListener("click", (event) => {
  if (state.focus) {
    state.focusElapsed = focusSeconds();
    state.focusStartedAt = null;
    state.focus = false;
  } else {
    state.focusStartedAt = Date.now();
    state.focus = true;
  }
  saveState();
  renderFocusButton();
  showToast(state.focus ? "专注计时已开始" : `本次专注 ${formatFocusTime(state.focusElapsed)}`);
});

$("#reviewButton").addEventListener("click", () => openTaskModal());
$("#dateJump").addEventListener("click", () => setView("calendar"));
$("#taskFilterSelect").addEventListener("change", (event) => {
  taskFilter = event.currentTarget.value;
  renderTaskTimeline();
  updateSummary();
});
$("#moreActionsButton").addEventListener("click", (event) => {
  event.stopPropagation();
  openUtilityMenu(event.currentTarget);
});
$("#profileMenuButton").addEventListener("click", (event) => {
  event.stopPropagation();
  openUtilityMenu(event.currentTarget);
});
$("#syncSettingsButton").addEventListener("click", configureSync);
$("#closeSyncModal").addEventListener("click", closeSyncModal);
$("#cancelSyncModal").addEventListener("click", closeSyncModal);
syncModalBackdrop.addEventListener("click", (event) => { if (event.target === syncModalBackdrop) closeSyncModal(); });
$("#backupInput").addEventListener("change", (event) => {
  const file = event.currentTarget.files?.[0];
  if (file) importBackup(file);
  event.currentTarget.value = "";
});

const updateCurrentTime = () => {
  const line = $(".current-time");
  if (!line || activeDate !== DAY_KEY) {
    if (line) line.hidden = true;
    return;
  }
  line.hidden = false;
  const now = new Date();
  const minutes = (now.getHours() * 60) + now.getMinutes();
  const offset = Math.max(0, Math.min(24 * 60, minutes - (9 * 60)));
  line.style.top = `${22 + (offset * 0.5)}px`;
  $(".current-time span").textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
};
setInterval(updateCurrentTime, 60000);
setInterval(() => {
  if (state.focus) renderFocusButton();
}, 1000);

document.querySelector(".sidebar").addEventListener("click", (event) => {
  const item = event.target.closest("[data-view]");
  if (!item) return;
  if (item.dataset.view === "today") activeDate = DAY_KEY;
  setView(item.dataset.view, item.dataset.projectId || null);
});

secondaryView.addEventListener("click", (event) => {
  const action = event.target.closest("[data-secondary-action]")?.dataset.secondaryAction;
  if (action === "new-task") {
    createTask();
    return;
  }
  if (action === "export-report") {
    const report = buildMonthlyReport(activeDate);
    const month = monthPrefix(activeDate);
    downloadFile(report, `work-report-${month}.md`, "text/markdown;charset=utf-8");
    showToast(`已导出 ${month} 工作汇报`);
    return;
  }
  const calendarDay = event.target.closest("[data-calendar-date]");
  if (calendarDay) {
    activeDate = calendarDay.dataset.calendarDate;
    setView("today");
    return;
  }
  const calendarNav = event.target.closest("[data-calendar-nav]");
  if (calendarNav) {
    const next = dateObject(activeDate);
    next.setDate(next.getDate() + Number(calendarNav.dataset.calendarNav));
    activeDate = dateKey(next);
    renderSecondaryView("calendar");
    return;
  }
  if (event.target.closest("[data-calendar-today]")) {
    activeDate = DAY_KEY;
    renderSecondaryView("calendar");
    return;
  }
  const monthNav = event.target.closest("[data-month-nav]");
  if (monthNav) {
    const direction = Number(monthNav.dataset.monthNav);
    if (!direction) {
      activeDate = DAY_KEY;
    } else {
      const next = dateObject(activeDate);
      next.setMonth(next.getMonth() + direction, 1);
      activeDate = dateKey(next);
    }
    renderSecondaryView("logs");
    return;
  }
  if (event.target.closest("[data-secondary-action='log-today']")) {
    activeDate = DAY_KEY;
    setView("today");
    $("#workNote").focus();
    return;
  }
  const logEntry = event.target.closest("[data-log-date]");
  if (logEntry) {
    activeDate = logEntry.dataset.logDate;
    setView("today");
    return;
  }
  const taskButton = event.target.closest("[data-task-id]");
  if (taskButton) {
    const task = state.tasks.find((item) => item.id === taskButton.dataset.taskId);
    if (task) openTaskModal(task);
    return;
  }
  const projectLink = event.target.closest("[data-project-id]");
  if (projectLink) return setView("project", projectLink.dataset.projectId);
  const edit = event.target.closest("[data-edit-project]");
  if (edit) return openProjectForm(getProject(edit.dataset.editProject));
  if (event.target.closest("[data-new-project]")) return openProjectForm();
  if (event.target.closest(".project-board")) projectBoard.click(event.target);
});

$("#projectPulseBody").addEventListener("click", (event) => {
  const link = event.target.closest("[data-project-id]");
  if (link) setView("project", link.dataset.projectId);
});

const projectDialog = $("#projectDialog");
const projectForm = $("#projectForm");
const openProjectForm = (project) => {
  const fields = projectForm.elements;
  fields.projectId.value = project?.id || "";
  fields.name.value = project?.name || "";
  fields.color.value = project?.color || palette[state.projects.length % palette.length];
  fields.startDate.value = project?.startDate || "";
  fields.dueDate.value = project?.dueDate || "";
  fields.sync.checked = project?.sync === true;
  fields.dueDate.min = fields.startDate.value;
  $("#projectDialogTitle").textContent = project ? "编辑项目" : "新建项目";
  $("#projectSubmitLabel").textContent = project ? "保存修改" : "创建项目";
  $("[data-delete-project]").hidden = !project;
  projectDialog.showModal();
};
projectForm.elements.startDate.addEventListener("input", () => {
  projectForm.elements.dueDate.min = projectForm.elements.startDate.value;
});
$$("[data-close-project]").forEach((button) => button.addEventListener("click", () => projectDialog.close()));

const refreshProjects = () => {
  projectDialog.close();
  saveState();
  renderProjectNav();
  populateProjectSelect();
  populateTaskFilter();
  renderTaskTimeline();
  updateSummary();
  if (activeView === "project" && !getProject(activeProjectId)) return setView("projects");
  if (activeProjectId) $(".breadcrumbs strong").textContent = getProject(activeProjectId).name;
  renderSecondaryView(activeView, activeProjectId);
};
projectForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  const name = String(data.get("name")).trim();
  if (!name) return;
  const projectId = String(data.get("projectId") || "");
  const existing = getProject(projectId);
  const project = existing || { id: newId("project") };
  Object.assign(project, {
    name, color: data.get("color"), startDate: data.get("startDate"), sync: data.has("sync"),
    dueDate: data.get("dueDate"), updatedAt: new Date().toISOString(),
  });
  if (!existing) state.projects.push(project);
  projectBoard.reveal({ projectId: project.id, date: project.startDate || project.dueDate });
  refreshProjects();
  showToast(existing ? "项目已更新" : "项目已创建");
});
$("[data-delete-project]").addEventListener("click", () => {
  const project = getProject(projectForm.elements.projectId.value);
  if (!project || !window.confirm(`删除“${project.name}”？关联任务将保留在收集箱。`)) return;
  state.tasks.forEach((task) => {
    if (task.projectId === project.id) { task.projectId = ""; task.sync = false; }
  });
  state.projects = state.projects.filter((item) => item !== project);
  refreshProjects();
  showToast("项目已删除，任务已移回收集箱");
});
secondaryView.addEventListener("change", (event) => {
  if (event.target.closest(".project-board")) projectBoard.change(event.target);
});

$$(".toolbar-tab").forEach((tab) => tab.addEventListener("click", () => {
  $$(".toolbar-tab").forEach((item) => item.classList.remove("active"));
  tab.classList.add("active");
  if (tab.dataset.tab === "list") {
    $(".timeline").classList.add("list-mode");
    return;
  }
  $(".timeline").classList.remove("list-mode");
  if (tab.dataset.tab === "projects") setView("projects");
}));

$(".text-button").addEventListener("click", () => setView("projects"));

renderProjectNav();
populateProjectSelect();
populateTaskFilter();
renderTaskTimeline();
updateSummary();
updateSyncStatus();
updateCurrentTime();
renderFocusButton();
renderIcons();
