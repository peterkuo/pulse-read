'use strict';

(() => {
  const el = id => document.getElementById(id);
  const LANG_KEY = 'pulse-read.language';
  const PREFS_KEY = 'pulse-read.prefs';
  const CH_COLORS = ['#e05a47', '#d98f16', '#1e9c78'];
  const CH_LABELS = ['CH1', 'CH2', 'CH3'];
  const ZOOM_LEVELS = [1, 1.5, 2];
  const REPAIR_ROI_W = 120;
  const REPAIR_ROI_H = 60;
  const REPAIR_FRAMES = 10;
  const PULSE_ROI = 32;
  const PULSE_DURATION_MS = 4000;

  // Global error escape hatch (never leave users staring at a broken screen)
  function showErrorBanner() {
    const banner = el('errorBanner');
    if (banner) banner.hidden = false;
  }
  window.addEventListener('error', showErrorBanner);
  window.addEventListener('unhandledrejection', showErrorBanner);
  el('errorReload').onclick = () => {
    try { localStorage.removeItem(PREFS_KEY); } catch {}
    stopCamera();
    state.capturing = false;
    state.source = 'demo';
    state.mode = 'repair';
    state.polarity = 'bright';
    state.preset = 'freezer';
    state.zoomIdx = 0;
    state.lastResult = null;
    state.liveWaveData = [];
    el('cardEmpty').hidden = false;
    el('cardReady').hidden = true;
    el('errorBanner').hidden = true;
    syncUI();
  };

  // Safe localStorage wrapper with schemaVersion
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { schemaVersion: 1, mode: 'repair', polarity: 'bright', preset: 'freezer', zoomIdx: 0 };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
        return { schemaVersion: 1, mode: 'repair', polarity: 'bright', preset: 'freezer', zoomIdx: 0 };
      }
      return {
        schemaVersion: 1,
        mode: parsed.mode === 'pulse' ? 'pulse' : 'repair',
        polarity: parsed.polarity === 'dark' ? 'dark' : 'bright',
        preset: ['freezer', 'errcode', 'lcd'].includes(parsed.preset) ? parsed.preset : 'freezer',
        zoomIdx: Number.isInteger(parsed.zoomIdx) && parsed.zoomIdx >= 0 && parsed.zoomIdx < ZOOM_LEVELS.length ? parsed.zoomIdx : 0
      };
    } catch {
      return { schemaVersion: 1, mode: 'repair', polarity: 'bright', preset: 'freezer', zoomIdx: 0 };
    }
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        schemaVersion: 1,
        mode: state.mode,
        polarity: state.polarity,
        preset: state.preset,
        zoomIdx: state.zoomIdx
      }));
    } catch {}
  }

  const saved = loadPrefs();
  const state = {
    mode: saved.mode,
    source: 'demo', // 'demo' | 'live'
    stream: null,
    polarity: saved.polarity,
    preset: saved.preset,
    zoomIdx: saved.zoomIdx,
    reticle: { nx: 0.5, ny: 0.5 },
    draggingReticle: false,
    draggingProbeIdx: -1,
    probeDragMoved: false,
    probeDragIsNew: false,
    probeDragStart: null,
    probes: [
      { nx: 0.28, ny: 0.48 },
      { nx: 0.50, ny: 0.48 }
    ],
    capturing: false,
    cancelCapture: false,
    lastResult: null, // { type: 'repair'|'pulse', data, cardBlob, cardUrl, summary, timestamp, source }
    undoResult: null,
    undoTimer: null,
    simStart: performance.now(),
    simRepairFrame: 0,
    liveWaveData: [],
    toastTimer: null
  };

  window.isBusy = () => state.capturing || Boolean(state.lastResult);

  // Offscreen clean frame buffer (never polluted by HUD rings/crosshairs!)
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = 640;
  sourceCanvas.height = 400;
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });

  const roiCanvas = document.createElement('canvas');
  roiCanvas.width = REPAIR_ROI_W;
  roiCanvas.height = REPAIR_ROI_H;
  const roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true });

  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = PULSE_ROI;
  probeCanvas.height = PULSE_ROI;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

  const scopeCanvas = el('scopeCanvas');
  const scopeCtx = scopeCanvas.getContext('2d');
  const waveCanvas = el('liveWaveCanvas');
  const waveCtx = waveCanvas.getContext('2d');
  const video = el('cameraVideo');

  // Language setup
  const language = el('language');
  const dialog = document.querySelector('dialog');
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { choice ||= matchLanguage(localStorage.getItem(LANG_KEY)); } catch {}
  el('version').textContent = RELEASE + ' · Beta';
  const activeVer = el('activeVersion');
  if (activeVer) activeVer.textContent = RELEASE + ' · Beta';

  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) language.add(new Option(text.name, code));

  function t(key) {
    const lang = document.documentElement.lang || 'en';
    return (messages[lang] && messages[lang][key]) || messages.en[key] || key;
  }

  function renderRichParagraph(node, text) {
    node.replaceChildren();
    const parts = String(text).split(/\*\*([^*]+)\*\*/g);
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      if (i % 2 === 1) {
        const b = document.createElement('strong');
        b.textContent = parts[i];
        node.append(b);
      } else {
        node.append(document.createTextNode(parts[i]));
      }
    }
  }

  function translate() {
    const code = choice || detectLanguage(navigator.languages, navigator.language);
    const dict = messages[code] || messages.en;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = dict.appTitle || 'PulseRead';
    language.options[0].textContent = dict.auto;
    language.value = choice || 'auto';
    for (const id of ['language', 'help', 'close']) el(id).setAttribute('aria-label', dict[id]);
    el('noteInput').placeholder = dict.notePlaceholder;
    el('demoPreset').setAttribute('aria-label', dict.presetLabel);
    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (k.endsWith('Body') && k.startsWith('help')) renderRichParagraph(node, dict[k] || '');
      else node.textContent = dict[k] || messages.en[k] || '';
    }
    const more = el('moreApps');
    if (more) more.setAttribute('aria-label', dict.moreApps + ' (opens new tab)');
    syncUI();
    if (state.lastResult) rebuildDiagnosticCard();
  }

  language.onchange = () => {
    choice = matchLanguage(language.value);
    try {
      if (choice) localStorage.setItem(LANG_KEY, choice);
      else localStorage.removeItem(LANG_KEY);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });
  el('help').onclick = () => dialog.showModal();
  document.addEventListener('keydown', e => {
    if (e.key === '?' && !dialog.open && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      dialog.showModal();
    } else if (e.key === 'Escape' && !dialog.open && state.capturing && state.mode === 'pulse') {
      e.preventDefault();
      state.cancelCapture = true;
    }
  });

  function hideToast() {
    const node = el('toast');
    clearTimeout(state.toastTimer);
    try { if (node.matches(':popover-open')) node.hidePopover(); } catch {}
    node.hidden = true;
    node.classList.remove('has-action');
    node.replaceChildren();
  }

  function showToast(msg, ms = 2200, action = null) {
    const node = el('toast');
    clearTimeout(state.toastTimer);
    node.replaceChildren();
    const span = document.createElement('span');
    span.textContent = msg;
    node.append(span);
    if (action && action.label && typeof action.onClick === 'function') {
      node.classList.add('has-action');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.onclick = () => {
        hideToast();
        action.onClick();
      };
      node.append(btn);
    } else {
      node.classList.remove('has-action');
    }
    node.hidden = false;
    try { node.showPopover?.(); } catch {}
    state.toastTimer = setTimeout(hideToast, ms);
  }

  function discardUndoResult() {
    clearTimeout(state.undoTimer);
    if (state.undoResult?.cardUrl) URL.revokeObjectURL(state.undoResult.cardUrl);
    state.undoResult = null;
  }

  // Camera lifecycle
  function stopCamera() {
    if (state.stream) {
      for (const track of state.stream.getTracks()) track.stop();
      state.stream = null;
    }
    video.srcObject = null;
    video.hidden = true;
  }

  async function startCamera() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      showToast(t('cameraDeniedToast'), 2800);
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60, min: 24 }
        },
        audio: false
      });
      stopCamera();
      state.stream = stream;
      video.srcObject = stream;
      await video.play();
      state.source = 'live';
      // Clear Demo default probes when entering live camera so user doesn't sample blank chassis
      state.probes = [];
      state.liveWaveData = [];
      syncUI();
      return true;
    } catch {
      state.source = 'demo';
      syncUI();
      showToast(t('cameraFailToast'), 2800);
      return false;
    }
  }

  el('sourceToggle').onclick = () => {
    if (state.capturing) return;
    if (state.source === 'demo') {
      startCamera();
    } else {
      stopCamera();
      state.source = 'demo';
      // Ensure demo probes align cleanly on simulator LEDs when returning
      if (state.probes.length === 0) {
        state.probes = [{ nx: 0.28, ny: 0.48 }, { nx: 0.50, ny: 0.48 }];
      }
      syncUI();
    }
  };

  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.source === 'live' && !state.capturing) {
      stopCamera();
      state.source = 'demo';
      syncUI();
    }
  });

  // UI sync
  function syncUI() {
    const isRepair = state.mode === 'repair';
    el('modeRepair').classList.toggle('active', isRepair);
    el('modeRepair').setAttribute('aria-selected', String(isRepair));
    el('modePulse').classList.toggle('active', !isRepair);
    el('modePulse').setAttribute('aria-selected', String(!isRepair));

    el('repairControls').hidden = !isRepair;
    el('pulseControls').hidden = isRepair;
    el('demoPreset').hidden = state.source !== 'demo';
    el('demoPreset').value = state.preset;

    el('polarityToggle').textContent = state.polarity === 'dark' ? t('polarityDark') : t('polarityBright');
    el('zoomToggle').textContent = t('boxZoom').replace('{z}', String(ZOOM_LEVELS[state.zoomIdx]));

    const badge = el('sourceBadge');
    badge.className = 'badge ' + (state.source === 'live' ? 'live' : 'demo');
    badge.textContent = state.source === 'live' ? t('liveBadge') : t('demoBadge');
    el('sourceToggle').textContent = state.source === 'live' ? t('switchToDemo') : t('switchToCamera');

    el('stageHint').textContent = isRepair ? t('repairHint') : t('probeHint');

    const btn = el('captureBtn');
    const canCancelPulse = state.capturing && !isRepair;
    btn.disabled = state.capturing && isRepair;
    btn.classList.toggle('is-canceling', canCancelPulse);
    if (canCancelPulse) {
      btn.textContent = t('cancelPulse');
    } else if (state.capturing) {
      btn.textContent = t('capturingRepair');
    } else {
      btn.textContent = isRepair ? t('captureRepair') : t('capturePulse');
    }

    el('liveWaveWrap').hidden = isRepair || (!state.capturing && state.liveWaveData.length === 0);
    renderProbeChips();
  }

  function renderProbeChips() {
    const wrap = el('probeChips');
    wrap.replaceChildren();
    state.probes.forEach((p, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `probe-pill ch${idx + 1}`;
      btn.textContent = `${CH_LABELS[idx]} ×`;
      btn.setAttribute('aria-label', `Remove ${CH_LABELS[idx]}`);
      btn.onclick = () => {
        if (state.capturing) return;
        state.probes.splice(idx, 1);
        renderProbeChips();
      };
      wrap.append(btn);
    });
  }

  // Mode switches
  el('modeRepair').onclick = () => {
    if (state.capturing) return;
    state.mode = 'repair';
    savePrefs();
    syncUI();
  };
  el('modePulse').onclick = () => {
    if (state.capturing) return;
    state.mode = 'pulse';
    if (state.source === 'demo' && state.probes.length === 0) {
      state.probes = [{ nx: 0.28, ny: 0.48 }, { nx: 0.50, ny: 0.48 }];
    }
    savePrefs();
    syncUI();
  };

  el('polarityToggle').onclick = () => {
    state.polarity = state.polarity === 'bright' ? 'dark' : 'bright';
    savePrefs();
    syncUI();
  };
  el('zoomToggle').onclick = () => {
    state.zoomIdx = (state.zoomIdx + 1) % ZOOM_LEVELS.length;
    savePrefs();
    syncUI();
  };
  el('demoPreset').onchange = () => {
    const p = el('demoPreset').value;
    state.preset = p;
    state.polarity = p === 'lcd' ? 'dark' : 'bright';
    savePrefs();
    syncUI();
  };
  el('clearProbes').onclick = () => {
    if (state.capturing) return;
    state.probes = [];
    state.liveWaveData = [];
    syncUI();
  };

  // Reticle geometry inside 640x400 logical canvas
  function getRepairRect() {
    const zoom = ZOOM_LEVELS[state.zoomIdx];
    const rw = Math.round(420 / zoom);
    const rh = Math.round(rw * (REPAIR_ROI_H / REPAIR_ROI_W));
    const cx = PulseDSP.clamp(state.reticle.nx * 640, rw / 2 + 8, 640 - rw / 2 - 8);
    const cy = PulseDSP.clamp(state.reticle.ny * 400, rh / 2 + 8, 400 - rh / 2 - 8);
    return { x: Math.round(cx - rw / 2), y: Math.round(cy - rh / 2), w: rw, h: rh, cx, cy };
  }

  function pointerToNorm(evt) {
    const rect = scopeCanvas.getBoundingClientRect();
    const nx = PulseDSP.clamp((evt.clientX - rect.left) / rect.width, 0.04, 0.96);
    const ny = PulseDSP.clamp((evt.clientY - rect.top) / rect.height, 0.06, 0.94);
    return { nx, ny };
  }

  scopeCanvas.addEventListener('pointerdown', evt => {
    if (state.capturing) return;
    const { nx, ny } = pointerToNorm(evt);
    if (state.mode === 'repair') {
      state.draggingReticle = true;
      state.reticle = { nx, ny };
      scopeCanvas.setPointerCapture?.(evt.pointerId);
    } else {
      // Touch/drag existing probe to fine-tune; short tap without drag removes it
      const hitIdx = state.probes.findIndex(p => Math.hypot((p.nx - nx) * 640, (p.ny - ny) * 400) < 34);
      if (hitIdx >= 0) {
        state.draggingProbeIdx = hitIdx;
        state.probeDragMoved = false;
        state.probeDragIsNew = false;
        state.probeDragStart = { x: evt.clientX, y: evt.clientY };
        scopeCanvas.setPointerCapture?.(evt.pointerId);
      } else if (state.probes.length < 3) {
        state.probes.push({ nx, ny });
        state.draggingProbeIdx = state.probes.length - 1;
        state.probeDragMoved = false;
        state.probeDragIsNew = true;
        state.probeDragStart = { x: evt.clientX, y: evt.clientY };
        scopeCanvas.setPointerCapture?.(evt.pointerId);
        renderProbeChips();
      } else {
        showToast(t('probeLimitToast'), 2400);
      }
    }
  });
  scopeCanvas.addEventListener('pointermove', evt => {
    if (state.draggingReticle && state.mode === 'repair') {
      state.reticle = pointerToNorm(evt);
      return;
    }
    if (state.draggingProbeIdx >= 0 && state.mode === 'pulse') {
      const probe = state.probes[state.draggingProbeIdx];
      if (!probe) return;
      if (!state.probeDragMoved && state.probeDragStart) {
        const dist = Math.hypot(evt.clientX - state.probeDragStart.x, evt.clientY - state.probeDragStart.y);
        if (dist >= 6) state.probeDragMoved = true;
      }
      if (state.probeDragMoved) {
        const { nx, ny } = pointerToNorm(evt);
        probe.nx = nx;
        probe.ny = ny;
      }
    }
  });
  const endDrag = evt => {
    state.draggingReticle = false;
    if (state.draggingProbeIdx >= 0) {
      const idx = state.draggingProbeIdx;
      const shouldRemove = evt?.type === 'pointerup' && !state.probeDragMoved && !state.probeDragIsNew;
      state.draggingProbeIdx = -1;
      state.probeDragMoved = false;
      state.probeDragIsNew = false;
      state.probeDragStart = null;
      if (shouldRemove && state.probes[idx]) {
        state.probes.splice(idx, 1);
        renderProbeChips();
      }
    }
  };
  scopeCanvas.addEventListener('pointerup', endDrag);
  scopeCanvas.addEventListener('pointercancel', endDrag);

  // Render clean source frame (no HUD overlays)
  function drawCleanSource(tMs, frameIdx = 0) {
    if (state.source === 'live' && video.readyState >= 2) {
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 400;
      const targetRatio = 640 / 400;
      const srcRatio = vw / vh;
      let sx = 0, sy = 0, sw = vw, sh = vh;
      if (srcRatio > targetRatio) {
        sw = Math.round(vh * targetRatio);
        sx = Math.round((vw - sw) / 2);
      } else {
        sh = Math.round(vw / targetRatio);
        sy = Math.round((vh - sh) / 2);
      }
      sourceCtx.drawImage(video, sx, sy, sw, sh, 0, 0, 640, 400);
      return;
    }
    if (state.mode === 'repair') {
      PulseSim.renderRepairFrame(sourceCtx, 640, 400, tMs, state.preset, frameIdx);
    } else {
      PulseSim.renderPulseFrame(sourceCtx, 640, 400, tMs);
    }
  }

  function drawOverlay() {
    scopeCtx.drawImage(sourceCanvas, 0, 0);
    if (state.mode === 'repair') {
      const r = getRepairRect();
      // Subtle dim mask outside ROI
      scopeCtx.save();
      scopeCtx.fillStyle = 'rgba(0,0,0,0.28)';
      scopeCtx.beginPath();
      scopeCtx.rect(0, 0, 640, 400);
      scopeCtx.rect(r.x, r.y, r.w, r.h);
      scopeCtx.fill('evenodd');

      scopeCtx.strokeStyle = '#47f0a6';
      scopeCtx.lineWidth = 2;
      scopeCtx.setLineDash([8, 6]);
      scopeCtx.strokeRect(r.x, r.y, r.w, r.h);
      scopeCtx.setLineDash([]);

      // Solid corner brackets
      const arm = 16;
      scopeCtx.strokeStyle = '#ffffff';
      scopeCtx.lineWidth = 3;
      const corners = [
        [r.x, r.y, 1, 1],
        [r.x + r.w, r.y, -1, 1],
        [r.x, r.y + r.h, 1, -1],
        [r.x + r.w, r.y + r.h, -1, -1]
      ];
      for (const [cx, cy, dx, dy] of corners) {
        scopeCtx.beginPath();
        scopeCtx.moveTo(cx + dx * arm, cy);
        scopeCtx.lineTo(cx, cy);
        scopeCtx.lineTo(cx, cy + dy * arm);
        scopeCtx.stroke();
      }
      const tagText = `${t('reticleTag')} ${ZOOM_LEVELS[state.zoomIdx]}×`;
      scopeCtx.font = '700 11px system-ui, ui-monospace, monospace';
      const tagW = Math.max(76, Math.ceil(scopeCtx.measureText(tagText).width) + 14);
      scopeCtx.fillStyle = 'rgba(16,24,21,0.82)';
      scopeCtx.fillRect(r.x, Math.max(4, r.y - 22), tagW, 18);
      scopeCtx.fillStyle = '#47f0a6';
      scopeCtx.textAlign = 'left';
      scopeCtx.fillText(tagText, r.x + 7, Math.max(17, r.y - 9));
      scopeCtx.restore();
    } else {
      // Draw CH1-CH3 dual-ring optical probes — exact 1:1 match with DSP measureDualRingFromPatch (core r<=6, ring 10..15)
      state.probes.forEach((p, idx) => {
        const px = p.nx * 640;
        const py = p.ny * 400;
        const col = CH_COLORS[idx];
        scopeCtx.save();

        // Subtle shaded band showing exact 10..15px ambient subtraction ring
        scopeCtx.strokeStyle = 'rgba(255,255,255,0.14)';
        scopeCtx.lineWidth = 5;
        scopeCtx.beginPath();
        scopeCtx.arc(px, py, 12.5, 0, Math.PI * 2);
        scopeCtx.stroke();

        // Outer ambient ring boundary (r = 15px)
        scopeCtx.strokeStyle = 'rgba(255,255,255,0.72)';
        scopeCtx.lineWidth = 1.4;
        scopeCtx.setLineDash([3, 3]);
        scopeCtx.beginPath();
        scopeCtx.arc(px, py, 15, 0, Math.PI * 2);
        scopeCtx.stroke();
        scopeCtx.setLineDash([]);

        // Inner core LED sampling disk (r = 6px)
        scopeCtx.strokeStyle = col;
        scopeCtx.lineWidth = 2.2;
        scopeCtx.beginPath();
        scopeCtx.arc(px, py, 6, 0, Math.PI * 2);
        scopeCtx.stroke();

        // Tiny center crosshair ticks outside core
        scopeCtx.strokeStyle = col;
        scopeCtx.lineWidth = 1.2;
        scopeCtx.beginPath();
        scopeCtx.moveTo(px - 9, py); scopeCtx.lineTo(px - 6.5, py);
        scopeCtx.moveTo(px + 6.5, py); scopeCtx.lineTo(px + 9, py);
        scopeCtx.moveTo(px, py - 9); scopeCtx.lineTo(px, py - 6.5);
        scopeCtx.moveTo(px, py + 6.5); scopeCtx.lineTo(px, py + 9);
        scopeCtx.stroke();

        // Center tag above outer ring
        const tagY = py > 46 ? py - 35 : py + 20;
        scopeCtx.fillStyle = col;
        scopeCtx.beginPath();
        scopeCtx.roundRect(px - 18, tagY, 36, 16, 5);
        scopeCtx.fill();
        scopeCtx.fillStyle = '#ffffff';
        scopeCtx.font = '700 10px ui-monospace, monospace';
        scopeCtx.textAlign = 'center';
        scopeCtx.fillText(CH_LABELS[idx], px, tagY + 11.5);
        scopeCtx.restore();
      });

      // 2.5x corner loupe while dragging a probe so finger never obscures small LEDs
      if (state.draggingProbeIdx >= 0 && state.probeDragMoved && state.probes[state.draggingProbeIdx]) {
        const p = state.probes[state.draggingProbeIdx];
        const col = CH_COLORS[state.draggingProbeIdx];
        const px = p.nx * 640;
        const py = p.ny * 400;
        const srcSize = 44;
        const loupeSize = 110;
        const scale = loupeSize / srcSize;
        const lx = p.nx < 0.5 ? 640 - loupeSize - 14 : 14;
        const ly = 54;
        const sx = PulseDSP.clamp(px - srcSize / 2, 0, 640 - srcSize);
        const sy = PulseDSP.clamp(py - srcSize / 2, 0, 400 - srcSize);
        const cx = lx + (px - sx) * scale;
        const cy = ly + (py - sy) * scale;

        scopeCtx.save();
        scopeCtx.beginPath();
        scopeCtx.roundRect(lx, ly, loupeSize, loupeSize, 12);
        scopeCtx.clip();
        scopeCtx.imageSmoothingEnabled = false;
        scopeCtx.drawImage(sourceCanvas, sx, sy, srcSize, srcSize, lx, ly, loupeSize, loupeSize);
        scopeCtx.imageSmoothingEnabled = true;

        scopeCtx.strokeStyle = 'rgba(255,255,255,0.75)';
        scopeCtx.lineWidth = 1.5;
        scopeCtx.setLineDash([4, 4]);
        scopeCtx.beginPath();
        scopeCtx.arc(cx, cy, 15 * scale, 0, Math.PI * 2);
        scopeCtx.stroke();
        scopeCtx.setLineDash([]);

        scopeCtx.strokeStyle = col;
        scopeCtx.lineWidth = 2.4;
        scopeCtx.beginPath();
        scopeCtx.arc(cx, cy, 6 * scale, 0, Math.PI * 2);
        scopeCtx.stroke();
        scopeCtx.restore();

        scopeCtx.save();
        scopeCtx.strokeStyle = col;
        scopeCtx.lineWidth = 2.5;
        scopeCtx.beginPath();
        scopeCtx.roundRect(lx, ly, loupeSize, loupeSize, 12);
        scopeCtx.stroke();
        scopeCtx.restore();
      }
    }
  }

  // Live animation loop
  let rafId = 0;
  function tick(now) {
    if (!state.capturing) {
      drawCleanSource(now - state.simStart, Math.floor((now - state.simStart) / 90));
      drawOverlay();
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  // Utility: wait for next real camera frame (rVFC) or animation frame
  function nextOpticalFrame() {
    if (state.source === 'live' && typeof video.requestVideoFrameCallback === 'function') {
      return new Promise(resolve => video.requestVideoFrameCallback(now => resolve(now)));
    }
    return new Promise(resolve => requestAnimationFrame(resolve));
  }

  function extractRepairROI() {
    const r = getRepairRect();
    roiCtx.imageSmoothingEnabled = true;
    roiCtx.drawImage(sourceCanvas, r.x, r.y, r.w, r.h, 0, 0, REPAIR_ROI_W, REPAIR_ROI_H);
    const img = roiCtx.getImageData(0, 0, REPAIR_ROI_W, REPAIR_ROI_H);
    return new Uint8ClampedArray(img.data);
  }

  function extractProbePatch(probe) {
    const px = Math.round(probe.nx * 640);
    const py = Math.round(probe.ny * 400);
    const sx = PulseDSP.clamp(px - PULSE_ROI / 2, 0, 640 - PULSE_ROI);
    const sy = PulseDSP.clamp(py - PULSE_ROI / 2, 0, 400 - PULSE_ROI);
    probeCtx.drawImage(sourceCanvas, sx, sy, PULSE_ROI, PULSE_ROI, 0, 0, PULSE_ROI, PULSE_ROI);
    return probeCtx.getImageData(0, 0, PULSE_ROI, PULSE_ROI).data;
  }

  // Capture Mode A: 0.2s Multi-Frame PWM Repair
  async function runRepairCapture() {
    discardUndoResult();
    state.capturing = true;
    syncUI();
    const prog = el('progressBar');
    const fill = el('progressFill');
    prog.hidden = false;
    fill.style.width = '0%';

    try {
      const frames = [];
      const t0 = performance.now();
      for (let i = 0; i < REPAIR_FRAMES; i++) {
        const now = await nextOpticalFrame();
        const elapsed = now - state.simStart;
        state.simRepairFrame = i;
        drawCleanSource(elapsed, i);
        drawOverlay();
        frames.push({
          data: extractRepairROI(),
          width: REPAIR_ROI_W,
          height: REPAIR_ROI_H,
          t: performance.now() - t0
        });
        fill.style.width = `${Math.round(((i + 1) / REPAIR_FRAMES) * 100)}%`;
        // Ensure ~22ms spread between frames (~220ms total capture) so PWM scan sweeps completely
        if (state.source === 'demo') {
          await new Promise(r => setTimeout(r, 20));
        }
      }

      const fused = PulseDSP.fuseRepairFrames(frames, state.polarity, 6);
      state.lastResult = {
        type: 'repair',
        data: fused,
        source: state.source,
        preset: state.preset,
        timestamp: new Date()
      };
      await rebuildDiagnosticCard(true);
    } finally {
      state.capturing = false;
      prog.hidden = true;
      syncUI();
    }
  }

  function drawLiveWave(channels, elapsedMs) {
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    waveCtx.fillStyle = '#101815';
    waveCtx.fillRect(0, 0, w, h);

    // Subtle grid
    waveCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    waveCtx.lineWidth = 1;
    for (let x = 0; x <= w; x += w / 4) {
      waveCtx.beginPath(); waveCtx.moveTo(x, 0); waveCtx.lineTo(x, h); waveCtx.stroke();
    }
    const bandH = h / Math.max(1, channels.length);
    channels.forEach((ch, idx) => {
      const vals = ch.diff;
      if (vals.length < 2) return;
      let lo = Infinity, hi = -Infinity;
      for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const span = Math.max(25, hi - lo);
      const yTop = idx * bandH + 6;
      const plotH = bandH - 12;
      waveCtx.strokeStyle = CH_COLORS[idx];
      waveCtx.lineWidth = 2;
      waveCtx.beginPath();
      for (let i = 0; i < vals.length; i++) {
        const tx = PulseDSP.clamp((ch.t[i] / PULSE_DURATION_MS) * w, 0, w);
        const ny = (vals[i] - lo) / span;
        const ty = yTop + plotH * (1 - ny);
        if (i === 0) waveCtx.moveTo(tx, ty);
        else waveCtx.lineTo(tx, ty);
      }
      waveCtx.stroke();
    });
    const cursorX = PulseDSP.clamp((elapsedMs / PULSE_DURATION_MS) * w, 0, w);
    waveCtx.strokeStyle = 'rgba(255,255,255,0.45)';
    waveCtx.beginPath(); waveCtx.moveTo(cursorX, 0); waveCtx.lineTo(cursorX, h); waveCtx.stroke();
  }

  // Capture Mode B: 4s Dual-Ring LED Pulse Scope
  async function runPulseCapture() {
    if (state.probes.length === 0) {
      showToast(t('needProbeToast'), 2400);
      return;
    }
    discardUndoResult();
    state.capturing = true;
    state.cancelCapture = false;
    const channels = state.probes.map((p, idx) => ({
      label: CH_LABELS[idx],
      color: CH_COLORS[idx],
      probe: { ...p },
      t: [],
      diff: [],
      ambient: [],
      core: []
    }));
    state.liveWaveData = channels;
    syncUI();

    const prog = el('progressBar');
    const fill = el('progressFill');
    const cd = el('countdownChip');
    prog.hidden = false;
    cd.hidden = false;
    fill.style.width = '0%';

    try {
      const t0 = performance.now();
      while (true) {
        if (state.cancelCapture) {
          state.liveWaveData = [];
          showToast(t('captureCanceledToast'), 2200);
          return;
        }
        await nextOpticalFrame();
        if (state.cancelCapture) {
          state.liveWaveData = [];
          showToast(t('captureCanceledToast'), 2200);
          return;
        }
        const now = performance.now();
        const elapsed = now - t0;
        drawCleanSource(now - state.simStart, 0);
        drawOverlay();

        for (const ch of channels) {
          const patch = extractProbePatch(ch.probe);
          const m = PulseDSP.measureDualRingFromPatch(patch, PULSE_ROI);
          ch.t.push(elapsed);
          ch.diff.push(m.diff);
          ch.ambient.push(m.ambient);
          ch.core.push(m.core);
        }

        const pct = PulseDSP.clamp(elapsed / PULSE_DURATION_MS, 0, 1);
        fill.style.width = `${Math.round(pct * 100)}%`;
        cd.textContent = `${Math.max(0, (PULSE_DURATION_MS - elapsed) / 1000).toFixed(1)}s`;
        drawLiveWave(channels, elapsed);

        if (elapsed >= PULSE_DURATION_MS) break;
      }

      const analyzed = channels.map(ch => ({
        label: ch.label,
        color: ch.color,
        t: ch.t,
        diff: ch.diff,
        ambient: ch.ambient,
        core: ch.core,
        metrics: PulseDSP.analyzePulseChannel(ch.diff, ch.t, ch.ambient, ch.core)
      }));

      state.lastResult = {
        type: 'pulse',
        data: analyzed,
        source: state.source,
        timestamp: new Date()
      };
      await rebuildDiagnosticCard(true);
    } finally {
      state.capturing = false;
      state.cancelCapture = false;
      prog.hidden = true;
      cd.hidden = true;
      syncUI();
    }
  }

  el('captureBtn').onclick = () => {
    if (state.capturing) {
      if (state.mode === 'pulse') state.cancelCapture = true;
      return;
    }
    if (state.mode === 'repair') runRepairCapture();
    else runPulseCapture();
  };

  function formatTimestamp(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatPattern(m) {
    if (m.patternKey === 'steadyOn') return t('patternSteadyOn');
    if (m.patternKey === 'steadyOff') return t('patternSteadyOff');
    if (m.patternKey === 'burst') {
      return t('patternBurst').replace('{n}', String(m.burstSize)).replace('{gap}', String(m.burstGapMs));
    }
    if (m.patternKey === 'regular') return t('patternRegular');
    return t('patternInsufficient');
  }

  function buildSummary(res, note) {
    const tag = res.source === 'live' ? 'LIVE' : 'DEMO';
    const header = `[PulseRead · ${tag}] ${formatTimestamp(res.timestamp)}${note ? ' | ' + note : ''}`;
    if (res.type === 'repair') {
      const r = res.data;
      const pol = r.polarity === 'dark' ? 'LCD Min' : 'LED Max';
      return `${header}\n${t('cardTitleRepair')}: ${r.frameCount}f / ${r.durationMs}ms · ${pol} · ±${r.maxAbsShift}px · +${r.coverageGainPct}%`;
    }
    const lines = res.data.map(ch => {
      const m = ch.metrics;
      if (m.state !== 'BLINKING') {
        const st = m.state === 'ON' ? t('stateOn') : t('stateOff');
        return `${ch.label}: ${st} (Duty ${m.dutyPct}%)`;
      }
      return `${ch.label}: ${formatPattern(m)} | ${m.pulseCount} ${t('flashesUnit')} | ${m.freqHz.toFixed(2)} Hz (${m.periodMs}ms) | Duty ${m.dutyPct}%`;
    });
    return `${header}\n${lines.join('\n')}`;
  }

  function putImageScaled(ctx, rawRGBA, rw, rh, dx, dy, dw, dh) {
    const tmp = document.createElement('canvas');
    tmp.width = rw;
    tmp.height = rh;
    const tctx = tmp.getContext('2d');
    const img = new ImageData(new Uint8ClampedArray(rawRGBA), rw, rh);
    tctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, dx, dy, dw, dh);
    ctx.imageSmoothingEnabled = true;
  }

  function renderRepairCardCanvas(res, note) {
    const W = 840;
    const H = 480;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const r = res.data;

    // Clean warm-light diagnostic report sheet
    ctx.fillStyle = '#f8f7f2';
    ctx.fillRect(0, 0, W, H);

    // Header band
    ctx.fillStyle = '#182b24';
    ctx.fillRect(0, 0, W, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`PulseRead · ${t('cardTitleRepair')}`, 28, 34);
    ctx.fillStyle = '#b4d6c7';
    ctx.font = '500 13px ui-monospace, monospace';
    ctx.fillText(`${formatTimestamp(res.timestamp)}${note ? '  |  ' + note : ''}`, 28, 56);

    // Source badge
    const srcText = res.source === 'live' ? 'LIVE' : 'DEMO';
    ctx.fillStyle = res.source === 'live' ? '#246e52' : '#9c6e18';
    ctx.beginPath();
    ctx.roundRect(W - 102, 22, 74, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 13px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(srcText, W - 65, 42);

    // Before / After side-by-side panels
    const panelW = 376;
    const panelH = 184;
    const leftX = 28;
    const rightX = W - 28 - panelW;
    const topY = 128;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#5a665f';
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillText(t('beforeLabel'), leftX, topY - 12);
    ctx.fillStyle = '#1d5d46';
    ctx.fillText(t('afterLabel'), rightX, topY - 12);

    ctx.fillStyle = '#111916';
    ctx.fillRect(leftX - 2, topY - 2, panelW + 4, panelH + 4);
    ctx.fillStyle = '#25634d';
    ctx.fillRect(rightX - 3, topY - 3, panelW + 6, panelH + 6);

    putImageScaled(ctx, r.worstRaw, r.width, r.height, leftX, topY, panelW, panelH);
    putImageScaled(ctx, r.fusedStretched, r.width, r.height, rightX, topY, panelW, panelH);

    // Center arrow pill
    ctx.fillStyle = '#25634d';
    ctx.beginPath();
    ctx.arc(W / 2, topY + panelH / 2, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('→', W / 2, topY + panelH / 2 + 6);

    // Metrics strip
    const metricsY = 338;
    const frameMetric = r.rejectedCount > 0
      ? `${r.usedFrameCount}/${r.frameCount}f · ${r.durationMs}ms`
      : `${r.frameCount}f / ${r.durationMs}ms`;
    const metrics = [
      [t('framesLabel'), frameMetric],
      [t('jitterLabel'), `±${r.maxAbsShift} px`],
      [t('gainLabel'), `+${r.coverageGainPct}%`],
      [t('modeLabel'), r.polarity === 'dark' ? 'LCD Min' : 'LED Max']
    ];
    const boxW = (W - 56 - 30) / 4;
    metrics.forEach(([label, val], i) => {
      const bx = 28 + i * (boxW + 10);
      ctx.fillStyle = '#eceae0';
      ctx.beginPath();
      ctx.roundRect(bx, metricsY, boxW, 74, 12);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#5c6962';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText(label, bx + 14, metricsY + 26);
      ctx.fillStyle = '#19241e';
      ctx.font = '700 20px ui-monospace, monospace';
      ctx.fillText(val, bx + 14, metricsY + 56);
    });

    // Footer
    ctx.fillStyle = '#dcdbd0';
    ctx.fillRect(28, H - 46, W - 56, 1);
    ctx.fillStyle = '#5c6962';
    ctx.font = '500 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(t('localPrivacy'), 28, H - 20);
    ctx.textAlign = 'right';
    ctx.fillText(`PulseRead ${RELEASE} · Beta by TaiOne`, W - 28, H - 20);
    return c;
  }

  function renderPulseCardCanvas(res, note) {
    const channels = res.data;
    const W = 840;
    const rowH = 118;
    const H = 148 + channels.length * rowH + 56;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#f8f7f2';
    ctx.fillRect(0, 0, W, H);

    // Header band
    ctx.fillStyle = '#182b24';
    ctx.fillRect(0, 0, W, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`PulseRead · ${t('cardTitlePulse')}`, 28, 34);
    ctx.fillStyle = '#b4d6c7';
    ctx.font = '500 13px ui-monospace, monospace';
    ctx.fillText(`${formatTimestamp(res.timestamp)}${note ? '  |  ' + note : ''}`, 28, 56);

    const srcText = res.source === 'live' ? 'LIVE' : 'DEMO';
    ctx.fillStyle = res.source === 'live' ? '#246e52' : '#9c6e18';
    ctx.beginPath();
    ctx.roundRect(W - 102, 22, 74, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 13px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(srcText, W - 65, 42);

    // Time axis header
    const plotX = 110;
    const plotW = W - 138;
    const maxDur = Math.max(PULSE_DURATION_MS, ...channels.map(ch => ch.metrics.durationMs || 4000));
    ctx.fillStyle = '#5c6962';
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    for (let s = 0; s <= 4; s++) {
      const gx = plotX + (s / 4) * plotW;
      ctx.fillText(`${((s / 4) * (maxDur / 1000)).toFixed(1)}s`, gx, 102);
    }

    channels.forEach((ch, idx) => {
      const m = ch.metrics;
      const ry = 114 + idx * rowH;

      // Channel card background
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#dcdbd0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(28, ry, W - 56, rowH - 12, 12);
      ctx.fill();
      ctx.stroke();

      // Left channel badge
      ctx.fillStyle = ch.color;
      ctx.beginPath();
      ctx.roundRect(40, ry + 14, 56, 26, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 13px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(ch.label, 68, ry + 32);

      const stateTxt = m.state === 'ON' ? t('stateOn') : m.state === 'OFF' ? t('stateOff') : `${m.freqHz.toFixed(2)} Hz`;
      ctx.fillStyle = '#1f2a24';
      ctx.font = '700 12px ui-monospace, monospace';
      ctx.fillText(stateTxt, 68, ry + 62);
      ctx.fillStyle = '#5c6962';
      ctx.font = '500 11px ui-monospace, monospace';
      ctx.fillText(`${m.dutyPct}%`, 68, ry + 80);

      // Oscilloscope plot box
      const py = ry + 12;
      const ph = 54;
      ctx.fillStyle = '#111916';
      ctx.beginPath();
      ctx.roundRect(plotX, py, plotW, ph, 8);
      ctx.fill();

      // Vertical time gridlines
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      for (let s = 1; s < 8; s++) {
        const gx = plotX + (s / 8) * plotW;
        ctx.beginPath(); ctx.moveTo(gx, py); ctx.lineTo(gx, py + ph); ctx.stroke();
      }

      // Square-wave shaded ON blocks + crisp step trace
      const hiY = py + 11;
      const loY = py + ph - 11;
      if (m.binary.length >= 2) {
        ctx.fillStyle = ch.color + '33';
        for (let i = 0; i < m.binary.length - 1; i++) {
          if (m.binary[i] === 1) {
            const x0 = plotX + (ch.t[i] / maxDur) * plotW;
            const x1 = plotX + (ch.t[i + 1] / maxDur) * plotW;
            ctx.fillRect(x0, hiY, Math.max(1, x1 - x0), loY - hiY);
          }
        }
        // Subtle raw differential analog line
        const span = Math.max(20, m.maxVal - m.minVal);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < ch.diff.length; i++) {
          const x = plotX + (ch.t[i] / maxDur) * plotW;
          const ny = PulseDSP.clamp((ch.diff[i] - m.minVal) / span, 0, 1);
          const y = loY - ny * (loY - hiY);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Crisp digital square wave
        ctx.strokeStyle = ch.color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        for (let i = 0; i < m.binary.length; i++) {
          const x = plotX + (ch.t[i] / maxDur) * plotW;
          const y = m.binary[i] ? hiY : loY;
          if (i === 0) ctx.moveTo(x, y);
          else {
            const prevY = m.binary[i - 1] ? hiY : loY;
            if (prevY !== y) ctx.lineTo(x, prevY);
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      // Per-channel stats line below plot
      ctx.textAlign = 'left';
      ctx.fillStyle = '#1f2a24';
      ctx.font = '700 12px system-ui, sans-serif';
      const detail = m.state === 'BLINKING'
        ? `${formatPattern(m)}  ·  ${m.pulseCount} ${t('flashesUnit')}  ·  ON ${m.onMedianMs}ms / OFF ${m.offMedianMs}ms  ·  ${t('fpsLabel')} ${m.fps}`
        : `${formatPattern(m)}  ·  Duty ${m.dutyPct}%  ·  ${t('ambientLabel')} ${m.ambientRms}  ·  ${t('fpsLabel')} ${m.fps}`;
      ctx.fillText(detail, plotX, ry + 86);
    });

    // Bottom info strip
    const footY = 114 + channels.length * rowH + 10;
    const avgAmb = (channels.reduce((a, ch) => a + ch.metrics.ambientRms, 0) / Math.max(1, channels.length)).toFixed(1);
    const hasNyquist = channels.some(ch => ch.metrics.nyquistWarn);
    ctx.fillStyle = '#5c6962';
    ctx.font = '500 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      hasNyquist ? `⚠ ${t('nyquistNote')}` : `${t('ambientLabel')}: ${avgAmb}  ·  ${t('localPrivacy')}`,
      28, footY + 18
    );
    ctx.textAlign = 'right';
    ctx.fillText(`PulseRead ${RELEASE} · Beta by TaiOne`, W - 28, footY + 18);
    return c;
  }

  async function rebuildDiagnosticCard(autoFocus = false) {
    const res = state.lastResult;
    if (!res) {
      el('cardEmpty').hidden = false;
      el('cardReady').hidden = true;
      return;
    }
    const note = el('noteInput').value.trim();
    const cardCanvas = res.type === 'repair'
      ? renderRepairCardCanvas(res, note)
      : renderPulseCardCanvas(res, note);

    const blob = await new Promise(resolve => cardCanvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    if (res.cardUrl) URL.revokeObjectURL(res.cardUrl);
    res.cardBlob = blob;
    res.cardUrl = URL.createObjectURL(blob);
    res.summary = buildSummary(res, note);

    el('cardImage').src = res.cardUrl;
    el('cardSizeBadge').textContent = `${Math.max(1, Math.round(blob.size / 1024))} KB · PNG`;
    el('summaryText').textContent = res.summary;
    el('cardEmpty').hidden = true;
    el('cardReady').hidden = false;

    if (autoFocus) {
      showToast(t('cardReadyToast'), 2400);
      if (window.innerWidth < 900) {
        el('resultCol').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }

  let noteTimer = 0;
  el('noteInput').addEventListener('input', () => {
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { if (state.lastResult) rebuildDiagnosticCard(); }, 180);
  });

  function cardFileName(res) {
    const d = res.timestamp;
    const p = n => String(n).padStart(2, '0');
    return `pulseread-${res.type}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  el('downloadCardBtn').onclick = () => {
    if (!state.lastResult?.cardBlob) return;
    triggerDownload(state.lastResult.cardBlob, cardFileName(state.lastResult));
    showToast(t('savedToast'));
  };

  el('shareCardBtn').onclick = async () => {
    const res = state.lastResult;
    if (!res?.cardBlob) return;
    const filename = cardFileName(res);
    const file = new File([res.cardBlob], filename, { type: 'image/png' });
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ files: [file], title: t('appTitle'), text: res.summary });
        showToast(t('sharedToast'));
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    triggerDownload(res.cardBlob, filename);
    showToast(t('savedToast'));
  };

  async function copyText(str) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  el('copySummaryBtn').onclick = async () => {
    if (!state.lastResult?.summary) return;
    const ok = await copyText(state.lastResult.summary);
    showToast(ok ? t('copiedToast') : t('copyFailToast'));
  };

  el('shareAppBtn').onclick = async () => {
    const url = location.protocol === 'file:' ? 'https://peterkuo.github.io/pulse-read/' : location.origin + location.pathname;
    if (navigator.share) {
      try {
        await navigator.share({ title: t('appTitle'), text: t('appSubtitle'), url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    showToast(ok ? t('linkCopiedToast') : url);
  };

  el('retakeBtn').onclick = () => {
    if (!state.lastResult) return;
    discardUndoResult();
    state.undoResult = state.lastResult;
    state.lastResult = null;
    state.liveWaveData = [];
    el('cardEmpty').hidden = false;
    el('cardReady').hidden = true;
    syncUI();
    state.undoTimer = setTimeout(discardUndoResult, 4600);
    showToast(t('clearedCardToast'), 4500, {
      label: t('undo'),
      onClick: () => {
        if (!state.undoResult) return;
        clearTimeout(state.undoTimer);
        state.lastResult = state.undoResult;
        state.undoResult = null;
        el('cardImage').src = state.lastResult.cardUrl;
        el('cardSizeBadge').textContent = `${Math.max(1, Math.round(state.lastResult.cardBlob.size / 1024))} KB · PNG`;
        el('summaryText').textContent = state.lastResult.summary;
        el('cardEmpty').hidden = true;
        el('cardReady').hidden = false;
        syncUI();
      }
    });
  };

  // Init
  translate();
  // Auto-open rear camera ONLY on real touch phones over HTTPS (never block desktop/headless smoke tests)
  if (window.isSecureContext && navigator.mediaDevices?.getUserMedia &&
      !navigator.webdriver && window.matchMedia?.('(pointer: coarse)').matches) {
    startCamera();
  }
})();
