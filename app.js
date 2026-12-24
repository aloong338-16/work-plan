const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STORAGE_KEY = "lumen-work-plan-v2";
const ACCOUNTS_KEY = "lumen-work-plan-accounts-v1";
const SESSION_KEY = "lumen-work-plan-session-v1";
const LOCK_KEY = "lumen-work-plan-lock-v1";
const STORAGE_VERSION = 6;
const DEFAULT_PROFILE_NAME = "本地工作区";
const PROFILE_NAME_LIMIT = 40;
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const randomHex = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const userIdPattern = /^user-[0-9a-f]{32}$/;
const accountNamePattern = /^[\p{L}\p{N}_-]{2,24}$/u;
const passwordMinLength = 12;
let activeAccount = null;
let authMode = "login";
let legacyPlanRaw = null;
let accounts = [];
const accountStorageKey = (id) => `${STORAGE_KEY}:${id}`;
const readAccounts = (raw = localStorage.getItem(ACCOUNTS_KEY)) => {
  if (raw === null) return [];
  const parsed = JSON.parse(raw);
  if (parsed?.version !== 1 || !Array.isArray(parsed.accounts) || parsed.accounts.some(account =>
    !account || typeof account.id !== "string" || typeof account.username !== "string"
    || !userIdPattern.test(account.id) || !accountNamePattern.test(account.username)
    || !/^[0-9a-f]{32}$/.test(account.salt) || !/^[0-9a-f]{64}$/.test(account.passwordHash)
    || (account.recoveryHash !== undefined && !/^[0-9a-f]{64}$/.test(account.recoveryHash)))) {
    throw new Error("本地账号数据无法读取，请保留浏览器数据后重试");
  }
  return parsed.accounts;
};
const accountByUsername = (username) => accounts.find(account =>
  account.username.toLowerCase() === username.toLowerCase());
const accountById = (id) => accounts.find(account => account.id === id);
const passwordDigest = async (password, salt) => {
  if (!globalThis.crypto?.subtle) throw new Error("请用 Chrome 或 Edge 直接打开工作计划");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bytes = Uint8Array.from(salt.match(/../g), byte => parseInt(byte, 16));
  const digest = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: bytes, iterations: 600000, hash: "SHA-256" }, key, 256);
  return hex(new Uint8Array(digest));
};
const checkNewPassword = (password, confirm) => {
  if (password.length < passwordMinLength || password.length > 128) {
    throw new Error(`新密码须为 ${passwordMinLength} 至 128 个字符`);
  }
  if (password !== confirm) throw new Error("两次输入的密码不一致");
};
const newPasswordCredential = async (password) => {
  const salt = randomHex();
  return { salt, passwordHash: await passwordDigest(password, salt) };
};
const recoveryDigest = async (id, key) => {
  const input = new TextEncoder().encode(`work-plan-recovery:${id}:${key}`);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
};
const newRecoveryCredential = async (id) => {
  const key = randomHex();
  return { key, recoveryHash: await recoveryDigest(id, key) };
};
const replaceAccount = (raw, list, updated) => {
  if (raw !== localStorage.getItem(ACCOUNTS_KEY)) {
    throw new Error("账号数据已在其他页面修改，请重试");
  }
  const next = list.map(account => account.id === updated.id ? updated : account);
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify({ version: 1, accounts: next }));
  accounts = next;
};
const sessionFor = (account) => JSON.stringify([
  account.id, account.salt, localStorage.getItem(`${LOCK_KEY}:${account.id}`),
]);
const readProfile = (profile) => {
  if (profile === undefined) return undefined;
  if (!profile || typeof profile.id !== "string" || !userIdPattern.test(profile.id)
    || typeof profile.displayName !== "string" || profile.displayName.trim().length > PROFILE_NAME_LIMIT) {
    throw new Error("个人资料无效");
  }
  return { id: profile.id, displayName: profile.displayName.trim() };
};
const dateKey = (date) => {
  const value = date instanceof Date ? date : new Date(`${date}T12:00:00`);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
let DAY_KEY = dateKey(new Date());
const palette = ["cyan", "violet", "amber", "slate"];
const projectPalette = {
  cyan: ["#168576", "青绿"], violet: ["#8476c7", "丁香紫"],
  amber: ["#b7832d", "琥珀"], slate: ["#80969e", "灰蓝"],
  blue: ["#3b76c4", "湖蓝"], green: ["#4e8547", "叶绿"],
  coral: ["#c45d48", "珊瑚红"], rose: ["#b45182", "玫瑰粉"],
};
const isCustomColor = (color) => typeof color === "string" && /^#[\da-f]{6}$/i.test(color);
const validColor = (color) => typeof color === "string" &&
  (Object.hasOwn(projectPalette, color) || isCustomColor(color));
const colorHex = (color) => Object.hasOwn(projectPalette, color)
  ? projectPalette[color][0] : isCustomColor(color) ? color.toLowerCase() : projectPalette.slate[0];
const projectTone = (color) => `--project-color:${colorHex(color)}`;
const colorDot = (color, className = "project-dot") => `<span class="${className} project-color-dot" style="${projectTone(color)}"></span>`;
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
  trash: [],
  savedColors: [],
  linkId: newId("plan"),
  focus: false,
  focusStartedAt: null,
  focusElapsed: 0,
});

const normalizeState = (stored) => {
    if (stored?.version > STORAGE_VERSION) throw new Error("工作计划数据版本不支持");
    if (stored && Array.isArray(stored.tasks) && Array.isArray(stored.projects)) {
      const { restorePoint: _restorePoint, ...plan } = stored;
      const next = { ...emptyState(), ...plan };
      next.profile = readProfile(stored.profile);
      next.version = STORAGE_VERSION;
      next.day = DAY_KEY;
      delete next.syncSettings;
      next.savedColors = Array.isArray(stored.savedColors)
        ? [...new Set(stored.savedColors.filter(isCustomColor).map(colorHex))] : [];
      if (!Daily.validId(next.linkId)) next.linkId = newId("plan");
      delete next.sync;
      delete next.note;
      next.diary = { ...stored.diary };
      next.entries = stored.entries || [];
      Trash.validate(stored.trash);
      next.trash = Trash.live(stored.trash);
      next.logs = { ...(stored.logs || {}) };
      const fallbackDate = stored.note && stored.day ? stored.day : DAY_KEY;
      if (stored.note && !Object.keys(next.logs).length) next.logs[fallbackDate] = stored.note;
      next.tasks = next.tasks.map((task) => ({
        ...task,
        date: task.date || stored.day || DAY_KEY,
        progress: task.completed ? 100 : Math.max(0, Math.min(100, Number(task.progress) || 0)),
        durationMinutes: Number(task.durationMinutes) || null,
        timerStartedAt: Number.isSafeInteger(task.timerStartedAt) ? task.timerStartedAt : null,
        firstStartedAt: Number.isSafeInteger(task.firstStartedAt) ? task.firstStartedAt : null,
        lastStoppedAt: Number.isSafeInteger(task.lastStoppedAt) ? task.lastStoppedAt : null,
        completedAt: Number.isSafeInteger(task.completedAt) ? task.completedAt : null,
        updatedAt: task.updatedAt || null,
      }));
      next.projects = next.projects.map((project, index) => ({
        ...project,
        id: project.id || `project-migrated-${index}`,
        name: project.name || "未命名项目",
        color: validColor(project.color) ? project.color : palette[index % palette.length],
        startDate: project.startDate || "",
        dueDate: project.dueDate || "",
        updatedAt: project.updatedAt || null,
      }));
      return next;
    }
  throw new Error("工作计划数据格式无效");
};

let lastSaved;
let state = emptyState();
let restorePoint;
const noteDrafts = new Map();
try { legacyPlanRaw = localStorage.getItem(STORAGE_KEY); } catch { legacyPlanRaw = null; }
let activeView = "today";
let activeProjectId = null;
let activeDate = DAY_KEY;
let taskFilter = "all";
const checkPlanVersion = () => {
  if (!activeAccount) return false;
  if (!workspaceSessionValid()) {
    lockWorkspace(false);
    return false;
  }
  if (localStorage.getItem(accountStorageKey(activeAccount.id)) !== lastSaved) {
    showPlanConflict();
    return false;
  }
  return true;
};
const saveState = (checkpoint = restorePoint) => {
  try {
    if (!checkPlanVersion()) return false;
    const trash = Trash.live(state.trash);
    const raw = JSON.stringify({ ...state, day: DAY_KEY, trash, restorePoint: checkpoint });
    localStorage.setItem(accountStorageKey(activeAccount.id), raw);
    lastSaved = raw;
    restorePoint = checkpoint;
    state.trash = trash;
    trashNeedsCleanup = false;
    return true;
  } catch {
    showToast("数据保存失败。请检查浏览器存储空间，或先导出备份。");
    return false;
  }
};

const readPlan = (account) => {
  const raw = localStorage.getItem(accountStorageKey(account.id));
  const stored = JSON.parse(raw);
  const next = normalizeState(stored);
  if (next.profile?.id !== account.id) throw new Error("此账号的计划数据无法读取");
  return { raw, next, checkpoint: stored.restorePoint, expiredTrash: (stored.trash?.length || 0) - next.trash.length };
};
const loadAccountState = (account) => {
  const { raw, next, checkpoint, expiredTrash } = readPlan(account);
  activeAccount = account;
  state = next;
  restorePoint = checkpoint;
  lastSaved = raw;
  noteDrafts.clear();
  activeView = "today";
  activeProjectId = null;
  activeDate = DAY_KEY;
  taskFilter = "all";
  trashNeedsCleanup = expiredTrash > 0;
};

