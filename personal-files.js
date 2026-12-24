const PersonalFiles = (() => {
  const mode = { mode: "readwrite" };
  let database;

  function storage(action, handle) {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("lumen-personal-files", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("settings");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return database.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction("settings", action === "get" ? "readonly" : "readwrite");
      const store = tx.objectStore("settings");
      const request = action === "get" ? store.get("directory")
        : action === "clear" ? store.delete("directory") : store.put(handle, "directory");
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || request.error);
    }));
  }

  async function write(folder, filename, contents) {
    if (typeof window.showDirectoryPicker !== "function") return false;
    const handle = await storage("get");
    if (!handle) return false;
    if (await handle.queryPermission(mode) !== "granted") {
      throw new Error("个人目录需要重新授权，请打开「文件保存位置」。");
    }
    const directory = await handle.getDirectoryHandle(folder, { create: true });
    const dot = filename.lastIndexOf(".");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `${filename.slice(0, dot)}-${stamp}-${crypto.randomUUID().slice(0, 8)}${filename.slice(dot)}`;
    const file = await directory.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    try {
      await writer.write(contents);
      await writer.close();
    } catch (error) {
      try { await writer.abort(); } catch { /* Preserve the write error. */ }
      throw error;
    }
    return true;
  }

  function setup() {
    const dialog = document.querySelector("#personalFilesDialog");
    const location = document.querySelector("#personalFilesLocation");
    const status = document.querySelector("#personalFilesStatus");
    const choose = document.querySelector("#choosePersonalDirectory");
    const authorize = document.querySelector("#authorizePersonalDirectory");
    const clear = document.querySelector("#clearPersonalDirectory");
    const close = document.querySelector("#closePersonalFiles");
    const supported = typeof window.showDirectoryPicker === "function";
    let handle;
    let permission;
    let busy = false;

    function render() {
      location.textContent = handle?.name || "浏览器下载";
      choose.disabled = !supported || busy;
      authorize.hidden = !handle || permission === "granted";
      authorize.disabled = busy;
      clear.hidden = !handle;
      clear.disabled = busy;
    }

    async function run(operation) {
      if (busy) return;
      busy = true;
      status.textContent = "";
      render();
      try {
        await operation();
      } catch (error) {
        if (error.name !== "AbortError") {
          status.textContent = error.message || "无法更新保存位置，请重试。";
        }
      } finally {
        busy = false;
        render();
      }
    }

    const open = () => {
      if (dialog.open) return;
      dialog.showModal();
      void run(async () => {
        if (!supported) {
          status.textContent = "当前浏览器不支持绑定文件夹，请在下载时选择 personal 目录。";
          return;
        }
        handle = await storage("get");
        permission = await handle?.queryPermission(mode);
        if (handle && permission !== "granted") status.textContent = "请重新授权此文件夹。";
      });
    };
    choose.onclick = () => run(async () => {
      const selected = await window.showDirectoryPicker({ ...mode, id: "work-plan-personal" });
      if (selected.name.toLowerCase() !== "personal") {
        status.textContent = "请选择项目里的 personal 文件夹。";
        return;
      }
      await storage("put", selected);
      handle = selected;
      permission = await handle.queryPermission(mode);
      status.textContent = permission === "granted" ? "保存位置已更新。" : "请授权写入此文件夹。";
    });
    authorize.onclick = () => run(async () => {
      permission = await handle.requestPermission(mode);
      status.textContent = permission === "granted" ? "已恢复写入权限。" : "未获得写入权限。";
    });
    clear.onclick = () => run(async () => {
      await storage("clear");
      handle = null;
      permission = null;
      status.textContent = "已切换为浏览器下载。";
    });
    close.onclick = () => dialog.close();
    document.querySelector("#authPersonalFiles").onclick = open;
    return open;
  }

  return { write, open: setup() };
})();
