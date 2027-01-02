(function () {
  function safeInvoke(cmd, args) {
    try {
      var core = window.__TAURI__ && window.__TAURI__.core;
      if (core && typeof core.invoke === "function") {
        var res = core.invoke(cmd, args || {});
        if (res && typeof res.catch === "function") {
          return res.catch(function (err) {
            showToast("⚠️ 通信报错：" + String(err));
            return null;
          });
        }
        return Promise.resolve(res);
      }
      showToast("⚠️ 未检测到 Tauri 接口");
    } catch (e) {
      showToast("⚠️ 调用异常：" + String(e));
    }
    return Promise.resolve(null);
  }

  var kegelStealth = false;
  var kegelVoice = false;
  var kegelSetsCompleted = 0;
  var KEGEL_DAILY_GOAL = 4;
  var kegelLoopInterval = null;
  var kegelLoopRemaining = 0;
  var isPatrolling = true;
  var isPeeking = false;
  var taskQueue = [];
  var taskTicker = null;
  var pendingDesktopFiles = [];
  var installedSkins = [];

  var toastTimer = null;
  function showToast(text) {
    var el = document.getElementById("status-toast");
    if (!el) return;
    el.textContent = text;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 4500);
  }

  window.addEventListener("error", function (ev) {
    showToast("⚠️ 面板脚本错误：" + (ev && ev.message ? ev.message : "unknown"));
  });

  function sendCmd(action, payload) {
    safeInvoke("send_pet_command", { action: action, payload: payload || {} });
  }

  function updatePeekBtnUI() {
    var btn = document.getElementById("btn-toggle-peek");
    btn.textContent = isPeeking ? "🐱 叫小猫出来活动" : "👀 贴边露眼隐藏";
  }

  function getKegelOpts(msg) {
    return {
      reps: parseInt(document.getElementById("kegel-reps").value, 10) || 10,
      squeezeSec: parseInt(document.getElementById("kegel-squeeze-sec").value, 10) || 3,
      relaxSec: parseInt(document.getElementById("kegel-relax-sec").value, 10) || 3,
      stealth: kegelStealth,
      voice: kegelVoice,
      msg: msg || ""
    };
  }

  function updateKegelProgressUI() {
    document.getElementById("kegel-done-badge").textContent = "今日 " + kegelSetsCompleted + " / " + KEGEL_DAILY_GOAL + " 组";
    document.getElementById("kegel-daily-bar").style.width = Math.min(100, Math.round((kegelSetsCompleted / KEGEL_DAILY_GOAL) * 100)) + "%";
    try { localStorage.setItem("petboss_kegel", JSON.stringify({ date: new Date().toDateString(), count: kegelSetsCompleted })); } catch (e) {}
  }

  function applyStealthUI() {
    document.getElementById("btn-stealth-mode").textContent = kegelStealth ? "隐蔽模式：开" : "隐蔽模式：关";
    document.getElementById("kegel-title").textContent = kegelStealth ? "2. 专注呼吸训练 + 打卡" : "2. 提肛运动跟练 + 打卡";
    document.getElementById("kegel-sq-label").textContent = kegelStealth ? "吸气" : "收紧";
    document.getElementById("kegel-start-label").textContent = kegelStealth ? "开始呼吸放松" : "开始一起做提肛";
    document.getElementById("quick-kegel-label").textContent = kegelStealth ? "✨ 呼吸放松" : "🔥 一起提肛";
    document.getElementById("opt-style-kegel").textContent = kegelStealth ? "✨ 呼吸放松" : "🔥 一起提肛";
  }

  function renderTaskQueue() {
    var box = document.getElementById("task-queue-list");
    if (taskQueue.length === 0) {
      box.innerHTML = '<div class="muted" style="text-align:center;padding:4px 0;">暂无待办提醒</div>';
      return;
    }
    box.innerHTML = "";
    taskQueue.forEach(function (t) {
      var row = document.createElement("div");
      row.className = "task-row";
      var tag = t.style === "knock" ? "🐾" : (t.style === "slam" ? "💥" : "🔥");
      var m = String(Math.floor(t.remaining / 60)).padStart(2, "0");
      var s = String(t.remaining % 60).padStart(2, "0");
      row.innerHTML = '<div class="task-msg">' + tag + ' ' + (t.repeat === "daily" ? "🔁 " : "") + t.msg + '</div><span class="task-time">' + m + ':' + s + '</span><button data-del-task="' + t.id + '" class="task-del">×</button>';
      box.appendChild(row);
    });
  }

  document.getElementById("chk-sound").addEventListener("change", function (e) {
    sendCmd("set_sound", { enabled: e.target.checked });
  });
  document.getElementById("btn-knock").addEventListener("click", function () {
    showToast("已让小猫走近敲屏！");
    var msg = document.getElementById("input-task").value.trim();
    sendCmd("knock", { msg: msg });
  });
  document.getElementById("btn-slam").addEventListener("click", function () {
    showToast("已让小猫贴脸撞屏！");
    var msg = document.getElementById("input-task").value.trim();
    sendCmd("slam", { msg: msg });
  });
  document.getElementById("btn-quick-kegel").addEventListener("click", function () {
    showToast("小猫已开始带你跟练！");
    sendCmd("kegel", getKegelOpts());
  });
  document.getElementById("btn-kegel-start").addEventListener("click", function () {
    showToast("小猫已开始带你跟练！");
    sendCmd("kegel", getKegelOpts());
  });
  document.getElementById("btn-stealth-mode").addEventListener("click", function () {
    kegelStealth = !kegelStealth;
    applyStealthUI();
  });
  document.getElementById("btn-kegel-voice").addEventListener("click", function (e) {
    kegelVoice = !kegelVoice;
    e.target.textContent = kegelVoice ? "语音开" : "静音";
  });
  document.getElementById("select-kegel-loop").addEventListener("change", function (e) {
    clearInterval(kegelLoopInterval);
    var sec = parseInt(e.target.value, 10) || 0;
    var st = document.getElementById("kegel-loop-status");
    if (sec <= 0) { st.classList.add("hidden"); return; }
    kegelLoopRemaining = sec;
    st.classList.remove("hidden");
    kegelLoopInterval = setInterval(function () {
      kegelLoopRemaining -= 1;
      if (kegelLoopRemaining <= 0) {
        kegelLoopRemaining = sec;
        sendCmd("kegel", getKegelOpts("定时循环提醒到啦，一起练一组~"));
      }
      st.textContent = "🔁 下次自动提醒：" + Math.floor(kegelLoopRemaining / 60) + "分" + (kegelLoopRemaining % 60) + "秒";
    }, 1000);
  });

  document.getElementById("task-queue-list").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-del-task]");
    if (!b) return;
    var id = b.getAttribute("data-del-task");
    taskQueue = taskQueue.filter(function (t) { return t.id !== id; });
    renderTaskQueue();
  });

  document.getElementById("btn-set-timer").addEventListener("click", function () {
    var delaySec = parseInt(document.getElementById("select-delay").value, 10) || 60;
    var style = document.getElementById("select-style").value;
    var repeat = document.getElementById("select-repeat").value;
    var msg = document.getElementById("input-task").value.trim() || "到点啦！";
    taskQueue.push({ id: String(Date.now()), msg: msg, style: style, repeat: repeat, delaySec: delaySec, remaining: delaySec });
    if (!taskTicker) {
      taskTicker = setInterval(function () {
        if (taskQueue.length === 0) return;
        var hit = [];
        taskQueue.forEach(function (t) { t.remaining -= 1; if (t.remaining <= 0) hit.push(t); });
        if (hit.length > 0) {
          var f = hit[0];
          if (f.style === "knock") sendCmd("knock", { msg: f.msg });
          else if (f.style === "slam") sendCmd("slam", { msg: f.msg });
          else sendCmd("kegel", getKegelOpts(f.msg));
          taskQueue = taskQueue.filter(function (t) {
            if (t.remaining <= 0) { if (t.repeat === "daily") { t.remaining = t.delaySec; return true; } return false; }
            return true;
          });
        }
        renderTaskQueue();
      }, 1000);
    }
    renderTaskQueue();
    showToast("已加入提醒队列！");
  });

  var orgModal = document.getElementById("organize-modal");
  document.getElementById("btn-organize").addEventListener("click", function () {
    showToast("正在扫描 Windows 桌面文件...");
    safeInvoke("scan_desktop_files").then(function (res) {
      if (!res) return;
      var movable = (res.files || []).filter(function (f) { return !f.protected; });
      var protectedCount = (res.files || []).length - movable.length;
      pendingDesktopFiles = movable;
      if (movable.length === 0) {
        showToast("✨ 桌面已经很整洁了，没有需要整理的杂乱文件！");
        sendCmd("bubble", { text: "✨ 桌面已经很整洁啦，不用整理~", meow: true });
        return;
      }
      var listEl = document.getElementById("org-preview-list");
      listEl.innerHTML = "";
      movable.forEach(function (f, idx) {
        var row = document.createElement("label");
        row.className = "org-row";
        row.innerHTML = '<span style="display:flex;align-items:center;gap:7px;overflow:hidden;"><input type="checkbox" data-org-idx="' + idx + '" checked /><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + f.name + '</span></span><span style="font-size:10px;color:#7dd3fc;flex-shrink:0;">' + f.category + '</span>';
        listEl.appendChild(row);
      });
      document.getElementById("org-skip-summary").textContent =
        "桌面路径：" + res.desktop_path + "（已自动保护 " + protectedCount + " 个快捷方式/系统文件）";
      orgModal.classList.remove("hidden");
    });
  });

  document.getElementById("btn-org-close").addEventListener("click", function () { orgModal.classList.add("hidden"); });
  document.getElementById("btn-org-cancel").addEventListener("click", function () { orgModal.classList.add("hidden"); });
  document.getElementById("btn-org-confirm").addEventListener("click", function () {
    var selectedNames = [];
    document.querySelectorAll("input[data-org-idx]").forEach(function (chk) {
      if (chk.checked) {
        var f = pendingDesktopFiles[parseInt(chk.getAttribute("data-org-idx"), 10)];
        if (f) selectedNames.push(f.name);
      }
    });
    orgModal.classList.add("hidden");
    if (selectedNames.length === 0) return;
    safeInvoke("organize_desktop_files", { fileNames: selectedNames }).then(function (res) {
      if (!res) return;
      var msg = "🧹 搞定！已归类 " + res.moved_count + " 个文件到 " + res.folder_count + " 个文件夹！";
      showToast(msg);
      sendCmd("bubble", { text: msg, meow: true });
    });
  });

  document.getElementById("btn-undo-organize").addEventListener("click", function () {
    safeInvoke("undo_last_organize").then(function (restored) {
      if (typeof restored !== "number") return;
      var msg = restored > 0 ? ("↩️ 已原样还原上次整理的 " + restored + " 个文件！") : "当前没有可撤销的整理记录~";
      showToast(msg);
      sendCmd("bubble", { text: msg, meow: restored > 0 });
    });
  });

  // Edge Peek Controls
  document.getElementById("btn-toggle-peek").addEventListener("click", function () {
    var edge = document.getElementById("select-peek-edge").value;
    if (isPeeking) {
      sendCmd("exit_peek", {});
      showToast("🐱 已把小猫叫出来活动！");
    } else {
      sendCmd("enter_peek", { edge: edge });
      showToast("👀 小猫已躲到边缘，只露一对眼睛暗中观察！点眼睛可叫出来");
    }
  });
  document.getElementById("select-peek-edge").addEventListener("change", function (e) {
    sendCmd("set_peek_edge", { edge: e.target.value });
    if (isPeeking) showToast("👀 已切换小猫藏身边缘！");
  });
  document.getElementById("chk-auto-edge").addEventListener("change", function (e) {
    sendCmd("set_auto_edge", { enabled: e.target.checked });
  });

  document.getElementById("select-zone").addEventListener("change", function (e) {
    sendCmd("set_zone", { zone: e.target.value });
    showToast("已切换小猫活动范围！");
  });
  document.getElementById("btn-toggle-patrol").addEventListener("click", function (e) {
    isPatrolling = !isPatrolling;
    e.target.textContent = isPatrolling ? "暂停散步" : "恢复散步";
    sendCmd("set_patrol", { enabled: isPatrolling });
  });

  function refreshSkinsList() {
    safeInvoke("list_installed_skins").then(function (list) {
      installedSkins = list || [];
      var sel = document.getElementById("select-skin");
      sel.innerHTML = '<option value="default">内置：小奶橘监工</option>';
      installedSkins.forEach(function (sk) {
        var opt = document.createElement("option");
        opt.value = sk.id;
        opt.textContent = "自定义：" + sk.name;
        sel.appendChild(opt);
      });
    });
  }

  document.getElementById("select-skin").addEventListener("change", function (e) {
    var val = e.target.value;
    var skin = val === "default" ? null : (installedSkins.find(function (s) { return s.id === val; }) || null);
    sendCmd("set_skin", { skin: skin });
  });

  document.getElementById("btn-import-skin").addEventListener("click", function () {
    var dlg = window.__TAURI__ && window.__TAURI__.dialog;
    if (!dlg || typeof dlg.open !== "function") {
      showToast("⚠️ 文件选择框未就绪");
      return;
    }
    dlg.open({
      multiple: false,
      filters: [{ name: "PetBoss 皮肤包", extensions: ["zip"] }]
    }).then(function (selected) {
      if (!selected) return;
      safeInvoke("import_skin_zip", { zipPath: selected }).then(function (imported) {
        if (!imported) return;
        refreshSkinsList();
        document.getElementById("select-skin").value = imported.id;
        sendCmd("set_skin", { skin: imported });
        showToast("🎉 已导入并切换皮肤：" + imported.name);
      });
    }).catch(function (err) {
      showToast("导入失败：" + String(err));
    });
  });

  window.__onPetCmd = function (msg) {
    if (!msg) return;
    if (msg.action === "kegel_completed") {
      kegelSetsCompleted += 1;
      updateKegelProgressUI();
    } else if (msg.action === "peek_state_changed") {
      var p = msg.payload || {};
      isPeeking = Boolean(p.peeking);
      if (p.edge) document.getElementById("select-peek-edge").value = p.edge;
      updatePeekBtnUI();
    }
  };

  try {
    var s = JSON.parse(localStorage.getItem("petboss_kegel") || "null");
    if (s && s.date === new Date().toDateString()) kegelSetsCompleted = s.count || 0;
  } catch (e) {}
  updateKegelProgressUI();
  updatePeekBtnUI();
  renderTaskQueue();
  refreshSkinsList();
  showToast("✅ 控制面板已就绪（v0.2.2 已支持贴边露眼暗中观察）！");
})();