let trashNeedsCleanup = false;
const cleanExpiredTrash = () => {
  if (!activeAccount) return false;
  const live = Trash.live(state.trash);
  if (live.length !== state.trash.length) trashNeedsCleanup = true;
  if (!trashNeedsCleanup) return false;
  state.trash = live;
  try {
    // Background maintenance must not overwrite a more recent plan from another tab.
    if (localStorage.getItem(accountStorageKey(activeAccount.id)) === lastSaved && workspaceSessionValid()) saveState();
  } catch { /* Retry on the next visit. */ }
  return true;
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

const authGate = $("#authGate");
const appShell = $("#appShell");
const authForm = $("#authForm");
const authHint = $("#authHint");
const authLoginTab = $("#authLoginTab");
const authRegisterTab = $("#authRegisterTab");
const authDisplayNameField = $("#authDisplayNameField");
const authConfirmField = $("#authConfirmField");
const authSubmitLabel = $("#authSubmitLabel");
const authTitle = $("#authTitle");
const authSubtitle = $("#authSubtitle");
const authUsername = $("#authUsername");
const authPassword = $("#authPassword");
const authDisplayName = $("#authDisplayName");
const authConfirm = $("#authConfirm");
const authPasswordLabel = $("#authPasswordLabel");
const authRecoveryField = $("#authRecoveryField");
const authRecoveryKey = $("#authRecoveryKey");
const authRecoveryButton = $("#authRecoveryButton");
const authSubmit = authForm.querySelector(".auth-submit");

const showAuth = (mode = accounts.length ? "login" : "register", message = "", username = "") => {
  const registering = mode === "register";
  const recovering = mode === "recover";
  const newPassword = registering || recovering;
  authMode = mode;
  authGate.hidden = false;
  appShell.hidden = true;
  authLoginTab.classList.toggle("active", mode === "login");
  authRegisterTab.classList.toggle("active", mode === "register");
  authLoginTab.setAttribute("aria-selected", mode === "login");
  authRegisterTab.setAttribute("aria-selected", mode === "register");
  authDisplayNameField.hidden = !registering;
  authDisplayName.disabled = !registering;
  authRecoveryField.hidden = !recovering;
  authRecoveryKey.required = recovering;
  authRecoveryKey.disabled = !recovering;
  authLoginTab.parentElement.hidden = recovering;
  authRecoveryButton.hidden = registering;
  authRecoveryButton.textContent = recovering ? "返回登录" : "忘记密码？";
  authConfirmField.hidden = !newPassword;
  authPasswordLabel.textContent = recovering ? "新密码" : "密码";
  authPassword.autocomplete = newPassword ? "new-password" : "current-password";
  authPassword.minLength = newPassword ? passwordMinLength : 0;
  authTitle.textContent = registering ? "创建工作计划账号" : recovering ? "重置本机密码" : "登录工作计划";
  authSubtitle.textContent = registering
    ? `${!accounts.length && legacyPlanRaw ? "本机旧版计划将迁入此账号。" : ""}创建时会生成恢复密钥文件，请妥善保管。`
    : recovering ? "使用已保存的恢复密钥。重置时会生成新密钥文件，旧密钥随即失效。没有可用密钥时，只能用已有的计划备份恢复数据。" : "";
  $("#authPasswordHint").hidden = !newPassword;
  authSubmitLabel.textContent = registering ? "创建并进入" : recovering ? "重置密码" : "登录";
  authSubmit.querySelector("svg, i")?.remove();
  authSubmit.insertAdjacentHTML("afterbegin", registering ? '<i data-lucide="user-plus"></i>'
    : recovering ? '<i data-lucide="key-round"></i>' : '<i data-lucide="log-in"></i>');
  authConfirm.required = newPassword;
  authConfirm.disabled = !newPassword;
  authHint.classList.toggle("is-success", !!message && !!username);
  authHint.textContent = message;
  authForm.reset();
  authUsername.value = username;
  renderIcons();
  (username ? recovering ? authRecoveryKey : authPassword : authUsername).focus();
};

const renderWorkspace = () => {
  authGate.hidden = true;
  appShell.hidden = false;
  renderProfile();
  renderProjectNav();
  populateProjectSelect();
  populateTaskFilter();
  renderTaskTimeline();
  updateSummary();
  updateCurrentTime();
  renderFocusButton();
  renderIcons();
};

const refreshPlan = () => {
  renderWorkspace();
  if (activeView === "project" && !getProject(activeProjectId)) setView("projects");
  else if (activeView !== "today") {
    if (activeView === "project") $(".breadcrumbs strong").textContent = getProject(activeProjectId).name;
    renderSecondaryView(activeView, activeProjectId);
  }
};

const planConflict = $("#planConflict");
const conflictMessage = $("#planConflictMessage");
const conflictPrompt = "当前修改尚未保存。载入最新数据会保留你的输入，请核对后再保存。同一项有改动时，以你重新保存的内容为准。";
const showPlanConflict = () => {
  conflictMessage.textContent = conflictPrompt;
  if (!planConflict.open) planConflict.showModal();
};
$("#dismissPlanConflict").onclick = () => planConflict.close();
$("#reloadPlan").onclick = () => {
  let loaded;
  try {
    if (!workspaceSessionValid()) return lockWorkspace(false);
    loaded = readPlan(activeAccount);
  } catch {
    conflictMessage.textContent = "无法载入最新计划。当前输入仍保留在本页，请检查浏览器数据后重试。";
    return;
  }
  const taskEdits = captureTaskEditor();
  const projectEdits = captureProjectEditor();
  const entryEdits = captureEntryEditor();
  const profileDraft = profileDialog.open && profileForm.elements.displayName.value !== state.profile.displayName
    ? profileForm.elements.displayName.value : undefined;
  state = loaded.next;
  lastSaved = loaded.raw;
  restorePoint = loaded.checkpoint;
  trashNeedsCleanup = loaded.expiredTrash > 0;
  planConflict.close();
  cleanExpiredTrash();
  refreshPlan();
  reloadTaskEditor(taskEdits);
  reloadProjectEditor(projectEdits);
  reloadEntryEditor(entryEdits);
  if (profileDraft !== undefined) {
    profileForm.elements.displayName.value = profileDraft;
    profileFeedback.textContent = draftReloadedMessage;
  }
  showToast("已载入最新计划");
};

const draftReloadedMessage = "已载入最新数据，你的修改已保留，请核对后再保存。";
const readFields = (fields) => fields.map(field => field.type === "checkbox" ? field.checked : field.value);
const fieldChanges = (fields, baseline) => readFields(fields)
  .map((value, index) => Object.is(value, baseline[index]) ? undefined : value);
const applyFields = (fields, values) => fields.forEach((field, index) => {
  if (values[index] !== undefined) field[field.type === "checkbox" ? "checked" : "value"] = values[index];
});

const enterAccount = (account) => {
  const session = sessionFor(account);
  loadAccountState(account);
  sessionStorage.setItem(SESSION_KEY, session);
  cleanExpiredTrash();
  authForm.reset();
  renderWorkspace();
  window.dispatchEvent(new Event("accountchange"));
};

const lockWorkspace = (notify = true) => {
  const id = activeAccount?.id;
  appShell.hidden = true;
  sessionStorage.removeItem(SESSION_KEY);
  if (notify && id) {
    try { localStorage.setItem(`${LOCK_KEY}:${id}`, randomHex()); } catch { /* This tab still locks. */ }
  }
  location.reload();
};
const workspaceSessionValid = () => {
  if (!activeAccount) return false;
  const current = readAccounts().find(account => account.id === activeAccount.id);
  return current && sessionStorage.getItem(SESSION_KEY) === sessionFor(current);
};
const checkWorkspaceSession = () => {
  if (!activeAccount) return;
  try {
    if (workspaceSessionValid()) return;
  } catch { /* Unreadable credentials invalidate the session. */ }
  lockWorkspace(false);
};
window.addEventListener("storage", event => {
  if (event.key === null || event.key === ACCOUNTS_KEY || event.key === `${LOCK_KEY}:${activeAccount?.id}`) checkWorkspaceSession();
});
window.addEventListener("pageshow", checkWorkspaceSession);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkWorkspaceSession();
});

