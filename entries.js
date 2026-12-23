const entryDialog = $("#entryDialog");
const entryForm = $("#entryForm");
let recording;

function showScope() {
  const fields = form.elements;
  const project = getProject(fields.project.value);
  fields.sync.disabled = fields.private.checked;
  $("#scopeHint").textContent = fields.private.checked ? "私密任务不会参与同步。"
    : project && !project.sync ? "所属项目已关闭同步。" : "";
}

function entryMarkup(row, compact = false) {
  const editable = state.tasks.some(t => t.id === row.taskId);
  const tag = editable ? "button" : "div";
  const label = compact ? `${row.date} · ${row.content}` : Daily.describe(row);
  const info = compact ? "" : `<small>${escapeHtml(row.project || "未关联项目")} · ${escapeHtml(row.category)}${editable ? "" : " · 已归档"}</small>`;
  return `<${tag} class="entry-row" ${editable ? `type="button" data-entry="${escapeHtml(row.id)}"` : ""}>
    <span>${info}${escapeHtml(label)}</span><b>${formatMinutes(row.minutes)} · ${row.progress}%</b></${tag}>`;
}

function renderHistory(task) {
  const area = $("#taskHistory");
  area.hidden = !task;
  area.replaceChildren();
  if (!task) return;
  const rows = Daily.history(state, task.id);
  area.innerHTML = `<div class="entry-tools"><strong>执行记录 · ${rows.length}</strong>
    <button class="secondary-button" id="addEntry" type="button"><i data-lucide="pen-line"></i>记进度</button></div>
    <div class="entry-history">${rows.map(row => entryMarkup(row, true)).join("")}</div>`;
  $("#addEntry").onclick = () => openEntry(task, activeView === "today" && activeDate <= DAY_KEY ? activeDate : DAY_KEY);
  renderIcons();
}

function fillEntry(date) {
  const fields = entryForm.elements;
  const row = state.entries.find(r => r.taskId === recording.id && r.date === date);
  fields.date.value = date;
  fields.date.max = DAY_KEY;
  fields.minutes.value = row?.minutes ?? "";
  fields.progress.value = row?.progress ?? recording.progress;
  for (const name of ["category", "content", "output", "blocker", "next"]) fields[name].value = row?.[name] || "";
  fields.share.disabled = !Daily.allowed(state, recording, row?.projectId);
  fields.share.checked = !fields.share.disabled && !!row?.share;
  $("#entryName").textContent = row?.title || recording.title;
  $("#entryHint").textContent = [
    row ? "已有当日记录，保存将更新这条记录。" : "按当天累计用时记录。",
    fields.share.disabled ? "此任务或项目未允许同步。" : "",
  ].join("");
}

let entryDirty = false;
let entryDay;
function openEntry(task, date) {
  if (!modalBackdrop.hidden && taskDirty) {
    return showToast("请先保存任务修改，再记进度");
  }
  recording = task;
  entryDay = date;
  entryDirty = false;
  fillEntry(date);
  entryDialog.showModal();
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
});
entryForm.elements.date.addEventListener("change", e => {
  if (!e.target.validity.valid || e.target.value === entryDay) return;
  if (entryDirty && !confirm("切换日期将放弃当前未保存的内容，继续吗？")) {
    e.target.value = entryDay;
    return;
  }
  entryDirty = false;
  entryDay = e.target.value;
  fillEntry(entryDay);
});
$$("[data-dismiss]", entryDialog).forEach(b => b.onclick = () => entryDialog.close());
document.addEventListener("click", e => {
  const button = e.target.closest("[data-entry]");
  if (!button) return;
  const row = state.entries.find(r => r.id === button.dataset.entry);
  if (row) openEntry(state.tasks.find(t => t.id === row.taskId), row.date);
});
entryForm.addEventListener("submit", e => {
  e.preventDefault();
  const input = Object.fromEntries(new FormData(entryForm));
  const before = structuredClone(state);
  try {
    if (input.date !== entryDay) throw new Error("请重新选择记录日期");
    Daily.record(state, recording, { ...input, minutes: Number(input.minutes),
      progress: Number(input.progress), share: input.share === "on" }, newId);
    if (!saveState()) {
      state = before;
      recording = state.tasks.find(t => t.id === recording.id);
      throw new Error("保存失败，请先备份并检查是否有另一个页面修改了计划");
    }
  } catch (err) {
    $("#entryHint").textContent = err.message;
    return;
  }
  entryDialog.close();
  closeModal();
  renderTaskTimeline();
  updateSummary();
  if (activeView !== "today") renderSecondaryView(activeView, activeProjectId);
  showToast(`${input.date} 的执行记录已保存`);
});

