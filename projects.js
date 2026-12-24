// Project views share the same task data; only the viewport and filters are transient.
const projectBoard = (() => {
  let mode = "gantt";
  let scale = "week";
  let anchor;
  let unfinished = false;
  let limitDates = false;
  let centerChart = true;
  const collapsed = new Set();
  const scoped = () => mode === "gantt" || limitDates;
  const pct = (task) => task.completed ? 100 : Math.max(0, Math.min(100, Number(task.progress) || 0));
  const short = (day) => day.slice(5).replace("-", "/");
  const validDate = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && dateKey(day) === day;
  const shift = (day, count) => {
    const date = dateObject(day);
    date.setDate(date.getDate() + count);
    return dateKey(date);
  };
  const icon = (name, fallback) => `<i data-lucide="${name}" data-symbol="${fallback}" aria-hidden="true"></i>`;
  const tool = (attr, label, name, fallback) =>
    `<button class="icon-button" ${attr} aria-label="${label}" title="${label}">${icon(name, fallback)}</button>`;
  const rangeText = (start, end) => {
    if (!start) return "未排期";
    if (start === end) return start;
    return `${start} 至 ${start.slice(0, 4) === end.slice(0, 4) ? short(end) : end}`;
  };
  const period = () => {
    const date = dateObject(anchor);
    if (scale === "day") return { start: anchor, end: anchor, count: 24 };
    if (scale === "week") {
      const start = dateKey(mondayOf(anchor));
      return { start, end: shift(start, 6), count: 7 };
    }
    date.setMonth(date.getMonth() + 1, 0);
    return { start: `${anchor.slice(0, 7)}-01`, end: dateKey(date), count: date.getDate() };
  };
  const inside = (day, window) => day >= window.start && day <= window.end;
  const outOfPlan = (group, day) =>
    (group.from && day < group.from) || (group.to && day > group.to);

  function groupsFor(projectId) {
    const groups = new Map();
    for (const project of state.projects) {
      if (!projectId || project.id === projectId) {
        groups.set(project.id, { id: project.id, name: project.name, color: project.color, tasks: [],
          from: validDate(project.startDate) ? project.startDate : "",
          to: validDate(project.dueDate) ? project.dueDate : "" });
      }
    }
    const inbox = { id: "", name: "收集箱", color: "slate", tasks: [] };
    for (const task of state.tasks) {
      if (projectId && task.projectId !== projectId) continue;
      (groups.get(task.projectId) || inbox).tasks.push(task);
    }
    if (inbox.tasks.length) groups.set("", inbox);
    for (const group of groups.values()) {
      const tasks = group.tasks;
      tasks.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
      group.done = tasks.filter((task) => pct(task) === 100).length;
      group.progress = tasks.length ? Math.round(tasks.reduce((sum, task) => sum + pct(task), 0) / tasks.length) : 0;
      const dates = tasks.flatMap((task) => [task.date, taskLastDate(task)]).filter(validDate).sort();
      // Infer missing bounds only. A task outside an explicit plan must not expand it.
      group.start = group.from || dates[0] || group.to;
      group.end = group.to || dates.at(-1) || group.from;
      if (group.start > group.end) group.start = group.end = group.from || group.to;
    }
    return [...groups.values()];
  }

  function enter(projectId) {
    unfinished = false;
    limitDates = false;
    collapsed.clear();
    anchor = activeDate;
    centerChart = true;
    const groups = groupsFor(projectId);
    const dates = groups.flatMap((group) => group.tasks.map((task) => task.date)).filter(validDate).sort();
    if (!dates.length) dates.push(...groups.map((group) => group.start).filter(Boolean).sort());
    const window = period();
    if (dates.length && !dates.some((day) => inside(day, window))) {
      anchor = dates.find((day) => day >= activeDate) || dates.at(-1);
    }
  }

  function reveal(task) {
    collapsed.delete(task.projectId || "");
    if (scoped() && validDate(task.date)) {
      centerChart = true;
      anchor = task.date;
    }
    if (!task.id) unfinished = false;
  }

  function segmented(name, choices, value, label) {
    return `<div class="board-segments" role="group" aria-label="${label}">${choices.map(([id, text, glyph, symbol]) =>
      `<button data-${name}="${id}" aria-pressed="${value === id}">${glyph ? icon(glyph, symbol) : ""}${text}</button>`
    ).join("")}</div>`;
  }

  function toolbar(window, visible, total) {
    const label = scale === "month" ? `${anchor.slice(0, 4)}年 ${Number(anchor.slice(5, 7))}月` : rangeText(window.start, window.end);
    return `<div class="board-tools">
      ${segmented("mode", [["list", "列表", "list", "≡"], ["gantt", "甘特图", "chart-gantt", "▤"], ["tree", "树状图", "network", "⑂"]], mode, "项目视图")}
      <div class="board-checks">
        ${mode !== "gantt" ? `<label><input type="checkbox" data-limit ${limitDates ? "checked" : ""}>按日期筛选</label>` : ""}
        <label><input type="checkbox" data-unfinished ${unfinished ? "checked" : ""}>仅未完成</label>
        <span aria-live="polite">${visible} / ${total} 项任务</span>
      </div>
    </div>
    ${scoped() ? `<div class="board-period">
      <div class="board-step">
        ${tool('data-step="-1"', "上一时段", "chevron-left", "‹")}
        <label class="board-date" title="跳转日期">${label}${icon("calendar-days", "▦")}<input type="date" aria-label="跳转日期" value="${anchor}" data-jump /></label>
        ${tool('data-step="1"', "下一时段", "chevron-right", "›")}
      </div>
      <button class="board-today" data-step="0">今天</button>
      ${segmented("scale", [["day", "日"], ["week", "周"], ["month", "月"]], scale, "时间跨度")}
    </div>` : ""}`;
  }

  const progress = (value) =>
    `<span class="board-progress"><span><i style="width:${value}%"></i></span><b>${value}%</b></span>`;
  const warning = (group, task) => outOfPlan(group, task.date) || outOfPlan(group, taskLastDate(task))
    ? '<span class="plan-warning">计划外</span>' : "";
  const taskInfo = (task) => {
    const end = taskEnd(task);
    return `${task.date} · ${task.start || ""}–${end.date > task.date ? `${end.date} ` : ""}${end.time}`;
  };
  const taskState = (task) => task.private ? "仅自己可见" : Daily.allowed(state, task) ? "允许同步" : "不同步";
  const projectTools = (group) => {
    if (!group.id) return "";
    const id = escapeHtml(group.id);
    return tool(`data-edit-project="${id}"`, "编辑项目", "pencil", "✎") +
      tool(`data-remove-project="${id}"`, "删除项目", "trash-2", "");
  };
  const addTask = (group) => tool(`data-add-task="${escapeHtml(group.id)}"`, "新建任务", "plus", "+");
  const projectLink = (group) => group.id ? `data-project-id="${escapeHtml(group.id)}"` : "data-inbox";
  const fold = (group) => {
    const closed = collapsed.has(group.id);
    return tool(`data-fold="${escapeHtml(group.id)}" aria-expanded="${!closed}" ${group.shown.length ? "" : "disabled"}`,
      closed ? "展开任务" : "折叠任务", closed ? "chevron-right" : "chevron-down", closed ? "›" : "⌄");
  };

  function hierarchy(groups) {
    return `<div class="board-hierarchy ${mode}">${groups.map((group) => {
      const name = escapeHtml(group.name);
      const range = rangeText(group.start, group.end);
      const children = group.shown.map((task) => {
        const value = pct(task);
        const status = value === 100 ? "已完成" : value ? "进行中" : "未开始";
        return `<li><button class="board-task" data-task-id="${escapeHtml(task.id)}">
          <span class="branch-status ${value === 100 ? "done" : ""}" aria-label="${status}" title="${status}">${value === 100 ? icon("check", "✓") : ""}</span>
          <span class="board-copy"><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(taskInfo(task))} ${warning(group, task)}</small></span>
          <span class="board-sharing">${icon(task.private ? "lock-keyhole" : Daily.allowed(state, task) ? "send" : "cloud-off", "")}${taskState(task)}</span>
          ${progress(value)}
        </button></li>`;
      }).join("");
      return `<section class="board-group project-tone" style="${projectTone(group.color)}">
        <div class="board-root">${fold(group)}
          <button class="board-project" ${projectLink(group)}>
            ${colorDot(group.color)}
            <span class="board-copy"><strong>${name}</strong><small>${range} · 已完成 ${group.done}/${group.tasks.length}</small></span>
            ${progress(group.progress)}
          </button>${addTask(group)}${projectTools(group)}
        </div>
        ${collapsed.has(group.id) ? "" : children ? `<ul>${children}</ul>` : '<p class="board-none">暂无任务</p>'}
      </section>`;
    }).join("")}</div>`;
  }

  function chart(groups, window) {
    const hourly = scale === "day";
    const columns = Array.from({ length: window.count }, (_, index) => {
      const day = hourly ? anchor : shift(window.start, index);
      const value = dateObject(day);
      const today = !hourly && day === DAY_KEY;
      const weekend = !hourly && [0, 6].includes(value.getDay());
      const text = hourly ? `${String(index).padStart(2, "0")}:00` : `<small>周${"日一二三四五六"[value.getDay()]}</small>${value.getDate()}`;
      return { day, text, style: today ? "is-today" : weekend ? "weekend" : "" };
    });
    const ticks = columns.map(({ day, text, style }) => hourly ? `<span>${text}</span>` :
      `<button class="${style}" data-zoom="${day}" aria-label="查看 ${day}" title="${day}">${text}</button>`).join("");
    const grid = columns.map(({ style }) => `<i class="${style}"></i>`).join("");
    const dates = columns.map(({ day }) => day);
    const position = (start, end, task) => {
      if (!start || end < window.start || start > window.end) return null;
      if (hourly) {
        if (!task) return [0, 100];
        const min = task.date < anchor ? 0 : timeToMinutes(task.start);
        return [min / 14.4, taskMinutesOnDate(task, anchor) / 14.4];
      }
      const left = dates.indexOf(start < window.start ? window.start : start);
      const right = dates.indexOf(end > window.end ? window.end : end);
      return [100 * left / window.count, 100 * (right - left + 1) / window.count];
    };
    const track = (group, task) => {
      const start = task ? task.date : group.start;
      const end = task ? taskLastDate(task) : group.end;
      const coords = position(start, end, task);
      if (!coords) return `<div class="g-track"><small>${start ? "计划在此时段外" : "未排期"}</small></div>`;
      const value = task ? pct(task) : group.progress;
      const label = task ? `${task.title} · ${taskInfo(task)}` : `${group.name} · ${rangeText(start, end)}`;
      const title = escapeHtml(`${label} · ${value}%`);
      const attr = task ? `data-task-id="${escapeHtml(task.id)}"` : projectLink(group);
      return `<div class="g-track"><button class="g-bar ${task ? "task-bar" : "project-bar"}" ${attr}
        aria-label="${title}" title="${title}" style="left:${coords[0]}%;width:${coords[1]}%">
        <span><i style="width:${value}%"></i></span></button></div>`;
    };
    const rows = groups.map((group) => {
      const children = collapsed.has(group.id) ? "" : group.shown.map((task) => `
        <div class="g-row">
          <div class="g-label g-task-label">
            <button class="g-task" data-task-id="${escapeHtml(task.id)}" title="${escapeHtml(task.title)}">
              <span class="board-copy"><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(taskInfo(task))} ${warning(group, task)}</small></span>
              <b>${pct(task)}%</b>
            </button>
            ${tool("data-locate", "定位任务时段", "locate-fixed", "◎")}
          </div>${track(group, task)}
        </div>`).join("");
      return `<div class="project-tone" style="${projectTone(group.color)}">
        <div class="g-row g-group"><div class="g-label">${fold(group)}
          <button class="board-copy" ${projectLink(group)} title="${escapeHtml(group.name)} · ${rangeText(group.start, group.end)}">
            <strong>${colorDot(group.color)}${escapeHtml(group.name)}</strong>
            <small>${group.progress}% · ${group.done}/${group.tasks.length} 已完成</small>
          </button>${addTask(group)}${projectTools(group)}
        </div>${track(group)}</div>${children}
      </div>`;
    }).join("");
    const now = new Date();
    const today = hourly ? (now.getHours() * 60 + now.getMinutes()) / 14.4 : (dates.indexOf(DAY_KEY) + 0.5) * 100 / window.count;
    const line = inside(DAY_KEY, window) ? `<span class="g-now" style="left:${today}%"></span>` : "";
    const size = hourly ? 62 : scale === "week" ? 80 : 38;
    return `<div class="g-scroll" role="region" aria-label="项目甘特图" tabindex="0">
      <div class="g-sheet" style="--columns:${window.count};--track-min:${window.count * size}px">
        <div class="g-row g-head"><div class="g-label">项目 / 任务</div><div class="g-ticks">${ticks}</div></div>
        <div class="g-body"><div class="g-grid">${grid}${line}</div>${rows}</div>
      </div></div>
      <div class="g-key"><span>项目周期</span><span>任务进度</span><span>今天</span></div>`;
  }

  function render(root, projectId) {
    const previous = $(".g-scroll", root);
    const scroll = [previous?.scrollLeft || 0, previous?.scrollTop || 0];
    const project = getProject(projectId);
    const all = groupsFor(projectId);
    const window = period();
    const tasks = all.flatMap((group) => group.tasks);
    const done = tasks.filter((task) => pct(task) === 100).length;
    const groups = all.filter((group) => {
      group.shown = group.tasks.filter((task) => (!unfinished || pct(task) < 100) &&
        (!scoped() || (task.date <= window.end && taskLastDate(task) >= window.start)));
      if (group.shown.length) return true;
      if (unfinished) return false;
      if (!scoped() || !group.start) return true;
      return group.start <= window.end && group.end >= window.start;
    });
    const shown = groups.flatMap((group) => group.shown);
    const title = project ? escapeHtml(project.name) : "管理项目";
    const summary = project ? `${rangeText(all[0].start, all[0].end)} · 总进度 ${all[0].progress}%` : `${state.projects.length} 个项目`;
    const outside = tasks.filter((task) => !unfinished || pct(task) !== 100).map((task) => task.date).filter(validDate).sort();
    const nearest = outside.find((day) => day > window.end) || outside.filter((day) => day < window.start).at(-1);
    const noData = !all.length;
    const empty = noData ? "还没有项目或任务" : unfinished ? "没有符合条件的未完成任务" : "此时段暂无安排";
    root.innerHTML = `<section class="project-board">
      <div class="board-header">
        <div>${project ? '<button class="board-back" data-overview>‹ 全部项目</button>' : ""}
          <h1>${title}</h1>
          <p>${summary} · 完成 ${done}/${tasks.length} · 计划 ${formatMinutes(tasks.reduce((sum, task) => sum + taskMinutes(task), 0))}</p>
        </div>
        <div class="board-actions">
          ${project ? projectTools(all[0]) : `<button class="secondary-button" data-new-project>${icon("folder-plus", "+")}新建项目</button>`}
          <button class="primary-button" data-secondary-action="new-task">${icon("plus", "+")}新建任务</button>
        </div>
      </div>
      ${toolbar(window, shown.length, tasks.length)}
      ${groups.length ? (mode === "gantt" ? chart(groups, window) : hierarchy(groups)) :
        `<div class="empty-state large">${icon(mode === "tree" ? "network" : "chart-gantt", "▤")}<strong>${empty}</strong>
          ${noData ? '<button class="secondary-button" data-new-project>创建第一个项目</button>' : ""}</div>`}
      ${!shown.length && nearest && scoped() ? `<button class="board-nearest" data-go="${nearest}">前往有任务的日期 · ${nearest} ›</button>` : ""}
    </section>`;
    const viewport = $(".g-scroll", root);
    if (viewport) {
      if (centerChart || !previous) {
        const hour = shown.length ? Math.min(...shown.map((task) => task.date < anchor ? 0 : timeToMinutes(task.start))) / 60 : 9;
        const focus = shown.some((task) => task.date === anchor) ? anchor : shown[0]?.date || anchor;
        const index = scale === "day" ? hour : scale === "week"
          ? (dateObject(focus).getDay() || 7) - 1 : dateObject(focus).getDate() - 1;
        const ticks = $(".g-ticks", viewport);
        const available = viewport.clientWidth - $(".g-label", viewport).offsetWidth;
        viewport.scrollLeft = ticks.offsetWidth * index / window.count - available / 3;
      } else viewport.scrollTo(...scroll);
    }
    centerChart = false;
  }

  function click(target) {
    const button = target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if ("overview" in data) return setView("projects");
    if ("inbox" in data) return setView("inbox");
    if ("addTask" in data) return createTask(data.addTask);
    if ("locate" in data) {
      const viewport = button.closest(".g-scroll");
      const bar = $(".task-bar", button.closest(".g-row"));
      if (!bar) return;
      const available = viewport.clientWidth - button.closest(".g-label").offsetWidth;
      viewport.scrollLeft = bar.offsetLeft + (Math.min(bar.offsetWidth, available) - available) / 2;
      bar.focus({ preventScroll: true });
      return;
    }
    if ("fold" in data) {
      if (collapsed.has(data.fold)) collapsed.delete(data.fold);
      else collapsed.add(data.fold);
    } else {
      if (data.mode) mode = data.mode;
      else if (data.scale) scale = data.scale;
      else if (data.go) anchor = data.go;
      else if (data.zoom) {
        anchor = data.zoom;
        scale = "day";
      } else if (data.step) {
        const step = Number(data.step);
        if (!step) anchor = DAY_KEY;
        else if (scale === "month") {
          const next = dateObject(anchor);
          next.setMonth(next.getMonth() + step, 1);
          anchor = dateKey(next);
        } else anchor = shift(anchor, step * (scale === "week" ? 7 : 1));
      } else return;
      centerChart = true;
    }
    renderSecondaryView(activeView, activeProjectId);
  }

  function change(input) {
    if (input.matches("[data-limit]")) limitDates = input.checked;
    else if (input.matches("[data-unfinished]")) unfinished = input.checked;
    else if (input.matches("[data-jump]")) anchor = validDate(input.value) ? input.value : anchor;
    else return;
    centerChart = true;
    renderSecondaryView(activeView, activeProjectId);
  }

  return { enter, reveal, render, click, change, taskDate: () => scoped() ? anchor : activeDate };
})();