authLoginTab.addEventListener("click", () => showAuth("login"));
authRegisterTab.addEventListener("click", () => showAuth("register"));
authRecoveryButton.addEventListener("click", () => {
  showAuth(authMode === "recover" ? "login" : "recover", "", authUsername.value.trim());
});
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (authSubmit.disabled) return;
  authSubmit.disabled = authLoginTab.disabled = authRegisterTab.disabled = authRecoveryButton.disabled = true;
  authHint.textContent = "";
  authHint.classList.remove("is-success");
  try {
    const username = authUsername.value.trim();
    const password = authPassword.value;
    const recoveryKey = authMode === "recover" ? authRecoveryKey.value.replace(/[\s-]/g, "").toLowerCase() : "";
    authRecoveryKey.value = "";
    if (!accountNamePattern.test(username)) throw new Error("用户名需为 2-24 位字母、数字、中文、下划线或连字符");
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    accounts = readAccounts(raw);
    if (authMode === "login") {
      const account = accountByUsername(username);
      const session = account && sessionFor(account);
      const passwordHash = await passwordDigest(password, account?.salt || randomHex());
      if (!account || account.passwordHash !== passwordHash) throw new Error("用户名或密码不正确");
      if (raw !== localStorage.getItem(ACCOUNTS_KEY) || session !== sessionFor(account)) {
        throw new Error("账号状态已更新，请重新登录");
      }
      enterAccount(account);
    } else if (authMode === "recover") {
      checkNewPassword(password, authConfirm.value);
      const account = accountByUsername(username);
      if (!account?.recoveryHash || !/^[a-f0-9]{32}$/.test(recoveryKey)
        || account.recoveryHash !== await recoveryDigest(account.id, recoveryKey)) {
        throw new Error("用户名或恢复密钥不正确，或此密钥已失效");
      }
      if (account.passwordHash === await passwordDigest(password, account.salt)) {
        throw new Error("新密码不能与原密码相同");
      }
      const [credential, { key, recoveryHash }] = await Promise.all([
        newPasswordCredential(password), newRecoveryCredential(account.id),
      ]);
      const updated = { ...account, ...credential, recoveryHash };
      const saved = await saveRecoveryKey(updated.username, key);
      replaceAccount(raw, accounts, updated);
      showAuth("login", `密码已重置，旧密钥已失效。${recoverySaveMessage(saved)}`, updated.username);
    } else {
      if (accountByUsername(username)) throw new Error("这个用户名已经存在，请换一个");
      checkNewPassword(password, authConfirm.value);
      const displayName = authDisplayName.value.trim();
      const legacy = !accounts.length ? localStorage.getItem(STORAGE_KEY) : null;
      const next = legacy ? normalizeState(JSON.parse(legacy)) : emptyState();
      const id = next.profile?.id || `user-${randomHex()}`;
      const [credential, recovery] = await Promise.all([
        newPasswordCredential(password), newRecoveryCredential(id),
      ]);
      const account = { id, username, ...credential, recoveryHash: recovery.recoveryHash };
      next.profile = { id, displayName: displayName || next.profile?.displayName || username };
      const key = accountStorageKey(id);
      const saved = await saveRecoveryKey(account.username, recovery.key);
      if (raw !== localStorage.getItem(ACCOUNTS_KEY) || accountById(id) || localStorage.getItem(key) !== null
        || (!accounts.length && legacy !== localStorage.getItem(STORAGE_KEY))) {
        throw new Error("账号数据已在其他页面修改，请刷新后重试");
      }
      localStorage.setItem(key, JSON.stringify(next));
      try {
        localStorage.setItem(ACCOUNTS_KEY, JSON.stringify({ version: 1, accounts: [...accounts, account] }));
      } catch (error) {
        localStorage.removeItem(key);
        throw error;
      }
      accounts.push(account);
      if (legacy) {
        localStorage.removeItem(STORAGE_KEY);
        legacyPlanRaw = null;
      }
      enterAccount(account);
      showToast(`${legacy ? "旧版计划已迁移。" : "账号已创建。"}${recoverySaveMessage(saved)}`);
    }
  } catch (error) {
    authHint.textContent = error.message || "账号操作未完成，请重试";
  } finally {
    authSubmit.disabled = authLoginTab.disabled = authRegisterTab.disabled = authRecoveryButton.disabled = false;
  }
});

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
const matchesTaskFilter = (task) => {
  const done = task.completed || Number(task.progress) >= 100;
  return taskFilter === "all" || (taskFilter === "incomplete" ? !done : taskFilter === "completed" ? done : taskFilter === task.projectId);
};
const dayTasks = (date = activeDate) => state.tasks
  .filter((task) => taskMinutesOnDate(task, date) > 0 && matchesTaskFilter(task));
const carryoverTasks = () => activeDate === DAY_KEY
  ? state.tasks.filter(task => matchesTaskFilter(task) && taskMinutesOnDate(task, DAY_KEY) === 0
    && (task.completed
      ? task.firstStartedAt && task.completedAt && Daily.localDate(task.completedAt) === DAY_KEY
      : task.firstStartedAt && (task.timerStartedAt || task.date <= DAY_KEY)))
  : [];
