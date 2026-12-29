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
    autoFindBtn: document.getElementById("autoFindBtn"),
    aiScanBtn: document.getElementById("aiScanBtn"),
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
    drawerHint: document.getElementById("drawerHint"),
    tabPlayBtn: document.getElementById("tabPlayBtn"),
    tabEditBtn: document.getElementById("tabEditBtn"),
    editorPanel: document.getElementById("editorPanel"),
    piecePalette: document.getElementById("piecePalette"),
    editTurnBtn: document.getElementById("editTurnBtn"),
    clearBoardBtn: document.getElementById("clearBoardBtn"),
    startPosBtn: document.getElementById("startPosBtn"),
    applyPosBtn: document.getElementById("applyPosBtn"),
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
    editMode: false,
    editBrush: "P",
    editTurn: "w",
    editBoard: null,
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
    if (ChessEngine.getTurn() !== state.playerColor && !state.analyzeBothSides) {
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

  function boardToFen(b, turn) {
    const rows = b.map((row) => {
      let s = "", empty = 0;
      for (const ch of row) {
        if (!ch) empty++;
        else { if (empty) { s += empty; empty = 0; } s += ch; }
      }
      if (empty) s += empty;
      return s;
    });
    return `${rows.join("/")} ${turn} - - 0 1`;
  }

  function renderPalette() {
    const items = [
      ["K","♔"],["Q","♕"],["R","♖"],["B","♗"],["N","♘"],["P","♙"],["","✕"],
      ["k","♚"],["q","♛"],["r","♜"],["b","♝"],["n","♞"],["p","♟"],
    ];
    el.piecePalette.innerHTML = "";
    items.forEach(([code, glyph]) => {
      const btn = document.createElement("button");
      btn.className = "pal-btn" + (state.editBrush === code ? " active" : "");
      btn.textContent = glyph;
      btn.title = code || "Erase square";
      btn.addEventListener("click", () => { state.editBrush = code; renderPalette(); });
      el.piecePalette.appendChild(btn);
    });
    el.editTurnBtn.textContent = state.editTurn === "w" ? "TURN: WHITE" : "TURN: BLACK";
  }

  function setDrawerMode(isEdit) {
    state.editMode = isEdit;
    el.tabPlayBtn.classList.toggle("active", !isEdit);
    el.tabEditBtn.classList.toggle("active", isEdit);
    el.editorPanel.hidden = !isEdit;
    if (isEdit) {
      state.editBoard = ChessEngine.getBoard().map((r) => r.slice());
      state.editTurn = ChessEngine.getTurn();
      el.drawerHint.textContent = "Pick a piece (or ✕), tap squares to match your board, then tap Apply.";
      renderPalette();
    } else {
      el.drawerHint.textContent = "Tap a piece, then tap its target square to sync any move.";
    }
    renderMiniBoard();
  }

  function renderMiniBoard() {
    const b = state.editMode && state.editBoard ? state.editBoard : ChessEngine.getBoard();
    const legal = state.editMode ? [] : ChessEngine.getLegalMoves();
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
        if (!state.editMode && sq === state.selectedSq) div.classList.add("sel");
        if (!state.editMode && targets.has(sq)) div.classList.add("legal");
        if (!state.editMode && state.bestMove && sq === state.bestMove.from) div.classList.add("best-from");
        if (!state.editMode && state.bestMove && sq === state.bestMove.to) div.classList.add("best-to");
        const ch = b[r][c];
        if (ch) div.textContent = GLYPH[ch] || ch;
        const coord = document.createElement("span");
        coord.className = "coord";
        coord.textContent = sq;
        div.appendChild(coord);
        div.addEventListener("click", () => state.editMode ? onEditSquareTap(r, c) : onSquareTap(sq));
        el.miniBoard.appendChild(div);
      }
    }
  }

  function onEditSquareTap(r, c) {
    if (!state.editBoard) return;
    if (state.editBrush === "") state.editBoard[r][c] = null;
    else state.editBoard[r][c] = state.editBoard[r][c] === state.editBrush ? null : state.editBrush;
    el.fenInput.value = boardToFen(state.editBoard, state.editTurn);
    renderMiniBoard();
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

  if (el.autoFindBtn) {
    el.autoFindBtn.addEventListener("click", () => {
      if (ChessCamera.autoDetectBoard(el.video)) {
        state.locked = false;
        setStatus("BOARD FOUND · CHECK CORNERS & LOCK", true);
        updateHud();
      } else {
        setStatus("POINT CAMERA AT BOARD & RETRY AUTO FIND", false);
      }
    });
  }

  if (el.aiScanBtn) {
    const cloudScan = async () => {
      if (!ChessCamera.warpBoardToCanvas(el.video, el.warp)) {
        setStatus("ENABLE CAMERA FIRST TO AI-SCAN", false);
        return;
      }
      let key = "";
      try { key = localStorage.getItem("chessVisionApiKey") || ""; } catch (_) {}
      if (!key) {
        key = (window.prompt("Paste an OpenAI (sk-...), xAI (xai-...), or Gemini (AIza...) API key for 1-tap mid-game AI board scanning (stored only on this device):") || "").trim();
        if (!key) return;
        try { localStorage.setItem("chessVisionApiKey", key); } catch (_) {}
      }
      setStatus("AI SCANNING BOARD...", false);
      try {
        const fen = await ChessCamera.aiScanPosition(el.warp, {
          apiKey: key,
          side: state.userSide,
          turn: ChessEngine.getTurn(),
        });
        if (ChessEngine.loadFen(fen)) {
          state.locked = true;
          ChessVision.captureReference(el.warp);
          setStatus("AI BOARD SYNCED · EVALUATING", true);
          recomputeBestMove();
        } else {
          setStatus("AI RETURNED INVALID POSITION — TRY FIX BOARD", false);
        }
      } catch (err) {
        setStatus("AI SCAN FAILED: " + ((err && err.message) || "check key"), false);
      }
    };
  }

  let localScanner = null;
  if (window.ChessScanner) {
    localScanner = ChessScanner.attach({
      video: el.video,
      cloud: () => cloudScan(),
      status: msg => setStatus(msg, false),
      setSide: side => {
        state.playerColor = side;
        updateHud();
        renderMiniBoard();
      },
      closed: () => {
        if (!ChessCamera.isDemoMode() && ChessCamera.warpBoardToCanvas(el.video, el.warp))
          ChessVision.captureReference(el.warp);
      },
      apply: async (fen, side, fromCamera, current) => {
        while (state.thinking) await new Promise(resolve => setTimeout(resolve, 50));
        if (!current()) return null;
        if (!ChessEngine.loadFen(fen)) throw new Error("Could not load the scanned position.");
        state.playerColor = side;
        state.analyzeBothSides = true;
        state.selectedSq = null;
        state.lastSpokenUci = "";
        state.bestMove = null;
        state.editMode = false;
        state.editBoard = null;
        if (!fromCamera) state.autoTrack = false;
        if (ChessCamera.warpBoardToCanvas(el.video, el.warp)) ChessVision.captureReference(el.warp);
        setDrawerMode(false);
        el.fixDrawer.hidden = true;
        state.thinking = true;
        try {
          const best = await ChessEngine.getBestMove(parseInt(el.strengthSel.value, 10) || 2);
          state.bestMove = best;
          setStatus(state.locked ? "BOARD SCANNED · AR READY" : "BOARD SCANNED · ALIGN CORNERS FOR AR", true);
          return best;
        } finally {
          state.thinking = false;
          updateHud();
          renderMiniBoard();
        }
      },
    });
    el.aiScanBtn.addEventListener("click", localScanner.open);
  } else {
    el.aiScanBtn.addEventListener("click", cloudScan);
  }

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
  el.tabPlayBtn.addEventListener("click", () => setDrawerMode(false));
  el.tabEditBtn.addEventListener("click", () => setDrawerMode(true));
  el.editTurnBtn.addEventListener("click", () => {
    state.editTurn = state.editTurn === "w" ? "b" : "w";
    el.fenInput.value = boardToFen(state.editBoard, state.editTurn);
    renderPalette();
  });
  el.clearBoardBtn.addEventListener("click", () => {
    state.editBoard = Array.from({ length: 8 }, () => Array(8).fill(null));
    state.editBoard[7][4] = "K";
    state.editBoard[0][4] = "k";
    el.fenInput.value = boardToFen(state.editBoard, state.editTurn);
    renderMiniBoard();
  });
  el.startPosBtn.addEventListener("click", () => {
    ChessEngine.reset();
    state.editBoard = ChessEngine.getBoard().map((r) => r.slice());
    state.editTurn = "w";
    el.fenInput.value = boardToFen(state.editBoard, state.editTurn);
    renderPalette();
    renderMiniBoard();
  });
  el.applyPosBtn.addEventListener("click", () => {
    const fen = boardToFen(state.editBoard, state.editTurn);
    if (ChessEngine.loadFen(fen)) {
      state.selectedSq = null;
      state.lastSpokenUci = "";
      state.playerColor = state.editTurn;
      ChessCamera.warpBoardToCanvas(el.video, el.warp);
      ChessVision.captureReference(el.warp);
      setDrawerMode(false);
      el.fixDrawer.hidden = true;
      setStatus("MID-GAME LOADED · TRACKING", true);
      recomputeBestMove();
    } else {
      setStatus("NEED BOTH KINGS ON BOARD", false);
    }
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
    state.analyzeBothSides = false;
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
    if (state.autoTrack && state.locked && !state.thinking && !(localScanner && localScanner.isOpen()) && now - state.lastVisionAt > 350) {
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

  // Support 1-tap mid-game links: ?fen=<FEN>&side=w|b
  try {
    const params = new URLSearchParams(window.location.search);
    const fenParam = params.get("fen");
    if (fenParam && ChessEngine.loadFen(fenParam)) {
      const sideParam = params.get("side");
      state.playerColor = (sideParam === "w" || sideParam === "b") ? sideParam : ChessEngine.getTurn();
      setStatus("MID-GAME LOADED · ALIGN CORNERS", true);
    }
  } catch (_) {}

  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  updateHud();
  renderMiniBoard();
  initCamera();
  recomputeBestMove();
  requestAnimationFrame(loop);
})();
