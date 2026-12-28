// Smith's module: live camera stream, true 2D projective 4-corner homography warp,
// glowing cyan/green TikTok-style AR overlay, floating move pill, and Web Speech callout.
window.ChessCamera = (() => {
  const FILES = "abcdefgh";
  const PIECE_UNI = {
    K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
    k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟",
  };

  let stream = null;
  let facingMode = "environment";
  let demoMode = false;
  let lastSpoken = "";
  let lastSpokenAt = 0;

  // Normalized [0..1] screen corners: TL, TR, BR, BL
  let corners = [
    { x: 0.18, y: 0.22 },
    { x: 0.82, y: 0.22 },
    { x: 0.88, y: 0.76 },
    { x: 0.12, y: 0.76 },
  ];

  // Cached 3x3 homography H mapping unit board [0..1]^2 -> normalized screen [0..1]^2
  let cachedH = null;

  function solveLinear8(A, b) {
    const n = 8;
    const M = A.map((row, i) => row.concat(b[i]));
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      }
      if (Math.abs(M[piv][col]) < 1e-10) return null;
      const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      const div = M[col][col];
      for (let c = col; c <= n; c++) M[col][c] /= div;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col];
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map((row) => row[n]);
  }

  function getHomography() {
    if (cachedH) return cachedH;
    const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [u, v] = src[i];
      const x = corners[i].x, y = corners[i].y;
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
    }
    const h = solveLinear8(A, b);
    cachedH = h ? [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    return cachedH;
  }

  function projectNorm(u, v) {
    const H = getHomography();
    const d = H[6] * u + H[7] * v + H[8] || 1e-6;
    return {
      x: (H[0] * u + H[1] * v + H[2]) / d,
      y: (H[3] * u + H[4] * v + H[5]) / d,
    };
  }

  let deviceIdx = 0;

  async function start(videoEl, mode, deviceId) {
    if (mode) facingMode = mode;
    stop();
    demoMode = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera API unavailable — open over HTTPS in Safari or Chrome.");
    }
    const attempts = deviceId
      ? [{ video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }, { video: { deviceId: { exact: deviceId } }, audio: false }]
      : [
          { video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          { video: { facingMode: facingMode }, audio: false },
          { video: true, audio: false },
        ];
    let lastErr = null;
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastErr = err;
        if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) throw err;
      }
    }
    if (!stream) throw lastErr || new Error("Could not open camera.");
    videoEl.muted = true;
    videoEl.setAttribute("playsinline", "");
    videoEl.setAttribute("webkit-playsinline", "");
    videoEl.srcObject = stream;
    await videoEl.play();
    return facingMode;
  }

  function stop() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  function setDemoMode(flag) {
    demoMode = !!flag;
    if (demoMode) stop();
  }

  function isDemoMode() { return demoMode; }

  async function flipCamera(videoEl) {
    facingMode = facingMode === "environment" ? "user" : "environment";
    try {
      const devices = navigator.mediaDevices && navigator.mediaDevices.enumerateDevices
        ? (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput")
        : [];
      if (devices.length > 1) {
        deviceIdx = (deviceIdx + 1) % devices.length;
        return await start(videoEl, facingMode, devices[deviceIdx].deviceId);
      }
    } catch (_) {}
    return start(videoEl, facingMode);
  }

  function getCorners() { return corners; }
  function setCorner(idx, nx, ny) {
    corners[idx] = {
      x: Math.max(0.03, Math.min(0.97, nx)),
      y: Math.max(0.06, Math.min(0.94, ny)),
    };
    cachedH = null;
  }

  // Exact projective perspective point inside the 4-corner quad (u,v in [0..1])
  function quadPoint(u, v, w, h) {
    const pt = projectNorm(u, v);
    return { x: pt.x * w, y: pt.y * h };
  }

  function squareQuad(sq, flipped, w, h, inset) {
    const file = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq[1], 10) - 1;
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    const pad = inset || 0;
    const u0 = (col + pad) / 8, u1 = (col + 1 - pad) / 8;
    const v0 = (row + pad) / 8, v1 = (row + 1 - pad) / 8;
    return [
      quadPoint(u0, v0, w, h),
      quadPoint(u1, v0, w, h),
      quadPoint(u1, v1, w, h),
      quadPoint(u0, v1, w, h),
    ];
  }

  function squareCenter(sq, flipped, w, h) {
    const file = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq[1], 10) - 1;
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    return quadPoint((col + 0.5) / 8, (row + 0.5) / 8, w, h);
  }

  // Offscreen scratch buffer for true projective homography unwarp into warpCanvas
  const srcScratch = document.createElement("canvas");
  const srcScratchCtx = srcScratch.getContext("2d", { willReadFrequently: true });

  // True projective homography unwarp of live video (accounting for object-fit: cover)
  // into a crisp flat top-down 8x8 board image for vision.js
  function warpBoardToCanvas(videoEl, warpCanvas) {
    const wctx = warpCanvas.getContext("2d", { willReadFrequently: true });
    const W = warpCanvas.width, H = warpCanvas.height;
    if (demoMode || !videoEl || !videoEl.videoWidth) {
      wctx.fillStyle = "#101a2a";
      wctx.fillRect(0, 0, W, H);
      return false;
    }
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const dispW = videoEl.clientWidth || window.innerWidth || vw;
    const dispH = videoEl.clientHeight || window.innerHeight || vh;

    // Sample video into a compact cover-cropped scratch buffer matching screen coordinates
    const sw = 320;
    const sh = Math.max(180, Math.round(320 * (dispH / Math.max(1, dispW))));
    if (srcScratch.width !== sw || srcScratch.height !== sh) {
      srcScratch.width = sw;
      srcScratch.height = sh;
    }
    const vr = vw / vh, sr = sw / sh;
    let sx = 0, sy = 0, sWidth = vw, sHeight = vh;
    if (vr > sr) {
      sWidth = vh * sr;
      sx = (vw - sWidth) * 0.5;
    } else {
      sHeight = vw / sr;
      sy = (vh - sHeight) * 0.5;
    }
    srcScratchCtx.drawImage(videoEl, sx, sy, sWidth, sHeight, 0, 0, sw, sh);
    const srcData = srcScratchCtx.getImageData(0, 0, sw, sh).data;
    const dstImg = wctx.createImageData(W, H);
    const dstData = dstImg.data;
    const Hm = getHomography();

    for (let py = 0; py < H; py++) {
      const v = (py + 0.5) / H;
      for (let px = 0; px < W; px++) {
        const u = (px + 0.5) / W;
        const d = Hm[6] * u + Hm[7] * v + Hm[8] || 1e-6;
        const nx = (Hm[0] * u + Hm[1] * v + Hm[2]) / d;
        const ny = (Hm[3] * u + Hm[4] * v + Hm[5]) / d;
        const ix = Math.max(0, Math.min(sw - 1, (nx * sw) | 0));
        const iy = Math.max(0, Math.min(sh - 1, (ny * sh) | 0));
        const si = (iy * sw + ix) * 4;
        const di = (py * W + px) * 4;
        dstData[di] = srcData[si];
        dstData[di + 1] = srcData[si + 1];
        dstData[di + 2] = srcData[si + 2];
        dstData[di + 3] = 255;
      }
    }
    wctx.putImageData(dstImg, 0, 0);
    return true;
  }

  function renderOverlay(ctx, w, h, state) {
    ctx.clearRect(0, 0, w, h);
    const now = performance.now();
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);

    if (demoMode) {
      // Park-table green background + wooden perspective chessboard + live pieces
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
      grad.addColorStop(0, "#1d3d30");
      grad.addColorStop(0.6, "#10241d");
      grad.addColorStop(1, "#060e0b");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const board = window.ChessEngine && typeof window.ChessEngine.getBoard === "function"
        ? window.ChessEngine.getBoard() : null;

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p0 = quadPoint(c / 8, r / 8, w, h);
          const p1 = quadPoint((c + 1) / 8, r / 8, w, h);
          const p2 = quadPoint((c + 1) / 8, (r + 1) / 8, w, h);
          const p3 = quadPoint(c / 8, (r + 1) / 8, w, h);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y);
          ctx.closePath();
          ctx.fillStyle = (r + c) % 2 === 0 ? "#d9c5a0" : "#6c4e36";
          ctx.fill();

          if (board) {
            const br = state.flipped ? 7 - r : r;
            const bc = state.flipped ? 7 - c : c;
            const pc = board[br] && board[br][bc];
            if (pc) {
              const ctr = quadPoint((c + 0.5) / 8, (r + 0.5) / 8, w, h);
              const cellW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
              ctx.save();
              ctx.font = `bold ${Math.max(14, Math.round(cellW * 0.72))}px serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              const isW = pc === pc.toUpperCase();
              ctx.shadowColor = isW ? "rgba(0,0,0,0.85)" : "rgba(255,255,255,0.22)";
              ctx.shadowBlur = 5;
              ctx.fillStyle = isW ? "#fffaf0" : "#14181f";
              ctx.fillText(PIECE_UNI[pc] || pc, ctr.x, ctr.y);
              ctx.restore();
            }
          }
        }
      }
    }

    // Perspective 8x8 cyan grid
    ctx.save();
    ctx.strokeStyle = state.locked ? "rgba(0, 240, 255, 0.24)" : "rgba(0, 240, 255, 0.45)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const a = quadPoint(i / 8, 0, w, h), b = quadPoint(i / 8, 1, w, h);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      const c = quadPoint(0, i / 8, w, h), d = quadPoint(1, i / 8, w, h);
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
    }

    // Outer glowing cyan board frame
    const p = corners.map((pt) => ({ x: pt.x * w, y: pt.y * h }));
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    ctx.lineTo(p[1].x, p[1].y);
    ctx.lineTo(p[2].x, p[2].y);
    ctx.lineTo(p[3].x, p[3].y);
    ctx.closePath();
    ctx.strokeStyle = "#00f0ff";
    ctx.lineWidth = state.locked ? 3 : 3.5;
    ctx.shadowColor = "#00f0ff";
    ctx.shadowBlur = 14 + pulse * 6;
    ctx.stroke();

    // File (a-h) & Rank (1-8) coordinate ticks along board edges
    ctx.shadowBlur = 4;
    ctx.fillStyle = "rgba(0, 240, 255, 0.88)";
    ctx.font = "700 11px system-ui, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 8; i++) {
      const fileCh = state.flipped ? FILES[7 - i] : FILES[i];
      const pf = quadPoint((i + 0.5) / 8, 1.045, w, h);
      ctx.fillText(fileCh, pf.x, pf.y);
      const rankNum = state.flipped ? (i + 1) : (8 - i);
      const pr = quadPoint(-0.04, (i + 0.5) / 8, w, h);
      ctx.fillText(String(rankNum), pr.x, pr.y);
    }
    ctx.restore();

    // Best move neon-green highlight boxes + animated arrow + floating AR label pill
    if (state.bestMove && state.bestMove.from && state.bestMove.to) {
      const fromQ = squareQuad(state.bestMove.from, state.flipped, w, h, 0.04);
      const toQ = squareQuad(state.bestMove.to, state.flipped, w, h, 0.04);
      const cFrom = squareCenter(state.bestMove.from, state.flipped, w, h);
      const cTo = squareCenter(state.bestMove.to, state.flipped, w, h);

      ctx.save();
      ctx.shadowColor = "#39ff14";
      ctx.shadowBlur = 16 + pulse * 6;

      // From square glowing green outline + tint
      ctx.beginPath();
      ctx.moveTo(fromQ[0].x, fromQ[0].y);
      fromQ.slice(1).forEach((pt) => ctx.lineTo(pt.x, pt.y));
      ctx.closePath();
      ctx.fillStyle = `rgba(57, 255, 20, ${(0.20 + pulse * 0.12).toFixed(3)})`;
      ctx.fill();
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 3;
      ctx.stroke();

      // To square glowing green outline + brighter pulse
      ctx.beginPath();
      ctx.moveTo(toQ[0].x, toQ[0].y);
      toQ.slice(1).forEach((pt) => ctx.lineTo(pt.x, pt.y));
      ctx.closePath();
      ctx.fillStyle = `rgba(57, 255, 20, ${(0.30 + pulse * 0.16).toFixed(3)})`;
      ctx.fill();
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 3.2;
      ctx.stroke();

      // Arrow shaft
      const ang = Math.atan2(cTo.y - cFrom.y, cTo.x - cFrom.x);
      ctx.beginPath();
      ctx.moveTo(cFrom.x, cFrom.y);
      ctx.lineTo(cTo.x - Math.cos(ang) * 11, cTo.y - Math.sin(ang) * 11);
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      ctx.stroke();

      // Arrowhead
      const head = 17;
      ctx.beginPath();
      ctx.moveTo(cTo.x, cTo.y);
      ctx.lineTo(cTo.x - head * Math.cos(ang - 0.45), cTo.y - head * Math.sin(ang - 0.45));
      ctx.lineTo(cTo.x - head * Math.cos(ang + 0.45), cTo.y - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fillStyle = "#39ff14";
      ctx.fill();

      // Floating TikTok-style AR move pill right above destination square ("PAWN e7 -> e5")
      const label = state.bestMove.label || `${state.bestMove.from} → ${state.bestMove.to}`;
      ctx.font = "800 13px system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      const bw = tw + 20, bh = 26;
      const px = Math.max(bw * 0.5 + 10, Math.min(w - bw * 0.5 - 10, cTo.x));
      const py = Math.max(74, cTo.y - 32);
      const rx = px - bw * 0.5, ry = py - bh * 0.5;

      ctx.shadowBlur = 14;
      ctx.fillStyle = "rgba(4, 18, 10, 0.88)";
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rx, ry, bw, bh, 8);
      else ctx.rect(rx, ry, bw, bh);
      ctx.fill();
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = "#68ff8a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, px, py + 0.5);
      ctx.restore();
    }

    // Draggable corner handles when unlocked (auto-flipped labels for White/Black)
    if (!state.locked) {
      const labels = state.flipped
        ? ["TL (h1)", "TR (a1)", "BR (a8)", "BL (h8)"]
        : ["TL (a8)", "TR (h8)", "BR (h1)", "BL (a1)"];
      p.forEach((pt, idx) => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 17, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0, 240, 255, 0.26)";
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#00f0ff";
        ctx.shadowColor = "#00f0ff";
        ctx.shadowBlur = 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px monospace";
        ctx.textAlign = "center";
        ctx.fillText(labels[idx], pt.x, pt.y - 23);
        ctx.restore();
      });
    }
  }

  function speakMove(text) {
    if (!("speechSynthesis" in window) || !text) return;
    const now = Date.now();
    if (text === lastSpoken && now - lastSpokenAt < 2500) return;
    lastSpoken = text;
    lastSpokenAt = now;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.06;
      u.pitch = 1.0;
      u.volume = 0.95;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  // Fast on-device checkerboard edge-density detector to snap the 4 cyan corners onto the physical board
  function autoDetectBoard(videoEl) {
    if (demoMode || !videoEl || !videoEl.videoWidth) return false;
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const dispW = videoEl.clientWidth || window.innerWidth || vw;
    const dispH = videoEl.clientHeight || window.innerHeight || vh;
    const sw = 160, sh = Math.max(90, Math.round(160 * (dispH / Math.max(1, dispW))));
    if (srcScratch.width !== sw || srcScratch.height !== sh) {
      srcScratch.width = sw; srcScratch.height = sh;
    }
    const vr = vw / vh, sr = sw / sh;
    let sx = 0, sy = 0, sWidth = vw, sHeight = vh;
    if (vr > sr) { sWidth = vh * sr; sx = (vw - sWidth) * 0.5; }
    else { sHeight = vw / sr; sy = (vh - sHeight) * 0.5; }
    srcScratchCtx.drawImage(videoEl, sx, sy, sWidth, sHeight, 0, 0, sw, sh);
    const data = srcScratchCtx.getImageData(0, 0, sw, sh).data;
    const lum = new Float32Array(sw * sh);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      lum[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }
    // Compute local horizontal + vertical edge energy (strongest inside the 8x8 checkerboard)
    const rowE = new Float32Array(sh), colE = new Float32Array(sw);
    for (let y = 4; y < sh - 4; y++) {
      for (let x = 4; x < sw - 4; x++) {
        const idx = y * sw + x;
        const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
        const gy = Math.abs(lum[idx + sw] - lum[idx - sw]);
        const e = (gx > 18 && gy > 18) ? (gx + gy) : (gx + gy) * 0.25;
        rowE[y] += e;
        colE[x] += e;
      }
    }
    // Find dense contiguous band in Y and X above 55% of peak energy
    let maxR = 1, maxC = 1;
    for (let y = 4; y < sh - 4; y++) if (rowE[y] > maxR) maxR = rowE[y];
    for (let x = 4; x < sw - 4; x++) if (colE[x] > maxC) maxC = colE[x];
    let top = sh * 0.18, bot = sh * 0.78, left = sw * 0.14, right = sw * 0.86;
    for (let y = 6; y < sh - 6; y++) if (rowE[y] > maxR * 0.42) { top = y; break; }
    for (let y = sh - 7; y > 6; y--) if (rowE[y] > maxR * 0.42) { bot = y; break; }
    for (let x = 6; x < sw - 6; x++) if (colE[x] > maxC * 0.42) { left = x; break; }
    for (let x = sw - 7; x > 6; x--) if (colE[x] > maxC * 0.42) { right = x; break; }
    if (bot - top < sh * 0.22 || right - left < sw * 0.22) return false;
    // Slight perspective trapezoid taper (boards viewed from POV are slightly narrower at top)
    const nxL = left / sw, nxR = right / sw, nyT = top / sh, nyB = bot / sh;
    const taper = Math.min(0.05, (nxR - nxL) * 0.06);
    corners = [
      { x: Math.max(0.04, nxL + taper), y: Math.max(0.08, nyT) },
      { x: Math.min(0.96, nxR - taper), y: Math.max(0.08, nyT) },
      { x: Math.min(0.96, nxR), y: Math.min(0.90, nyB) },
      { x: Math.max(0.04, nxL), y: Math.min(0.90, nyB) },
    ];
    cachedH = null;
    return true;
  }

  // Optional 1-tap Vision AI mid-game board scanner (OpenAI / xAI / Gemini; key stays only in browser localStorage)
  async function aiScanPosition(warpCanvas, { apiKey, side, turn }) {
    if (!apiKey || !warpCanvas) throw new Error("Missing API key or board frame.");
    const dataUrl = warpCanvas.toDataURL("image/jpeg", 0.86);
    const orientNote = side === "b"
      ? "The board is oriented from BLACK's perspective (bottom row is rank 8, h8..a8 left-to-right; top row is rank 1)."
      : "The board is oriented from WHITE's perspective (bottom row is rank 1, a1..h1 left-to-right; top row is rank 8).";
    const prompt = `Read this top-down chessboard photo and return ONLY a valid FEN piece-placement string (8 slash-separated ranks from rank 8 down to rank 1, using PNBRQK for White and pnbrqk for Black). ${orientNote} Output ONLY the 8-rank FEN placement string with no explanation or backticks.`;

    const isXai = apiKey.startsWith("xai-");
    const isGemini = apiKey.startsWith("AIza");
    let rawText = "";

    if (isGemini) {
      const b64 = dataUrl.split(",")[1];
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: "image/jpeg", data: b64 } }] }]
        })
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error((json.error && json.error.message) || "Gemini scan failed.");
      rawText = (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts[0].text) || "";
    } else {
      const endpoint = isXai ? "https://api.x.ai/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
      const model = isXai ? "grok-2-vision-latest" : "gpt-4o-mini";
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model,
          max_tokens: 120,
          messages: [{
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl } }
            ]
          }]
        })
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error((json.error && json.error.message) || "Vision API scan failed.");
      rawText = (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || "";
    }

    const match = rawText.trim().match(/([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+/);
    if (!match) throw new Error("Could not parse FEN from vision scan.");
    return `${match[0]} ${turn || "w"} KQkq - 0 1`;
  }

  return {
    start, stop, flipCamera, setDemoMode, isDemoMode,
    getCorners, setCorner, quadPoint, squareQuad, squareCenter,
    warpBoardToCanvas, autoDetectBoard, aiScanPosition, renderOverlay, speakMove,
  };
})();