const monthPrefix = (date = activeDate) => date.slice(0, 7);
const monthTasks = (date = activeDate) => state.tasks.filter((task) => taskMinutesInMonth(task, date) > 0);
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
    ...Array.from({ length: new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0).getDate() },
      (_, index) => `${monthPrefix(date)}-${String(index + 1).padStart(2, "0")}`)
      .filter(day => tasks.some(task => taskMinutesOnDate(task, day) > 0)),
  ])].sort();
  const monthName = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(dateObject(date));
  const totalMinutes = tasks.reduce((sum, task) => sum + taskMinutesInMonth(task, date), 0);
  const lines = [
    `# ${monthName}工作汇报`,
    "",
    `- 有记录的工作日：${actual.days.length}`,
    `- 按月内最后一次记录完成：${actual.completed}/${actual.count}`,
    `- 实际投入：${formatActualTime(actual.actualMilliseconds)}`,
    `- 计划投入：${Math.floor(totalMinutes / 60)}h${totalMinutes % 60 ? ` ${totalMinutes % 60}m` : ""}`,
    "",
  ];

  if (!dates.length) {
    lines.push("本月还没有工作记录或任务安排。");
    return lines.join("\n");
  }

  dates.forEach((day) => {
    const dayTasksForReport = tasks
      .filter((task) => taskMinutesOnDate(task, day) > 0)
      .sort((a, b) => taskWindow(a)[0] - taskWindow(b)[0]);
    lines.push(`## ${dateLabel(day)}（${weekdayLabel(day)}）`, "");
    const rows = actual.entries.filter(row => row.date === day);
    if (rows.length) {
      lines.push("### 当日执行", "");
      for (const row of rows) {
        lines.push(`- **${markdownLine(row.title)}** · ${markdownLine(row.project || "未关联项目")} · ${markdownLine(row.category)} · ${row.progress}% · 实际 ${formatActualTime(Daily.milliseconds(row))}`,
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
          `当日 ${formatMinutes(taskMinutesOnDate(task, day))}`,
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
// UTC arithmetic keeps calendar-day scheduling independent of daylight-saving changes.
const scheduleMinute = (date, time = "00:00") => Date.parse(`${date}T${time}:00Z`) / 60000;
const taskWindow = (task) => {
  const start = scheduleMinute(task.date || DAY_KEY, task.start);
  return [start, start + taskMinutes(task)];
};
const taskEnd = (task) => {
  const value = new Date(taskWindow(task)[1] * 60000).toISOString();
  return { date: value.slice(0, 10), time: value.slice(11, 16) };
};
const taskLastDate = (task) => new Date((taskWindow(task)[1] - 1) * 60000).toISOString().slice(0, 10);
const taskMinutesBetween = (task, from, to) => {
  const [start, end] = taskWindow(task);
  return Math.max(0, Math.min(end, to) - Math.max(start, from));
};
const taskMinutesOnDate = (task, date) => {
  const day = scheduleMinute(date);
  return taskMinutesBetween(task, day, day + 1440);
};
const taskMinutesInMonth = (task, date) => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return taskMinutesBetween(task, scheduleMinute(`${monthPrefix(date)}-01`), Date.UTC(year, month, 1) / 60000);
};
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
  const shared = Daily.allowed(state, task);
  const label = project ? `<span class="project-pill">${colorDot(project.color)}${escapeHtml(project.name)}</span>`
    : '<span class="private-label"><i data-lucide="circle-off"></i>未关联项目</span>';
  return `${label}${shared ? '<span class="sync-label"><i data-lucide="send"></i>允许同步执行记录</span>' : ""}`;
};

const taskRecordDay = (task, date, preferHistory = false) => {
  const today = Daily.localDate();
  const day = date > today ? today : date;
  if ((!preferHistory && !task.completed) || Daily.entry(state, task.id, day)) return day;
  return Daily.history(state, task.id).find(row => row.date <= today)?.date || day;
};

const taskMarkup = (task, carryover) => {
  const progress = Math.max(0, Math.min(100, Number(task.progress) || 0));
  const end = taskEnd(task);
  const actualMinutes = Math.floor(Daily.taskMilliseconds(state, task) / 60000);
  const running = Boolean(task.timerStartedAt);
  const status = task.completed ? "已完成" : running ? "进行中" : task.firstStartedAt ? "已暂停" : "";
  const startLabel = task.date < activeDate ? "00:00" : task.start;
  const endLabel = end.date > activeDate ? "24:00" : end.time;
  const hasRecord = Daily.entry(state, task.id, taskRecordDay(task, activeDate));
  return `
    ${carryover ? "" : `<div class="task-time"><strong>${escapeHtml(startLabel)}</strong><span>${escapeHtml(endLabel)}</span></div>`}
    <div class="task-surface">
      <div class="task-heading">
        <button type="button" class="task-title">${escapeHtml(task.title)}</button>
        ${status ? `<span class="task-status${running ? " is-running" : ""}">${status}</span>` : ""}
      </div>
      <div class="task-meta">${showTaskMeta(task)}</div>
      ${task.note ? `<div class="task-note">${escapeHtml(task.note)}</div>` : ""}
      <div class="task-footer">
        <span class="task-duration"><i data-lucide="clock-3"></i><span>${carryover ? `原计划 ${escapeHtml(task.date.slice(5).replace("-", "/"))} · ` : ""}${escapeHtml(task.duration)}${actualMinutes ? ` · 已投入 ${formatMinutes(actualMinutes)}` : ""}${!carryover && end.date > task.date ? ` · 至 ${end.date.slice(5).replace("-", "/")} ${end.time}` : ""}</span></span>
        <div class="task-progress" role="progressbar" aria-label="任务进度" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="width: ${progress}%"></span></div>
        <span class="task-percent">${progress}%</span>
        <div class="task-tools">
          <button type="button" class="icon-button task-menu" aria-label="编辑任务" title="编辑任务" data-task-action="edit"><i data-lucide="pencil"></i></button>
          <button type="button" class="icon-button task-menu delete-icon" aria-label="删除任务" title="删除任务" data-task-action="delete"><i data-lucide="trash-2"></i></button>
        </div>
        <div class="task-actions" role="group" aria-label="任务快捷操作">
          ${task.completed ? "" : `
            <button type="button" class="${running ? "secondary-button" : "primary-button"}" data-task-action="${running ? "pause" : "start"}"><i data-lucide="${running ? "pause" : "play"}"></i>${running ? "暂停" : task.firstStartedAt ? "继续" : "开始"}</button>
            <button type="button" class="secondary-button" data-task-action="finish"><i data-lucide="check"></i>完成</button>`}
          <button type="button" class="secondary-button" data-task-action="record"><i data-lucide="notebook-pen"></i>${hasRecord ? "编辑记录" : "记录"}</button>
        </div>
      </div>
    </div>
  `;
};

const taskElement = (task, carryover = false) => {
  const article = document.createElement(carryover ? "li" : "article");
  article.className = carryover ? "task-block carryover-task" : "task-block";
  article.style.cssText = projectTone(projectColor(task.projectId));
  article.dataset.taskId = task.id;
  article.innerHTML = taskMarkup(task, carryover);
  return article;
};

const renderTaskTimeline = () => {
  $$(".task-block").forEach((element) => element.remove());
  dayTasks().sort((a, b) => taskWindow(a)[0] - taskWindow(b)[0]).forEach((task) => $(".timeline").append(taskElement(task)));
  const carryovers = carryoverTasks();
  $("#carryoverSection").hidden = !carryovers.length;
  $("#carryoverList").replaceChildren(...carryovers.map(task => taskElement(task, true)));
  $("#taskEmptyState").hidden = dayTasks().length > 0 || carryovers.length > 0;
  $("#taskEmptyTitle").textContent = taskFilter !== "all"
    ? "没有符合筛选条件的任务"
    : activeDate === DAY_KEY ? "今天还没有任务" : "当天还没有任务";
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
    return `<button class="pulse-project" data-project-id="${escapeHtml(project.id)}"><span class="project-name">${colorDot(project.color)}<strong>${escapeHtml(project.name)}</strong></span><span>${progress}%</span></button>`;
  }).join("");
};

const updateSummary = () => {
  const allTasks = state.tasks.filter((task) => taskMinutesOnDate(task, activeDate) > 0);
  const total = allTasks.length;
  const completed = allTasks.filter((task) => task.completed || Number(task.progress) >= 100).length;
  const minutes = allTasks.reduce((sum, task) => sum + taskMinutesOnDate(task, activeDate), 0);
  const communication = allTasks.filter((task) => task.communication)
    .reduce((sum, task) => sum + taskMinutesOnDate(task, activeDate), 0);
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const planned = remainder ? `${hours}h ${remainder}m` : `${hours}h`;
  $("#todayCount").textContent = allTasks.length;
  $("#inboxCount").textContent = state.tasks.filter((task) => !task.projectId).length;
  $("#logCount").textContent = Daily.month(state, "").days.length;
  renderTrashCount();
  $("#completionPercent").textContent = percent;
  $("#completionCount").textContent = `完成 ${completed} / ${total}`;
  $("#plannedHours").textContent = planned;
  $("#focusHours").textContent = planned;
  $("#communicationMinutes").textContent = `${communication}m`;
  $("#freeHours").textContent = `${Math.max(0, 8 - Math.ceil(minutes / 60))}h`;
  $("#capacityLabel").textContent = `${planned} / 8h`;
  const ringProgress = Math.min(100, Math.round((minutes / (8 * 60)) * 100));
  $("#progressRing").style.background = `conic-gradient(var(--cyan) 0 ${ringProgress}%, #e8eded ${ringProgress}% 100%)`;
  $("#dateLabel").textContent = dateLabel(activeDate);
  $("#dateEyebrow").innerHTML = `<span class="live-dot"></span>${weekdayLabel(activeDate)} · ${activeDate === DAY_KEY ? "今天" : "计划日"}`;
  $("#planTitle").textContent = activeDate === DAY_KEY ? "今日计划" : "当日计划";
  renderWorkNote();
  $("#todaySummary").innerHTML = total
    ? `<strong>${total} 个任务</strong> · 已完成 <strong>${completed} 个</strong> · 预计投入 <strong>${formatMinutes(minutes)}</strong>`
    : "从一件重要的事开始安排。";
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
    return `<button class="nav-item project-link ${activeProjectId === project.id ? "active" : ""}" data-view="project" data-project-id="${escapeHtml(project.id)}" aria-label="${escapeHtml(project.name)}" title="${escapeHtml(project.name)}">${colorDot(project.color)}<span>${escapeHtml(project.name)}</span><b>${count}</b></button>`;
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
const taskEditFields = ["title", "date", "start", "duration", "project", "progress", "note", "sync", "private"]
  .map(name => form.elements[name]);
let taskBaseline;
const updateDuration = (fromEnd = false) => {
  const { date, start, end, duration } = form.elements;
  const startMinute = timeToMinutes(start.value);
  if (fromEnd) {
    const days = Math.floor((startMinute + (duration.valueAsNumber || 0)) / 1440);
    const difference = days * 1440 + timeToMinutes(end.value) - startMinute;
    duration.value = start.value && end.value ? (difference > 0 ? difference : difference + 1440) : "";
  }
  const minutes = duration.valueAsNumber;
  const endValue = new Date((scheduleMinute(date.value || activeDate, start.value) + minutes) * 60000);
  const valid = start.value && Number.isSafeInteger(minutes) && minutes > 0 && Number.isFinite(endValue.getTime());
  duration.setCustomValidity(minutes > 0 && !valid ? "请输入有效的预计时长。" : "");
  if (!fromEnd) end.value = valid ? endValue.toISOString().slice(11, 16) : "";
  $("#durationHint").textContent = valid
    ? `${formatMinutes(minutes)} · 结束于 ${endValue.toISOString().slice(0, 10)} ${end.value}` : "";
};
form.elements.date.addEventListener("input", () => updateDuration());
form.elements.start.addEventListener("input", () => updateDuration());
form.elements.duration.addEventListener("input", () => updateDuration());
form.elements.end.addEventListener("input", () => updateDuration(true));
const openTaskModal = (task) => {
  taskDirty = false;
  const editing = Boolean(task?.id);
  $("#modalTitle").textContent = editing ? "编辑任务" : "安排一个新任务";
  form.elements.taskId.value = editing ? task.id : "";
  form.elements.title.value = editing ? task.title : "";
  form.elements.date.value = editing ? task.date || activeDate : task?.date || activeDate;
  form.elements.start.value = editing ? task.start : "09:00";
  form.elements.end.value = editing ? task.end || formatEndTime(task.start || "09:00", task.duration || "1 小时") : "10:00";
  form.elements.duration.value = editing ? taskMinutes(task) : 60;
  updateDuration();
  form.elements.project.value = task?.projectId || "";
  form.elements.progress.value = editing ? String(task.completed ? 100 : task.progress) : "0";
  form.elements.sync.checked = editing ? task.sync : !!getProject(task?.projectId)?.sync;
  form.elements.private.checked = editing ? task.private : false;
  form.elements.note.value = editing ? task.note || "" : "";
  renderHistory(editing ? task : null);
  showScope();
  $("#deleteTaskButton").hidden = !editing;
  $("#submitTaskLabel").textContent = editing ? "保存修改" : "添加任务";
  taskBaseline = readFields(taskEditFields);
  $("#taskEditStatus").textContent = "";
  modalBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
  form.elements.title.focus({ preventScroll: true });
  $(".modal", modalBackdrop).scrollTop = 0;
};
const closeModal = () => {
  modalBackdrop.hidden = true;
  document.body.style.overflow = "";
};
const captureTaskEditor = () => modalBackdrop.hidden ? null : {
  id: form.elements.taskId.value,
  values: readFields(taskEditFields),
  edits: fieldChanges(taskEditFields, taskBaseline),
};
const reloadTaskEditor = (draft) => {
  if (!draft) return;
  const task = state.tasks.find(item => item.id === draft.id);
  if (!draft.id || !task) {
    applyFields(taskEditFields, draft.values);
  } else {
    openTaskModal(task);
    applyFields(taskEditFields, draft.edits);
  }
  form.elements.project.value ||= "";
  taskDirty = taskDirty || draft.edits.some(value => value !== undefined);
  if (draft.id && !task) {
    renderHistory(null);
    $("#deleteTaskButton").hidden = true;
  }
  updateDuration();
  showScope();
  $("#taskEditStatus").textContent = draft.id && !task
    ? "此任务已被删除。输入仍保留，可复制到新任务。" : draftReloadedMessage;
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
const savePersonalFile = async (folder, content, filename, type) => {
  if (await PersonalFiles.write(folder, filename, content)) return true;
  downloadFile(content, filename, type);
  return false;
};
const saveRecoveryKey = (username, key) => {
  const formatted = key.toUpperCase().match(/.{4}/g).join("-");
  return savePersonalFile("recovery",
    `工作计划恢复密钥\n用户名：${username}\n恢复密钥：${formatted}\n请妥善保管，可用于重置此本机账号的密码。\n`,
    `work-plan-recovery-${username}.txt`);
};
const recoverySaveMessage = saved => saved ? "新密钥已保存到 personal/recovery。" : "请检查浏览器下载并妥善保管密钥文件。";

const profileDialog = $("#profileDialog");
const profileForm = $("#profileForm");
const profileId = $("#profileId");
const profileFeedback = $("#profileFeedback");

const renderProfile = () => {
  const name = state.profile?.displayName || activeAccount?.username || DEFAULT_PROFILE_NAME;
  const initial = Array.from(name || "本")[0];
  $("#sidebarProfileName").textContent = name;
  $("#sidebarProfileName").title = name;
  $("#sidebarAvatar").textContent = $(".top-avatar").textContent = initial;
  profileForm.elements.displayName.value = state.profile?.displayName || "";
  $("#profileUsername").value = activeAccount?.username || "";
  profileId.value = activeAccount?.id || state.profile?.id || "";
  $("#copyProfileId").disabled = !activeAccount;
};

const openProfile = () => {
  renderProfile();
  profileFeedback.textContent = activeAccount ? "个人标识由账号固定生成，不能手动修改。" : "尚未登录";
  profileDialog.showModal();
};

$("#closeProfile").onclick = $("#cancelProfile").onclick = () => profileDialog.close();
profileForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const displayName = profileForm.elements.displayName.value.trim();
  if (displayName.length > PROFILE_NAME_LIMIT) {
    profileFeedback.textContent = `显示名称最多 ${PROFILE_NAME_LIMIT} 个字符`;
    return;
  }
  const previous = state.profile;
  if (activeAccount && previous.displayName !== displayName) {
    state.profile = { id: activeAccount.id, displayName };
    if (!saveState()) {
      state.profile = previous;
      profileFeedback.textContent = "资料未保存，当前输入仍保留。";
      return;
    }
  }
  renderProfile();
  profileDialog.close();
  showToast("个人资料已保存");
});

$("#copyProfileId").addEventListener("click", async () => {
  if (!profileId.value) return;
  try {
    await navigator.clipboard.writeText(profileId.value);
    profileFeedback.textContent = "已复制个人标识";
  } catch {
    profileId.focus();
    profileId.select();
    profileFeedback.textContent = "个人标识已选中，请手动复制";
  }
});

const securityDialog = $("#securityDialog");
const securityForm = $("#securityForm");
const securityFeedback = $("#securityFeedback");
const closeSecurity = $("#closeSecurity");
const saveSecurity = $("#saveSecurity");
const passwordMode = $("#changePasswordMode");
const recoveryMode = $("#recoveryMode");
let securityMode = "password";

const showRecoveryStatus = (account) => {
  $("#recoveryStatus").textContent = account.recoveryHash
    ? "已设置恢复密钥。更换后旧密钥失效，请保管新文件。"
    : "尚未设置恢复密钥。生成后请妥善保管密钥文件。";
  $("#saveSecurityLabel").textContent = securityMode === "password" ? "保存新密码"
    : account.recoveryHash ? "更换并保存密钥" : "生成并保存密钥";
};
const showSecurityMode = (mode) => {
  const changingPassword = mode === "password";
  securityMode = mode;
  for (const [button, selected] of [[passwordMode, changingPassword], [recoveryMode, !changingPassword]]) {
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", selected);
  }
  securityForm.reset();
  securityFeedback.classList.remove("is-success");
  securityFeedback.textContent = "";
  $("#securityNewPassword").hidden = changingPassword === false;
  for (const field of [securityForm.elements.newPassword, securityForm.elements.confirmPassword]) {
    field.disabled = !changingPassword;
    field.required = changingPassword;
  }
  $("#recoveryStatus").hidden = changingPassword;
  showRecoveryStatus(activeAccount);
};
const openSecurity = () => {
  if (!activeAccount) return;
  showSecurityMode("password");
  securityDialog.showModal();
  securityForm.elements.currentPassword.focus();
};
$("#profileSecurity").onclick = () => {
  profileDialog.close();
  openSecurity();
};
passwordMode.onclick = () => { if (securityMode !== "password") showSecurityMode("password"); };
recoveryMode.onclick = () => { if (securityMode !== "recovery") showSecurityMode("recovery"); };
closeSecurity.onclick = () => securityDialog.close();
securityDialog.addEventListener("cancel", event => {
  if (saveSecurity.disabled) event.preventDefault();
});
securityDialog.addEventListener("close", () => {
  if (securityDialog.open) return;
  securityForm.reset();
});
securityForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeAccount || saveSecurity.disabled) return;
  saveSecurity.disabled = closeSecurity.disabled = passwordMode.disabled = recoveryMode.disabled = true;
  securityFeedback.textContent = "";
  securityFeedback.classList.remove("is-success");
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    const list = readAccounts(raw);
    const account = list.find(item => item.id === activeAccount.id);
    const session = sessionStorage.getItem(SESSION_KEY);
    if (!account || session !== sessionFor(account)) throw new Error("登录已失效，请重新登录");
    const form = new FormData(securityForm);
    const current = form.get("currentPassword");
    const password = form.get("newPassword");
    if (securityMode === "password") {
      checkNewPassword(password, form.get("confirmPassword"));
    }
    if (account.passwordHash !== await passwordDigest(current, account.salt)) {
      throw new Error("当前密码不正确");
    }
    let updated;
    let recoveryKey;
    if (securityMode === "password") {
      if (current === password) throw new Error("新密码不能与原密码相同");
      updated = { ...account, ...await newPasswordCredential(password) };
    } else {
      const recovery = await newRecoveryCredential(account.id);
      recoveryKey = recovery.key;
      updated = { ...account, recoveryHash: recovery.recoveryHash };
    }
    if (session !== sessionFor(account)) throw new Error("登录已失效，请重新登录");
    const saved = recoveryKey ? await saveRecoveryKey(updated.username, recoveryKey) : false;
    if (session !== sessionFor(account)) throw new Error("登录已失效，请重新登录");
    replaceAccount(raw, list, updated);
    activeAccount = updated;
    sessionStorage.setItem(SESSION_KEY, sessionFor(updated));
    securityFeedback.classList.add("is-success");
    securityForm.reset();
    showRecoveryStatus(updated);
    if (recoveryKey) {
      securityFeedback.textContent = `恢复密钥已更新。${recoverySaveMessage(saved)}`;
    } else {
      securityFeedback.textContent = "密码已更新。其他标签页需要重新登录。";
    }
  } catch (error) {
    securityForm.elements.currentPassword.value = "";
    securityFeedback.textContent = error.message || "安全设置未保存，请重试";
  } finally {
    saveSecurity.disabled = closeSecurity.disabled = passwordMode.disabled = recoveryMode.disabled = false;
    if (securityDialog.open) securityForm.elements.currentPassword.focus();
  }
});

