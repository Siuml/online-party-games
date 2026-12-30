(() => {
  const SESSION_KEY = "ito_anime_session_v1";
  const USE_3D_KEY = "ito_use_3d_v1";
  const POLL_MS = 1800;

  let savedUse3D = true;
  try {
    const raw3d = localStorage.getItem(USE_3D_KEY);
    if (raw3d === "0") savedUse3D = false;
  } catch {}

  const state = {
    code: "",
    name: "",
    avatarId: "fox",
    avatarColor: "",
    use3D: savedUse3D,
    data: null,
    pollTimer: null,
    timerTick: null,
    secretMasked: false,
    selectedChar: null, // { id, name, name_cn, name_jp, image, anime }
    cardKey: null, submitting: false, submitError: "",
    lastRevealKey: "",
    revealProgress: 0,
    revealTimer: null,
    dragCardId: null
  };

  const isPhoto = id => typeof id === "string" && id.startsWith("data:image/jpeg;base64,");
  const retired = new Set(["cat", "bear", "shiba", "deer", "loopy"]);
  function getAvatarList() {
    return window.ITO_AVATARS.filter(av => !retired.has(av.id));
  }

  async function makeThumbnail(file) {
    if (!file.size || file.size > 8 * 1024 * 1024) throw Error("请选择不超过 8 MB 的图片");
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const header = String.fromCharCode(...bytes);
    if (!(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) &&
        !header.startsWith("\x89PNG\r\n\x1a\n") &&
        !(header.startsWith("RIFF") && header.endsWith("WEBP"))) {
      throw Error("请选择 JPG、PNG 或 WebP 图片");
    }
    const bitmap = await createImageBitmap(file).catch(() => { throw Error("图片无法读取，请换一张"); });
    try {
      const { width, height } = bitmap;
      if (width * height > 32000000) throw Error("图片分辨率太高，请先缩小图片");
      const side = Math.min(width, height);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff9ed";
      ctx.fillRect(0, 0, 96, 96);
      ctx.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 96, 96);
      for (const quality of [0.83, 0.65, 0.45]) {
        const url = canvas.toDataURL("image/jpeg", quality);
        if (isPhoto(url) && url.length <= 8192) return url;
      }
      throw Error("无法压缩头像，请换一张图片");
    } finally {
      bitmap.close();
    }
  }

  function getColorList() {
    return Array.isArray(window.ITO_AVATAR_COLORS) ? window.ITO_AVATAR_COLORS : [{ hex: "", label: "原色" }];
  }

  function renderAvatarSvg(avatarId, mood = "idle", customColor = "") {
    if (isPhoto(avatarId)) return `<img class="avatar-photo" alt="" src="${esc(avatarId)}">`;
    return typeof window.renderChibiSvg === "function" ? window.renderChibiSvg(avatarId, mood, customColor) : "";
  }

  function renderAvatarPicker(containerId, selectedId, selectedColor, onPick) {
    const el = $(containerId);
    if (!el) return;
    el.innerHTML = "";
    for (const av of getAvatarList()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "avatar-option" + (selectedId === av.id ? " selected" : "");
      btn.setAttribute("aria-pressed", String(selectedId === av.id));
      const badge = av.tag ? `<span class="meme-badge">${esc(av.tag)}</span>` : "";
      const colorToUse = selectedId === av.id ? selectedColor : "";
      btn.innerHTML = `${badge}${renderAvatarSvg(av.id, selectedId === av.id ? "excited" : "idle", colorToUse)}<span>${esc(av.name)}</span>`;
      btn.addEventListener("click", () => {
        ++photoRevision;
        setPhotoBusy(false);
        note.classList.remove("error");
        note.textContent = note.dataset.hint;
        onPick(av);
      });
      el.appendChild(btn);
    }
    const kind = containerId === "room-avatar-picker" ? "room" : "lobby";
    const input = $(kind + "-photo");
    const note = $(kind + "-photo-note");
    const photo = isPhoto(selectedId);
    $(kind + "-color-swatches").closest(".color-picker-row").hidden = photo;
    const add = document.createElement("button");
    add.type = "button";
    add.className = "avatar-option upload" + (photo ? " selected" : "");
    add.innerHTML = (photo ? renderAvatarSvg(selectedId) : '<strong aria-hidden="true">＋</strong>') +
      (photo ? "<span>更换图片</span>" : "<span>上传头像</span>");
    add.onclick = () => input.click();
    el.appendChild(add);
    input.onchange = async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      const room = state.code;
      const revision = ++photoRevision;
      if (kind === "lobby") setPhotoBusy(true);
      note.classList.remove("error");
      note.textContent = "正在处理图片…";
      try {
        const id = await makeThumbnail(file);
        if (revision !== photoRevision || state.code !== room) return;
        note.textContent = note.dataset.hint;
        onPick({ id, name: "自定义头像" });
      } catch (error) {
        if (revision !== photoRevision) return;
        note.classList.add("error");
        note.textContent = error.message;
      } finally {
        if (kind === "lobby" && revision === photoRevision) setPhotoBusy(false);
      }
    };
  }

  function renderColorSwatches(containerId, selectedColor, onPickColor) {
    const el = $(containerId);
    if (!el) return;
    el.innerHTML = "";
    for (const sw of getColorList()) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = (selectedColor || "") === sw.hex;
      btn.className = "color-swatch" + (sw.hex === "" ? " is-default" : "") + (isSelected ? " selected" : "");
      btn.title = sw.label;
      btn.setAttribute("aria-label", sw.label);
      btn.setAttribute("aria-pressed", String(isSelected));
      if (sw.hex) btn.style.backgroundColor = sw.hex;
      btn.addEventListener("click", () => onPickColor(sw.hex));
      el.appendChild(btn);
    }
  }

  const $ = (id) => document.getElementById(id);
  let photoRevision = 0;
  function setPhotoBusy(busy) {
    $("btn-create-room").disabled = busy;
    $("btn-join-room").disabled = busy;
  }
  for (const note of document.querySelectorAll(".photo-note")) note.dataset.hint = note.textContent;


  function saveSession(code, name) {
    state.code = code;
    state.name = name;
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code, name }));
      localStorage.setItem(SESSION_KEY, JSON.stringify({ code, name }));
    } catch {}
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj?.code && obj?.name) return obj;
    } catch {}
    return null;
  }

  const syncBadge = roomSyncButton(() => fetchState(true));
  let pendingRead;
  function clearSession() {
    const { code, name } = state;
    pendingRead?.abort();
    pendingRead = null;
    syncBadge.reset();
    state.code = "";
    state.name = "";
    state.data = null;
    stopPolling();
    try {
      sessionStorage.removeItem(SESSION_KEY);
      const last = JSON.parse(localStorage.getItem(SESSION_KEY));
      if (last?.code === code && last.name === name) localStorage.removeItem(SESSION_KEY);
    } catch {}
  }

  function toast(text, ms = 2400) {
    const el = $("room-msg");
    if (!el) return;
    el.textContent = text;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), ms);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options
    });
    const json = await res.json().catch(() => ({ ok: false, message: "响应解析失败" }));
    if (!res.ok || json.ok === false) {
      throw new Error(json.message || `请求失败 (${res.status})`);
    }
    return json;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatCharLabel(ch) {
    if (ch.name_cn) return ch.name_cn;
    return ch.name_jp ? `${ch.name_jp} (${ch.name})` : ch.name;
  }

  function switchView(view) {
    $("view-lobby").classList.toggle("hidden", view !== "lobby");
    $("view-room").classList.toggle("hidden", view !== "room");
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(fetchState, POLL_MS);
    state.timerTick = setInterval(updateTimerUI, 1000);
  }

  function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (state.timerTick) clearInterval(state.timerTick);
    state.pollTimer = null;
    state.timerTick = null;
  }

  async function fetchState(force = false) {
    if (!state.code || !state.name || (pendingRead && !force)) return;
    pendingRead?.abort();
    syncBadge.reading(force);
    const request = pendingRead = new AbortController();
    const timeout = setTimeout(() => request.abort(), 9000);
    const previous = state.data;
    const { code, name } = state;
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(code)}/state?name=${encodeURIComponent(name)}`,
        { signal: request.signal, cache: "no-store" });
      if (request.signal.aborted || code !== state.code || name !== state.name) return;
      if (state.data !== previous) return syncBadge.ready();
      state.data = data;
      renderRoom();
      syncBadge.ready();
    } catch (e) {
      if (pendingRead !== request || code !== state.code || name !== state.name) return;
      syncBadge.failed();
      if (/房间不存在|席位不存在/.test(e.message)) {
        clearSession();
        switchView("lobby");
        $("join-msg").textContent = e.message;
      } else if (!state.data) {
        $("room-name-display").textContent = "连接中断，正在重试…";
      }
    } finally {
      clearTimeout(timeout);
      if (pendingRead === request) pendingRead = null;
    }
  }
  window.addEventListener("online", () => fetchState(true));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) fetchState(true); });

  function updateTimerUI() {
    const room = state.data?.room;
    const el = $("phase-timer");
    if (!room || !room.phase_started_at || !room.phase_duration) {
      el.classList.add("hidden");
      return;
    }
    const endMs = Date.parse(room.phase_started_at) + room.phase_duration * 1000;
    const rem = Math.max(0, Math.ceil((endMs - Date.now()) / 1000));
    el.textContent = `${rem} s`;
    el.classList.remove("hidden");
    if (rem === 0 && !updateTimerUI._syncing) {
      updateTimerUI._syncing = true;
      fetchState().finally(() => { updateTimerUI._syncing = false; });
    }
  }

  $("view-room").addEventListener("error", e => {
    const image = e.target;
    if (!(image instanceof HTMLImageElement)) return;
    if (image.closest(".anime-card")) {
      const tile = document.createElement("div");
      tile.className = "anime-card-placeholder";
      tile.textContent = Array.from(image.alt)[0] || "？";
      tile.setAttribute("aria-hidden", "true");
      image.replaceWith(tile);
    } else if (image.matches(".clue-avatar, #selected-char-img")) {
      image.style.display = "none";
    }
  }, true);

  let searchVersion = 0;
  async function loadAnimeLibrary(keyword = "") {
    const version = ++searchVersion;
    const grid = $("anime-grid");
    grid.innerHTML = `<div class="hint" style="grid-column:1/-1;text-align:center;padding:12px;">加载线索库中…</div>`;
    try {
      const {theme_pack: pack, theme} = state.data.room;
      const words = pack && pack !== "anime";
      grid.classList.toggle("word-bank", !!words);
      $("material-bank").textContent = words ? "本题词卡" : "二次元角色库";
      $("anime-search-input").placeholder = words ? "搜索本题词卡" : "搜索角色或作品";
      const term = keyword.trim().toLowerCase();
      const q = words ? "/api/ito/materials?" + new URLSearchParams({pack, topic:theme.id})
        : term ? "/api/anime/library?count=24&keyword=" + encodeURIComponent(term) : "/api/anime/library?count=18";
      const res = await api(q);
      if (version !== searchVersion) return;
      const items = (res.items || []).filter(ch => Number.isInteger(ch.id) && (words
        ? ch.id < 0 && formatCharLabel(ch).toLowerCase().includes(term)
        : ch.id > 0 && ch.id < 9000000));
      if (words) {
        for (let i = items.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [items[i], items[j]] = [items[j], items[i]];
        }
        if (!term) items.splice(18);
      }
      if (!items.length) {
        grid.textContent = "没找到？可以在上方直接填写角色名。";
        return;
      }
      grid.innerHTML = "";
      for (const ch of items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "anime-card" + (state.selectedChar?.id === ch.id ? " selected" : "");
        const displayName = ch.name_cn || ch.name_jp || ch.name;
        const avatarHtml = ch.image
          ? `<img src="${esc(ch.image)}" alt="${esc(displayName)}" loading="lazy" />`
          : `<div class="anime-card-placeholder">${esc(displayName.slice(0, 1))}</div>`;
        btn.innerHTML = `
          ${words ? "" : avatarHtml}
          <div class="anime-card-meta">
            <div class="anime-card-name" title="${esc(formatCharLabel(ch))}">${esc(displayName)}</div>
            <div class="anime-card-src" title="${esc(ch.anime || "")}">${esc(ch.anime || "")}</div>
          </div>
        `;
        btn.addEventListener("click", () => { selectAnimeChar(ch); btn.classList.add("selected"); });
        grid.appendChild(btn);
      }
    } catch {
      if (version === searchVersion) grid.textContent = "加载失败，请重试或换一批。";
    }
  }

  function selectAnimeChar(ch) {
    if (state.submitting) return;
    if (ch.id != null) $("manual-role").value = "";
    state.selectedChar = ch;
    state.submitError = "";
    updateSubmitButton();
    const imgEl = $("selected-char-img");
    if (ch.image) {
      imgEl.src = ch.image;
      imgEl.style.display = "block";
    } else {
      imgEl.removeAttribute("src");
      imgEl.style.display = "none";
    }
    $("selected-char-name").textContent = formatCharLabel(ch);
    $("selected-char-anime").textContent = ch.anime || "";
    $("selected-char-preview").classList.remove("hidden");
    $("anime-grid").querySelectorAll(".anime-card").forEach(el => el.classList.remove("selected"));
  }

  function clearSelectedChar() {
    $("manual-role").value = "";
    state.selectedChar = null;
    state.submitError = "";
    updateSubmitButton();
    $("selected-char-preview").classList.add("hidden");
    $("anime-grid").querySelectorAll(".anime-card").forEach(el => el.classList.remove("selected"));
  }

  function isHost() {
    return state.data?.room?.host_name === state.name;
  }

  function getMyCard() {
    return (state.data?.cards || []).find(c => c.player_name === state.name) || null;
  }

  function phaseLabel(phase) {
    return {
      waiting: "等待开局",
      submitting: "提交线索",
      ordering: "讨论排序",
      pairing: "牵红线中",
      reveal: "翻牌揭晓",
      finished: "本局结束"
    }[phase] || phase;
  }

  function renderRoom() {
    const data = state.data;
    if (!data) return;
    const { room, players } = data;
    const phaseChanged = $("view-room").dataset.phase !== room.phase || $("view-room").classList.contains("hidden");
    $("view-room").dataset.phase = room.phase;
    switchView("room");
    if (phaseChanged) window.scrollTo(0, 0);

    // Top bar
    $("room-name-display").textContent = room.name || "房间";
    $("room-code-display").textContent = room.code;
    $("room-mode-tag").textContent = room.mode === "solo" ? "个人排序" : room.mode === "pair" ? "红线配对" : "蛛丝排序";
    $("room-phase-tag").textContent = phaseLabel(room.phase);
    $("room-round-display").textContent = `第 ${room.round_num} / ${room.max_rounds} 局`;
    $("me-name-display").textContent = state.name + (isHost() ? " 👑" : "");

    const livesEl = $("room-lives-display");
    if (room.mode === "coop" && room.scoring === "classic") {
      livesEl.textContent = "生命：" + "❤️".repeat(Math.max(0, room.lives)) + "🖤".repeat(Math.max(0, 3 - room.lives));
      livesEl.classList.remove("hidden");
    } else {
      livesEl.classList.add("hidden");
    }

    // Show/hide panels
    ["waiting", "submitting", "ordering", "pairing", "reveal", "finished"].forEach(p => {
      $(`panel-${p}`).classList.toggle("hidden", room.phase !== p);
    });

    // Theme banner
    const showTheme = room.theme && ["submitting", "ordering", "pairing", "reveal"].includes(room.phase);
    $("theme-banner").classList.toggle("hidden", !showTheme);
    if (showTheme) {
      $("theme-category").textContent = room.theme.category || "二次元主题";
      $("theme-text").textContent = room.theme.text;
      const scale = $("theme-banner").querySelector(".theme-scale");
      scale.style.flexDirection = room.mode === "pair" ? "row" : "row-reverse";
      $("theme-low-hint").textContent = room.theme.lowHint || "最低";
      $("theme-high-hint").textContent = room.theme.highHint || "最高";
      updateTimerUI();
    }

    if (phaseChanged) {
      $("next-rules").open = false;
      delete $("host-setup-card").dataset.loadedRoom;
      state.lastRevealKey = "";
    }
    if (room.phase === "waiting") renderWaiting(room, players);
    if (room.phase !== "ordering") state.dragCardId = null;
    if (room.phase === "submitting") renderSubmitting(room, data.cards);
    if (room.phase === "ordering") renderOrdering(room, data.cards);
    if (room.phase === "pairing") renderPairing(room, data.cards, data.pairs);
    if (room.phase === "reveal") renderReveal(room, players);
    if (room.phase === "finished") renderFinished(room, players);

    renderRoundtable(room, players, data.cards || [], data.pairs || []);
  }

  function computePlayerMoodAndBubble(p, room, cards, pairs) {
    const card = cards.find(c => c.player_name === p.name);
    if (room.phase === "waiting") {
      return { mood: p.is_host ? "ready" : "idle", bubble: p.is_host ? "房主准备中" : "已入座" };
    }
    if (room.phase === "submitting") {
      return card?.submitted
        ? { mood: "ready", bubble: "已交卷 ✓" }
        : { mood: "thinking", bubble: "思考中…" };
    }
    if (room.phase === "ordering") {
      if (room.mode === "solo") return { mood: "thinking", bubble: "独立排序中" };
      if (room.use_guess_bonus && card?.has_guessed) {
        return { mood: "ready", bubble: "已押注!" };
      }
      return { mood: "nervous", bubble: "讨论排序中" };
    }
    if (room.phase === "pairing") {
      const locked = pairs.some(pr => pr.status === "accepted" && (pr.from_player === p.name || pr.to_player === p.name));
      return locked
        ? { mood: "excited", bubble: "已牵红线!" }
        : { mood: "nervous", bubble: "寻觅搭档…" };
    }
    if (room.phase === "reveal" || room.phase === "finished") {
      const summary = room.last_summary;
      if (summary?.mode === "coop") {
        if (summary.is_perfect) return { mood: "excited", bubble: "完美降序!" };
        const outlier = summary.awards?.biggest_outlier;
        if (outlier && outlier.player_name === p.name) return { mood: "shocked", bubble: `偏差${outlier.deviation}位!` };
        const gr = (summary.guess_results || []).find(g => g.player_name === p.name);
        if (gr?.hit) return { mood: "excited", bubble: "竞猜命中!" };
        const item = (summary.ordered_results || []).find(x => x.player_name === p.name);
        if (item && !item.is_step_ok) return { mood: "shocked", bubble: "翻车啦!" };
        return { mood: "ready", bubble: `${p.score} 分` };
      }
      if (summary?.mode === "pair") {
        const hit100 = (summary.perfect_pairs || []).some(pr => pr.player_a === p.name || pr.player_b === p.name);
        if (hit100) return { mood: "excited", bubble: "天选100!" };
        const bust = (summary.pairs || []).some(pr => pr.is_bust && (pr.player_a === p.name || pr.player_b === p.name));
        if (bust) return { mood: "shocked", bubble: "爆牌啦!" };
        const alone = (summary.unpaired || []).some(u => u.player_name === p.name);
        if (alone) return { mood: "sad", bubble: "落单了…" };
        return { mood: "ready", bubble: `${p.score} 分` };
      }
    }
    return { mood: "idle", bubble: "在线" };
  }

  let sceneLoad;
  function renderRoundtable(room, players, cards, pairs) {
    if (state.use3D && !sceneLoad && !window.ItoScene3D) {
      sceneLoad = import("./ito-scene3d.js?v=photo1").then(() => {
        const latest = state.data;
        if (state.use3D && latest) renderRoundtable(latest.room, latest.players, latest.cards || [], latest.pairs || []);
      }).catch(() => {
        sceneLoad = null;
        state.use3D = false;
        $("btn-toggle-3d").textContent = "切换 3D";
      });
    }
    const host3d = $("roundtable-3d-host");
    const stage2d = $("roundtable-2d-stage");
    const modeBadge = $("stage-mode-badge");
    const hintText = $("stage-hint-text");
    const toggleBtn = $("btn-toggle-3d");

    const isPodiumPhase = room.phase === "reveal" || room.phase === "finished";
    const api3d = window.ItoScene3D;
    const can3D = state.use3D && api3d && api3d.isSupported();

    if (toggleBtn) {
      if (api3d && !api3d.isSupported()) {
        toggleBtn.textContent = "不支持 3D";
        toggleBtn.disabled = true;
      } else {
        toggleBtn.disabled = false;
        toggleBtn.textContent = state.use3D ? "切换 2D" : "切换 3D";
      }
    }

    if (can3D && host3d) host3d.classList.remove("hidden");
    if (can3D && host3d && api3d.mount(host3d)) {
      host3d.classList.remove("hidden");
      if (stage2d) stage2d.classList.add("hidden");
      if (modeBadge) modeBadge.textContent = isPodiumPhase ? "3D PODIUM · 颁奖台" : "3D TAVERN · 酒馆长桌";
      if (hintText) hintText.textContent = `拖拽旋转视角 · 滚轮缩放 · ${room.phase === "submitting" ? `已提交 ${room.submitted_count}/${room.total_players}` : `${players.length} 人在线`}`;

      if (isPodiumPhase) {
        const sorted = rankPlayers(players);
        const summary = room.last_summary;
        const celebrate = !!(summary?.is_perfect || (summary?.perfect_pairs || []).length > 0);
        const tied = sorted.some(p => p.rank <= 3 && p.tied);
        if (tied && modeBadge) modeBadge.textContent = "并列排名";
        const podiumPlayers = (tied ? sorted : sorted.slice(0, 3)).map((p) => ({
          name: p.name,
          avatar_id: p.avatar_id || "cat",
          avatar_color: p.avatar_color || "",
          is_host: !!p.is_host,
          is_me: p.name === state.name,
          mood: p.rank === 1 ? "excited" : (p.rank === 2 ? "ready" : "idle"),
          bubble: `${p.label} · ${p.score}分`
        }));
        api3d.update({ mode: tied ? "table" : "podium", players: podiumPlayers, celebrate });
      } else {
        const tablePlayers = players.map((p) => {
          const { mood, bubble } = computePlayerMoodAndBubble(p, room, cards, pairs);
          return {
            name: p.name,
            avatar_id: p.avatar_id || "cat",
            avatar_color: p.avatar_color || "",
            is_host: !!p.is_host,
            is_me: p.name === state.name,
            mood,
            bubble
          };
        });
        api3d.update({ mode: "table", players: tablePlayers, celebrate: false });
      }
      return;
    }

    // Fallback or user-selected 2D SVG roundtable
    if (api3d) api3d.dispose();
    if (host3d) host3d.classList.add("hidden");
    if (stage2d) stage2d.classList.remove("hidden");
    if (modeBadge) modeBadge.textContent = "2D STAGE";
    if (hintText) hintText.textContent = "经典 2D 围桌视图";

    const badgeEl = $("roundtable-center-badge");
    const textEl = $("roundtable-center-text");
    const subEl = $("roundtable-center-sub");
    const seatsEl = $("roundtable-seats");
    if (!seatsEl) return;

    badgeEl.textContent = `ROUND ${room.round_num}/${room.max_rounds} · ${room.phase.toUpperCase()}`;
    textEl.textContent = room.theme ? room.theme.text : "等待房主开局…";
    if (room.phase === "submitting") {
      subEl.textContent = `已提交 ${room.submitted_count} / ${room.total_players}`;
    } else {
      subEl.textContent = `${players.length} 人围桌在线`;
    }

    const n = players.length;
    seatsEl.innerHTML = "";
    players.forEach((p, idx) => {
      const angle = (idx / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
      const rx = 42; // % ellipse x radius
      const ry = 37; // % ellipse y radius
      const x = 50 + Math.cos(angle) * rx;
      const y = 50 + Math.sin(angle) * ry;
      const { mood, bubble } = computePlayerMoodAndBubble(p, room, cards, pairs);
      const isMe = p.name === state.name;

      const seat = document.createElement("div");
      seat.className = `seat state-${mood}` + (isMe ? " is-me" : "");
      seat.style.left = `${x.toFixed(2)}%`;
      seat.style.top = `${y.toFixed(2)}%`;
      seat.innerHTML = `
        <div class="seat-bubble">${esc(bubble)}</div>
        <div class="seat-avatar-wrap">${renderAvatarSvg(p.avatar_id || "cat", mood, p.avatar_color || "")}</div>
        <div class="seat-name">${p.is_host ? "👑 " : ""}${esc(p.name)}</div>
      `;
      seatsEl.appendChild(seat);
    });
  }

  function rankPlayers(players, deviation = false) {
    const value = p => deviation ? -(p.total_deviation || 0) : p.score;
    const sorted = [...players].sort((a, b) => value(b) - value(a));
    let rank = 0;
    return sorted.map((p, i) => {
      const same = i > 0 && value(sorted[i - 1]) === value(p);
      if (!same) rank = i + 1;
      const tied = same || (i + 1 < sorted.length && value(sorted[i + 1]) === value(p));
      return { ...p, rank, tied, label: (tied ? "并列第" : "第") + rank + "名" };
    });
  }

  function renderPodium(containerEl, players, room) {
    if (!containerEl) return;
    if (players.length === 0) { containerEl.innerHTML = ""; return; }
    const sorted = rankPlayers(players);
    const slots = sorted.filter(p => p.rank <= 3).map(p => ({
      p, rank: p.rank, mood: p.rank === 1 ? "excited" : "ready", crown: p.rank === 1 ? "👑" : ""
    }));
    if (slots.length > 1 && !slots.some(s => s.p.tied)) [slots[0], slots[1]] = [slots[1], slots[0]];

    containerEl.innerHTML = `
      <div class="podium-title">颁奖台</div>
      <div class="podium-stage">
        ${slots.map(s => `
          <div class="podium-slot rank-${s.rank}${s.p.tied ? " tied" : ""}">
            <div class="podium-avatar">
              ${s.crown ? `<span class="podium-crown">${s.crown}</span>` : ""}
              ${renderAvatarSvg(s.p.avatar_id || "cat", s.mood, s.p.avatar_color || "")}
            </div>
            <div class="podium-player-name">${esc(s.p.name)}</div>
            <div class="podium-player-score">${s.p.score} 分${room.use_deviation_rank ? ` · 偏${s.p.total_deviation || 0}` : ""}</div>
            <div class="podium-block">${s.p.tied ? s.p.label : s.rank}</div>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderWaiting(room, players) {
    $("waiting-player-count").textContent = String(players.length);
    const list = $("waiting-player-list");
    list.innerHTML = players.map(p =>
      `<li class="${p.is_host ? "is-host" : ""}">${renderAvatarSvg(p.avatar_id, "idle", p.avatar_color)}${p.is_host ? "👑 " : ""}${esc(p.name)}</li>`
    ).join("");

    const meObj = players.find(p => p.name === state.name);
    if (meObj?.avatar_id) state.avatarId = meObj.avatar_id;
    if (meObj && typeof meObj.avatar_color === "string") state.avatarColor = meObj.avatar_color;

    async function pushAvatarUpdate(avatarId, avatarColor, label) {
      const roomCode = state.code;
      try {
        const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/avatar`, {
          method: "POST",
          body: JSON.stringify({ name: state.name, avatarId, avatarColor })
        });
        if (state.code !== roomCode) return;
        state.data = data;
        renderRoom();
        if (label) toast(label);
      } catch (e) {
        toast(e.message);
      }
    }

    renderAvatarPicker("room-avatar-picker", state.avatarId, state.avatarColor, (av) => {
      pushAvatarUpdate(av.id, state.avatarColor, `已切换形象：${av.name}`);
    });
    renderColorSwatches("room-color-swatches", state.avatarColor, (hex) => {
      pushAvatarUpdate(state.avatarId, hex, hex ? "已切换配色！" : "已恢复原色");
    });

    renderSetup(room);
  }

  const setupHome = $("host-setup-card").parentElement;
  function renderSetup(room) {
    const host = isHost();
    const finished = room.phase === "finished";
    const setup = $("host-setup-card");
    const parent = finished ? $("next-rules") : setupHome;
    if (setup.parentElement !== parent) parent.appendChild(setup);
    $("host-controls-body").classList.toggle("hidden", !host);
    $("non-host-wait-tip").classList.toggle("hidden", host);
    const key = room.code + ":" + room.phase;
    if (host && setup.dataset.loadedRoom !== key) {
      // Polling should not reset the host’s draft while editing the form.
      setup.dataset.loadedRoom = key;
      setup.querySelector("h3").textContent = finished ? "下一场设置" : "本局设置";
      $("btn-start-game").textContent = finished ? "按新规则开局" : "开始游戏（至少 2 人）";
      $("lobby-rounds").value = room.max_rounds;
      $("custom-theme-input").value = "";
      if (document.activeElement !== $("lobby-mode")) $("lobby-mode").value = room.mode;
      if (document.activeElement !== $("lobby-scoring")) $("lobby-scoring").value = room.scoring;
      if (document.activeElement !== $("lobby-theme-pack")) $("lobby-theme-pack").value = room.theme_pack || "anime";
      if (document.activeElement !== $("lobby-submit-duration")) $("lobby-submit-duration").value = room.submit_duration || 90;
      if (document.activeElement !== $("lobby-action-duration")) $("lobby-action-duration").value = room.action_duration || 120;
      if (document.activeElement !== $("lobby-use-deviation")) $("lobby-use-deviation").checked = Boolean(room.use_deviation_rank);
      if (document.activeElement !== $("lobby-use-guess")) $("lobby-use-guess").checked = room.mode === "pair" || Boolean(room.use_guess_bonus);
      syncOptions("lobby");
    }
  }

  function renderSubmitting(room, cards) {
    const myCard = getMyCard();
    const numEl = $("my-secret-number");
    if (state.secretMasked) {
      numEl.textContent = "••";
      numEl.classList.add("masked");
      $("btn-toggle-secret").textContent = "显示秘密数字";
    } else {
      numEl.textContent = myCard ? String(myCard.card_number) : "--";
      numEl.classList.remove("masked");
      $("btn-toggle-secret").textContent = "隐藏数字";
    }

    $("vote-skip").disabled = !!state.voting || room.skip_voted;
    $("vote-skip").textContent = room.skip_voted ? "已投换题票" : "投票换题";
    $("skip-progress").textContent = `已投 ${room.skip_count} 票，满 ${room.skip_required} 票换题 · 清空线索、重发数字、重新计时`;
    $("submit-progress-text").textContent = `${room.submitted_count} / ${room.total_players}`;
    $("submit-status-list").innerHTML = cards.map(c =>
      `<li class="${c.submitted ? "done" : ""}">${c.submitted ? "✓ " : "… "}${esc(c.player_name)}</li>`
    ).join("");

    $("btn-host-skip-submit").classList.toggle("hidden", !isHost());
    const key = JSON.stringify([state.code, room.round_num, myCard?.id]);
    if (key !== state.cardKey) {
      state.cardKey = key;
      state.submitting = false;
      clearSelectedChar();
      $("anime-search-input").value = "";
      loadAnimeLibrary();
    }
    if (myCard?.submitted && !state.selectedChar) {
      selectAnimeChar({ id: myCard.anime_char_id, name: myCard.anime_char_name,
        image: myCard.anime_char_image, anime: myCard.anime_title });
    }
    updateSubmitButton();
  }

  function updateSubmitButton() {
    const card = state.data?.cards?.find(c => c.player_name === state.name);
    $("manual-role").disabled = !!state.submitting;
    const saved = card?.submitted && card.anime_char_id === state.selectedChar?.id &&
      (card.anime_char_id != null || card.anime_char_name === state.selectedChar?.name);
    const button = $("btn-submit-clue");
    button.disabled = !card || !state.selectedChar || saved || state.submitting;
    button.textContent = state.submitting ? "提交中…" : saved ? "已提交" : card?.submitted ? "更换线索" : "提交线索";
    $("btn-clear-char").disabled = state.submitting || !!saved;
    $("anime-grid").inert = !!state.submitting;
    const msg = $("submit-msg");
    msg.classList.toggle("ok", !!saved);
    msg.textContent = state.submitting ? "正在确认…" : saved ? "已提交，等待其他玩家" :
      state.submitError || (card?.submitted ? "当前已提交：" + card.anime_char_name : "本轮尚未提交");
  }

  function orderedCards(room, cards) {
    const byId = new Map(cards.map(c => [c.id, c]));
    const out = [];
    for (const id of room.order_ids || []) {
      if (byId.has(id)) {
        out.push(byId.get(id));
        byId.delete(id);
      }
    }
    for (const left of byId.values()) out.push(left);
    return out;
  }

  function renderOrdering(room, cards) {
    const myCard = getMyCard();
    $("ordering-my-num").textContent = myCard ? String(myCard.card_number) : "--";
    const solo = room.mode === "solo";
    const lock = $("btn-lock-reveal");
    lock.classList.toggle("hidden", !solo && !isHost());
    lock.disabled = state.orderPending || state.guessPending || room.order_locked;
    lock.textContent = solo ? (room.order_locked ? "已锁定" : "锁定我的排序") : "锁定顺序并翻牌";
    const note = solo ? "独立排列，其他人看不到你的顺序。每张位置正确得 1 分。锁定后不能修改，超时按当前顺序结算。" : "拖拽或点击箭头调整，所有人的修改实时同步。";
    $("order-instructions").textContent = note;
    $("panel-ordering").querySelector(".help-tip").dataset.tip = note;
    $("solo-progress").textContent = solo ? `已锁定 ${room.locked_count} / ${cards.length} · 全员锁定或倒计时结束后揭晓` : "";

    const track = $("ordering-track");
    if (state.dragCardId || state.orderPending) return;
    if (track.dataset.round !== String(myCard?.id)) {
      track.dataset.round = String(myCard?.id);
      $("order-status").textContent = "";
    }
    track.inert = !!room.order_locked;
    if (room.order_locked) $("order-status").textContent = "你的顺序已锁定，等待揭晓";
    const list = orderedCards(room, cards);
    track.innerHTML = "";

    list.forEach((c, idx) => {
      const cardEl = document.createElement("div");
      const mine = c.player_name === state.name;
      cardEl.className = "clue-card draggable" + (mine ? " mine" : "");
      cardEl.draggable = true;
      cardEl.dataset.cardId = String(c.id);

      const numBadge = mine && c.card_number !== null ? `<span class="clue-num-badge">${c.card_number}</span>` : `<span class="clue-num-badge" style="background:#94a3b8">?</span>`;
      cardEl.innerHTML = `
        <div class="clue-rank"><span>第 ${idx + 1} 位</span>${numBadge}</div>
        ${c.anime_char_image ? `<img class="clue-avatar" src="${esc(c.anime_char_image)}" alt="${esc(c.anime_char_name)}" loading="lazy" />` : ""}
        ${c.anime_char_name ? `<div class="clue-char-name">${esc(c.anime_char_name)}</div>` : ""}
        <div class="clue-text">${esc(c.clue_text || (c.anime_char_name ? "" : "（未提交线索）"))}</div>
        <div class="clue-player">${esc(c.player_name)}${mine ? "（我）" : ""}</div>
        <div class="move-controls">
          <button type="button" data-dir="-1" ${idx === 0 ? "disabled" : ""}>←</button>
          <button type="button" data-dir="1" ${idx === list.length - 1 ? "disabled" : ""}>→</button>
        </div>
      `;

      // Move buttons (mobile friendly)
      cardEl.querySelectorAll(".move-controls button").forEach(btn => {
        btn.addEventListener("click", () => {
          const dir = Number(btn.dataset.dir);
          const next = list.map(item => item.id);
          const swapIdx = idx + dir;
          if (swapIdx < 0 || swapIdx >= next.length) return;
          [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
          pushOrder(next, room.order_ids);
        });
      });

      // Drag and drop (desktop)
      cardEl.addEventListener("dragstart", () => {
        state.dragCardId = c.id;
        cardEl.classList.add("dragging");
      });
      cardEl.addEventListener("dragend", () => {
        state.dragCardId = null;
        cardEl.classList.remove("dragging");
        track.querySelectorAll(".drag-over").forEach(el => el.classList.remove("drag-over"));
      });
      cardEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        cardEl.classList.add("drag-over");
      });
      cardEl.addEventListener("dragleave", () => cardEl.classList.remove("drag-over"));
      cardEl.addEventListener("drop", (e) => {
        e.preventDefault();
        cardEl.classList.remove("drag-over");
        if (state.dragCardId === null || state.dragCardId === c.id) return;
        const ids = list.map(item => item.id);
        const fromIdx = ids.indexOf(state.dragCardId);
        const toIdx = ids.indexOf(c.id);
        if (fromIdx < 0 || toIdx < 0) return;
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, state.dragCardId);
        pushOrder(ids, room.order_ids);
      });

      track.appendChild(cardEl);
    });

    // Optional pre-reveal guess bar
    const guessPanel = $("guess-panel");
    if (room.use_guess_bonus) {
      guessPanel.classList.remove("hidden");
      const guessedCount = cards.filter(c => c.has_guessed).length;
      $("guess-progress").textContent = `已竞猜：${guessedCount} / ${cards.length}`;
      const myGuess = myCard?.guess_target || "";
      const btnWrap = $("guess-buttons");
      btnWrap.innerHTML = "";

      const perfectBtn = document.createElement("button");
      perfectBtn.type = "button";
      perfectBtn.className = "guess-btn" + (myGuess === "perfect" ? " active" : "");
      btnWrap.inert = !!room.order_locked || !!state.guessPending;
      perfectBtn.textContent = solo ? "✨ 押：我的顺序全对" : "✨ 押：全员完美降序";
      perfectBtn.addEventListener("click", () => submitGuess("perfect"));
      btnWrap.appendChild(perfectBtn);

      list.forEach((c, idx) => {
        if (idx === 0) return; // position 1 has no left neighbor to compare
        const b = document.createElement("button");
        b.type = "button";
        const val = solo ? `pos:${idx + 1}` : String(c.id);
        b.className = "guess-btn" + (myGuess === val ? " active" : "");
        b.textContent = `💥 押：第 ${idx + 1} 位翻车（${c.player_name}）`;
        b.addEventListener("click", () => submitGuess(val));
        btnWrap.appendChild(b);
      });
    } else {
      guessPanel.classList.add("hidden");
    }
  }

  async function submitGuess(target) {
    const { code, name } = state;
    if (state.guessPending || state.orderPending || state.data.room.order_locked) return;
    state.guessPending = true;
    $("guess-buttons").inert = true;
    $("btn-lock-reveal").disabled = true;
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(code)}/guess`, {
        method: "POST", signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ name, target })
      });
      if (state.code !== code || state.name !== name || state.data?.room.phase !== "ordering") return;
      state.data = data;
      toast("竞猜已保存");
    } catch (e) {
      toast(e.message);
    } finally {
      state.guessPending = false;
      if (state.data) renderRoom();
    }
  }

  async function pushOrder(orderIds, expectedOrder, lock = false) {
    if (state.orderPending || state.guessPending) return;
    const track = $("ordering-track");
    const status = $("order-status");
    const cardId = getMyCard()?.id;
    const current = () => state.data?.room.phase === "ordering" && getMyCard()?.id === cardId;
    state.orderPending = true;
    state.dragCardId = null;
    status.textContent = lock ? "正在锁定…" : "正在同步换位…";
    track.setAttribute("aria-busy", "true");
    $("btn-lock-reveal").disabled = true;
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/order`, {
        method: "POST", signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ name: state.name, orderIds, expectedOrder, lock })
      });
      if (!current()) return;
      state.data = data;
      status.textContent = lock ? "已锁定" : data.room.mode === "solo" ? "个人排序已保存" : "换位已同步";
    } catch (e) {
      if (current()) {
        status.textContent = (lock ? "锁定未确认：" : "换位未确认：") + e.message;
        await fetchState(true);
      }
    } finally {
      state.orderPending = false;
      track.removeAttribute("aria-busy");
      $("btn-lock-reveal").disabled = false;
      if (state.data) renderRoom();
    }
  }

  function renderPairing(room, cards, pairs) {
    const myCard = getMyCard();
    $("odd-note").textContent = cards.length % 2 ? " 奇数局至少一人落单，落单者本轮不计分。" : "";
    $("pairing-my-num").textContent = myCard ? String(myCard.card_number) : "--";
    $("btn-pair-reveal").classList.toggle("hidden", !isHost());

    const accepted = pairs.filter(p => p.status === "accepted");
    const lockedSet = new Set();
    accepted.forEach(p => { lockedSet.add(p.from_player); lockedSet.add(p.to_player); });

    const lockedBar = $("locked-pairs-bar");
    lockedBar.innerHTML = accepted.map(p =>
      `<span class="pair-pill">💗 ${esc(p.from_player)} × ${esc(p.to_player)}</span>`
    ).join("");

    // A private prediction for the last unpaired player. It never affects points.
    const side = $("side-guess");
    const alone = myCard && accepted.length && lockedSet.size === cards.length - 1 && !lockedSet.has(state.name);
    side.classList.toggle("hidden", !alone);
    if (alone) {
      const pair = accepted[0];
      const key = `ito:prediction:${state.code}:${myCard.id}:${pair.id}`;
      if (side.dataset.key !== key) {
        side.dataset.key = key;
        const question = document.createElement("p");
        question.textContent = `旁观竞猜 · ${pair.from_player} 和 ${pair.to_player} 会爆牌吗？仅自己可见，不计分。`;
        side.replaceChildren(question);
        const confirm = value => {
          side.textContent = `你猜 ${pair.from_player} 和 ${pair.to_player} ${value === "yes" ? "会" : "不会"}爆牌，亮牌后见分晓。`;
        };
        let saved;
        try { saved = sessionStorage.getItem(key); } catch {}
        if (saved) confirm(saved);
        else for (const value of ["yes", "no"]) {
          const button = document.createElement("button");
          button.className = "btn-chip";
          button.textContent = value === "yes" ? "会爆牌" : "不会爆牌";
          button.onclick = () => {
            try { sessionStorage.setItem(key, value); } catch {}
            confirm(value);
          };
          side.append(button);
        }
      }
    }

    // Incoming invites for me
    const incoming = pairs.filter(p => p.status === "pending" && p.to_player === state.name);
    const invEl = $("incoming-invites");
    if (incoming.length > 0 && !lockedSet.has(state.name)) {
      invEl.classList.remove("hidden");
      invEl.innerHTML = incoming.map(p => `
        <div class="invite-row">
          <span><strong>${esc(p.from_player)}</strong> 想和你牵红线！</span>
          <span>
            <button class="btn-primary" style="padding:5px 12px;font-size:0.82rem;" data-pair="${p.id}" data-accept="1">接受锁定</button>
            <button class="btn-ghost" style="padding:5px 10px;font-size:0.82rem;" data-pair="${p.id}" data-accept="0">婉拒</button>
          </span>
        </div>
      `).join("");
      invEl.querySelectorAll("button").forEach(btn => {
        btn.addEventListener("click", () => respondPair(Number(btn.dataset.pair), btn.dataset.accept === "1"));
      });
    } else {
      invEl.classList.add("hidden");
    }

    const myPending = pairs.find(p => p.status === "pending" && p.from_player === state.name);
    const grid = $("pairing-grid");
    grid.innerHTML = "";
    for (const c of cards) {
      const mine = c.player_name === state.name;
      const locked = lockedSet.has(c.player_name);
      const isInvitedByMe = myPending?.to_player === c.player_name;
      const el = document.createElement("div");
      el.className = "clue-card" + (mine ? " mine" : "");
      el.innerHTML = `
        <div class="clue-rank">
          <span>${esc(c.player_name)}${mine ? "（我）" : ""}</span>
          ${mine && c.card_number !== null ? `<span class="clue-num-badge">${c.card_number}</span>` : ""}
        </div>
        ${c.anime_char_image ? `<img class="clue-avatar" src="${esc(c.anime_char_image)}" alt="${esc(c.anime_char_name)}" loading="lazy" />` : ""}
        ${c.anime_char_name ? `<div class="clue-char-name">${esc(c.anime_char_name)}</div>` : ""}
        <div class="clue-text">${esc(c.clue_text || (c.anime_char_name ? "" : "（未提交）"))}</div>
        ${!mine && !locked && !lockedSet.has(state.name)
          ? `<button class="${isInvitedByMe ? "btn-ghost" : "btn-secondary"} btn-block" style="padding:6px 8px;font-size:0.82rem;" type="button">${isInvitedByMe ? "已发送邀请…" : "邀请搭档"}</button>`
          : (locked ? `<span class="pair-pill" style="text-align:center;">已锁定</span>` : "")}
      `;
      const reqBtn = el.querySelector("button");
      if (reqBtn && !isInvitedByMe) {
        reqBtn.addEventListener("click", () => requestPair(c.player_name));
      }
      grid.appendChild(el);
    }
  }

  async function requestPair(target) {
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/pair-request`, {
        method: "POST",
        body: JSON.stringify({ name: state.name, target })
      });
      state.data = data;
      renderRoom();
      toast(`已向 ${target} 发起红线邀请`);
    } catch (e) {
      toast(e.message);
    }
  }

  async function respondPair(pairId, accept) {
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/pair-respond`, {
        method: "POST",
        body: JSON.stringify({ name: state.name, pairId, accept })
      });
      state.data = data;
      renderRoom();
    } catch (e) {
      toast(e.message);
    }
  }

  function startFlipSequence(total, key) {
    state.lastRevealKey = key;
    state.revealProgress = 0;
    clearInterval(state.revealTimer);
    state.revealTimer = setInterval(() => {
      state.revealProgress++;
      if (state.revealProgress >= total) {
        clearInterval(state.revealTimer);
        state.revealTimer = null;
      }
      renderRevealCards();
    }, 680);
  }

  function renderRevealCards() {
    const summary = state.data?.room?.last_summary;
    if (!summary || summary.mode !== "coop") return;
    const track = $("reveal-coop-track");
    const list = summary.ordered_results || [];
    track.innerHTML = "";
    list.forEach((c, idx) => {
      const flipped = idx < state.revealProgress;
      const cls = flipped ? (c.is_step_ok ? "flip-ok" : "flip-bad") : "";
      const el = document.createElement("div");
      el.className = `clue-card ${cls}`;
      el.innerHTML = `
        <div class="clue-rank">
          <span>第 ${idx + 1} 位</span>
          <span class="clue-num-badge">${flipped ? c.card_number : "?"}</span>
        </div>
        ${c.anime_char_image ? `<img class="clue-avatar" src="${esc(c.anime_char_image)}" alt="${esc(c.anime_char_name)}" loading="lazy" />` : ""}
        ${c.anime_char_name ? `<div class="clue-char-name">${esc(c.anime_char_name)}</div>` : ""}
        <div class="clue-text">${esc(c.clue_text || "")}</div>
        <div class="clue-player">${esc(c.player_name)}${flipped ? ` · 真实第 ${c.true_rank} 名` : ""}</div>
      `;
      track.appendChild(el);
    });
  }

  function renderReveal(room, players) {
    const summary = room.last_summary;
    if (!summary) return;
    const nextBtn = $("btn-next-round");
    const isFinal = (room.mode === "coop" && room.scoring === "classic" && room.lives <= 0)
      || room.round_num >= room.max_rounds;
    nextBtn.textContent = isFinal ? "查看总结算" : "进入下一局";
    nextBtn.classList.toggle("hidden", !isHost());

    const awardsEl = $("reveal-awards");
    awardsEl.innerHTML = "";

    const soloPanel = $("solo-results");
    soloPanel.classList.toggle("hidden", summary.mode !== "solo");
    if (summary.mode === "solo") {
      $("reveal-coop-track").classList.add("hidden");
      $("reveal-pair-grid").classList.add("hidden");
      $("btn-replay-flip").classList.add("hidden");
      const byId = new Map(state.data.cards.map(c => [c.id, c]));
      const mine = summary.results.find(r => r.name === state.name);
      $("reveal-title").textContent = `位置命中 ${mine?.points ?? 0} / ${summary.correct.length}`;
      $("reveal-subtitle").textContent = "每张位置正确得 1 分 · ✓ 表示该位置正确";
      const row = (label, ids, check) => `<section><b>${esc(label)}</b><ol>${ids.map((id,i) => {
        const c = byId.get(id);
        const hit = check && summary.correct[i] === id;
        return `<li class="${hit ? 'hit' : ''}"><strong>${hit ? "✓ " : ""}${c.card_number}</strong> ${esc(c.player_name)}<small>${esc(c.anime_char_name || "未提交")}</small></li>`;
      }).join("")}</ol></section>`;
      soloPanel.innerHTML = row("正确顺序", summary.correct, false) + [...summary.results]
        .sort((a,b) => Number(b === mine) - Number(a === mine) || b.points - a.points)
        .map(r => row(`${r.name}${r === mine ? "（我）" : ""} · 排序 +${r.points} 分${r.guess ? ` · 押「${r.guess.label}」+${r.guess.bonus} 分` : ""}${r.locked ? "" : " · 超时"}`, r.ids, true)).join("");
    } else if (summary.mode === "coop") {
      $("reveal-coop-track").classList.remove("hidden");
      $("reveal-pair-grid").classList.add("hidden");
      $("btn-replay-flip").classList.remove("hidden");

      $("reveal-title").textContent = summary.is_perfect
        ? "完美降序"
        : `翻牌揭晓 · 正序 ${summary.correct_steps} 处，逆序 ${summary.mistakes} 处`;
      $("reveal-subtitle").textContent = `本局全员各得 +${summary.score_delta} 分`
        + (room.scoring === "classic" ? ` · 当前生命 ${room.lives} / 3` : "");

      const revealKey = `${room.code}-${room.round_num}`;
      if (state.lastRevealKey !== revealKey) {
        startFlipSequence((summary.ordered_results || []).length, revealKey);
      }
      renderRevealCards();

      if (summary.awards?.biggest_outlier) {
        const o = summary.awards.biggest_outlier;
        awardsEl.innerHTML += `
          <div class="award-badge highlight">
            🤣 <strong>计量单位独立奖：${esc(o.player_name)}</strong><br/>
            数字 <strong>${o.card_number}</strong>（放第 ${o.placed_rank} 位，实际第 ${o.true_rank} 位），线索：「${esc(o.clue_text)}」
          </div>`;
      }
      if (summary.awards?.best_anime_user) {
        const b = summary.awards.best_anime_user;
        awardsEl.innerHTML += `
          <div class="award-badge">
            🎴 <strong>二次元老饕奖：${esc(b.player_name)}</strong><br/>
            选用了角色「${esc(b.anime_char_name)}」，偏差仅 ${b.deviation} 位
          </div>`;
      }
      if (summary.use_guess_bonus && (summary.guess_results || []).length > 0) {
        awardsEl.innerHTML += `
          <div class="award-badge">
            🎲 <strong>翻牌前竞猜结算</strong><br/>
            ${summary.guess_results.map(g => `${esc(g.player_name)} 押「${esc(g.label)}」${g.hit ? "✅ +2" : "❌ +0"}`).join(" · ")}
          </div>`;
      }
    } else {
      $("reveal-coop-track").classList.add("hidden");
      $("reveal-pair-grid").classList.remove("hidden");
      $("btn-replay-flip").classList.add("hidden");

      const perfectCount = (summary.perfect_pairs || []).length;
      $("reveal-title").textContent = perfectCount > 0
        ? `💘 出现 ${perfectCount} 对正好 100 的天选搭档！`
        : "红线揭晓";
      $("reveal-subtitle").textContent = "相加 ≤ 100 且最接近 100 得分最高，超过 100 则爆牌 0 分。";

      const pairGrid = $("reveal-pair-grid");
      pairGrid.innerHTML = (summary.pairs || []).map(p => `
        <div class="pair-result-card ${p.is_perfect_100 ? "perfect" : (p.is_bust ? "bust" : "")}">
          <div class="pair-result-head">
            <span>${p.is_perfect_100 ? "💘 天选" : (p.is_bust ? "💥 爆牌" : `#${p.rank}`)}</span>
            <span class="pair-sum">${p.num_a} + ${p.num_b} = ${p.sum}</span>
          </div>
          <div style="font-size:0.86rem;font-weight:700;">${esc(p.player_a)}：${esc(p.clue_a)}</div>
          <div style="font-size:0.86rem;font-weight:700;margin-top:3px;">${esc(p.player_b)}：${esc(p.clue_b)}</div>
          <div class="hint" style="margin-top:6px;">${p.score_award > 0 ? `每人 +${p.score_award} 分` : "0 分"}</div>
        </div>
      `).join("");

      for (const pair of summary.pairs || []) {
        const key = `ito:prediction:${state.code}:${getMyCard()?.id}:${pair.pair_id}`;
        let prediction;
        try { prediction = sessionStorage.getItem(key); } catch {}
        if (!prediction) continue;
        const correct = (prediction === "yes") === Boolean(pair.is_bust);
        awardsEl.innerHTML += `<div class="award-badge">旁观竞猜：${correct ? "猜对了" : "猜错了"}！${esc(pair.player_a)} 和 ${esc(pair.player_b)} 合计 ${pair.sum}，${pair.is_bust ? "爆牌" : "未爆牌"}。</div>`;
      }
      if ((summary.unpaired || []).length > 0) {
        awardsEl.innerHTML += `
          <div class="award-badge">
            🥲 本局落单：${summary.unpaired.map(u => `${esc(u.player_name)}(${u.card_number})`).join("、")}
          </div>`;
      }
    }

    renderPodium($("reveal-podium-wrap"), players, room);
    renderLeaderboard($("reveal-leaderboard"), players, room.use_guess_bonus);
    const devCard = $("reveal-deviation-card");
    const showDev = room.mode === "coop" && room.use_deviation_rank;
    devCard.classList.toggle("hidden", !showDev);
    if (showDev) renderDeviationBoard($("reveal-deviation-board"), players);
  }

  function renderFinished(room, players) {
    $("finished-summary").textContent = `共完成 ${room.round_num} 局 · ${room.mode === "solo" ? "个人排序" : room.mode === "pair" ? "红线配对" : "蛛丝合作"}模式`;
    renderPodium($("finished-podium-wrap"), players, room);
    renderLeaderboard($("finished-leaderboard"), players, room.use_guess_bonus);
    const devWrap = $("finished-deviation-wrap");
    const showDev = room.mode === "coop" && room.use_deviation_rank;
    devWrap.classList.toggle("hidden", !showDev);
    if (showDev) renderDeviationBoard($("finished-deviation-board"), players);
    $("next-rules").classList.toggle("hidden", !isHost());
    if (isHost()) renderSetup(room);
    $("btn-restart-game").classList.toggle("hidden", !isHost());
    $("finished-wait-tip").classList.toggle("hidden", isHost());
  }

  function renderLeaderboard(el, players, showGuessBreakdown = false) {
    const sorted = rankPlayers(players);
    el.innerHTML = sorted.map(p => {
      const bonusNote = showGuessBreakdown && (p.guess_bonus_score || 0) > 0
        ? ` <span class="hint" style="font-size:0.78rem;">(含竞猜 +${p.guess_bonus_score})</span>`
        : "";
      return `
        <li class="${p.rank === 1 ? "top1" : ""}">
          <span>${p.label} ${esc(p.name)}${p.is_host ? " 👑" : ""}</span>
          <span>${p.score} 分${bonusNote}</span>
        </li>
      `;
    }).join("");
  }

  function renderDeviationBoard(el, players) {
    const sorted = rankPlayers(players, true);
    el.innerHTML = sorted.map(p => `
      <li class="${p.rank === 1 ? "top1" : ""}">
        <span>${p.label} ${esc(p.name)}${p.is_host ? " 👑" : ""}</span>
        <span>累计偏差 ${p.total_deviation || 0}</span>
      </li>
    `).join("");
  }

  // Event bindings
  // Keep the same player name when switching between joining and hosting.
  function selectEntry(mode) {
    const other = mode === "join" ? "create" : "join";
    if (!$("entry-" + mode).hidden) return;
    $(mode + "-name").value = $(other + "-name").value;
    for (const item of ["join", "create"]) {
      $("entry-" + item).hidden = item !== mode;
      $("pick-" + item).setAttribute("aria-pressed", String(item === mode));
    }
  }
  for (const item of ["join", "create"]) {
    $("pick-" + item).onclick = () => selectEntry(item);
    $("entry-" + item).addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing && e.target.type === "text") {
        $("btn-" + item + "-room").click();
      }
    });
  }
  const portrait = $("portrait");
  const nickname = $("portrait-name");
  $("open-portrait").onclick = () => {
    nickname.value = $($("entry-join").hidden ? "create-name" : "join-name").value;
    portrait.showModal();
  };
  $("portrait-close").onclick = () => portrait.close();
  portrait.onclick = e => {
    if (e.target !== portrait) return;
    const r = portrait.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) portrait.close();
  };
  nickname.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) portrait.close(); };
  for (const field of [nickname, $("join-name"), $("create-name")]) {
    field.addEventListener("input", () => {
      for (const id of ["portrait-name", "join-name", "create-name"]) {
        if ($(id) !== field) $(id).value = field.value;
      }
      updatePortraitLabel();
    });
  }

  $("btn-rules-modal").addEventListener("click", () => {
    $("rules-modal").classList.remove("hidden");
    document.querySelector(".ito-app").inert = true;
    $("btn-close-rules").focus();
  });
  function dismissRules() {
    $("rules-modal").dispatchEvent(new Event("close"));
    $("rules-modal").classList.add("hidden");
    document.querySelector(".ito-app").inert = false;
    $("btn-rules-modal").focus();
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !$("rules-modal").classList.contains("hidden")) dismissRules();
  });
  $("btn-close-rules").addEventListener("click", dismissRules);
  $("rules-modal").addEventListener("click", (e) => {
    if (e.target === $("rules-modal")) dismissRules();
  });

  function syncOptions(prefix) {
    const mode = $(prefix + "-mode").value;
    $(prefix + "-coop-options").classList.toggle("hidden", mode === "pair");
    $(prefix + "-use-deviation").closest("label").classList.toggle("hidden", mode !== "coop");
    $(prefix + "-scoring").closest("label").classList.toggle("hidden", mode !== "coop");
  }
  for (const prefix of ["create", "lobby"]) {
    $(prefix + "-mode").addEventListener("change", () => syncOptions(prefix));
    syncOptions(prefix);
  }

  $("btn-create-room").addEventListener("click", async () => {
    $("create-msg").textContent = "";
    const hostName = $("create-name").value.trim();
    if (!hostName) { $("create-msg").textContent = "请输入你的昵称"; return; }
    try {
      const data = await api("/api/ito/rooms", {
        method: "POST",
        body: JSON.stringify({
          hostName,
          roomName: $("create-room-name").value.trim(),
          mode: $("create-mode").value,
          scoring: $("create-scoring").value,
          themePack: $("create-theme-pack").value,
          maxRounds: Number($("create-rounds").value),
          submitDuration: Number($("create-submit-duration").value) || 90,
          actionDuration: Number($("create-action-duration").value) || 120,
          useDeviationRank: $("create-use-deviation").checked,
          useGuessBonus: $("create-use-guess").checked,
          avatarId: state.avatarId,
          avatarColor: state.avatarColor
        })
      });
      saveSession(data.room.code, hostName);
      state.data = data;
      renderRoom();
      syncBadge.ready();
      startPolling();
    } catch (e) {
      $("create-msg").textContent = e.message;
    }
  });

  $("btn-join-room").addEventListener("click", async () => {
    $("join-msg").textContent = "";
    const code = $("join-code").value.trim().toUpperCase();
    const name = $("join-name").value.trim();
    if (code.length < 4) { $("join-msg").textContent = "请输入 6 位房间号"; return; }
    if (!name) { $("join-msg").textContent = "请输入你的昵称"; return; }
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(code)}/join`, {
        method: "POST",
        body: JSON.stringify({ name, avatarId: state.avatarId, avatarColor: state.avatarColor })
      });
      saveSession(data.room.code, name);
      state.data = data;
      renderRoom();
      syncBadge.ready();
      startPolling();
    } catch (e) {
      $("join-msg").textContent = e.message;
    }
  });

  $("btn-copy-code").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(state.code);
      toast(`房间号 ${state.code} 已复制`);
    } catch {
      toast(`房间号：${state.code}`);
    }
  });

  $("btn-leave-room").addEventListener("click", () => {
    window.ItoScene3D?.dispose();
    clearSession();
    refreshLobbyAvatarPicker();
    window.scrollTo(0, 0);
    delete $("host-setup-card").dataset.loadedRoom;
    state.cardKey = null;
    state.submitting = false;
    state.lastRevealKey = "";
    clearSelectedChar();
    switchView("lobby");
  });

  const btnToggle3D = $("btn-toggle-3d");
  if (btnToggle3D) {
    btnToggle3D.addEventListener("click", () => {
      state.use3D = !state.use3D;
      try { localStorage.setItem(USE_3D_KEY, state.use3D ? "1" : "0"); } catch {}
      if (state.data) renderRoundtable(state.data.room, state.data.players, state.data.cards || [], state.data.pairs || []);
    });
  }

  $("btn-start-game").addEventListener("click", async () => {
    if (!isHost() || !["waiting", "finished"].includes(state.data.room.phase)) return;
    if (!$("lobby-rounds").reportValidity()) return;
    try {
      const customText = $("custom-theme-input").value.trim();
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/start`, {
        method: "POST",
        body: JSON.stringify({
          name: state.name,
          mode: $("lobby-mode").value,
          maxRounds: Number($("lobby-rounds").value),
          scoring: $("lobby-scoring").value,
          themePack: $("lobby-theme-pack").value,
          submitDuration: Number($("lobby-submit-duration").value) || 90,
          actionDuration: Number($("lobby-action-duration").value) || 120,
          useDeviationRank: $("lobby-use-deviation").checked,
          useGuessBonus: $("lobby-use-guess").checked,
          customTheme: customText ? { text: customText } : null
        })
      });
      $("custom-theme-input").value = "";
      clearSelectedChar();
      state.lastRevealKey = "";
      state.data = data;
      renderRoom();
    } catch (e) {
      toast(e.message);
    }
  });

  $("btn-toggle-secret").addEventListener("click", () => {
    state.secretMasked = !state.secretMasked;
    renderSubmitting(state.data.room, state.data.cards);
  });

  $("btn-clear-char").addEventListener("click", clearSelectedChar);
  $("btn-anime-search").addEventListener("click", () => loadAnimeLibrary($("anime-search-input").value));
  $("anime-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadAnimeLibrary($("anime-search-input").value);
  });
  $("btn-anime-random").addEventListener("click", () => {
    $("anime-search-input").value = "";
    loadAnimeLibrary("");
  });

  $("manual-role").addEventListener("input", e => {
    const name = e.target.value.trim();
    if (name) selectAnimeChar({ id: null, name, anime: "手写角色" });
    else clearSelectedChar();
  });

  $("vote-skip").addEventListener("click", async () => {
    const card = getMyCard();
    if (!card || state.voting || state.data.room.skip_voted) return;
    const key = state.cardKey;
    state.voting = true;
    $("vote-skip").disabled = true;
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/skip-vote`, {
        method: "POST", signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ name: state.name, cardId: card.id })
      });
      if (key === state.cardKey && state.data?.room.phase === "submitting") state.data = data;
    } catch (e) {
      toast(e.message);
      fetchState(true);
    } finally {
      state.voting = false;
      if (state.data) renderRoom();
    }
  });

  $("btn-submit-clue").addEventListener("click", async () => {
    const card = getMyCard();
    if (!card || state.submitting || !state.selectedChar) return;
    const key = state.cardKey;
    const current = () => key === state.cardKey && state.data?.room.phase === "submitting";
    state.submitting = true;
    state.submitError = "";
    updateSubmitButton();
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/submit`, {
        method: "POST", signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ name: state.name, cardId: card.id, animeCharId: state.selectedChar.id,
          roleName: state.selectedChar.id == null ? state.selectedChar.name : undefined })
      });
      if (current()) state.data = data;
    } catch (e) {
      if (current()) {
        state.submitError = "未确认提交：" + e.message;
        fetchState(true);
      }
    } finally {
      if (key === state.cardKey) {
        state.submitting = false;
        renderRoom();
      }
    }
  });

  async function hostAdvance() {
    if (hostAdvance.busy || !state.data) return;
    hostAdvance.busy = true;
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/advance`, {
        method: "POST",
        body: JSON.stringify({ name: state.name, expectedStart: state.data.room.phase_started_at, expectedPhase: state.data.room.phase, expectedRound: state.data.room.round_num })
      });
      if (state.code !== data.room.code) return;
      state.data = data;
      renderRoom();
    } catch (e) {
      toast(e.message);
    } finally {
      hostAdvance.busy = false;
    }
  }

  $("btn-host-skip-submit").addEventListener("click", hostAdvance);
  $("btn-lock-reveal").addEventListener("click", () => {
    const room = state.data.room;
    if (room.mode !== "solo") return hostAdvance();
    if (!room.order_locked) pushOrder(room.order_ids, room.order_ids, true);
  });
  $("btn-pair-reveal").addEventListener("click", hostAdvance);
  $("btn-next-round").addEventListener("click", hostAdvance);

  $("btn-replay-flip").addEventListener("click", () => {
    const len = state.data?.room?.last_summary?.ordered_results?.length || 0;
    if (len > 0) startFlipSequence(len, `${state.code}-${state.data.room.round_num}`);
  });

  $("btn-restart-game").addEventListener("click", async () => {
    try {
      const data = await api(`/api/ito/rooms/${encodeURIComponent(state.code)}/start`, {
        method: "POST",
        body: JSON.stringify({ name: state.name })
      });
      state.lastRevealKey = "";
      clearSelectedChar();
      state.data = data;
      renderRoom();
    } catch (e) {
      toast(e.message);
    }
  });

  // Init lobby avatar & color picker
  function updatePortraitLabel() {
    const av = window.ITO_AVATARS.find(a => a.id === state.avatarId);
    $("lobby-avatar-label").textContent = nickname.value.trim() || av?.name || "自定义头像";
  }
  function refreshLobbyAvatarPicker() {
    updatePortraitLabel();
    $("portrait-art").innerHTML = renderAvatarSvg(state.avatarId, "idle", state.avatarColor);
    renderAvatarPicker("lobby-avatar-picker", state.avatarId, state.avatarColor, (av) => {
      state.avatarId = av.id;
      refreshLobbyAvatarPicker();
    });
    renderColorSwatches("lobby-color-swatches", state.avatarColor, (hex) => {
      state.avatarColor = hex;
      refreshLobbyAvatarPicker();
    });
  }
  const lobbyColorCustom = $("lobby-color-custom");
  if (lobbyColorCustom) {
    lobbyColorCustom.addEventListener("input", (e) => {
      state.avatarColor = e.target.value;
      refreshLobbyAvatarPicker();
    });
  }
  refreshLobbyAvatarPicker();

  // Restore session on load
  const saved = loadSession();
  if (saved) {
    saveSession(saved.code, saved.name);
    switchView("room");
    $("room-code-display").textContent = saved.code;
    $("room-name-display").textContent = "正在恢复座位…";
    startPolling();
    fetchState();
  } else {
    switchView("lobby");
  }
})();