const syncFields = syncForm.elements;
const selectedIds = () => new Set($$("#syncPreview input:checked").map(c => c.value));
let previewRows = [];
let sending = false;
function updateSelection() {
  const count = selectedIds().size;
  $("#selectAll").disabled = sending || !previewRows.length;
  $("#selectAll").checked = !!count && count === previewRows.length;
  $("#selectAll").indeterminate = count > 0 && count !== previewRows.length;
  $("#syncCount").textContent = `已选 ${count} / ${previewRows.length} 条`;
  $("#sendSelected").disabled = sending || !count;
}

function renderPreview() {
  const target = syncFields.target.value;
  $("#apiFields").hidden = target !== "api";
  syncFields.endpoint.disabled = target !== "api";
  syncFields.endpoint.required = target === "api";
  syncFields.token.value = "";
  $("#syncDestination").textContent = target === "api"
    ? "仅发送勾选的内容至所填地址。" : "导出包含所选记录的联动文件。请保留工记已绑定的原文件。";
  $("#sendSelected").textContent = target === "file" ? "导出所选" : "同步所选";
  previewRows = syncFields.month.value ? Daily.workLogs(state, syncFields.month.value) : [];
  $("#syncPreview").innerHTML = previewRows.map(row => {
    const plan = row.execution;
    const schedule = plan ? `计划：${plan.plannedDate} ${plan.start}-${plan.end} · ${plan.plannedMinutes} 分钟` : "";
    const period = plan && (plan.projectStart || plan.projectDue) ? `项目周期：${plan.projectStart || "未定"} 至 ${plan.projectDue || "未定"}` : "";
    return `<label class="preview-item"><input type="checkbox" value="${escapeHtml(row.id)}" />
      <span><small>${escapeHtml([row.date, row.project, row.category, formatMinutes(row.durationSeconds / 60), `${row.progress}%`].filter(Boolean).join(" · "))}</small>${escapeHtml(row.content)}<small>${escapeHtml([schedule, period].filter(Boolean).join("\n"))}</small></span></label>`;
  }).join("");
  $("#syncFeedback").textContent = previewRows.length ? "" : "本月没有允许同步的记录。";
  updateSelection();
}

syncFields.target.onchange = renderPreview;
syncFields.month.onchange = renderPreview;
$("#selectAll").onchange = e => {
  $$("#syncPreview input").forEach(box => { box.checked = e.target.checked; });
  updateSelection();
};
$("#syncPreview").onchange = updateSelection;
$("#previewSync").onclick = configureSync;
$(".top-avatar").onclick = e => { e.stopPropagation(); openUtilityMenu(e.currentTarget); };

async function sendApi(data) {
  const url = new URL(syncFields.endpoint.value);
  if (url.username || url.password || url.hash || (url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("请使用 HTTPS 接口或本机调试地址");
  }
  const token = syncFields.token.value.trim();
  const response = await fetch(url, {
    method: "POST", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ source: "lumen-work-plan", kind: "work-link", payload: data }),
  });
  if (!response.ok) throw new Error(`接口返回 ${response.status}，未确认同步`);
  state.syncSettings.endpoint = url.origin + url.pathname;
  saveState();
  return `接口已接收 ${data.workLogs.length} 条记录`;
}

syncForm.addEventListener("submit", async e => {
  e.preventDefault();
  const ids = selectedIds();
  if (sending || !ids.size) return;
  const target = syncFields.target.value;
  const workLogs = Daily.workLogs(state, syncFields.month.value).filter(r => ids.has(r.id));
  if (JSON.stringify(workLogs) !== JSON.stringify(previewRows.filter(r => ids.has(r.id))) || localStorage.getItem(STORAGE_KEY) !== lastSaved) {
    $("#syncFeedback").textContent = "数据已变更，请刷新后重新确认。";
    return;
  }
  const data = {
    type: "work-link", version: 1, linkId: state.linkId, createdBy: "workPlan", createdAt: Date.now(),
    accounts: { gongji: null, workPlan: { userId: state.linkId, username: "工作计划" } }, workLogs,
  };
  sending = true;
  updateSelection();
  syncFields.target.disabled = syncFields.month.disabled = true;
  try {
    let message;
    if (target === "api") message = await sendApi(data);
    else {
      downloadFile(JSON.stringify(data, null, 2), `work-link-${syncFields.month.value}.json`, "application/json");
      message = `已生成 ${workLogs.length} 条记录的联动文件`;
    }
    $("#syncFeedback").textContent = message;
  } catch (err) {
    $("#syncFeedback").textContent = `未完成同步：${err.message}`;
  } finally {
    sending = false;
    syncFields.token.value = "";
    syncFields.target.disabled = syncFields.month.disabled = false;
    updateSelection();
  }
});