const backupSnapshot = () => {
  const now = Date.now();
  const snapshot = structuredClone(state);
  snapshot.trash = Trash.live(snapshot.trash, now);
  for (const task of snapshot.tasks) {
    if (task.timerStartedAt) Daily.pause(snapshot, task, newId, Math.max(now, task.timerStartedAt));
  }
  return { ...snapshot, day: DAY_KEY, focus: false, focusStartedAt: null, focusElapsed: focusSeconds(),
    exportedAt: new Date(now).toISOString() };
};
const exportBackup = async (backup = null) => {
  try {
    const snapshot = backup || backupSnapshot();
    const saved = await savePersonalFile("backups", JSON.stringify({ ...snapshot, trash: Trash.live(snapshot.trash) }, null, 2),
      `lumen-backup-${backup ? "before-restore-" : ""}${DAY_KEY}.json`, "application/json;charset=utf-8");
    showToast(saved ? "备份已保存到 personal/backups" : "请检查浏览器下载中的数据备份");
  } catch (error) {
    showToast(error.message);
  }
};

const restoreBackup = (imported) => {
  if (!activeAccount) return;
  let next;
  try {
    Daily.validate(imported);
    next = normalizeState({ ...imported, focus: false, focusStartedAt: null });
    const exportedAt = typeof imported.exportedAt === "string" ? Date.parse(imported.exportedAt) : NaN;
    for (const task of next.tasks) {
      if (task.timerStartedAt) {
        Daily.pause(next, task, newId, Number.isFinite(exportedAt)
          ? Math.max(task.timerStartedAt, Math.min(exportedAt, Date.now())) : task.timerStartedAt);
      }
    }
  } catch {
    return showToast("备份文件格式不正确");
  }
  const identity = imported.profile?.id && imported.profile.id !== activeAccount.id
    ? "备份中的个人标识不会替换当前账号。" : "当前账号的个人标识会保留。";
  if (!window.confirm(`将恢复 ${next.tasks.length} 个任务、${next.entries.length} 条执行记录，并覆盖当前计划数据。\n${identity}\n浏览器会保留本次覆盖前的计划，可从头像菜单恢复或导出。\n继续恢复？`)) return;
  const previous = state;
  let checkpoint;
  try {
    if (!checkPlanVersion()) return;
    checkpoint = backupSnapshot();
  } catch {
    return showToast("无法备份当前计划，未执行覆盖。");
  }
  next.profile = previous.profile;
  state = next;
  if (!saveState(checkpoint)) { state = previous; return; }
  refreshPlan();
  showToast("备份已恢复，覆盖前副本已保留");
};
const importBackup = async (file) => {
  let content;
  try { content = await file.text(); }
  catch { return showToast("无法读取备份文件，请重新选择"); }
  let imported;
  try { imported = JSON.parse(content); }
  catch { return showToast("备份文件格式不正确"); }
  restoreBackup(imported);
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
    <button data-utility-action="profile"><i data-lucide="user-round"></i>个人资料</button>
    <button data-utility-action="security"><i data-lucide="shield-check"></i>账号安全</button>
    <button data-utility-action="lock"><i data-lucide="lock-keyhole"></i>锁定 / 切换账号</button>
    <button data-utility-action="export-backup"><i data-lucide="download"></i>导出数据备份</button>
    <button data-utility-action="import-backup"><i data-lucide="upload"></i>恢复数据备份</button>
    ${restorePoint ? `<button data-utility-action="restore-checkpoint"><i data-lucide="refresh-cw"></i>恢复覆盖前的计划</button>
    <button data-utility-action="export-checkpoint"><i data-lucide="download"></i>导出覆盖前的备份</button>` : ""}
    <button data-utility-action="personal-files"><i data-lucide="folder"></i>文件保存位置</button>
    <button data-utility-action="clear-filter"><i data-lucide="list-filter"></i>清除任务筛选</button>
  `;
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.top = `${Math.max(12, Math.min(window.innerHeight - menu.offsetHeight - 12, box.bottom + 8))}px`;
  menu.style.right = `${Math.max(12, window.innerWidth - box.right)}px`;
  renderIcons();
  menu.addEventListener("click", (event) => {
    const action = event.target.closest("[data-utility-action]")?.dataset.utilityAction;
    if (!action) return;
    menu.remove();
    if (action === "profile") {
      anchor.focus();
      openProfile();
    }
    if (action === "security") {
      anchor.focus();
      openSecurity();
    }
    if (action === "lock") lockWorkspace();
    if (action === "export-backup") exportBackup();
    if (action === "import-backup") $("#backupInput").click();
    if (action === "restore-checkpoint" && restorePoint) restoreBackup(restorePoint);
    if (action === "export-checkpoint" && restorePoint) exportBackup(restorePoint);
    if (action === "personal-files") {
      anchor.focus();
      PersonalFiles.open();
    }
    if (action === "clear-filter") {
      taskFilter = "all";
      $("#taskFilterSelect").value = "all";
      renderTaskTimeline();
      updateSummary();
    }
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
  if (view === "trash" && cleanExpiredTrash()) renderTrashCount();
  if (view !== activeView || projectId !== activeProjectId) $(".workspace-scroll").scrollTop = 0;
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
  const label = view === "today" ? "今日" : view === "calendar" ? "日历" : view === "inbox" ? "收集箱" : view === "logs" ? "工作记录" : view === "trash" ? "回收站" : view === "projects" ? "管理项目" : getProject(projectId)?.name || "项目";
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
        <div class="secondary-header"><div><h1>日历</h1><p>${dateLabel(days[0])} — ${dateLabel(days[6])}</p></div><div class="calendar-actions"><button class="icon-button" data-calendar-nav="-7" aria-label="上一周"><i data-lucide="chevron-left"></i></button><button class="secondary-button" data-calendar-today>今天</button><button class="icon-button" data-calendar-nav="7" aria-label="下一周"><i data-lucide="chevron-right"></i></button><button class="primary-button" data-secondary-action="new-task"><i data-lucide="plus"></i>新建任务</button></div></div>
        <div class="calendar-grid">${days.map((date) => {
          const tasks = dayTasks(date);
          const value = dateObject(date);
          const label = `${new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(value)} ${value.getDate()}`;
          return `<button class="calendar-day ${date === activeDate ? "today" : ""}" data-calendar-date="${date}"><strong>${label}</strong>${tasks.length ? `<div class="calendar-task-list">${tasks.slice(0, 3).map((task) => `<span class="calendar-task">${colorDot(projectColor(task.projectId), "task-dot")}${escapeHtml(task.title)}</span>`).join("")}${tasks.length > 3 ? `<small>+${tasks.length - 3} 个任务</small>` : ""}</div>` : '<span class="calendar-empty">暂无安排</span>'}</button>`;
        }).join("")}</div>
      </section>`;
  } else if (view === "logs") {
    const actual = Daily.month(state, monthPrefix());
    const entries = actual.days.slice().reverse();
    const tasks = monthTasks();
    const plannedMinutes = tasks.reduce((sum, task) => sum + taskMinutesInMonth(task, activeDate), 0);
    const monthName = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(dateObject(activeDate));
    secondaryView.innerHTML = `
      <section class="secondary-panel"><div class="secondary-header"><div><h1>工作记录</h1><p>${monthName}</p></div><div class="calendar-actions"><button class="icon-button" data-month-nav="-1" aria-label="上个月"><i data-lucide="chevron-left"></i></button><button class="secondary-button" data-secondary-action="export-report"><i data-lucide="download"></i>导出本月汇报</button><button class="secondary-button" data-month-nav="0">本月</button><button class="icon-button" data-month-nav="1" aria-label="下个月"><i data-lucide="chevron-right"></i></button><button class="primary-button" data-secondary-action="log-today"><i data-lucide="pen-line"></i>记录今天</button></div></div>
      <div class="report-summary"><div><strong>${entries.length}</strong><span>有记录的工作日</span></div><div><strong>${actual.completed}/${actual.count}</strong><span>按月内最后记录完成</span></div><div><strong>${formatActualTime(actual.actualMilliseconds)}</strong><span>实际投入</span></div><div><strong>${formatMinutes(plannedMinutes)}</strong><span>计划投入</span></div></div>
      <div class="log-list">${entries.length ? entries.map(date => {
        const note = state.logs[date] || "";
        const day = escapeHtml(date);
        return `<div class="secondary-row">
          <button type="button" class="log-entry" data-log-date="${day}"><span class="log-date"><strong>${dateLabel(date)}</strong><small>${weekdayLabel(date)}</small></span><span class="log-content">${escapeHtml(note)}</span><i data-lucide="arrow-up-right"></i></button>
          ${note.trim() ? rowDeleteButton(`data-delete-note="${day}"`, "删除每日小记") : ""}
        </div>${actual.entries.filter(row => row.date === date).map(row => `<div class="secondary-row">
          ${entryMarkup(row)}${rowDeleteButton(`data-delete-entry="${escapeHtml(row.taskId)}" data-entry-date="${day}"`, "删除执行记录")}
        </div>`).join("")}`;
      }).join("") : '<div class="empty-state large"><i data-lucide="notebook-pen"></i><strong>还没有工作记录</strong></div>'}</div></section>`;
  } else if (view === "trash") {
    renderTrash();
  } else if (view === "inbox") {
    const tasks = state.tasks.filter((task) => !task.projectId);
    secondaryView.innerHTML = `
      <section class="secondary-panel"><div class="secondary-header"><div><h1>收集箱</h1><p>未关联项目的任务</p></div><button class="primary-button" data-secondary-action="new-task"><i data-lucide="plus"></i>新建任务</button></div>
      <div class="secondary-list">${tasks.length ? tasks.map(task => {
        const id = escapeHtml(task.id);
        return `<div class="secondary-row">
          <button type="button" class="secondary-task" data-task-id="${id}"><span class="task-dot"></span><span>${escapeHtml(task.title)}</span><b>${task.progress}%</b></button>
          ${rowDeleteButton(`data-delete-inbox-task="${id}"`, "删除任务")}
        </div>`;
      }).join("") : '<div class="empty-state large"><i data-lucide="inbox"></i><strong>收集箱是空的</strong><span>不确定归到哪个项目的任务，可以先放在这里。</span></div>'}</div></section>`;
  } else {
    projectBoard.render(secondaryView, projectId);
  }
  renderIcons();
};

