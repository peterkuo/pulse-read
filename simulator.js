'use strict';

// Interactive synthetic optical simulator for PulseRead.
// Generates REAL PWM-flickering 7-segment frames with hand-shake jitter AND
// blinking fault LEDs with 60Hz-beating ambient overhead light flicker, so
// desktop / headless browsers run the exact same PulseDSP pixel pipeline.
const PulseSim = (() => {
  // Segment map: a(top), b(tr), c(br), d(bot), e(bl), f(tl), g(mid)
  const SEG_MAP = {
    '0': 'abcdef',
    '1': 'bc',
    '2': 'abged',
    '3': 'abgcd',
    '4': 'fgbc',
    '5': 'afgcd',
    '6': 'afgedc',
    '7': 'abc',
    '8': 'abcdefg',
    '9': 'abcdfg',
    '-': 'g',
    'E': 'afged',
    'C': 'afed',
    ' ': ''
  };

  const REPAIR_PRESETS = {
    freezer: {
      id: 'freezer',
      text: '-18.4',
      polarity: 'bright',
      bg: '#0c1613',
      bezel: '#182622',
      lit: '#47f0a6',
      dim: '#12261e',
      label: '-18.4 °C'
    },
    errcode: {
      id: 'errcode',
      text: 'E-04',
      polarity: 'bright',
      bg: '#140c0c',
      bezel: '#251717',
      lit: '#ff5d4d',
      dim: '#281313',
      label: 'E-04'
    },
    lcd: {
      id: 'lcd',
      text: '10:42',
      polarity: 'dark',
      bg: '#c7d4b8',
      bezel: '#a8b798',
      lit: '#1b2419',
      dim: '#bac7aa',
      label: '10:42'
    }
  };

  // Fixed panel geometry inside 640x400 logical canvas
  const PANEL = { w: 640, h: 400 };
  const PULSE_LEDS = [
    { id: 'ch1', name: 'ALM', color: '#ff4f3f', glow: 'rgba(255,79,63,', nx: 0.28, ny: 0.48 },
    { id: 'ch2', name: 'COM', color: '#f4a62a', glow: 'rgba(244,166,42,', nx: 0.50, ny: 0.48 },
    { id: 'ch3', name: 'PWR', color: '#38d996', glow: 'rgba(56,217,150,', nx: 0.72, ny: 0.48 }
  ];

  function drawSegment(ctx, x, y, w, h, seg, color) {
    const t = Math.max(4, Math.round(w * 0.17));
    const pad = 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    switch (seg) {
      case 'a':
        ctx.roundRect(x + t, y, w - t * 2, t, t * 0.35); break;
      case 'd':
        ctx.roundRect(x + t, y + h - t, w - t * 2, t, t * 0.35); break;
      case 'g':
        ctx.roundRect(x + t, y + (h - t) / 2, w - t * 2, t, t * 0.35); break;
      case 'f':
        ctx.roundRect(x, y + t * 0.6 + pad, t, h / 2 - t * 0.9 - pad, t * 0.35); break;
      case 'b':
        ctx.roundRect(x + w - t, y + t * 0.6 + pad, t, h / 2 - t * 0.9 - pad, t * 0.35); break;
      case 'e':
        ctx.roundRect(x, y + h / 2 + t * 0.3 + pad, t, h / 2 - t * 0.9 - pad, t * 0.35); break;
      case 'c':
        ctx.roundRect(x + w - t, y + h / 2 + t * 0.3 + pad, t, h / 2 - t * 0.9 - pad, t * 0.35); break;
    }
    ctx.fill();
  }

  function renderRepairFrame(ctx, w, h, tMs, presetId = 'freezer', frameIndex = 0) {
    const preset = REPAIR_PRESETS[presetId] || REPAIR_PRESETS.freezer;
    // Outer industrial chassis
    ctx.fillStyle = '#222b27';
    ctx.fillRect(0, 0, w, h);

    // Subtle chassis brushed lines
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let y = 0; y < h; y += 8) ctx.fillRect(0, y, w, 1);

    // Simulated hand-shake drift (±3px x, ±2px y) so 1D ZNCC alignment does real work
    const jx = Math.round(Math.sin(tMs * 0.0043 + frameIndex * 1.1) * 5 + Math.cos(tMs * 0.0091) * 2);
    const jy = Math.round(Math.cos(tMs * 0.0037 + frameIndex * 0.9) * 3 + Math.sin(tMs * 0.0079) * 1.5);

    const panelW = Math.round(w * 0.72);
    const panelH = Math.round(h * 0.44);
    const px = Math.round((w - panelW) / 2) + jx;
    const py = Math.round((h - panelH) / 2) + jy;

    // Metallic bezel
    ctx.fillStyle = preset.bezel;
    ctx.beginPath();
    ctx.roundRect(px - 18, py - 18, panelW + 36, panelH + 36, 18);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Recessed screen glass
    ctx.fillStyle = preset.bg;
    ctx.beginPath();
    ctx.roundRect(px, py, panelW, panelH, 10);
    ctx.fill();

    // Small engraved screw dots on corners
    ctx.fillStyle = 'rgba(180,195,186,0.22)';
    for (const [sx, sy] of [[px - 6, py - 6], [px + panelW + 6, py - 6], [px - 6, py + panelH + 6], [px + panelW + 6, py + panelH + 6]]) {
      ctx.beginPath();
      ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Characters layout
    const chars = preset.text.split('');
    const digitCount = chars.filter(c => c !== '.' && c !== ':').length;
    const slotW = (panelW * 0.84) / digitCount;
    const digitW = slotW * 0.72;
    const digitH = panelH * 0.66;
    const startX = px + panelW * 0.08 + (slotW - digitW) / 2;
    const startY = py + (panelH - digitH) / 2;

    // PWM scan wave: only ~38% of segments illuminate in any single frame.
    // Cycling deterministically by frameIndex covers all 4 scan phases across 8-12 frames.
    const phase = ((frameIndex | 0) % 4 + 4) % 4;

    let dIdx = 0;
    for (let ci = 0; ci < chars.length; ci++) {
      const ch = chars[ci];
      if (ch === '.') {
        const dotLit = ((dIdx + phase) % 3) === 0;
        ctx.fillStyle = dotLit ? preset.lit : preset.dim;
        ctx.beginPath();
        ctx.arc(startX + dIdx * slotW - (slotW - digitW) * 0.45, startY + digitH - 6, 6, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      if (ch === ':') {
        const colonLit = phase % 2 === 0;
        ctx.fillStyle = colonLit ? preset.lit : preset.dim;
        const cx = startX + dIdx * slotW - (slotW - digitW) * 0.45;
        ctx.beginPath();
        ctx.arc(cx, startY + digitH * 0.34, 5.5, 0, Math.PI * 2);
        ctx.arc(cx, startY + digitH * 0.68, 5.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const dx = startX + dIdx * slotW;
      const active = SEG_MAP[ch] || '';
      const allSegs = 'abcdefg';
      for (let si = 0; si < allSegs.length; si++) {
        const s = allSegs[si];
        const isTarget = active.includes(s);
        // Multiplexed PWM scan: each phase lights a subset of segments (guaranteed coverage over 4 phases)
        const pwmOn = ((dIdx + si) % 4) === phase || (((dIdx + si + 1) % 4) === phase && (si % 2 === 0));
        const lit = isTarget && pwmOn;
        if (lit && preset.polarity === 'bright') {
          ctx.shadowColor = preset.lit;
          ctx.shadowBlur = 10;
        } else {
          ctx.shadowBlur = 0;
        }
        drawSegment(ctx, dx, startY, digitW, digitH, s, lit ? preset.lit : preset.dim);
      }
      ctx.shadowBlur = 0;
      dIdx++;
    }

    // Subtle rolling shutter dark/bright band
    const bandY = ((tMs * 0.42) % (panelH + 60)) - 30;
    const grad = ctx.createLinearGradient(0, py + bandY - 22, 0, py + bandY + 22);
    if (preset.polarity === 'bright') {
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, 'rgba(0,0,0,0.42)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.22)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(px, py, panelW, panelH);

    // Subtle engraved model text above bezel
    ctx.fillStyle = 'rgba(232,238,234,0.45)';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(preset.id === 'lcd' ? 'LCD · PWM SIMULATOR' : 'LED · PWM SIMULATOR', w / 2, py - 28);
  }

  function ledStateAt(ledId, tMs) {
    if (ledId === 'ch1') {
      // ALM: 3-flash fault burst repeating every 1920ms (ON 160ms, OFF 160ms x3 + 960ms pause)
      const p = tMs % 1920;
      return (p >= 0 && p < 160) || (p >= 320 && p < 480) || (p >= 640 && p < 800);
    }
    if (ledId === 'ch2') {
      // COM: regular 2.5 Hz pulse (period 400ms, ON 180ms)
      return (tMs % 400) < 180;
    }
    // PWR: constant ON
    return true;
  }

  function renderPulseFrame(ctx, w, h, tMs) {
    // Realistic overhead fluorescent / 60Hz-beat ambient flicker affecting entire bezel
    const ambientWave = Math.sin(tMs * 0.0155) * 18 + Math.cos(tMs * 0.043) * 8;
    const base = Math.round(38 + ambientWave);
    const panelHex = `rgb(${base},${base + 6},${base + 4})`;

    ctx.fillStyle = `rgb(${Math.max(12, base - 10)},${Math.max(16, base - 6)},${Math.max(14, base - 8)})`;
    ctx.fillRect(0, 0, w, h);

    // Control module faceplate
    const fx = w * 0.14;
    const fy = h * 0.24;
    const fw = w * 0.72;
    const fh = h * 0.52;
    ctx.fillStyle = panelHex;
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle panel divider line
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(fx + 22, fy + fh * 0.26, fw - 44, 1);

    // Header silkscreen
    ctx.fillStyle = 'rgba(235,242,238,0.68)';
    ctx.font = '600 13px system-ui, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('CTRL-UNIT B2 · FAULT PANEL', fx + 24, fy + 30);

    // Ambient flicker indicator dot (visual cue that background is oscillating)
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(235,242,238,0.45)';
    ctx.font = '500 11px system-ui, monospace';
    ctx.fillText('AMBIENT FLICKER ON', fx + fw - 24, fy + 30);

    // Draw the 3 fault LEDs
    for (const led of PULSE_LEDS) {
      const cx = w * led.nx;
      const cy = h * led.ny;
      const on = ledStateAt(led.id, tMs);

      // LED chrome housing ring
      ctx.fillStyle = `rgb(${base + 22},${base + 26},${base + 24})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#131917';
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fill();

      if (on) {
        const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 34);
        grad.addColorStop(0, led.glow + '0.95)');
        grad.addColorStop(0.36, led.glow + '0.45)');
        grad.addColorStop(1, led.glow + '0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, 34, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = led.color;
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.fill();

        // Bright center specular
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(cx - 2.5, cy - 2.5, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = '#252d2a';
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.fill();
      }

      // Silkscreen label below each LED
      ctx.fillStyle = 'rgba(235,242,238,0.82)';
      ctx.font = '700 13px system-ui, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(led.name, cx, cy + 42);
    }

    // Footer silkscreen
    ctx.fillStyle = 'rgba(235,242,238,0.40)';
    ctx.font = '500 11px system-ui, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('TAP ANY LED TO PLACE PROBE (MAX 3)', w / 2, fy + fh - 18);
  }

  return {
    PANEL,
    REPAIR_PRESETS,
    PULSE_LEDS,
    renderRepairFrame,
    renderPulseFrame
  };
})();

if (typeof module !== 'undefined') module.exports = PulseSim;
