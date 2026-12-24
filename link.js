(() => {
  const dialog = $("#syncDialog");
  const feedback = $("#syncFeedback");
  const create = $("#createLinkFile");
  const bind = $("#bindLinkFile");
  const check = $("#checkLinkFile");
  const unbind = $("#unbindLinkFile");
  const auto = $("#linkAutoCheck");
  const mode = { mode: "readwrite" };
  const supported = typeof window.showOpenFilePicker === "function";
  const fileOptions = {
    id: "lumen-link-file",
    types: [{ description: "联动文件", accept: { "application/json": [".json"] } }],
    excludeAcceptAllOption: true,
  };
  let workspace;
  let db;
  let settings = { autoCheck: true, handle: null, checkedAt: null, linkId: null, peerId: null };
  let ready = false;
  let busy = false;
  let status = "";
  let issue = "";
  let observedExecutions = null;
  const shortcut = $("#previewSync");

  executionLinkLabel = row => {
    const task = state.tasks.find(task => task.id === row.taskId);
    const previous = observedExecutions?.get(row.id);
    const eligible = !LinkData.executionRestriction(state, task, row);
    if (issue && (eligible || previous)) return "联动文件待核对";
    if (!eligible) return previous ? "待从共享文件移除" : "仅本地";
    if (!supported) return "此浏览器不支持联动";
    if (!ready) return "联动状态待核对";
    if (!settings.handle) return "未绑定联动文件";
    if (!settings.peerId || status.startsWith("等待")) return "等待配对";
    if (!observedExecutions) return "联动文件待核对";
    return previous && LinkData.sameRecord(LinkData.executionRecord(row), previous) ? "已写入共享文件" : "待同步";
  };

  function openStore() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("lumen-file-link", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("bindings");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function storage(operation, value) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("bindings", operation === "get" ? "readonly" : "readwrite");
      const store = transaction.objectStore("bindings");
      const revisionKey = `${workspace}::revision`;
      const request = operation === "revision" ? store.get(revisionKey)
        : operation === "get" ? store.get(workspace) : store.put(value, workspace);
      let revision;
      if (operation === "revision") request.onsuccess = () => {
        // Keep a version floor even after a row disappears from the shared file.
        revision = Math.max(Date.now(), value + 1, (request.result || 0) + 1);
        store.put(revision, revisionKey);
      };
      transaction.oncomplete = () => resolve(operation === "revision" ? revision : request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function render() {
    const { handle, autoCheck } = settings;
    $("#linkFileName").textContent = handle?.name || "未绑定";
    $("#linkLastCheck").textContent = settings.checkedAt
      ? new Date(settings.checkedAt).toLocaleString("zh-CN") : "尚未同步";
    const label = issue || status || (settings.peerId ? "已连接工记" : handle ? "已绑定联动文件" : "未绑定联动文件");
    $("#syncStatusText").textContent = label;
    $("#linkStatus").textContent = label;
    const attention = issue || (status.startsWith("等待") && status);
    shortcut.classList.toggle("has-link-issue", Boolean(attention));
    const shortcutLabel = attention ? `工作记录同步：${attention}` : "工作记录同步";
    shortcut.title = shortcutLabel;
    shortcut.setAttribute("aria-label", shortcutLabel);
    auto.checked = autoCheck;
    auto.disabled = !ready || busy;
    bind.disabled = !ready || busy;
    bind.lastChild.textContent = handle ? "更换联动文件" : "绑定联动文件";
    create.disabled = !ready || busy || typeof window.showSaveFilePicker !== "function";
    check.disabled = !ready || busy || !handle;
    unbind.disabled = !ready || busy;
    unbind.hidden = !handle;
    const saved = LinkData.note(state, activeDate);
    $("#syncToggle").disabled = busy || !state.logs[activeDate]?.trim() || noteDrafts.has(activeDate);
    $("#retractNoteSync").hidden = !handle || !published.has(saved?.id);
    $("#retractNoteSync").disabled = busy;
  }

  function showCounts() {
    const tasks = state.tasks.filter(task => Daily.allowed(state, task));
    const { included, skipped } = LinkData.executionScope(state);
    $("#linkCounts").textContent = `允许同步的任务：${tasks.length} 项 · 已授权的执行记录：${included.length} 条 · 已发布的小记：${published.size} 条`;
    const reasons = { task: "任务未授权", project: "项目未开放同步", share: "记录未授权",
      content: "没有工作内容", private: "私密任务", missing: "原任务已不在列表" };
    const summary = Object.keys(reasons).filter(key => skipped[key]).map(key => `${reasons[key]} ${skipped[key]} 条`);
    $("#linkSkipped").hidden = !summary.length;
    $("#linkSkipped").textContent = summary.length ? `未纳入同步：${summary.join(" · ")}` : "";
  }

  async function run(action, { syncing = false, note = false } = {}) {
    if (busy) return;
    busy = true;
    const previousFeedback = feedback.textContent;
    if (!issue || syncing) feedback.textContent = "";
    render();
    try {
      await action();
      if (issue && !feedback.textContent) feedback.textContent = previousFeedback;
    } catch (error) {
      if (error.name === "AbortError") {
        if (issue) feedback.textContent = previousFeedback;
      } else {
        const message = error.name === "NotFoundError" ? "找不到联动文件，请重新绑定。"
          : error.name === "NotAllowedError" ? "点击「立即同步」重新授权，或重新选择要绑定的文件。"
          : error.name === "NoModificationAllowedError" ? "联动文件正在被其他窗口写入，请稍后重试。"
          : error.message || "文件操作未完成，请重试。";
        feedback.textContent = message;
        if (syncing) {
          issue = error.name === "NotFoundError" ? "找不到联动文件"
            : error.name === "NotAllowedError" ? "需要重新授权" : "同步失败";
        }
        if (note) showToast(message);
      }
    } finally {
      busy = false;
      showCounts();
      render();
      refreshExecutionLinkLabels();
    }
  }

  const published = new Set();
  function observeFile(doc) {
    published.clear();
    observedExecutions = doc?.accounts.gongji && settings.peerId ? new Map() : null;
    for (const row of doc?.workLogs || []) {
      if (LinkData.isNote(row)) published.add(row.id);
      else observedExecutions?.set(row.id, row);
    }
  }
  const read = async handle => {
    if (!/\.json$/i.test(handle.name)) throw new Error("请选择 .json 联动文件。");
    return (await handle.getFile()).text();
  };
  const ensureCurrent = (baseline = lastSaved) => {
    if (!checkPlanVersion() || lastSaved !== baseline) throw new Error("计划数据已变化，请核对后重新同步。");
  };

  async function write(handle, before, doc) {
    const baseline = lastSaved;
    const content = `${JSON.stringify(doc, null, 2)}\n`;
    LinkData.parse(content);
    const writable = await handle.createWritable({ mode: "exclusive" });
    try {
      if (await read(handle) !== before) throw new Error("联动文件刚被修改，请重新同步。");
      ensureCurrent(baseline);
      await writable.write(content);
      if (await read(handle) !== before) throw new Error("联动文件刚被修改，请重新同步。");
      ensureCurrent(baseline);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
  }

  async function remember(next, doc) {
    await storage("put", next);
    settings = next;
    issue = "";
    observeFile(doc);
  }

  async function sync({ handle = settings.handle, manual = false, binding = false, creating = false, noteAction } = {}) {
    const permission = await (manual ? handle.requestPermission(mode) : handle.queryPermission(mode));
    if (permission !== "granted") throw new DOMException("联动文件需要重新授权。", "NotAllowedError");
    const raw = await read(handle);
    if (creating && raw.trim()) throw new Error("此文件已有内容，请使用「绑定联动文件」。");
    let doc = LinkData.parse(raw);
    const original = doc && JSON.stringify(doc);
    const owner = activeAccount;
    ensureCurrent();
    let next = binding ? { ...settings, handle, checkedAt: null, linkId: null, peerId: null } : { ...settings };
    if (next.linkId && doc?.linkId !== next.linkId) throw new Error("联动文件已被替换，请核对后重新绑定。");
    if (!doc) {
      if (!manual) { issue = ""; status = "等待初始化联动文件"; return; }
      if (!creating && !window.confirm("此文件尚未初始化。要用当前工作计划账号创建联动吗？")) return;
      doc = LinkData.create(newId("link"), owner);
    }
    if ((doc.accounts.workPlan || next.linkId) && doc.accounts.workPlan?.userId !== owner.id) {
      throw new Error("此文件已绑定另一个工作计划账号，未写入。");
    }
    const peer = doc.accounts.gongji;
    if (!binding && next.peerId && peer?.userId !== next.peerId) {
      throw new Error("文件的工记账号与已配对的账号不符，未写入。");
    }
    if (peer && next.peerId !== peer.userId) {
      if (!binding) {
        issue = "";
        status = "等待确认工记账号";
        feedback.textContent = "点击「立即同步」确认配对。";
      }
      if (!manual) return;
      if (!window.confirm(`将工作计划账号「${owner.username}」与工记账号「${peer.username}」配对？`)) return;
      next.peerId = peer.userId;
    }
    if (!doc.accounts.workPlan) doc = { ...doc, accounts: { ...doc.accounts, workPlan: LinkData.account(owner) } };
    next.linkId = doc.linkId;
    if (!peer) {
      if (noteAction) throw new Error("请先在工记里绑定同一个文件，再回来确认配对。");
      if (JSON.stringify(doc) !== original) await write(handle, raw, doc);
      await remember(next, doc);
      status = "等待工记绑定";
      feedback.textContent = `请在工记里绑定同一份「${handle.name}」。配对前不会写入工作记录。`;
      return;
    }
    const baseline = lastSaved;
    const current = doc.workLogs.reduce((max, row) => Math.max(max, row.updatedAt), 0);
    const local = state.entries.reduce((max, row) => Math.max(max, row.updatedAt), current);
    const revision = await storage("revision", Object.values(state.diary).reduce((max, note) => Math.max(max, note.updatedAt), local));
    ensureCurrent(baseline);
    if (noteAction && LinkData.note(state, noteAction.day)?.updatedAt !== noteAction.updatedAt) {
      throw new Error("小记内容已变化，请核对后重新同步。");
    }
    doc = LinkData.snapshot(doc, state, noteAction, revision);
    const changed = JSON.stringify(doc) !== original;
    if (changed) await write(handle, raw, doc);
    next.checkedAt = Date.now();
    await remember(next, doc);
    status = "已连接工记";
    const count = doc.workLogs.filter(row => !LinkData.isNote(row)).length;
    const message = noteAction ? (noteAction.retract ? "已撤回共享文件中的小记，工记已收下的副本保留。" : "这条小记已写入联动文件。")
      : !count ? `已检查「${handle.name}」，可同步的执行记录为 0 条。`
        : `「${handle.name}」中有 ${count} 条已同步的执行记录${changed ? "。" : "，本次无更新。"}`;
    feedback.textContent = message;
    if (noteAction) showToast(message);
  }

  function open() {
    if (!activeAccount) return;
    showCounts();
    render();
    dialog.showModal();
  }
  $("#previewSync").onclick = open;
  $("#syncSettingsButton").onclick = open;
  $("#closeSyncModal").onclick = () => dialog.close();
  create.onclick = () => run(async () => {
    const handle = await window.showSaveFilePicker({
      ...fileOptions, suggestedName: `work-plan-link-${newId("shared")}.json`,
    });
    await sync({ handle, manual: true, binding: true, creating: true });
  });
  bind.onclick = () => run(async () => {
    const [handle] = await window.showOpenFilePicker(fileOptions);
    if (handle) await sync({ handle, manual: true, binding: true });
  });
  unbind.onclick = () => run(async () => {
    await remember({ ...settings, handle: null, linkId: null, peerId: null, checkedAt: null }, null);
    status = "";
    feedback.textContent = "已解除绑定，原文件保留。";
  });
  check.onclick = () => run(() => sync({ manual: true }), { syncing: true });
  function publish(retract) {
    if (busy || noteDrafts.has(activeDate) || !state.logs[activeDate]?.trim()) return;
    if (!settings.handle) { open(); return; }
    if (!state.diary[activeDate]) {
      noteDrafts.set(activeDate, { content: state.logs[activeDate] });
      if (!saveWorkNote()) return;
    }
    const row = LinkData.note(state, activeDate);
    void run(() => sync({ manual: true, noteAction: { day: row.date, updatedAt: row.updatedAt, retract } }),
      { syncing: true, note: true });
  }
  $("#syncToggle").onclick = () => publish(false);
  $("#retractNoteSync").onclick = () => publish(true);
  window.addEventListener("worknotechange", render);
  auto.onchange = () => {
    const previous = settings;
    settings = { ...settings, autoCheck: auto.checked };
    run(async () => {
      try { await storage("put", settings); }
      catch (error) { settings = previous; throw error; }
    });
  };

  render();
  if (!supported) {
    feedback.textContent = "当前浏览器无法绑定本地文件，请用桌面版 Chrome 或 Edge 打开。";
    refreshExecutionLinkLabels();
    return;
  }
  function initialize() {
    if (!activeAccount || workspace) return;
    workspace = `${location.pathname}::${activeAccount.id}`;
    run(async () => {
      db = await openStore();
      settings = { ...settings, ...await storage("get") };
      ready = true;
      if (settings.handle && settings.autoCheck) await sync();
      else if (settings.handle && await settings.handle.queryPermission(mode) === "granted") {
        const doc = LinkData.parse(await read(settings.handle));
        if (doc?.linkId === settings.linkId && doc?.accounts.workPlan?.userId === activeAccount.id
          && doc?.accounts.gongji?.userId === settings.peerId) {
          observeFile(doc);
        }
      }
    }, { syncing: true });
  }
  window.addEventListener("accountchange", initialize);
  initialize();
})();