const rowDeleteButton = (attrs, label) => `<button type="button" class="icon-button delete-icon" ${attrs}
  aria-label="${label}" title="${label}"><i data-lucide="trash-2"></i></button>`;

const renderTrash = () => {
  const selection = new Set($$("[data-trash-select]:checked", secondaryView).map(box => box.value));
  const now = Date.now();
  const items = Trash.live(state.trash, now).sort((a, b) => b.deletedAt - a.deletedAt);
  const timestamp = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
  secondaryView.innerHTML = `<section class="secondary-panel trash-panel">
    <div class="secondary-header"><div><h1 tabindex="-1">回收站</h1><p id="trashSummary">${items.length} 项 · 删除后保留 ${Trash.days} 天</p></div></div>
    ${items.length ? `<div class="trash-toolbar">
      <label><input type="checkbox" id="selectAllTrash">全选</label>
      <span id="trashSelection" aria-live="polite"></span>
      <div class="trash-actions">
        <button class="secondary-button" type="button" data-trash-action="restore"><i data-lucide="refresh-cw"></i>恢复所选</button>
        <button class="danger-button" type="button" data-trash-action="purge"><i data-lucide="trash-2"></i>彻底删除</button>
      </div>
    </div>
    <ul class="trash-list">${items.map(item => {
      const { kind, record, deletedAt } = item;
      const id = escapeHtml(item.id);
      const days = Trash.remaining(item, now);
      const date = record.date ? ` · ${escapeHtml(record.date)}` : "";
      const detail = Trash.details(item);
      return `<li class="trash-row">
        <input type="checkbox" data-trash-select value="${id}" aria-labelledby="trash-title-${id}" ${selection.has(item.id) ? "checked" : ""}>
        <div class="trash-item">
          <small>${Trash.labels[kind]}${date}</small>
          <strong id="trash-title-${id}">${escapeHtml(Trash.title(item))}</strong>
          ${detail ? `<p>${escapeHtml(detail)}</p>` : ""}
          <small>${timestamp.format(deletedAt)} 删除 · <span class="${days <= 3 ? "trash-expiring" : ""}">${days} 天后清除</span></small>
        </div>
        <div class="trash-row-actions">
          <button class="icon-button" type="button" data-trash-action="restore" data-trash-id="${id}" aria-label="恢复${Trash.labels[kind]}" title="恢复${Trash.labels[kind]}"><i data-lucide="refresh-cw"></i></button>
          ${rowDeleteButton(`data-trash-action="purge" data-trash-id="${id}"`, "彻底删除")}
        </div>
      </li>`;
    }).join("")}</ul>` : '<div class="empty-state large"><i data-lucide="trash-2"></i><strong>回收站为空</strong></div>'}
  </section>`;
  updateTrashSelection();
};

const updateTrashSelection = () => {
  const selectAll = $("#selectAllTrash");
  if (!selectAll) return;
  const boxes = $$("[data-trash-select]", secondaryView);
  const count = boxes.filter(box => box.checked).length;
  selectAll.checked = count === boxes.length;
  selectAll.indeterminate = count > 0 && count < boxes.length;
  $("#trashSelection").textContent = `已选 ${count} 项`;
  $$(".trash-toolbar [data-trash-action]", secondaryView).forEach(button => { button.disabled = !count; });
};

const changeTrash = (button) => {
  const requested = new Set(button.dataset.trashId ? [button.dataset.trashId]
    : $$("[data-trash-select]:checked", secondaryView).map(box => box.value));
  const purge = button.dataset.trashAction === "purge";
  const requestedItems = Trash.live(state.trash).filter(item => requested.has(item.id));
  if (!requestedItems.length) {
    cleanExpiredTrash();
    refreshPlan();
    return showToast("所选内容已到期");
  }
  if (purge && !window.confirm(`彻底删除所选 ${requestedItems.length} 项？这些内容将无法从回收站恢复，之前导出的备份文件不受影响。`)) return;
  const selected = Trash.live(requestedItems);
  const previous = structuredClone(state);
  const changed = purge ? new Set(selected.map(item => item.id)) : Trash.restore(state, selected);
  state.trash = state.trash.filter(item => !changed.has(item.id));
  if (!saveState()) { state = previous; return; }
  refreshPlan();
  $(".trash-panel h1")?.focus({ preventScroll: true });
  const skipped = selected.length - changed.size;
  showToast(skipped ? `已恢复 ${changed.size} 项，${skipped} 项与现有内容冲突，仍留在回收站`
    : changed.size ? `已${purge ? "彻底删除" : "恢复"} ${changed.size} 项` : "所选内容已到期");
};

