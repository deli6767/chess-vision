// Smith's module: live camera stream, 4-corner perspective warp, glowing cyan/green AR overlay, Web Speech callout
window.ChessCamera = (() => {
  let stream = null;
  let facingMode = "environment";
  let demoMode = false;
  // Normalized [0..1] corners: TL, TR, BR, BL
  let corners = [
    { x: 0.16, y: 0.22 },
    { x: 0.84, y: 0.22 },
    { x: 0.88, y: 0.76 },
    { x: 0.12, y: 0.76 },
  ];

  async function start(videoEl, mode) {
    if (mode) facingMode = mode;
    stop();
    demoMode = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera API unavailable in this browser.");
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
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
    return start(videoEl, facingMode);
  }

  function getCorners() { return corners; }
  function setCorner(idx, nx, ny) {
    corners[idx] = {
      x: Math.max(0.03, Math.min(0.97, nx)),
      y: Math.max(0.06, Math.min(0.94, ny)),
    };
  }

  // Bilinear interpolation inside the 4-corner quad (u,v in [0..1])
  function quadPoint(u, v, w, h) {
    const [tl, tr, br, bl] = corners;
    const topX = tl.x + (tr.x - tl.x) * u;
    const topY = tl.y + (tr.y - tl.y) * u;
    const botX = bl.x + (br.x - bl.x) * u;
    const botY = bl.y + (br.y - bl.y) * u;
    return {
      x: (topX + (botX - topX) * v) * w,
      y: (topY + (botY - topY) * v) * h,
    };
  }

  // Convert algebraic square (e.g. "e4") to 4 corner points on screen
  function squareQuad(sq, flipped, w, h) {
    const file = sq.charCodeAt(0) - 97; // 0..7
    const rank = parseInt(sq[1], 10) - 1; // 0..7
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    const u0 = col / 8, u1 = (col + 1) / 8;
    const v0 = row / 8, v1 = (row + 1) / 8;
    return [
      quadPoint(u0, v0, w, h),
      quadPoint(u1, v0, w, h),
      quadPoint(u1, v1, w, h),
      quadPoint(u0, v1, w, h),
    ];
  }

  function squareCenter(sq, flipped, w, h) {
    const q = squareQuad(sq, flipped, w, h);
    return {
      x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4,
      y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4,
    };
  }

  // Sample video into 320x320 top-down board canvas for vision.js
  function warpBoardToCanvas(videoEl, warpCanvas) {
    const wctx = warpCanvas.getContext("2d", { willReadFrequently: true });
    const W = warpCanvas.width, H = warpCanvas.height;
    if (demoMode || !videoEl.videoWidth) {
      wctx.fillStyle = "#101a2a";
      wctx.fillRect(0, 0, W, H);
      return false;
    }
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const [tl, tr, br, bl] = corners;
    const minX = Math.min(tl.x, tr.x, br.x, bl.x) * vw;
    const minY = Math.min(tl.y, tr.y, br.y, bl.y) * vh;
    const maxX = Math.max(tl.x, tr.x, br.x, bl.x) * vw;
    const maxY = Math.max(tl.y, tr.y, br.y, bl.y) * vh;
    wctx.drawImage(videoEl, minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY), 0, 0, W, H);
    return true;
  }

  function renderOverlay(ctx, w, h, state) {
    ctx.clearRect(0, 0, w, h);

    if (demoMode) {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
      grad.addColorStop(0, "#122138");
      grad.addColorStop(1, "#050911");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p0 = quadPoint(c / 8, r / 8, w, h);
          const p1 = quadPoint((c + 1) / 8, r / 8, w, h);
          const p2 = quadPoint((c + 1) / 8, (r + 1) / 8, w, h);
          const p3 = quadPoint(c / 8, (r + 1) / 8, w, h);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y);
          ctx.closePath();
          ctx.fillStyle = (r + c) % 2 === 0 ? "rgba(210,228,245,0.22)" : "rgba(24,42,68,0.45)";
          ctx.fill();
        }
      }
    }

    // Subtle 8x8 cyan grid
    ctx.save();
    ctx.strokeStyle = state.locked ? "rgba(0, 240, 255, 0.22)" : "rgba(0, 240, 255, 0.45)";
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
    ctx.lineWidth = state.locked ? 2.5 : 3;
    ctx.shadowColor = "#00f0ff";
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.restore();

    // Best move neon-green highlight box + arrow
    if (state.bestMove && state.bestMove.from && state.bestMove.to) {
      const fromQ = squareQuad(state.bestMove.from, state.flipped, w, h);
      const toQ = squareQuad(state.bestMove.to, state.flipped, w, h);
      const cFrom = squareCenter(state.bestMove.from, state.flipped, w, h);
      const cTo = squareCenter(state.bestMove.to, state.flipped, w, h);

      ctx.save();
      ctx.shadowColor = "#39ff14";
      ctx.shadowBlur = 16;

      // From square glowing green outline + tint
      ctx.beginPath();
      ctx.moveTo(fromQ[0].x, fromQ[0].y);
      fromQ.slice(1).forEach((pt) => ctx.lineTo(pt.x, pt.y));
      ctx.closePath();
      ctx.fillStyle = "rgba(57, 255, 20, 0.20)";
      ctx.fill();
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 3;
      ctx.stroke();

      // To square glowing green outline
      ctx.beginPath();
      ctx.moveTo(toQ[0].x, toQ[0].y);
      toQ.slice(1).forEach((pt) => ctx.lineTo(pt.x, pt.y));
      ctx.closePath();
      ctx.fillStyle = "rgba(57, 255, 20, 0.30)";
      ctx.fill();
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 3;
      ctx.stroke();

      // Arrow line
      const ang = Math.atan2(cTo.y - cFrom.y, cTo.x - cFrom.x);
      ctx.beginPath();
      ctx.moveTo(cFrom.x, cFrom.y);
      ctx.lineTo(cTo.x - Math.cos(ang) * 10, cTo.y - Math.sin(ang) * 10);
      ctx.strokeStyle = "#39ff14";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.stroke();

      // Arrowhead
      const head = 15;
      ctx.beginPath();
      ctx.moveTo(cTo.x, cTo.y);
      ctx.lineTo(cTo.x - head * Math.cos(ang - 0.45), cTo.y - head * Math.sin(ang - 0.45));
      ctx.lineTo(cTo.x - head * Math.cos(ang + 0.45), cTo.y - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fillStyle = "#39ff14";
      ctx.fill();
      ctx.restore();
    }

    // Draggable corner handles when unlocked
    if (!state.locked) {
      const labels = ["TL (a8)", "TR (h8)", "BR (h1)", "BL (a1)"];
      p.forEach((pt, idx) => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 16, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0, 240, 255, 0.28)";
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#00f0ff";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px monospace";
        ctx.textAlign = "center";
        ctx.fillText(labels[idx], pt.x, pt.y - 22);
        ctx.restore();
      });
    }
  }

  function speakMove(text) {
    if (!("speechSynthesis" in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05;
      u.pitch = 1.0;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  return {
    start, stop, flipCamera, setDemoMode, isDemoMode,
    getCorners, setCorner, quadPoint, squareQuad, squareCenter,
    warpBoardToCanvas, renderOverlay, speakMove,
  };
})();
