// Hoppy's module: mobile touch controls, 4-corner drag, Tap-to-Fix 8x8 drawer, state wiring
(() => {
  const GLYPH = {
    P: "♙", N: "♘", B: "♗", R: "♖", Q: "♕", K: "♔",
    p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚",
  };

  const el = {
    video: document.getElementById("camVideo"),
    canvas: document.getElementById("arCanvas"),
    warp: document.getElementById("warpCanvas"),
    statusPill: document.getElementById("statusPill"),
    turnPill: document.getElementById("turnPill"),
    sideBtn: document.getElementById("sideBtn"),
    voiceBtn: document.getElementById("voiceBtn"),
    flipCamBtn: document.getElementById("flipCamBtn"),
    moveBanner: document.getElementById("moveBanner"),
    moveLabel: document.getElementById("moveLabel"),
    evalLabel: document.getElementById("evalLabel"),
    camFallback: document.getElementById("camFallback"),
    camErrText: document.getElementById("camErrText"),
    retryCamBtn: document.getElementById("retryCamBtn"),
    demoModeBtn: document.getElementById("demoModeBtn"),
    lockBtn: document.getElementById("lockBtn"),
    scanBtn: document.getElementById("scanBtn"),
    autoBtn: document.getElementById("autoBtn"),
    fixBtn: document.getElementById("fixBtn"),
    undoBtn: document.getElementById("undoBtn"),
    resetBtn: document.getElementById("resetBtn"),
    fixDrawer: document.getElementById("fixDrawer"),
    closeDrawerBtn: document.getElementById("closeDrawerBtn"),
    miniBoard: document.getElementById("miniBoard"),
    strengthSel: document.getElementById("strengthSel"),
    recalcBtn: document.getElementById("recalcBtn"),
    fenInput: document.getElementById("fenInput"),
    loadFenBtn: document.getElementById("loadFenBtn"),
    moveHistory: document.getElementById("moveHistory"),
    promoModal: document.getElementById("promoModal"),
  };

  const state = {
    locked: false,
    autoTrack: false,
    voiceOn: false,
    playerColor: "w",
    bestMove: null,
    selectedSq: null,
    pendingPromo: null,
    dragIdx: -1,
    thinking: false,
    lastSpokenUci: "",
    lastVisionAt: 0,
  };

  function isFlipped() { return state.playerColor === "b"; }

  function setStatus(text, isGreen) {
    el.statusPill.textContent = text;
    el.statusPill.className = "pill " + (isGreen ? "pill-green" : "pill-cyan");
  }

  function updateHud() {
    const turn = ChessEngine.getTurn();
    el.turnPill.textContent = turn === "w" ? "WHITE TO MOVE" : "BLACK TO MOVE";
    el.sideBtn.textContent = state.playerColor === "w" ? "YOU: WHITE" : "YOU: BLACK";
    el.voiceBtn.textContent = state.voiceOn ? "VOICE: ON" : "VOICE: OFF";
    el.voiceBtn.classList.toggle("active", state.voiceOn);
    el.lockBtn.textContent = state.locked ? "UNLOCK CORNERS" : "LOCK BOARD";
    el.lockBtn.classList.toggle("on", state.locked);
    el.autoBtn.textContent = state.autoTrack ? "AUTO: ON" : "AUTO: OFF";
    el.autoBtn.classList.toggle("on", state.autoTrack);
    el.fenInput.value = ChessEngine.getFen();

    if (state.bestMove) {
      el.moveBanner.hidden = false;
      el.moveLabel.textContent = state.bestMove.label;
      const ev = (state.bestMove.evalCp / 100).toFixed(1);
      const eng = state.bestMove.engine ? ` · ${String(state.bestMove.engine).toUpperCase()}` : "";
      el.evalLabel.textContent = `${state.bestMove.evalCp >= 0 ? "+" : ""}${ev} · D${state.bestMove.depth}${eng}`;
    } else {
      el.moveBanner.hidden = true;
    }

    const hist = ChessEngine.getHistory();
    el.moveHistory.textContent = hist.length
      ? hist.map((m, i) => (i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : "") + `${m.from}-${m.to}`).join(" ")
      : "No moves yet. Lock board or tap squares above.";
  }

  async function recomputeBestMove() {
    if (state.thinking) return;
    if (ChessEngine.getTurn() !== state.playerColor) {
      state.bestMove = null;
      updateHud();
      renderMiniBoard();
      return;
    }
    state.thinking = true;
    setStatus("ENGINE THINKING...", false);
    const depth = parseInt(el.strengthSel.value, 10) || 2;
    try {
      const bm = await ChessEngine.getBestMove(depth);
      state.bestMove = bm;
      if (bm && state.voiceOn && bm.uci !== state.lastSpokenUci) {
        state.lastSpokenUci = bm.uci;
        ChessCamera.speakMove(bm.spoken || bm.label);
      }
      setStatus(state.locked ? "LOCKED · AR READY" : "ALIGN 4 CORNERS", state.locked);
    } finally {
      state.thinking = false;
      updateHud();
      renderMiniBoard();
    }
  }

  function renderMiniBoard() {
    const b = ChessEngine.getBoard();
    const legal = ChessEngine.getLegalMoves();
    const targets = new Set(state.selectedSq ? legal.filter((m) => m.from === state.selectedSq).map((m) => m.to) : []);
    const flipped = isFlipped();
    el.miniBoard.innerHTML = "";

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = flipped ? 7 - vr : vr;
        const c = flipped ? 7 - vc : vc;
        const sq = String.fromCharCode(97 + c) + (8 - r);
        const div = document.createElement("div");
        div.className = "sq " + ((r + c) % 2 === 0 ? "light" : "dark");
        if (sq === state.selectedSq) div.classList.add("sel");
        if (targets.has(sq)) div.classList.add("legal");
        if (state.bestMove && sq === state.bestMove.from) div.classList.add("best-from");
        if (state.bestMove && sq === state.bestMove.to) div.classList.add("best-to");
        const ch = b[r][c];
        if (ch) div.textContent = GLYPH[ch] || ch;
        const coord = document.createElement("span");
        coord.className = "coord";
        coord.textContent = sq;
        div.appendChild(coord);
        div.addEventListener("click", () => onSquareTap(sq));
        el.miniBoard.appendChild(div);
      }
    }
  }

  function onSquareTap(sq) {
    const legal = ChessEngine.getLegalMoves();
    if (state.selectedSq) {
      const matching = legal.filter((m) => m.from === state.selectedSq && m.to === sq);
      if (matching.length) {
        if (matching.some((m) => m.promo)) {
          state.pendingPromo = { from: state.selectedSq, to: sq };
          el.promoModal.hidden = false;
          return;
        }
        ChessEngine.makeMove(state.selectedSq, sq);
        state.selectedSq = null;
        ChessCamera.warpBoardToCanvas(el.video, el.warp);
        ChessVision.captureReference(el.warp);
        recomputeBestMove();
        return;
      }
    }
    state.selectedSq = legal.some((m) => m.from === sq) ? sq : null;
    renderMiniBoard();
  }

  function resizeCanvas() {
    const rect = el.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    el.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  }

  function pointerToNorm(e) {
    const rect = el.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  }

  el.canvas.addEventListener("pointerdown", (e) => {
    if (state.locked) return;
    const pt = pointerToNorm(e);
    const cs = ChessCamera.getCorners();
    let bestI = -1, bestD = 0.08;
    cs.forEach((c, i) => {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y);
      if (d < bestD) { bestD = d; bestI = i; }
    });
    if (bestI >= 0) {
      state.dragIdx = bestI;
      el.canvas.setPointerCapture(e.pointerId);
    }
  });
  el.canvas.addEventListener("pointermove", (e) => {
    if (state.dragIdx < 0) return;
    const pt = pointerToNorm(e);
    ChessCamera.setCorner(state.dragIdx, pt.x, pt.y);
  });
  el.canvas.addEventListener("pointerup", () => { state.dragIdx = -1; });
  el.canvas.addEventListener("pointercancel", () => { state.dragIdx = -1; });

  async function initCamera() {
    el.camFallback.hidden = true;
    try {
      await ChessCamera.start(el.video);
      setStatus("ALIGN 4 CORNERS", false);
    } catch (err) {
      el.camErrText.textContent = (err && err.message) || "Camera unavailable. Use Demo Board to test.";
      el.camFallback.hidden = false;
    }
  }

  el.retryCamBtn.addEventListener("click", initCamera);
  el.demoModeBtn.addEventListener("click", () => {
    ChessCamera.setDemoMode(true);
    el.camFallback.hidden = true;
    setStatus("DEMO BOARD · ALIGN CORNERS", false);
    recomputeBestMove();
  });

  el.lockBtn.addEventListener("click", () => {
    state.locked = !state.locked;
    if (state.locked) {
      ChessCamera.warpBoardToCanvas(el.video, el.warp);
      ChessVision.captureReference(el.warp);
      setStatus("LOCKED · AR READY", true);
      recomputeBestMove();
    } else {
      setStatus("ALIGN 4 CORNERS", false);
      updateHud();
    }
  });

  el.scanBtn.addEventListener("click", () => {
    if (!ChessCamera.warpBoardToCanvas(el.video, el.warp)) {
      setStatus("USE FIX BOARD IN DEMO", false);
      return;
    }
    const res = ChessVision.analyzeFrame(el.warp, ChessEngine.getLegalMoves(), isFlipped());
    if (res.candidateMove) {
      ChessEngine.makeMove(res.candidateMove.from, res.candidateMove.to, res.candidateMove.promo);
      ChessVision.captureReference(el.warp);
      setStatus(`DETECTED ${res.candidateMove.from}→${res.candidateMove.to}`, true);
      recomputeBestMove();
    } else {
      ChessVision.captureReference(el.warp);
      setStatus("BOARD SNAPSHOT UPDATED", false);
    }
  });

  el.autoBtn.addEventListener("click", () => {
    state.autoTrack = !state.autoTrack;
    if (state.autoTrack) {
      ChessCamera.warpBoardToCanvas(el.video, el.warp);
      ChessVision.captureReference(el.warp);
    }
    updateHud();
  });

  el.fixBtn.addEventListener("click", () => {
    el.fixDrawer.hidden = false;
    renderMiniBoard();
  });
  el.closeDrawerBtn.addEventListener("click", () => { el.fixDrawer.hidden = true; });
  el.sideBtn.addEventListener("click", () => {
    state.playerColor = state.playerColor === "w" ? "b" : "w";
    state.lastSpokenUci = "";
    recomputeBestMove();
  });
  el.voiceBtn.addEventListener("click", () => {
    state.voiceOn = !state.voiceOn;
    updateHud();
    if (state.voiceOn && state.bestMove) ChessCamera.speakMove(state.bestMove.spoken || state.bestMove.label);
  });
  el.flipCamBtn.addEventListener("click", async () => {
    try { await ChessCamera.flipCamera(el.video); } catch (_) {}
  });
  el.undoBtn.addEventListener("click", () => {
    if (ChessEngine.undo()) {
      state.selectedSq = null;
      recomputeBestMove();
    }
  });
  el.resetBtn.addEventListener("click", () => {
    ChessEngine.reset();
    state.selectedSq = null;
    state.lastSpokenUci = "";
    ChessCamera.warpBoardToCanvas(el.video, el.warp);
    ChessVision.captureReference(el.warp);
    recomputeBestMove();
  });
  el.recalcBtn.addEventListener("click", recomputeBestMove);
  el.loadFenBtn.addEventListener("click", () => {
    if (ChessEngine.loadFen(el.fenInput.value)) {
      state.selectedSq = null;
      recomputeBestMove();
    } else {
      setStatus("INVALID FEN", false);
    }
  });
  el.promoModal.querySelectorAll("[data-promo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.pendingPromo) {
        ChessEngine.makeMove(state.pendingPromo.from, state.pendingPromo.to, btn.dataset.promo);
        state.pendingPromo = null;
        state.selectedSq = null;
        el.promoModal.hidden = true;
        recomputeBestMove();
      }
    });
  });

  function loop(now) {
    const ctx = el.canvas.getContext("2d");
    ChessCamera.renderOverlay(ctx, el.canvas.width, el.canvas.height, {
      locked: state.locked,
      flipped: isFlipped(),
      bestMove: state.bestMove,
      board: ChessEngine.getBoard(),
    });
    if (state.autoTrack && state.locked && !state.thinking && now - state.lastVisionAt > 350) {
      state.lastVisionAt = now;
      if (ChessCamera.warpBoardToCanvas(el.video, el.warp)) {
        const res = ChessVision.analyzeFrame(el.warp, ChessEngine.getLegalMoves(), isFlipped());
        if (res.candidateMove) {
          ChessEngine.makeMove(res.candidateMove.from, res.candidateMove.to, res.candidateMove.promo);
          ChessVision.captureReference(el.warp);
          setStatus(`AUTO ${res.candidateMove.from}→${res.candidateMove.to}`, true);
          recomputeBestMove();
        } else if (res.status === "hand" || res.status === "motion") {
          setStatus("HAND IN FRAME · WAITING", false);
        }
      }
    }
    requestAnimationFrame(loop);
  }

  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  updateHud();
  renderMiniBoard();
  initCamera();
  recomputeBestMove();
  requestAnimationFrame(loop);
})();