const createTask = (projectId = activeProjectId) => {
  const date = ["project", "projects"].includes(activeView) ? projectBoard.taskDate() : activeDate;
  openTaskModal({ projectId, date });
};
$("#openCreate").addEventListener("click", () => createTask());
$("#emptyCreate").addEventListener("click", () => createTask());
$("#closeModal").addEventListener("click", closeModal);
$("#cancelModal").addEventListener("click", closeModal);
modalBackdrop.addEventListener("click", (event) => { if (event.target === modalBackdrop) closeModal(); });
document.addEventListener("keydown", (event) => {
  if (!activeAccount || $("dialog[open]")) return;
  if (event.key.toLowerCase() === "n" && !event.ctrlKey && !event.metaKey && !event.altKey && modalBackdrop.hidden && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) createTask();
  if (event.key === "Escape") {
    closeModal();
  }
});

$(".timeline").addEventListener("click", (event) => {
  const card = event.target.closest("[data-task-id]");
  if (!card) return;
  const task = state.tasks.find((item) => item.id === card.dataset.taskId);
  if (!task) return;
  const action = event.target.closest("[data-task-action]")?.dataset.taskAction;
  if (["start", "pause", "finish"].includes(action)) {
    const wasFocused = card.contains(document.activeElement);
    if (!runTaskAction(task, action)) return;
    if (wasFocused) {
      const nextAction = { start: "pause", pause: "start", finish: "record" }[action];
      const currentCard = $(`.timeline [data-task-id="${CSS.escape(task.id)}"]`);
      const target = currentCard?.querySelector(`[data-task-action="${nextAction}"]`) || $("#taskFilterSelect");
      target.focus({ preventScroll: true });
    }
    return;
  }
  if (action === "edit") {
    openTaskModal(task);
    return;
  }
  if (action === "delete") {
    if (removeTask(task)) $("#taskFilterSelect").focus({ preventScroll: true });
    return;
  }
  openTaskActivity(task, taskRecordDay(task, activeDate, action !== "record"), { focusContent: action === "record" });
});

$("#taskForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const id = data.get("taskId");
  const projectId = data.get("project") || "";
  const progress = Number(data.get("progress"));
  const existing = state.tasks.find((task) => task.id === id);
  if (id && !existing) {
    $("#taskEditStatus").textContent = "此任务已被删除。输入仍保留，可复制到新任务。";
    return;
  }
  if (existing?.timerStartedAt && progress === 100) {
    return showToast("任务正在计时，请在执行记录中完成任务");
  }
  const nextDate = data.get("date") || activeDate;
  const nextStart = data.get("start") || "09:00";
  const nextEnd = data.get("end") || "";
  const nextStartMinutes = scheduleMinute(nextDate, nextStart);
  const plannedMinutes = Number(data.get("duration"));
  if (!Number.isSafeInteger(plannedMinutes) || plannedMinutes < 1
    || !Number.isFinite(new Date((nextStartMinutes + plannedMinutes) * 60000).getTime())) {
    showToast("请输入有效的预计时长");
    return;
  }
  const nextEndMinutes = nextStartMinutes + plannedMinutes;
  const scheduleChanged = !existing || existing.date !== nextDate || existing.start !== nextStart
    || existing.end !== nextEnd || taskMinutes(existing) !== plannedMinutes;
  const conflict = scheduleChanged && state.tasks.find((task) => {
    if (task.id === id) return false;
    const [startMinutes, endMinutes] = taskWindow(task);
    return nextStartMinutes < endMinutes && startMinutes < nextEndMinutes;
  });
  if (conflict && !window.confirm(`这会与“${conflict.title}”的时间重叠，仍然保存吗？`)) return;
  const title = String(data.get("title")).trim();
  if (!title) return showToast("请填写任务名称");
  const previous = structuredClone(state);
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
  if (!task.completed) task.completedAt = null;
  task.updatedAt = new Date().toISOString();
  if (!existing) state.tasks.push(task);
  if (!saveState()) {
    state = previous;
    $("#taskEditStatus").textContent = "任务未保存，当前输入仍保留。";
    return;
  }
  renderProjectNav();
  renderTaskTimeline();
  updateSummary();
  closeModal();
  showToast(existing ? "任务已更新" : "任务已添加");
  if (["projects", "project"].includes(activeView)) projectBoard.reveal(task);
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
});

const removeTask = (task) => {
  if (!task || !window.confirm(`将“${task.title}”移入回收站？已有执行记录将保留并停止同步。`)) return false;
  const previous = structuredClone(state);
  try {
    Daily.pause(state, task, newId);
  } catch (error) {
    state = previous;
    showToast(error.message);
    return false;
  }
  Trash.add(state, "task", task, newId("trash"));
  state.tasks = state.tasks.filter((item) => item.id !== task.id);
  if (!saveState()) { state = previous; return false; }
  renderProjectNav();
  renderTaskTimeline();
  updateSummary();
  if (!modalBackdrop.hidden) closeModal();
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
  showToast("任务已移入回收站");
  return true;
};
$("#deleteTaskButton").addEventListener("click", () => {
  removeTask(state.tasks.find((task) => task.id === form.elements.taskId.value));
});

const removeWorkRecord = (button) => {
  const { deleteEntry: taskId, entryDate, deleteNote } = button.dataset;
  const date = taskId ? entryDate : deleteNote;
  const day = dateLabel(date);
  const task = taskId ? state.tasks.find(item => item.id === taskId) : null;
  const entry = taskId ? state.entries.find(row => row.taskId === taskId && row.date === date) : null;
  const now = Date.now();
  const live = Daily.countsLiveTime(task, date, now);
  if (taskId ? !entry && !live : !state.logs[date]?.trim()) return false;
  const message = taskId
    ? `将 ${day}「${entry?.title || task.title}」的执行记录移入回收站？月报将扣除这条记录的用时。${live ? "\n此操作会暂停正在进行的计时。" : ""}`
    : `将 ${day} 的每日小记移入回收站？当天的任务执行记录会保留。`;
  if (!window.confirm(message)) return false;
  const previous = structuredClone(state);
  try {
    if (taskId) {
      if (live) Daily.pause(state, task, newId);
      const row = state.entries.find(item => item.taskId === taskId && item.date === date);
      if (!row || !Daily.removeEntry(state, taskId, date, newId)) { state = previous; return false; }
      Trash.add(state, "entry", row, newId("trash"));
    } else {
      Trash.add(state, "note", { date, content: state.logs[date], meta: state.diary[date] }, newId("trash"));
      delete state.logs[date];
      delete state.diary[date];
    }
  } catch (error) {
    state = previous;
    showToast(error.message);
    return false;
  }
  if (!saveState()) { state = previous; return false; }
  renderTaskTimeline();
  updateSummary();
  renderSecondaryView(activeView, activeProjectId);
  showToast(taskId ? "执行记录已移入回收站" : "每日小记已移入回收站");
  return true;
};

const workNote = $("#workNote");
const noteDraftButton = $("#saveNoteDraft");
const renderWorkNote = (status) => {
  const draft = noteDrafts.get(activeDate);
  const content = draft?.content ?? state.logs[activeDate] ?? "";
  if (workNote.value !== content) workNote.value = content;
  noteDraftButton.hidden = !draft;
  $("#saveState").textContent = status || (draft ? "小记有未保存的修改" : "本地保存");
  window.dispatchEvent(new Event("worknotechange"));
};
const saveWorkNote = () => {
  const draft = noteDrafts.get(activeDate);
  if (!draft) return false;
  const previous = state;
  const content = draft.content ?? state.logs[activeDate] ?? "";
  const meta = state.diary[activeDate] || { id: newId("note") };
  state = { ...state,
    logs: { ...state.logs, [activeDate]: content },
    diary: { ...state.diary, [activeDate]: { ...meta, updatedAt: Daily.nextStamp(meta.updatedAt) } },
  };
  const saved = saveState();
  if (saved) noteDrafts.delete(activeDate);
  else state = previous;
  renderWorkNote(saved ? "刚刚保存" : undefined);
  $("#logCount").textContent = Daily.month(state, "").days.length;
  return saved;
};
workNote.addEventListener("input", () => {
  const pending = noteDrafts.has(activeDate);
  const draft = { ...noteDrafts.get(activeDate), content: workNote.value };
  noteDrafts.set(activeDate, draft);
  if (pending) renderWorkNote();
  else saveWorkNote();
});
noteDraftButton.onclick = () => saveWorkNote();

