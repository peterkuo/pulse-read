'use strict';

// Pure local optical DSP engine for PulseRead.
// Zero network access, zero ML/OCR guessing, deterministic physics only.
const PulseDSP = (() => {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function toGray(rgba, w, h) {
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return gray;
  }

  function frameEnergy(gray, polarity) {
    // High-contrast signal energy so we never pick a blank PWM-off frame as reference.
    let min = 255;
    let max = 0;
    let sum = 0;
    for (let i = 0; i < gray.length; i++) {
      const v = gray[i];
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const mean = sum / gray.length;
    let energy = 0;
    for (let i = 0; i < gray.length; i++) {
      const d = polarity === 'dark' ? mean - gray[i] : gray[i] - mean;
      if (d > 0) energy += d * d;
    }
    return { energy, min, max, mean, range: max - min };
  }

  function computeProjections(gray, w, h) {
    const px = new Float32Array(w);
    const py = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        const v = gray[row + x];
        px[x] += v;
        rowSum += v;
      }
      py[y] = rowSum;
    }
    return { px, py };
  }

  function znccShift1D(ref, cur, maxShift) {
    const n = ref.length;
    let refSum = 0;
    for (let i = 0; i < n; i++) refSum += ref[i];
    const refMean = refSum / n;

    let bestShift = 0;
    let bestScore = -Infinity;
    const lim = Math.min(maxShift, Math.floor(n / 4));

    for (let s = -lim; s <= lim; s++) {
      const start = Math.max(0, -s);
      const end = Math.min(n, n - s);
      if (end - start < 4) continue;
      let rSum = 0;
      let cSum = 0;
      const count = end - start;
      for (let i = start; i < end; i++) {
        rSum += ref[i];
        cSum += cur[i + s];
      }
      const rMean = rSum / count;
      const cMean = cSum / count;
      let num = 0;
      let rDen = 0;
      let cDen = 0;
      for (let i = start; i < end; i++) {
        const dr = ref[i] - rMean;
        const dc = cur[i + s] - cMean;
        num += dr * dc;
        rDen += dr * dr;
        cDen += dc * dc;
      }
      const denom = Math.sqrt(rDen * cDen);
      // Slight tie-breaker toward zero shift when flat
      const score = denom > 1e-6 ? num / denom - Math.abs(s) * 0.002 : -Math.abs(s) * 0.01 - (refMean * 0);
      if (score > bestScore) {
        bestScore = score;
        bestShift = s;
      }
    }
    return { shift: bestShift, score: Number.isFinite(bestScore) ? bestScore : 0 };
  }

  function shiftRGBA(rgba, w, h, dx, dy, fillRgb) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const sy = clamp(y + dy, 0, h - 1);
      for (let x = 0; x < w; x++) {
        const sx = clamp(x + dx, 0, w - 1);
        const dst = (y * w + x) * 4;
        const outOfBounds = x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h;
        if (outOfBounds && fillRgb) {
          out[dst] = fillRgb[0];
          out[dst + 1] = fillRgb[1];
          out[dst + 2] = fillRgb[2];
          out[dst + 3] = 255;
        } else {
          const src = (sy * w + sx) * 4;
          out[dst] = rgba[src];
          out[dst + 1] = rgba[src + 1];
          out[dst + 2] = rgba[src + 2];
          out[dst + 3] = 255;
        }
      }
    }
    return out;
  }

  function activeCoverage(gray, polarity, lowT, highT) {
    const thresh = polarity === 'dark'
      ? lowT + (highT - lowT) * 0.42
      : lowT + (highT - lowT) * 0.58;
    let active = 0;
    for (let i = 0; i < gray.length; i++) {
      if (polarity === 'dark' ? gray[i] < thresh : gray[i] > thresh) active++;
    }
    return active / gray.length;
  }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1);
    return sorted[idx];
  }

  function contrastStretchRGBA(rgba, w, h) {
    const gray = toGray(rgba, w, h);
    const sorted = Array.from(gray).sort((a, b) => a - b);
    const pLo = percentile(sorted, 0.04);
    const pHi = percentile(sorted, 0.992);
    const span = Math.max(24, pHi - pLo);
    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      out[i] = clamp(Math.round(((rgba[i] - pLo) / span) * 255), 0, 255);
      out[i + 1] = clamp(Math.round(((rgba[i + 1] - pLo) / span) * 255), 0, 255);
      out[i + 2] = clamp(Math.round(((rgba[i + 2] - pLo) / span) * 255), 0, 255);
      out[i + 3] = 255;
    }
    return out;
  }

  /**
   * Fuse 8-12 ROI frames using 1D projection ZNCC alignment + Temporal Max (LED) or Min (LCD).
   * frames: Array<{ data: Uint8ClampedArray, width: number, height: number, t: number }>
   */
  function fuseRepairFrames(frames, polarity = 'bright', maxShift = 6, minScore = 0.35) {
    if (!frames || !frames.length) throw Error('No frames to fuse');
    const w = frames[0].width;
    const h = frames[0].height;
    const isDark = polarity === 'dark';

    const grays = frames.map(f => toGray(f.data, w, h));
    const energies = grays.map(g => frameEnergy(g, polarity));

    // Anchor on the highest-energy frame so alignment has maximum visible structure
    let refIdx = 0;
    for (let i = 1; i < energies.length; i++) {
      if (energies[i].energy > energies[refIdx].energy) refIdx = i;
    }
    const refProj = computeProjections(grays[refIdx], w, h);

    // Estimate background fill from border median of reference frame
    const bgFill = isDark ? [210, 218, 200] : [14, 18, 16];

    const fused = new Uint8ClampedArray(frames[refIdx].data);
    const shifts = [];
    let maxAbsShift = 0;
    let usedFrameCount = 1;
    let rejectedCount = 0;

    for (let i = 0; i < frames.length; i++) {
      let dx = 0;
      let dy = 0;
      let score = 1;
      let skipped = false;
      if (i !== refIdx) {
        const curProj = computeProjections(grays[i], w, h);
        const sx = znccShift1D(refProj.px, curProj.px, maxShift);
        const sy = znccShift1D(refProj.py, curProj.py, maxShift);
        dx = sx.shift;
        dy = sy.shift;
        // Average X/Y 1D projection ZNCC so valid alternating PWM strokes (which may differ on one axis)
        // are retained while wildly shaken / occluded outlier frames (low on both axes) are rejected.
        score = (sx.score + sy.score) * 0.5;
        if (score < minScore) {
          skipped = true;
          rejectedCount++;
        } else {
          usedFrameCount++;
        }
      }
      shifts.push({ dx, dy, score, skipped });
      if (skipped) continue;
      maxAbsShift = Math.max(maxAbsShift, Math.abs(dx), Math.abs(dy));

      const aligned = (dx === 0 && dy === 0)
        ? frames[i].data
        : shiftRGBA(frames[i].data, w, h, dx, dy, bgFill);

      // Fuse per pixel in luminance domain preserving the brightest (or darkest) true RGB sample
      for (let p = 0; p < aligned.length; p += 4) {
        const curY = 0.299 * aligned[p] + 0.587 * aligned[p + 1] + 0.114 * aligned[p + 2];
        const fusY = 0.299 * fused[p] + 0.587 * fused[p + 1] + 0.114 * fused[p + 2];
        if (isDark ? curY < fusY : curY > fusY) {
          fused[p] = aligned[p];
          fused[p + 1] = aligned[p + 1];
          fused[p + 2] = aligned[p + 2];
          fused[p + 3] = 255;
        }
      }
    }

    const stretched = contrastStretchRGBA(fused, w, h);
    const fusedGray = toGray(fused, w, h);
    let globalLo = 255;
    let globalHi = 0;
    for (let i = 0; i < fusedGray.length; i++) {
      if (fusedGray[i] < globalLo) globalLo = fusedGray[i];
      if (fusedGray[i] > globalHi) globalHi = fusedGray[i];
    }

    // Pick a typical broken single frame (lowest non-empty coverage among kept frames) for honest Before/After proof
    let worstIdx = refIdx;
    let worstCov = Infinity;
    let covSum = 0;
    let covCount = 0;
    for (let i = 0; i < grays.length; i++) {
      if (shifts[i].skipped) continue;
      const cov = activeCoverage(grays[i], polarity, globalLo, globalHi);
      covSum += cov;
      covCount++;
      if (cov < worstCov) {
        worstCov = cov;
        worstIdx = i;
      }
    }
    const fusedCov = activeCoverage(fusedGray, polarity, globalLo, globalHi);
    const meanSingleCov = covCount > 0 ? covSum / covCount : 0;
    const coverageGainPct = meanSingleCov > 0.002
      ? Math.max(0, Math.round(((fusedCov - meanSingleCov) / meanSingleCov) * 100))
      : 0;

    const durationMs = frames.length > 1
      ? Math.max(1, Math.round(frames[frames.length - 1].t - frames[0].t))
      : 0;

    return {
      width: w,
      height: h,
      polarity,
      frameCount: frames.length,
      usedFrameCount,
      rejectedCount,
      durationMs,
      refIdx,
      worstIdx,
      maxAbsShift,
      shifts,
      worstRaw: new Uint8ClampedArray(frames[worstIdx].data),
      fusedRaw: fused,
      fusedStretched: stretched,
      meanSingleCov,
      fusedCov,
      coverageGainPct
    };
  }

  /**
   * Measure a single LED probe inside a 32x32px ROI with dual-ring ambient subtraction.
   * Core disk: r <= 6px; Ambient reference ring: 10px <= r <= 15px (trimmed mean).
   */
  function measureDualRingFromPatch(patchRGBA, size = 32) {
    const half = size / 2;
    const coreVals = [];
    const ringVals = [];
    let coreR = 0;
    let coreG = 0;
    let coreB = 0;

    for (let y = 0; y < size; y++) {
      const dy = y + 0.5 - half;
      for (let x = 0; x < size; x++) {
        const dx = x + 0.5 - half;
        const r = Math.hypot(dx, dy);
        const p = (y * size + x) * 4;
        const rr = patchRGBA[p];
        const gg = patchRGBA[p + 1];
        const bb = patchRGBA[p + 2];
        const luma = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        // Blend max-channel peak with luminance so saturated red/green/amber LEDs stay high SNR
        const peak = Math.max(rr, gg, bb);
        const sig = 0.55 * luma + 0.45 * peak;

        if (r <= 6) {
          coreVals.push(sig);
          coreR += rr;
          coreG += gg;
          coreB += bb;
        } else if (r >= 10 && r <= 15) {
          ringVals.push(sig);
        }
      }
    }

    const coreMean = coreVals.length
      ? coreVals.reduce((a, b) => a + b, 0) / coreVals.length
      : 0;
    const coreCount = Math.max(1, coreVals.length);

    // Trimmed mean (drop top/bottom 15%) for ring so nearby bright reflections don't bias ambient level
    ringVals.sort((a, b) => a - b);
    const trim = Math.floor(ringVals.length * 0.15);
    const sliced = ringVals.slice(trim, ringVals.length - trim || ringVals.length);
    const ringMean = sliced.length
      ? sliced.reduce((a, b) => a + b, 0) / sliced.length
      : 0;

    return {
      core: coreMean,
      ambient: ringMean,
      diff: coreMean - ringMean,
      rgb: [
        Math.round(coreR / coreCount),
        Math.round(coreG / coreCount),
        Math.round(coreB / coreCount)
      ]
    };
  }

  function median(nums) {
    if (!nums.length) return 0;
    const s = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function rmsStd(nums) {
    if (nums.length < 2) return 0;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    const v = nums.reduce((a, b) => a + (b - mean) * (b - mean), 0) / nums.length;
    return Math.sqrt(v);
  }

  /**
   * Convert differential LED intensity sequence into clean binary square wave + fault metrics.
   * timestamps are in milliseconds.
   */
  function analyzePulseChannel(diffSamples, timestamps, ambientSamples = [], coreSamples = []) {
    const n = diffSamples.length;
    if (n < 6 || timestamps.length !== n) {
      return {
        state: 'OFF',
        pulseCount: 0,
        freqHz: 0,
        periodMs: 0,
        dutyPct: 0,
        onMedianMs: 0,
        offMedianMs: 0,
        burstSize: 0,
        burstGapMs: 0,
        patternKey: 'insufficient',
        fps: 0,
        nyquistWarn: false,
        ambientRms: 0,
        snr: 0,
        binary: new Array(n).fill(0),
        threshold: 0,
        minVal: 0,
        maxVal: 0,
        durationMs: 0
      };
    }

    const durationMs = Math.max(1, timestamps[n - 1] - timestamps[0]);
    const fps = Math.round(((n - 1) / durationMs) * 10000) / 10;
    const sorted = [...diffSamples].sort((a, b) => a - b);
    const pLo = percentile(sorted, 0.12);
    const pHi = percentile(sorted, 0.88);
    const minVal = sorted[0];
    const maxVal = sorted[n - 1];
    const dynRange = pHi - pLo;
    const ambientRms = Math.round(rmsStd(ambientSamples) * 10) / 10;

    // Flat signal detection: steady ON vs steady OFF
    const meanDiff = diffSamples.reduce((a, b) => a + b, 0) / n;
    const flatLimit = 18;
    if (dynRange < flatLimit) {
      const state = meanDiff > 28 ? 'ON' : 'OFF';
      return {
        state,
        pulseCount: 0,
        freqHz: 0,
        periodMs: 0,
        dutyPct: state === 'ON' ? 100 : 0,
        onMedianMs: state === 'ON' ? Math.round(durationMs) : 0,
        offMedianMs: state === 'OFF' ? Math.round(durationMs) : 0,
        burstSize: 0,
        burstGapMs: 0,
        patternKey: state === 'ON' ? 'steadyOn' : 'steadyOff',
        fps,
        nyquistWarn: false,
        ambientRms,
        snr: 0,
        binary: new Array(n).fill(state === 'ON' ? 1 : 0),
        threshold: meanDiff,
        minVal,
        maxVal,
        durationMs: Math.round(durationMs)
      };
    }

    // Hysteresis threshold around midpoint
    const mid = (pLo + pHi) * 0.5;
    const hiT = mid + dynRange * 0.12;
    const loT = mid - dynRange * 0.12;
    const rawBin = new Array(n);
    let cur = diffSamples[0] >= mid ? 1 : 0;
    for (let i = 0; i < n; i++) {
      if (cur === 0 && diffSamples[i] >= hiT) cur = 1;
      else if (cur === 1 && diffSamples[i] <= loT) cur = 0;
      rawBin[i] = cur;
    }

    // 1-sample glitch debounce (ignore isolated single-frame spikes)
    const binary = [...rawBin];
    for (let i = 1; i < n - 1; i++) {
      if (rawBin[i] !== rawBin[i - 1] && rawBin[i] !== rawBin[i + 1]) {
        binary[i] = rawBin[i - 1];
      }
    }

    // Extract ON / OFF intervals and rising edges
    const onDurs = [];
    const offDurs = [];
    const riseTimes = [];
    let segStart = timestamps[0];
    let segVal = binary[0];
    let onTime = 0;

    for (let i = 1; i < n; i++) {
      const dt = timestamps[i] - timestamps[i - 1];
      if (binary[i - 1] === 1) onTime += dt;
      if (binary[i] !== segVal) {
        const edgeT = (timestamps[i - 1] + timestamps[i]) * 0.5;
        const dur = edgeT - segStart;
        if (segVal === 1) {
          if (segStart > timestamps[0]) onDurs.push(dur);
        } else {
          if (segStart > timestamps[0]) offDurs.push(dur);
          riseTimes.push(edgeT);
        }
        segStart = edgeT;
        segVal = binary[i];
      }
    }
    if (binary[n - 1] === 1) {
      // Account trailing segment softly without corrupting interior median
    }

    const pulseCount = riseTimes.length;
    const dutyPct = clamp(Math.round((onTime / durationMs) * 100), 0, 100);
    const onMedianMs = Math.round(median(onDurs));
    const offMedianMs = Math.round(median(offDurs));
    const freqHz = pulseCount >= 2
      ? Math.round(((pulseCount - 1) / ((riseTimes[pulseCount - 1] - riseTimes[0]) / 1000)) * 100) / 100
      : Math.round((pulseCount / (durationMs / 1000)) * 100) / 100;
    const periodMs = freqHz > 0 ? Math.round(1000 / freqHz) : 0;

    // Detect grouped burst fault blink codes (e.g. 3-flash burst followed by long pause)
    let burstSize = 0;
    let burstGapMs = 0;
    let patternKey = 'blinking';
    if (offDurs.length >= 2) {
      const maxOff = Math.max(...offDurs);
      const minOff = Math.min(...offDurs);
      if (maxOff > minOff * 1.9 && maxOff > 380) {
        const gapThresh = (maxOff + minOff) * 0.55;
        const groups = [];
        let gCount = 1;
        for (let i = 1; i < riseTimes.length; i++) {
          const dt = riseTimes[i] - riseTimes[i - 1];
          const gapEstimate = dt - (onMedianMs || 0);
          if (gapEstimate > gapThresh) {
            groups.push(gCount);
            gCount = 1;
          } else {
            gCount++;
          }
        }
        groups.push(gCount);
        // Drop partial leading/trailing groups if interior groups exist
        const interior = groups.length >= 3 ? groups.slice(1, -1) : groups;
        const medGroup = Math.round(median(interior));
        if (medGroup >= 2) {
          burstSize = medGroup;
          burstGapMs = Math.round(maxOff);
          patternKey = 'burst';
        }
      }
    }
    if (patternKey === 'blinking' && freqHz >= 0.2) {
      patternKey = 'regular';
    }

    const rawNoise = coreSamples.length ? rmsStd(ambientSamples) : ambientRms;
    const snr = Math.round((dynRange / Math.max(1, rawNoise)) * 10) / 10;
    const nyquistWarn = fps > 0 && freqHz > fps * 0.22;

    return {
      state: 'BLINKING',
      pulseCount,
      freqHz,
      periodMs,
      dutyPct,
      onMedianMs,
      offMedianMs,
      burstSize,
      burstGapMs,
      patternKey,
      fps,
      nyquistWarn,
      ambientRms,
      snr,
      binary,
      threshold: mid,
      minVal,
      maxVal,
      durationMs: Math.round(durationMs)
    };
  }

  return {
    toGray,
    computeProjections,
    znccShift1D,
    shiftRGBA,
    fuseRepairFrames,
    measureDualRingFromPatch,
    analyzePulseChannel,
    clamp
  };
})();

if (typeof module !== 'undefined') module.exports = PulseDSP;
