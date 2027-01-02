(function () {
  function safeInvoke(cmd, args) {
    try {
      var core = window.__TAURI__ && window.__TAURI__.core;
      if (core && typeof core.invoke === "function") {
        var res = core.invoke(cmd, args || {});
        if (res && typeof res.catch === "function") {
          return res.catch(function (err) {
            return { __err: String(err) };
          });
        }
        return Promise.resolve(res);
      }
    } catch (e) {
      return Promise.resolve({ __err: String(e) });
    }
    return Promise.resolve(null);
  }

  function safeConvertFileSrc(path) {
    try {
      var core = window.__TAURI__ && window.__TAURI__.core;
      if (core && typeof core.convertFileSrc === "function") {
        return core.convertFileSrc(path);
      }
    } catch (e) {}
    return path;
  }

  var SPRITES = {
    idle: "skins/default_orange_kitten/assets/idle.webp",
    walk: "skins/default_orange_kitten/assets/walk.webp",
    groom: "skins/default_orange_kitten/assets/groom.webp",
    sleep: "skins/default_orange_kitten/assets/sleep.webp",
    knock: "skins/default_orange_kitten/assets/knock.webp",
    slam: "skins/default_orange_kitten/assets/slam.webp",
    kegel_squeeze: "skins/default_orange_kitten/assets/kegel_squeeze.webp",
    kegel_relax: "skins/default_orange_kitten/assets/kegel_relax.webp"
  };
  var SFX = {
    meowPet: "skins/default_orange_kitten/sounds/meow_pet.mp3",
    meowAlert: "skins/default_orange_kitten/sounds/meow_alert.mp3"
  };

  var WIN_W = 280;
  var WIN_H = 300;
  var screenInfo = { x: 0, y: 0, width: window.screen.availWidth || 1280, height: window.screen.availHeight || 720, scale: 1 };
  var petPos = { x: 140, y: Math.max(40, (window.screen.availHeight || 720) - 348) };
  var soundEnabled = true;
  var currentZone = "bottom-bar";
  var isPatrolling = true;
  var currentState = "idle";
  var patrolTimer = null;
  var walkAnimFrame = null;
  var sleepZzzInterval = null;
  var bubbleTimeout = null;

  // Edge Peek state
  var isPeeking = false;
  var peekEdge = "bottom"; // "bottom" | "right" | "left"
  var autoEdgeDock = true;
  var savedBeforePeekPos = null;

  var kegelActive = false;
  var kegelStealth = false;
  var kegelVoice = false;
  var kegelReps = 10;
  var kegelSqueezeSec = 3;
  var kegelRelaxSec = 3;
  var kegelInterval = null;

  var meowAudioCache = {};
  var audioCtx = null;

  var petStage = document.getElementById("pet-stage");
  var petWrapper = document.getElementById("pet-wrapper");
  var petImg = document.getElementById("pet-img");
  var petBubble = document.getElementById("pet-bubble");
  var bubbleText = document.getElementById("bubble-text");
  var bubbleActions = document.getElementById("bubble-actions");
  var kegelHud = document.getElementById("kegel-hud");

  window.addEventListener("error", function (ev) {
    showBubble("⚠️ 脚本错误：" + (ev && ev.message ? ev.message : "unknown"), false, 8000);
  });

  function ensureAudio() {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
  }

  function playRealMeow(kind) {
    if (!soundEnabled) return;
    var url = kind === "alert" ? SFX.meowAlert : SFX.meowPet;
    if (!url) return;
    try {
      if (!meowAudioCache[url]) meowAudioCache[url] = new Audio(url);
      var a = meowAudioCache[url];
      a.currentTime = 0;
      a.volume = 0.95;
      a.play().catch(function () {});
    } catch (e) {}
  }

  function playKnockSound() {
    if (!soundEnabled) return;
    ensureAudio();
    if (!audioCtx) return;
    var now = audioCtx.currentTime;
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + 0.12);
  }

  function playSlamSound() {
    if (!soundEnabled) return;
    ensureAudio();
    if (!audioCtx) return;
    var now = audioCtx.currentTime;
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.24);
    gain.gain.setValueAtTime(0.85, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + 0.3);
  }

  function playSoftChime(freq) {
    if (!soundEnabled) return;
    ensureAudio();
    if (!audioCtx) return;
    var now = audioCtx.currentTime;
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + 0.26);
  }

  function speakText(text) {
    if (!kegelVoice || kegelStealth || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function spawnFloatBadge(emoji, ox) {
    var b = document.createElement("div");
    b.className = "float-badge";
    b.textContent = emoji;
    b.style.left = (84 + (ox || 0)) + "px";
    b.style.top = "18px";
    petWrapper.appendChild(b);
    setTimeout(function () { b.remove(); }, 950);
  }

  function spawnGlassRipple() {
    var r = document.createElement("div");
    r.className = "glass-ripple";
    r.style.left = "58px";
    r.style.top = "66px";
    petWrapper.appendChild(r);
    setTimeout(function () { r.remove(); }, 600);
  }

  function showBubble(text, withBtns, autoHideMs) {
    clearTimeout(bubbleTimeout);
    bubbleText.textContent = text;
    bubbleActions.classList.toggle("hidden", !withBtns);
    petBubble.classList.remove("hidden");
    if (autoHideMs > 0) {
      bubbleTimeout = setTimeout(function () { petBubble.classList.add("hidden"); }, autoHideMs);
    }
  }

  function hideBubble() {
    clearTimeout(bubbleTimeout);
    petBubble.classList.add("hidden");
  }

  function setPetState(state) {
    clearInterval(sleepZzzInterval);
    currentState = state;
    petWrapper.className = "";
    if (state === "idle") { petWrapper.classList.add("anim-idle"); petImg.style.transform = ""; petImg.src = SPRITES.idle; }
    else if (state === "walk") { petWrapper.classList.add("anim-walk"); petImg.src = SPRITES.walk; }
    else if (state === "groom") { petWrapper.classList.add("anim-groom"); petImg.style.transform = ""; petImg.src = SPRITES.groom; }
    else if (state === "sleep") {
      petWrapper.classList.add("anim-sleep"); petImg.style.transform = ""; petImg.src = SPRITES.sleep;
      sleepZzzInterval = setInterval(function () { if (currentState === "sleep") spawnFloatBadge("💤", 24); }, 1800);
    }
    else if (state === "knock") { petWrapper.classList.add("anim-knock"); petImg.style.transform = ""; petImg.src = SPRITES.knock; }
    else if (state === "slam") { petWrapper.classList.add("anim-slam"); petImg.style.transform = ""; petImg.src = SPRITES.slam; }
    else if (state === "kegel_squeeze") { petWrapper.classList.add("anim-kegel-squeeze"); petImg.style.transform = ""; petImg.src = SPRITES.kegel_squeeze; }
    else if (state === "kegel_relax") { petWrapper.classList.add("anim-kegel-relax"); petImg.style.transform = ""; petImg.src = SPRITES.kegel_relax; }
  }

  function clampPos(x, y, allowEdgeFlush) {
    var pad = allowEdgeFlush ? 0 : 8;
    var bottomPad = allowEdgeFlush ? 40 : 48;
    var minX = screenInfo.x + pad;
    var maxX = screenInfo.x + Math.max(40, screenInfo.width - WIN_W - pad);
    var minY = screenInfo.y + pad;
    var maxY = screenInfo.y + Math.max(40, screenInfo.height - WIN_H - bottomPad);
    return {
      x: Math.min(Math.max(minX, x), maxX),
      y: Math.min(Math.max(minY, y), maxY)
    };
  }

  function moveWindowInstant(x, y, allowEdgeFlush) {
    var p = clampPos(x, y, allowEdgeFlush);
    petPos = p;
    safeInvoke("move_pet_window", { x: p.x, y: p.y });
  }

  function cancelWalkAnim() {
    if (walkAnimFrame) { cancelAnimationFrame(walkAnimFrame); walkAnimFrame = null; }
  }

  function glideWindowTo(targetX, targetY, durationMs, onDone, allowEdgeFlush) {
    cancelWalkAnim();
    var dst = clampPos(targetX, targetY, allowEdgeFlush);
    var sx = petPos.x, sy = petPos.y;
    var t0 = performance.now();
    var lastIpc = 0;

    function step(now) {
      var p = Math.min(1, (now - t0) / Math.max(120, durationMs));
      var curX = sx + (dst.x - sx) * p;
      var curY = sy + (dst.y - sy) * p;
      petPos = { x: curX, y: curY };
      if (now - lastIpc >= 24 || p >= 1) {
        lastIpc = now;
        safeInvoke("move_pet_window", { x: curX, y: curY });
      }
      if (p < 1) {
        walkAnimFrame = requestAnimationFrame(step);
      } else {
        walkAnimFrame = null;
        if (onDone) onDone();
      }
    }
    walkAnimFrame = requestAnimationFrame(step);
  }

  // Edge Peek Engine: hide body at screen edge, show only peeking eyes
  function notifyPeekState() {
    safeInvoke("send_pet_command", {
      action: "peek_state_changed",
      payload: { peeking: isPeeking, edge: peekEdge }
    });
  }

  function enterEdgePeek(edge) {
    if (kegelActive) stopKegel(false);
    stopPatrol();
    hideBubble();
    peekEdge = edge || peekEdge || "bottom";
    if (!isPeeking) {
      savedBeforePeekPos = { x: petPos.x, y: petPos.y };
    }
    isPeeking = true;

    setPetState("idle");
    petStage.className = "stage-peek-" + peekEdge;
    petWrapper.className = "anim-idle peek-" + peekEdge;
    petWrapper.title = "👀 暗中观察中 · 点一下眼睛把我叫出来";

    var tx = petPos.x;
    var ty = petPos.y;
    if (peekEdge === "bottom") {
      ty = screenInfo.y + screenInfo.height - WIN_H - 40;
      tx = Math.min(Math.max(screenInfo.x + 20, petPos.x), screenInfo.x + screenInfo.width - WIN_W - 20);
    } else if (peekEdge === "right") {
      tx = screenInfo.x + screenInfo.width - WIN_W;
      ty = Math.min(Math.max(screenInfo.y + 40, petPos.y), screenInfo.y + screenInfo.height - WIN_H - 60);
    } else if (peekEdge === "left") {
      tx = screenInfo.x;
      ty = Math.min(Math.max(screenInfo.y + 40, petPos.y), screenInfo.y + screenInfo.height - WIN_H - 60);
    }
    glideWindowTo(tx, ty, 260, null, true);
    notifyPeekState();
  }

  function exitEdgePeek(resumePatrol) {
    if (!isPeeking) return;
    isPeeking = false;
    petStage.className = "";
    petWrapper.className = "anim-idle";
    petWrapper.title = "左键摸头/拖动 · 拖到屏幕边缘自动露眼隐藏 · 右键打开控制面板";
    setPetState("idle");

    if (savedBeforePeekPos) {
      var backX = savedBeforePeekPos.x;
      var backY = savedBeforePeekPos.y;
      if (peekEdge === "right") backX = Math.min(backX, screenInfo.x + screenInfo.width - WIN_W - 48);
      if (peekEdge === "left") backX = Math.max(backX, screenInfo.x + 48);
      glideWindowTo(backX, backY, 280, null, false);
    }
    notifyPeekState();
    if (resumePatrol !== false) {
      playRealMeow("pet");
      showBubble("喵！被你发现啦，继续监督你工作~", false, 2600);
      isPatrolling = true;
      patrolTimer = setTimeout(runAutonomousCycle, 1600);
    }
  }

  function getZoneRange() {
    var sw = screenInfo.width, sh = screenInfo.height;
    var bx = screenInfo.x, by = screenInfo.y;
    var bottomY = by + Math.max(40, sh - WIN_H - 48);
    if (currentZone === "bottom-left") {
      return { minX: bx + 12, maxX: bx + Math.max(160, sw * 0.32 - WIN_W * 0.4), minY: bottomY - 24, maxY: bottomY };
    } else if (currentZone === "bottom-right") {
      return { minX: bx + Math.max(40, sw * 0.68 - WIN_W * 0.6), maxX: bx + sw - WIN_W - 12, minY: bottomY - 24, maxY: bottomY };
    } else if (currentZone === "bottom-bar") {
      return { minX: bx + 20, maxX: bx + Math.max(180, sw - WIN_W - 20), minY: bottomY - 20, maxY: bottomY };
    } else {
      return { minX: bx + 20, maxX: bx + Math.max(180, sw - WIN_W - 20), minY: by + 20, maxY: bottomY };
    }
  }

  function stopPatrol() {
    isPatrolling = false;
    clearTimeout(patrolTimer);
    cancelWalkAnim();
    petImg.style.transform = "";
  }

  function runAutonomousCycle() {
    if (!isPatrolling || kegelActive || isPeeking) return;
    clearTimeout(patrolTimer);
    var r = getZoneRange();
    var nextX = r.minX + Math.random() * Math.max(20, r.maxX - r.minX);
    if (Math.abs(nextX - petPos.x) < Math.max(90, (r.maxX - r.minX) * 0.25)) {
      nextX = petPos.x < (r.minX + r.maxX) / 2 ? r.maxX - 16 : r.minX + 16;
    }
    var nextY = r.minY + Math.random() * Math.max(4, r.maxY - r.minY);
    var dist = Math.hypot(nextX - petPos.x, nextY - petPos.y);
    var durationMs = Math.max(1800, Math.min(4800, Math.round(dist * 10)));

    petImg.style.transform = nextX < petPos.x ? "scaleX(-1)" : "scaleX(1)";
    setPetState("walk");
    glideWindowTo(nextX, nextY, durationMs, function () {
      if (!isPatrolling || kegelActive || isPeeking) return;
      var roll = Math.random();
      if (roll < 0.34) { setPetState("groom"); patrolTimer = setTimeout(runAutonomousCycle, 3400); }
      else if (roll < 0.62) { setPetState("sleep"); patrolTimer = setTimeout(runAutonomousCycle, 4200); }
      else if (roll < 0.80) { setPetState("kegel_relax"); patrolTimer = setTimeout(runAutonomousCycle, 3000); }
      else { setPetState("idle"); patrolTimer = setTimeout(runAutonomousCycle, 2800); }
    });
  }

  function triggerKnock(msg) {
    if (isPeeking) exitEdgePeek(false);
    if (kegelActive) stopKegel(false);
    stopPatrol();
    var text = msg || "咚咚咚！任务到点提醒啦~";
    var cx = screenInfo.x + (screenInfo.width - WIN_W) * 0.5;
    var cy = screenInfo.y + (screenInfo.height - WIN_H) * 0.62;
    glideWindowTo(cx, cy, 420, function () {
      petImg.src = "";
      setPetState("knock");
      playRealMeow("pet");
      showBubble("🐾 " + text, true, 0);
      setTimeout(function () { if (currentState === "knock") playRealMeow("alert"); }, 2050);
      [2100, 2900, 3700].forEach(function (d) {
        setTimeout(function () {
          if (currentState !== "knock") return;
          playKnockSound();
          spawnGlassRipple();
        }, d);
      });
    });
  }

  function triggerSlam(msg) {
    if (isPeeking) exitEdgePeek(false);
    if (kegelActive) stopKegel(false);
    stopPatrol();
    var text = msg || "砰！！重要任务到点啦！";
    var cx = screenInfo.x + (screenInfo.width - WIN_W) * 0.5;
    var cy = screenInfo.y + (screenInfo.height - WIN_H) * 0.44;
    glideWindowTo(cx, cy, 320, function () {
      petImg.src = "";
      setPetState("slam");
      playRealMeow("alert");
      showBubble("💥 " + text, true, 0);
      setTimeout(function () {
        if (currentState !== "slam") return;
        playSlamSound();
        petStage.classList.remove("shaking");
        void petStage.offsetWidth;
        petStage.classList.add("shaking");
      }, 1650);
    });
  }

  function startKegel(opts) {
    opts = opts || {};
    if (isPeeking) exitEdgePeek(false);
    if (kegelActive) return;
    stopPatrol();
    hideBubble();
    if (opts.reps) kegelReps = opts.reps;
    if (opts.squeezeSec) kegelSqueezeSec = opts.squeezeSec;
    if (opts.relaxSec) kegelRelaxSec = opts.relaxSec;
    if (typeof opts.stealth === "boolean") kegelStealth = opts.stealth;
    if (typeof opts.voice === "boolean") kegelVoice = opts.voice;

    kegelActive = true;
    kegelHud.classList.remove("hidden");

    var rep = 1, phase = "squeeze", rem = kegelSqueezeSec * 1000, dur = kegelSqueezeSec * 1000;
    function enter(p) {
      phase = p;
      dur = (p === "squeeze" ? kegelSqueezeSec : kegelRelaxSec) * 1000;
      rem = dur;
      petImg.src = "";
      setPetState(p === "squeeze" ? "kegel_squeeze" : "kegel_relax");
      document.getElementById("kegel-phase-badge").textContent = p === "squeeze"
        ? (kegelStealth ? "✨ 吸气保持" : "🔥 收紧发力")
        : (kegelStealth ? "🌿 呼气放松" : "🌿 彻底放松");
      document.getElementById("kegel-tip-text").textContent = p === "squeeze"
        ? (kegelStealth ? "深吸气稳住节奏~" : "向上提紧，稳住别松！")
        : (kegelStealth ? "缓慢呼气舒展肩颈~" : "呼气摊平，完全放松~");
      document.getElementById("kegel-bar").className = p === "squeeze" ? "bar-orange" : "bar-green";
      document.getElementById("kegel-rep-text").textContent = "第 " + rep + " / " + kegelReps + " 次";
      if (!kegelStealth) {
        playSoftChime(p === "squeeze" ? 523 : 392);
        speakText(p === "squeeze" ? ("第" + rep + "次，收紧") : "放松");
      }
    }
    enter("squeeze");
    kegelInterval = setInterval(function () {
      rem -= 100;
      document.getElementById("kegel-sec-text").textContent = Math.max(1, Math.ceil(rem / 1000)) + "s";
      document.getElementById("kegel-bar").style.width = Math.max(0, (rem / dur) * 100) + "%";
      if (rem <= 0) {
        if (phase === "squeeze") enter("relax");
        else if (rep >= kegelReps) { stopKegel(true); }
        else { rep += 1; enter("squeeze"); }
      }
    }, 100);
  }

  function stopKegel(completed) {
    clearInterval(kegelInterval);
    kegelActive = false;
    kegelHud.classList.add("hidden");
    setPetState("idle");
    if (completed) {
      if (!kegelStealth) playRealMeow("pet");
      var label = kegelStealth ? "专注呼吸放松" : "提肛训练";
      showBubble("🎉 棒！完成 1 组" + label + "！", false, 4000);
      safeInvoke("send_pet_command", { action: "kegel_completed", payload: {} });
    }
    isPatrolling = true;
    patrolTimer = setTimeout(runAutonomousCycle, 2200);
  }

  function applySkin(skin) {
    if (!skin) {
      SPRITES = {
        idle: "skins/default_orange_kitten/assets/idle.webp",
        walk: "skins/default_orange_kitten/assets/walk.webp",
        groom: "skins/default_orange_kitten/assets/groom.webp",
        sleep: "skins/default_orange_kitten/assets/sleep.webp",
        knock: "skins/default_orange_kitten/assets/knock.webp",
        slam: "skins/default_orange_kitten/assets/slam.webp",
        kegel_squeeze: "skins/default_orange_kitten/assets/kegel_squeeze.webp",
        kegel_relax: "skins/default_orange_kitten/assets/kegel_relax.webp"
      };
      SFX = {
        meowPet: "skins/default_orange_kitten/sounds/meow_pet.mp3",
        meowAlert: "skins/default_orange_kitten/sounds/meow_alert.mp3"
      };
    } else {
      var joinPath = function (rel) { return safeConvertFileSrc((skin.base_dir + "/" + rel).replace(/\\/g, "/")); };
      var a = (skin.manifest && skin.manifest.assets) || {};
      var s = (skin.manifest && skin.manifest.sounds) || {};
      Object.keys(SPRITES).forEach(function (k) { if (a[k]) SPRITES[k] = joinPath(a[k]); });
      if (s.meowPet) SFX.meowPet = joinPath(s.meowPet);
      if (s.meowAlert) SFX.meowAlert = joinPath(s.meowAlert);
    }
    if (!isPeeking) setPetState("idle");
    else petImg.src = SPRITES.idle;
  }

  // Global command receiver called directly by Rust win.eval()
  window.__onPetCmd = function (msg) {
    var action = msg && msg.action;
    var p = (msg && msg.payload) || {};
    if (action === "knock") triggerKnock(p.msg);
    else if (action === "slam") triggerSlam(p.msg);
    else if (action === "kegel") {
      if (p.msg) showBubble("🔥 " + p.msg, false, 3500);
      if (!p.stealth) playRealMeow("pet");
      startKegel(p);
    }
    else if (action === "stop_kegel") stopKegel(false);
    else if (action === "set_sound") soundEnabled = Boolean(p.enabled);
    else if (action === "set_zone") {
      if (isPeeking) exitEdgePeek(false);
      currentZone = p.zone || "bottom-bar";
      isPatrolling = true;
      runAutonomousCycle();
    }
    else if (action === "set_patrol") {
      if (isPeeking && p.enabled) exitEdgePeek(true);
      else {
        isPatrolling = Boolean(p.enabled);
        if (isPatrolling) runAutonomousCycle(); else stopPatrol();
      }
    }
    else if (action === "set_skin") applySkin(p.skin || null);
    else if (action === "bubble") {
      if (isPeeking) exitEdgePeek(false);
      if (p.meow) playRealMeow("pet");
      showBubble(p.text || "", false, 4500);
    }
    else if (action === "enter_peek") {
      enterEdgePeek(p.edge || peekEdge);
    }
    else if (action === "exit_peek") {
      exitEdgePeek(true);
    }
    else if (action === "toggle_peek") {
      if (isPeeking) exitEdgePeek(true);
      else enterEdgePeek(p.edge || peekEdge);
    }
    else if (action === "set_peek_edge") {
      peekEdge = p.edge || "bottom";
      if (isPeeking) enterEdgePeek(peekEdge);
    }
    else if (action === "set_auto_edge") {
      autoEdgeDock = Boolean(p.enabled);
    }
  };

  // Drag / Petting / Click peeking eyes to pop out / Right-click to open settings
  var isDragging = false, dragMoved = false, startSX = 0, startSY = 0, startWX = 0, startWY = 0;
  petWrapper.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    if (isPeeking) {
      exitEdgePeek(true);
      return;
    }
    isDragging = true;
    dragMoved = false;
    startSX = e.screenX;
    startSY = e.screenY;
    cancelWalkAnim();
    startWX = petPos.x;
    startWY = petPos.y;
    petWrapper.classList.add("dragging");
    try { petWrapper.setPointerCapture(e.pointerId); } catch (err) {}
    safeInvoke("get_pet_pos").then(function (cur) {
      if (cur && typeof cur.x === "number") {
        petPos = cur;
        if (!dragMoved) { startWX = cur.x; startWY = cur.y; }
      }
    });
  });
  petWrapper.addEventListener("pointermove", function (e) {
    if (!isDragging) return;
    var dx = e.screenX - startSX;
    var dy = e.screenY - startSY;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    if (dragMoved) moveWindowInstant(startWX + dx, startWY + dy, true);
  });
  petWrapper.addEventListener("pointerup", function () {
    if (!isDragging) return;
    isDragging = false;
    petWrapper.classList.remove("dragging");
    if (dragMoved && autoEdgeDock) {
      var snapThreshold = 26;
      var rightEdgeX = screenInfo.x + screenInfo.width - WIN_W;
      var bottomEdgeY = screenInfo.y + screenInfo.height - WIN_H - 40;
      if (petPos.x <= screenInfo.x + snapThreshold) {
        enterEdgePeek("left");
        return;
      } else if (petPos.x >= rightEdgeX - snapThreshold) {
        enterEdgePeek("right");
        return;
      } else if (petPos.y >= bottomEdgeY - 8) {
        enterEdgePeek("bottom");
        return;
      }
    }
    if (!dragMoved && !kegelActive) {
      spawnFloatBadge("❤️", (Math.random() - 0.5) * 32);
      playRealMeow("pet");
      showBubble("呼噜噜~ 拖我到屏幕边缘就能只露眼睛偷看你哦！", false, 3000);
    }
  });
  petWrapper.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    safeInvoke("open_settings_window");
  });

  document.getElementById("btn-reminder-done").addEventListener("click", function () {
    hideBubble();
    setPetState("idle");
    playRealMeow("pet");
    isPatrolling = true;
    patrolTimer = setTimeout(runAutonomousCycle, 1800);
  });
  document.getElementById("btn-reminder-snooze").addEventListener("click", function () {
    hideBubble();
    setPetState("idle");
    showBubble("👌 好嘞，5 分钟后再来敲屏！", false, 2600);
    isPatrolling = true;
    patrolTimer = setTimeout(runAutonomousCycle, 2400);
  });
  document.getElementById("btn-kegel-stop").addEventListener("click", function () { stopKegel(false); });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (kegelActive) stopKegel(false);
      hideBubble();
    }
  });

  // Boot synchronously first
  setPetState("idle");
  showBubble("喵~ 监工小宠已上岗！拖到屏幕边缘可以只露眼睛暗中观察~", false, 4200);
  patrolTimer = setTimeout(runAutonomousCycle, 1200);

  safeInvoke("get_screen_info").then(function (info) {
    if (info && info.width > 0) screenInfo = info;
  });
  safeInvoke("get_pet_pos").then(function (cur) {
    if (cur && typeof cur.x === "number") petPos = cur;
  });
})();