$("#focusButton").addEventListener("click", (event) => {
  const previous = { ...state };
  if (state.focus) {
    state.focusElapsed = focusSeconds();
    state.focusStartedAt = null;
    state.focus = false;
  } else {
    state.focusStartedAt = Date.now();
    state.focus = true;
  }
  if (!saveState()) { state = previous; return; }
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
$(".top-avatar").onclick = e => { e.stopPropagation(); openUtilityMenu(e.currentTarget); };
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
  $(".current-time span").textContent = `当前 ${minutesToTime(minutes)}`;
};
const renderTrashCount = () => {
  const count = $("#trashCount");
  const total = Trash.live(state.trash).length;
  count.textContent = total;
  count.hidden = !total;
};
setInterval(() => {
  updateCurrentTime();
  if (cleanExpiredTrash()) {
    renderTrashCount();
    if (activeView === "trash") renderSecondaryView("trash");
  }
}, 60000);
setInterval(() => {
  if (state.focus) renderFocusButton();
  const today = Daily.localDate();
  if (today !== DAY_KEY) {
    const followingToday = activeView === "today" && activeDate === DAY_KEY;
    DAY_KEY = today;
    if (followingToday) { activeDate = today; setView("today"); }
  }
}, 1000);

document.querySelector(".sidebar").addEventListener("click", (event) => {
  const item = event.target.closest("[data-view]");
  if (!item) return;
  if (item.dataset.view === "today") activeDate = DAY_KEY;
  setView(item.dataset.view, item.dataset.projectId || null);
});

secondaryView.addEventListener("click", async (event) => {
  const trashAction = event.target.closest("[data-trash-action]");
  if (trashAction) return changeTrash(trashAction);
  const deleteButton = event.target.closest("[data-delete-inbox-task], [data-delete-entry], [data-delete-note]");
  if (deleteButton) {
    const buttons = $$("[data-delete-inbox-task], [data-delete-entry], [data-delete-note]", secondaryView);
    const index = buttons.indexOf(deleteButton);
    const inboxId = deleteButton.dataset.deleteInboxTask;
    const removed = inboxId ? removeTask(state.tasks.find(task => task.id === inboxId)) : removeWorkRecord(deleteButton);
    if (removed) {
      const remaining = $$("[data-delete-inbox-task], [data-delete-entry], [data-delete-note]", secondaryView);
      const target = remaining[Math.min(index, remaining.length - 1)] || $(".secondary-header button", secondaryView);
      target?.focus({ preventScroll: true });
    }
    return;
  }
  const action = event.target.closest("[data-secondary-action]")?.dataset.secondaryAction;
  if (action === "new-task") {
    createTask();
    return;
  }
  if (action === "export-report") {
    const report = buildMonthlyReport(activeDate);
    const month = monthPrefix(activeDate);
    try {
      const saved = await savePersonalFile("reports", report, `work-report-${month}.md`, "text/markdown;charset=utf-8");
      showToast(saved ? "月报已保存到 personal/reports" : `请检查浏览器下载中的 ${month} 工作汇报`);
    } catch (error) {
      showToast(error.message);
    }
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
    if (task) openTaskActivity(task, taskRecordDay(task, DAY_KEY, true));
    return;
  }
  const projectLink = event.target.closest("[data-project-id]");
  if (projectLink) return setView("project", projectLink.dataset.projectId);
  const edit = event.target.closest("[data-edit-project]");
  if (edit) return openProjectForm(getProject(edit.dataset.editProject));
  const remove = event.target.closest("[data-remove-project]");
  if (remove) return removeProject(getProject(remove.dataset.removeProject));
  if (event.target.closest("[data-new-project]")) return openProjectForm();
  if (event.target.closest(".project-board")) projectBoard.click(event.target);
});

$("#projectPulseBody").addEventListener("click", (event) => {
  const link = event.target.closest("[data-project-id]");
  if (link) setView("project", link.dataset.projectId);
});

const projectDialog = $("#projectDialog");
const projectForm = $("#projectForm");
const projectEditFields = ["name", "color", "startDate", "dueDate", "sync"].map(name => projectForm.elements[name]);
let projectBaseline;
const rgbFields = $$("[data-rgb]", projectForm);
const picker = $("#projectColorPicker");
const colorFeedback = $("#colorFeedback");
const swatch = (value, label, active) =>
  `<button type="button" class="color-swatch" data-color="${value}" style="${projectTone(value)}" aria-label="${label}" aria-pressed="${active}" title="${label}"></button>`;
function showProjectColor(value) {
  const hex = colorHex(value);
  projectForm.elements.color.value = value;
  picker.value = hex;
  $("#colorPreview").textContent = hex.toUpperCase();
  $("#colorPreview").style.setProperty("--project-color", hex);
  $("#presetColors").innerHTML = Object.entries(projectPalette)
    .map(([id, [color, label]]) => swatch(id, label, color === hex)).join("");
  $("#savedColors").innerHTML = state.savedColors
    .map(color => swatch(color, color.toUpperCase(), color === hex)).join("");
  $("#savedPalette").hidden = !state.savedColors.length;
  $("#removeProjectColor").hidden = !state.savedColors.includes(hex);
  $("#saveProjectColor").disabled = state.savedColors.includes(hex)
    || Object.values(projectPalette).some(([color]) => color === hex);
}
function setProjectColor(value) {
  const hex = colorHex(value);
  rgbFields.forEach((field, index) => { field.value = parseInt(hex.slice(1 + 2 * index, 3 + 2 * index), 16); });
  showProjectColor(value);
}
projectForm.addEventListener("click", event => {
  const selected = event.target.closest("[data-color]");
  if (!selected) return;
  colorFeedback.textContent = "";
  setProjectColor(selected.dataset.color);
  $(`[data-color="${selected.dataset.color}"]`, projectForm)?.focus();
});
picker.addEventListener("input", () => {
  colorFeedback.textContent = "";
  setProjectColor(picker.value);
});
rgbFields.forEach(field => field.addEventListener("input", () => {
  if (rgbFields.some(input => !input.validity.valid)) {
    colorFeedback.textContent = "R、G、B 各填 0–255 的整数。";
    $("#saveProjectColor").disabled = true;
    $("#removeProjectColor").hidden = true;
    return;
  }
  colorFeedback.textContent = "";
  showProjectColor(`#${rgbFields.map(input => Number(input.value).toString(16).padStart(2, "0")).join("")}`);
}));
function changeSavedColor(remove) {
  const hex = colorHex(projectForm.elements.color.value);
  const previous = state.savedColors;
  state.savedColors = remove ? previous.filter(color => color !== hex) : [...new Set([...previous, hex])];
  if (!saveState()) {
    state.savedColors = previous;
    return;
  }
  showProjectColor(projectForm.elements.color.value);
  colorFeedback.textContent = remove ? "已移出收藏，项目颜色不变。" : "已收藏，下次可直接选择。";
}
$("#saveProjectColor").onclick = () => changeSavedColor(false);
$("#removeProjectColor").onclick = () => changeSavedColor(true);
const openProjectForm = (project) => {
  const fields = projectForm.elements;
  fields.projectId.value = project?.id || "";
  fields.name.value = project?.name || "";
  setProjectColor(project?.color || palette[state.projects.length % palette.length]);
  $("#colorFeedback").textContent = "";
  fields.startDate.value = project?.startDate || "";
  fields.dueDate.value = project?.dueDate || "";
  fields.sync.checked = project?.sync === true;
  fields.dueDate.min = fields.startDate.value;
  $("#projectDialogTitle").textContent = project ? "编辑项目" : "新建项目";
  $("#projectSubmitLabel").textContent = project ? "保存修改" : "创建项目";
  $("#projectEditStatus").textContent = "";
  projectBaseline = readFields(projectEditFields);
  $("[data-delete-project]").hidden = !project;
  projectDialog.showModal();
};
$("#homeNewProject").addEventListener("click", () => openProjectForm());
const captureProjectEditor = () => !projectDialog.open ? null : {
  id: projectForm.elements.projectId.value,
  values: readFields(projectEditFields),
  edits: fieldChanges(projectEditFields, projectBaseline),
  rgb: rgbFields.map(field => field.value),
  invalidColor: rgbFields.some(field => !field.validity.valid),
};
const reloadProjectEditor = (draft) => {
  if (!draft) return;
  const project = getProject(draft.id);
  if (project) {
    openProjectForm(project);
    applyFields(projectEditFields, draft.edits);
  } else {
    applyFields(projectEditFields, draft.values);
  }
  projectForm.elements.dueDate.min = projectForm.elements.startDate.value;
  setProjectColor(projectForm.elements.color.value);
  if (draft.invalidColor) {
    rgbFields.forEach((field, index) => { field.value = draft.rgb[index]; });
    rgbFields[0].dispatchEvent(new Event("input"));
  }
  if (draft.id && !project) $("[data-delete-project]").hidden = true;
  $("#projectEditStatus").textContent = draft.id && !project
    ? "此项目已被删除。输入仍保留，可复制到新项目。" : draftReloadedMessage;
};
projectForm.elements.startDate.addEventListener("input", () => {
  projectForm.elements.dueDate.min = projectForm.elements.startDate.value;
});
$$("[data-close-project]").forEach((button) => button.addEventListener("click", () => projectDialog.close()));

const refreshProjects = () => {
  if (projectDialog.open) projectDialog.close();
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
  const previous = structuredClone(state);
  const projectId = String(data.get("projectId") || "");
  const existing = getProject(projectId);
  if (projectId && !existing) {
    $("#projectEditStatus").textContent = "此项目已被删除。输入仍保留，可复制到新项目。";
    return;
  }
  const project = existing || { id: newId("project") };
  Object.assign(project, {
    name, color: validColor(data.get("color")) ? data.get("color") : "slate",
    startDate: data.get("startDate"), sync: data.has("sync"),
    dueDate: data.get("dueDate"), updatedAt: new Date().toISOString(),
  });
  if (!existing) state.projects.push(project);
  if (!saveState()) {
    state = previous;
    $("#projectEditStatus").textContent = "项目未保存，当前输入仍保留。";
    return;
  }
  projectBoard.reveal({ projectId: project.id, date: project.startDate || project.dueDate });
  refreshProjects();
  showToast(existing ? "项目已更新" : "项目已创建");
});
const removeProject = (project) => {
  if (!project || !window.confirm(`将“${project.name}”移入回收站？关联任务将保留在收集箱。`)) return;
  const previous = structuredClone(state);
  const links = [];
  state.tasks.forEach((task) => {
    if (task.projectId === project.id) {
      links.push({ id: task.id, sync: task.sync === true, updatedAt: task.updatedAt });
      task.projectId = "";
      task.sync = false;
    }
  });
  Trash.add(state, "project", { project, links }, newId("trash"));
  state.projects = state.projects.filter((item) => item !== project);
  if (!saveState()) { state = previous; return; }
  refreshProjects();
  showToast("项目已移入回收站，任务已移回收集箱");
};
$("[data-delete-project]").addEventListener("click", () => {
  removeProject(getProject(projectForm.elements.projectId.value));
});
secondaryView.addEventListener("change", (event) => {
  if (event.target.id === "selectAllTrash") {
    $$("[data-trash-select]", secondaryView).forEach(box => { box.checked = event.target.checked; });
  }
  if (event.target.matches("#selectAllTrash, [data-trash-select]")) return updateTrashSelection();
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

try {
  accounts = readAccounts();
  const session = sessionStorage.getItem(SESSION_KEY);
  const sessionAccount = session && accounts.find(account => sessionFor(account) === session);
  if (sessionAccount) enterAccount(sessionAccount);
  else {
    sessionStorage.removeItem(SESSION_KEY);
    showAuth();
  }
} catch (error) {
  showAuth("login", error.message);
}
