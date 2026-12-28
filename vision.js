// Greg's module: 8x8 perspective-warped square-diff move detector + hand-stability filter
// Clean interface preserved for Greg's full CV upgrade:
//   captureReference(warpCanvas), analyzeFrame(warpCanvas, legalMoves, flipped)
window.ChessVision = (() => {
  let refGrid = null;
  let prevGrid = null;
  let stableFrames = 0;

  function sampleGrid(warpCanvas) {
    const ctx = warpCanvas.getContext("2d", { willReadFrequently: true });
    const W = warpCanvas.width, H = warpCanvas.height;
    const img = ctx.getImageData(0, 0, W, H).data;
    const grid = new Float32Array(64);
    const sw = W / 8, sh = H / 8;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        let sum = 0, cnt = 0;
        const x0 = Math.floor((c + 0.25) * sw), x1 = Math.floor((c + 0.75) * sw);
        const y0 = Math.floor((r + 0.25) * sh), y1 = Math.floor((r + 0.75) * sh);
        for (let y = y0; y < y1; y += 2) {
          for (let x = x0; x < x1; x += 2) {
            const idx = (y * W + x) * 4;
            sum += img[idx] * 0.299 + img[idx + 1] * 0.587 + img[idx + 2] * 0.114;
            cnt++;
          }
        }
        grid[r * 8 + c] = cnt ? sum / cnt : 0;
      }
    }
    return grid;
  }

  function captureReference(warpCanvas) {
    refGrid = sampleGrid(warpCanvas);
    prevGrid = refGrid.slice();
    stableFrames = 0;
  }

  function rcToSq(r, c, flipped) {
    const file = flipped ? 7 - c : c;
    const rank = flipped ? r + 1 : 8 - r;
    return String.fromCharCode(97 + file) + rank;
  }

  function analyzeFrame(warpCanvas, legalMoves, flipped) {
    const cur = sampleGrid(warpCanvas);
    if (!refGrid) {
      refGrid = cur;
      prevGrid = cur.slice();
      return { stable: false, motion: 0, candidateMove: null };
    }
    let motion = 0;
    for (let i = 0; i < 64; i++) motion += Math.abs(cur[i] - prevGrid[i]);
    motion /= 64;
    prevGrid = cur;

    if (motion > 6) {
      stableFrames = 0;
      return { stable: false, motion, candidateMove: null };
    }
    stableFrames++;
    if (stableFrames < 4) return { stable: false, motion, candidateMove: null };

    const diffs = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const d = Math.abs(cur[r * 8 + c] - refGrid[r * 8 + c]);
        diffs.push({ sq: rcToSq(r, c, flipped), d });
      }
    }
    diffs.sort((a, b) => b.d - a.d);
    if (diffs[0].d < 16 || diffs[1].d < 14) {
      return { stable: true, motion, candidateMove: null };
    }
    const top = new Set(diffs.slice(0, 4).map((x) => x.sq));
    let best = null, bestScore = -1;
    for (const m of legalMoves) {
      if (top.has(m.from) && top.has(m.to)) {
        const s = (diffs.find((x) => x.sq === m.from)?.d || 0) + (diffs.find((x) => x.sq === m.to)?.d || 0);
        if (s > bestScore) { bestScore = s; best = m; }
      }
    }
    return { stable: true, motion, candidateMove: best };
  }

  return { captureReference, analyzeFrame };
})();
