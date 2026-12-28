// Chess Vision AR — Upgraded 8x8 Perspective-Warped Square-Diff Move Detector + Hand-Stability Filter
// Preserves exact window.ChessVision interface:
//   captureReference(warpCanvas), analyzeFrame(warpCanvas, legalMoves, flipped)
window.ChessVision = (() => {
  "use strict";

  const STABLE_FRAMES_NEEDED = 4;
  const MOTION_THRESHOLD = 13;
  const CHANGE_THRESHOLD = 10;
  const MIN_CONFIDENCE = 0.36;

  let refFeat = null;     // Float32Array(64 * 4) indexed by visual r*8+c: [centerLuma, centerMinusRim, chroma, edge]
  let prevLuma = null;    // Float32Array(64) raw center luma for inter-frame hand/camera motion detection
  let stableFrames = 0;
  let cooldownFrames = 0;
  const lastHeatmap = new Float32Array(64);

  function rcToSq(r, c, flipped) {
    const file = flipped ? 7 - c : c;
    const rank = flipped ? r + 1 : 8 - r;
    return String.fromCharCode(97 + file) + rank;
  }

  function sqToRC(sq, flipped) {
    const file = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq[1], 10);
    const c = flipped ? 7 - file : file;
    const r = flipped ? rank - 1 : 8 - rank;
    return r * 8 + c;
  }

  function extractFeatures(warpCanvas) {
    const ctx = warpCanvas.getContext("2d", { willReadFrequently: true });
    const W = warpCanvas.width, H = warpCanvas.height;
    const img = ctx.getImageData(0, 0, W, H).data;
    const sw = W / 8, sh = H / 8;
    const cLuma = new Float32Array(64);
    const rLuma = new Float32Array(64);
    const chroma = new Float32Array(64);
    const edge = new Float32Array(64);

    for (let r = 0; r < 8; r++) {
      const y0 = Math.floor((r + 0.14) * sh);
      const y1 = Math.max(y0 + 1, Math.floor((r + 0.86) * sh));
      const cy0 = (r + 0.30) * sh, cy1 = (r + 0.70) * sh;
      for (let c = 0; c < 8; c++) {
        const x0 = Math.floor((c + 0.14) * sw);
        const x1 = Math.max(x0 + 1, Math.floor((c + 0.86) * sw));
        const cx0 = (c + 0.30) * sw, cx1 = (c + 0.70) * sw;
        let sumCL = 0, nC = 0, sumRL = 0, nR = 0, sumCh = 0, sumE = 0, nAll = 0;
        const step = Math.max(1, Math.floor(Math.min(sw, sh) / 14));
        for (let y = y0; y < y1; y += step) {
          const rowOff = y * W;
          const inYC = y >= cy0 && y <= cy1;
          for (let x = x0; x < x1; x += step) {
            const idx = (rowOff + x) << 2;
            const red = img[idx], grn = img[idx + 1], blu = img[idx + 2];
            const lum = 0.299 * red + 0.587 * grn + 0.114 * blu;
            if (inYC && x >= cx0 && x <= cx1) {
              sumCL += lum;
              sumCh += (red - blu);
              nC++;
            } else {
              sumRL += lum;
              nR++;
            }
            if (x + step < x1 && y + step < y1) {
              const idxR = (rowOff + x + step) << 2;
              const idxD = ((y + step) * W + x) << 2;
              const lR = 0.299 * img[idxR] + 0.587 * img[idxR + 1] + 0.114 * img[idxR + 2];
              const lD = 0.299 * img[idxD] + 0.587 * img[idxD + 1] + 0.114 * img[idxD + 2];
              sumE += Math.abs(lum - lR) + Math.abs(lum - lD);
            }
            nAll++;
          }
        }
        const sqi = r * 8 + c;
        cLuma[sqi] = sumCL / Math.max(1, nC);
        rLuma[sqi] = sumRL / Math.max(1, nR);
        chroma[sqi] = sumCh / Math.max(1, nC);
        edge[sqi] = sumE / Math.max(1, nAll);
      }
    }

    // Lighting normalization against median square rim luma
    const sorted = Float32Array.from(rLuma).sort();
    const medL = Math.max(12, sorted[32]);
    const scale = 128 / medL;
    const feat = new Float32Array(64 * 4);
    for (let i = 0; i < 64; i++) {
      feat[i * 4 + 0] = cLuma[i] * scale;
      feat[i * 4 + 1] = (cLuma[i] - rLuma[i]) * scale;
      feat[i * 4 + 2] = chroma[i] * scale * 0.65;
      feat[i * 4 + 3] = edge[i] * scale * 2.2;
    }
    return { feat, rawLuma: cLuma };
  }

  function captureReference(warpCanvas) {
    const { feat, rawLuma } = extractFeatures(warpCanvas);
    refFeat = feat;
    prevLuma = rawLuma;
    stableFrames = 0;
    cooldownFrames = 2;
    lastHeatmap.fill(0);
  }

  function affectedVisualIndices(m, flipped) {
    const idxs = [sqToRC(m.from, flipped), sqToRC(m.to, flipped)];
    // Castling moves 4 squares (king + rook)
    if (m.piece === "k") {
      if (m.from === "e1" && m.to === "g1") idxs.push(sqToRC("h1", flipped), sqToRC("f1", flipped));
      else if (m.from === "e1" && m.to === "c1") idxs.push(sqToRC("a1", flipped), sqToRC("d1", flipped));
      else if (m.from === "e8" && m.to === "g8") idxs.push(sqToRC("h8", flipped), sqToRC("f8", flipped));
      else if (m.from === "e8" && m.to === "c8") idxs.push(sqToRC("a8", flipped), sqToRC("d8", flipped));
    }
    // En passant moves 3 squares (from, to, captured pawn's square)
    if (m.ep) {
      idxs.push(sqToRC(m.to[0] + m.from[1], flipped));
    }
    return idxs;
  }

  function analyzeFrame(warpCanvas, legalMoves, flipped) {
    const { feat, rawLuma } = extractFeatures(warpCanvas);
    if (!refFeat) {
      refFeat = feat;
      prevLuma = rawLuma;
      return { stable: false, motion: 0, status: "calibrated", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    // 1. Hand / camera-shake motion gate
    let motionSum = 0, motionSquares = 0;
    for (let i = 0; i < 64; i++) {
      const d = Math.abs(rawLuma[i] - prevLuma[i]);
      motionSum += d;
      if (d > MOTION_THRESHOLD) motionSquares++;
    }
    const motion = motionSum / 64;
    prevLuma = rawLuma;

    if (motionSquares >= 2 || motion > MOTION_THRESHOLD * 0.65) {
      stableFrames = 0;
      return { stable: false, motion, status: "hand", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    if (cooldownFrames > 0) {
      cooldownFrames--;
      return { stable: true, motion, status: "cooldown", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    // 2. Per-square 4-channel diff with median floor subtraction (cancels auto-exposure shifts)
    const rawScores = new Float32Array(64);
    for (let i = 0; i < 64; i++) {
      const o = i * 4;
      rawScores[i] =
        Math.abs(feat[o] - refFeat[o]) * 0.45 +
        Math.abs(feat[o + 1] - refFeat[o + 1]) * 0.45 +
        Math.abs(feat[o + 2] - refFeat[o + 2]) * 0.25 +
        Math.abs(feat[o + 3] - refFeat[o + 3]) * 0.55;
    }
    const sortedD = Float32Array.from(rawScores).sort();
    const medDiff = sortedD[32];
    let changedCount = 0, maxDiff = 0, totalDiff = 0;
    for (let i = 0; i < 64; i++) {
      const score = Math.max(0, rawScores[i] - medDiff * 1.15);
      lastHeatmap[i] = score;
      totalDiff += score;
      if (score > CHANGE_THRESHOLD) changedCount++;
      if (score > maxDiff) maxDiff = score;
    }

    // Resting hand blocking large section of board
    if (changedCount > 8) {
      stableFrames = 0;
      return { stable: false, motion, status: "occluded", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    // No piece moved -> slowly adapt baseline for gradual lighting drift
    if (changedCount < 2 && maxDiff < CHANGE_THRESHOLD * 1.15) {
      stableFrames = 0;
      for (let j = 0; j < 256; j++) refFeat[j] = refFeat[j] * 0.96 + feat[j] * 0.04;
      return { stable: true, motion, status: "idle", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    // 3. Require steady frames before locking a move
    stableFrames++;
    if (stableFrames < STABLE_FRAMES_NEEDED) {
      return { stable: false, motion, status: "stabilizing", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }

    // 4. Score all legal moves against the 64-square heatmap
    if (!legalMoves || !legalMoves.length) {
      return { stable: true, motion, status: "gameover", confidence: 0, candidateMove: null, heatmap: lastHeatmap };
    }
    const denom = Math.max(1, totalDiff);
    let best = null, bestScore = -1, secondScore = -1;
    for (let i = 0; i < legalMoves.length; i++) {
      const m = legalMoves[i];
      const idxs = affectedVisualIndices(m, flipped);
      let inSum = 0, minSq = 9999;
      for (let k = 0; k < idxs.length; k++) {
        const v = lastHeatmap[idxs[k]] || 0;
        inSum += v;
        if (v < minSq) minSq = v;
      }
      const avgIn = inSum / idxs.length;
      const explainRatio = inSum / denom;
      const score = (avgIn * 0.5 + minSq * 0.5) * (0.45 + 0.55 * explainRatio);
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        best = m;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    const margin = bestScore / Math.max(1, secondScore);
    const confidence = Math.min(1, (bestScore / (CHANGE_THRESHOLD * 2.0)) * Math.min(1.25, margin * 0.72));

    if (best && bestScore >= CHANGE_THRESHOLD * 0.90 && confidence >= MIN_CONFIDENCE) {
      stableFrames = 0;
      cooldownFrames = 3;
      return { stable: true, motion, status: "move", confidence, candidateMove: best, heatmap: lastHeatmap };
    }
    return { stable: true, motion, status: "ambiguous", confidence, candidateMove: null, heatmap: lastHeatmap };
  }

  return { captureReference, analyzeFrame };
})();
