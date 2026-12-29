// Free mid-game scanning. Camera frames and uploaded photos stay on the device.
(() => {
  const glyph = { K:"♔", Q:"♕", R:"♖", B:"♗", N:"♘", P:"♙", k:"♚", q:"♛", r:"♜", b:"♝", n:"♞", p:"♟" };
  const names = { p:"pawn", n:"knight", b:"bishop", r:"rook", q:"queen", k:"king" };
  let worker = null, pending = null;

  function parse(placement) {
    const out = [];
    for (const row of placement.split("/"))
      for (const ch of row)
        if (/[1-8]/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push(null);
        else out.push(ch);
    return out;
  }
  function placement(board) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let s = "", empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = board[r * 8 + c];
        if (!p) empty++;
        else { if (empty) s += empty; s += p; empty = 0; }
      }
      rows.push(s + (empty || ""));
    }
    return rows.join("/");
  }
  const isWhite = p => !!p && p === p.toUpperCase();

  function attacked(board, target, white) {
    const tr = target >> 3, tc = target & 7;
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p || isWhite(p) !== white) continue;
      const dr = tr - (i >> 3), dc = tc - (i & 7);
      const ar = Math.abs(dr), ac = Math.abs(dc);
      const t = p.toLowerCase();
      if (t === "p" && dr === (white ? -1 : 1) && ac === 1) return true;
      if (t === "n" && ((ar === 2 && ac === 1) || (ar === 1 && ac === 2))) return true;
      if (t === "k" && Math.max(ar, ac) === 1) return true;
      const straight = (dr === 0 && dc !== 0) || (dc === 0 && dr !== 0);
      const diagonal = ar === ac && ar !== 0;
      if ((straight && (t === "r" || t === "q")) || (diagonal && (t === "b" || t === "q"))) {
        const sr = Math.sign(dr), sc = Math.sign(dc);
        let r = (i >> 3) + sr, c = (i & 7) + sc, blocked = false;
        while (r !== tr || c !== tc) {
          if (board[r * 8 + c]) { blocked = true; break; }
          r += sr; c += sc;
        }
        if (!blocked) return true;
      }
    }
    return false;
  }

  function checks(board) {
    const wk = board.indexOf("K"), bk = board.indexOf("k");
    return {
      w: wk >= 0 && attacked(board, wk, false),
      b: bk >= 0 && attacked(board, bk, true),
    };
  }

  function validate(board, turn) {
    if (board.filter(p => p === "K").length !== 1 || board.filter(p => p === "k").length !== 1)
      return "Could not find exactly one king for each side. Scan again or correct the pieces.";
    for (const white of [true, false]) {
      const side = board.filter(p => p && isWhite(p) === white);
      if (side.length > 16 || side.filter(p => p.toLowerCase() === "p").length > 8)
        return "Too many pieces were detected for one side. Scan again or correct the pieces.";
    }
    for (let i = 0; i < 8; i++) {
      if ([board[i], board[56 + i]].some(p => p && p.toLowerCase() === "p"))
        return "A pawn was detected on the first or last rank. Scan again or correct the pieces.";
    }
    const c = checks(board);
    if (c.w && c.b) return "Both kings appear to be in check. Correct the pieces or scan again.";
    if (c[turn === "w" ? "b" : "w"])
      return "The other side is in check. Change whose turn it is or correct the pieces.";
    return "";
  }

  function cancelWorker() {
    if (worker) worker.terminate();
    worker = null;
    if (pending) { pending(null); pending = null; }
  }

  // Antialiased separable bilinear resampling matches the model's reference input.
  function resize(source, width, height) {
    const n = 644;
    if (width === n && height === n) {
      const c = document.createElement("canvas");
      c.width = c.height = n;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(source, 0, 0);
      return ctx.getImageData(0, 0, n, n).data;
    }
    // Bound memory use for very large uploaded photos.
    let scale = Math.min(1, 2048 / Math.max(width, height));
    let w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const src = document.createElement("canvas");
    src.width = w; src.height = h;
    const sctx = src.getContext("2d", { willReadFrequently: true });
    sctx.fillStyle = "#000";
    sctx.fillRect(0, 0, w, h);
    sctx.drawImage(source, 0, 0, w, h);
    const data = sctx.getImageData(0, 0, w, h).data;

    function weights(size) {
      const result = [];
      const ratio = size / n, filter = Math.max(1, ratio);
      for (let i = 0; i < n; i++) {
        const center = (i + 0.5) * ratio;
        const start = Math.max(0, Math.floor(center - filter + 0.5));
        const end = Math.min(size, Math.floor(center + filter + 0.5));
        const inds = [], vals = [];
        let sum = 0;
        for (let j = start; j < end; j++) {
          const v = Math.max(0, 1 - Math.abs((j - center + 0.5) / filter));
          if (v > 0) { inds.push(j); vals.push(v); sum += v; }
        }
        result.push({ inds, vals: vals.map(v => v / (sum || 1)) });
      }
      return result;
    }

    const temp = new Float32Array(n * h * 3);
    const wx = weights(w), wy = weights(h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < n; x++) {
        const wt = wx[x];
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < wt.inds.length; k++) {
          const p = (y * w + wt.inds[k]) * 4, v = wt.vals[k];
          r += data[p] * v; g += data[p+1] * v; b += data[p+2] * v;
        }
        const o = (y * n + x) * 3;
        temp[o] = r; temp[o+1] = g; temp[o+2] = b;
      }
    }
    const out = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++) {
      const wt = wy[y];
      for (let x = 0; x < n; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < wt.inds.length; k++) {
          const p = (wt.inds[k] * n + x) * 3, v = wt.vals[k];
          r += temp[p] * v; g += temp[p+1] * v; b += temp[p+2] * v;
        }
        const o = (y * n + x) * 4;
        out[o] = r; out[o+1] = g; out[o+2] = b; out[o+3] = 255;
      }
    }
    return out;
  }

  function recognize(rgba) {
    if (!worker) worker = new Worker("scan-worker.js", { type: "module" });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending = null;
        cancelWorker();
        reject(new Error("Scanning took too long. Please try again."));
      }, 120000);
      pending = result => {
        clearTimeout(timer);
        resolve(result);
      };
      const finish = () => { clearTimeout(timer); pending = null; };
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") {
          if (typeof hooksOnProgress === "function") hooksOnProgress(data.message);
        } else if (data.type === "result") {
          finish(); resolve(data);
        } else if (data.type === "error") {
          finish(); reject(new Error(data.message));
        }
      };
      worker.onerror = () => {
        finish();
        cancelWorker();
        reject(new Error("Could not start board recognition in this browser."));
      };
      worker.postMessage({ size: 644, rgba: rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba) });
    });
  }
  let hooksOnProgress = null;

  function attach(h) {
    const dialog = document.createElement("div");
    dialog.id = "localScanDialog";
    dialog.className = "local-scan";
    dialog.hidden = true;
    dialog.innerHTML = `
      <section class="local-scan-card" role="dialog" aria-modal="true" aria-labelledby="localScanTitle">
        <div class="drawer-head">
          <h3 id="localScanTitle">Scan board</h3>
          <button type="button" class="chip" data-a="close">CLOSE</button>
        </div>
        <p class="local-scan-status" role="status" aria-live="polite"></p>
        <div class="local-scan-content" hidden>
          <div class="local-scan-result" aria-live="polite"></div>
          <div class="mini-board local-scan-board" aria-label="Recognized chessboard"></div>
          <div class="local-scan-row">
            <label>Turn
              <select data-a="turn" aria-label="Whose turn">
                <option value="w">White</option><option value="b">Black</option>
              </select>
            </label>
            <button type="button" class="chip" data-a="flip">FLIP VIEW</button>
            <button type="button" class="chip" data-a="edit">CORRECT PIECES</button>
          </div>
          <div class="local-scan-edit" hidden>
            <p class="hint">Choose a piece, then tap a square to replace what is there.</p>
            <div class="piece-palette" data-a="palette"></div>
            <label class="hint"><input type="checkbox" data-a="castling"> Allow castling if the king and rooks haven't moved</label>
            <button type="button" class="btn btn-primary" data-a="apply">ANALYZE CORRECTED BOARD</button>
          </div>
        </div>
        <div class="local-scan-row local-scan-actions">
          <button type="button" class="btn" data-a="camera">SCAN CAMERA</button>
          <button type="button" class="btn" data-a="photo">CHOOSE PHOTO</button>
          <input type="file" accept="image/*" data-a="file" hidden>
        </div>
        <p class="hint">Images are read on your device. The first scan downloads about 50 MB; later scans reuse the model.</p>
        <details class="local-scan-more">
          <summary>Other scanning options</summary>
          <button type="button" class="chip" data-a="cloud">USE OPTIONAL AI SCAN WITH API KEY</button>
          <p class="hint">Recognition model: <a href="https://huggingface.co/joelseytre/chessq-lite" target="_blank" rel="noopener">ChessQ</a> by Joël Seytre, under the <a href="licenses/chessq-LICENSE.txt" target="_blank" rel="noopener">PolyForm Noncommercial 1.0.0 license</a>.</p>
        </details>
      </section>`;
    document.getElementById("app").appendChild(dialog);
    const q = a => dialog.querySelector(`[data-a="${a}"]`);
    const status = dialog.querySelector(".local-scan-status");
    const content = dialog.querySelector(".local-scan-content");
    const boardEl = dialog.querySelector(".local-scan-board");
    const resultEl = dialog.querySelector(".local-scan-result");
    let scan = null, token = 0, editing = false, brush = "P", previousFocus = null;

    function say(text) { status.textContent = text; }

    for (const p of ["K","Q","R","B","N","P","k","q","r","b","n","p",""]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "pal-btn"; b.textContent = p ? glyph[p] : "✕";
      b.title = p ? `${isWhite(p) ? "White" : "Black"} ${names[p.toLowerCase()]}` : "Erase square";
      b.setAttribute("aria-label", b.title);
      b.dataset.piece = p;
      b.addEventListener("click", () => { brush = p; renderPalette(); });
      q("palette").appendChild(b);
    }
    function renderPalette() {
      for (const b of q("palette").children) b.classList.toggle("active", b.dataset.piece === brush);
    }

    function render() {
      if (!scan) return;
      boardEl.innerHTML = "";
      for (let v = 0; v < 64; v++) {
        const i = scan.side === "b" ? 63 - v : v;
        const r = i >> 3, c = i & 7;
        const sq = "abcdefgh"[c] + (8-r);
        const p = scan.board[i];
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "sq " + ((r+c)%2 === 0 ? "light" : "dark");
        cell.dataset.square = sq;
        if (scan.best && (scan.best.from === sq || scan.best.to === sq)) cell.classList.add("best-to");
        if (!editing && scan.confidence && scan.confidence[i] < 0.65 && p) cell.classList.add("scan-uncertain");
        cell.setAttribute("aria-label", `${sq}: ${p ? (isWhite(p) ? "White " : "Black ") + names[p.toLowerCase()] : "empty"}`);
        if (p) {
          const ns = "http://www.w3.org/2000/svg";
          const svg = document.createElementNS(ns, "svg");
          svg.setAttribute("viewBox", "0 0 40 40");
          svg.setAttribute("aria-hidden", "true");
          svg.classList.add("scan-piece");
          const text = document.createElementNS(ns, "text");
          text.setAttribute("x", "20");
          text.setAttribute("y", "31");
          text.setAttribute("text-anchor", "middle");
          text.setAttribute("font-size", "32");
          text.setAttribute("fill", isWhite(p) ? "#ffffff" : "#111111");
          text.setAttribute("stroke", isWhite(p) ? "#222222" : "#222222");
          text.setAttribute("stroke-width", isWhite(p) ? "1.2" : "0.4");
          text.setAttribute("paint-order", "stroke");
          text.textContent = glyph[p.toLowerCase()] + "\uFE0E";
          svg.appendChild(text);
          cell.appendChild(svg);
        }
        const coord = document.createElement("span");
        coord.className = "coord"; coord.textContent = sq;
        cell.appendChild(coord);
        cell.addEventListener("click", () => {
          if (!editing || !scan) return;
          scan.board[i] = brush || null;
          if (scan.confidence) scan.confidence[i] = 1;
          scan.dirty = true;
          scan.best = null;
          resultEl.textContent = "Analyze the corrected board to get a new move.";
          say("Edit the pieces, then analyze the board.");
          render();
        });
        boardEl.appendChild(cell);
      }
      q("turn").value = scan.turn;
    }

    function castleRights(board) {
      let s = "";
      if (board[60] === "K") {
        if (board[63] === "R") s += "K";
        if (board[56] === "R") s += "Q";
      }
      if (board[4] === "k") {
        if (board[7] === "r") s += "k";
        if (board[0] === "r") s += "q";
      }
      return s || "-";
    }

    async function analyze() {
      if (!scan) return;
      const current = scan, myToken = ++token;
      const error = validate(current.board, current.turn);
      current.best = null;
      if (error) {
        resultEl.textContent = "";
        say(error);
        setEditing(true);
        render();
        return;
      }
      const fen = `${placement(current.board)} ${current.turn} ${q("castling").checked ? castleRights(current.board) : "-"} - 0 1`;
      current.dirty = false;
      say("Finding the best move…");
      resultEl.textContent = "";
      render();
      try {
        const best = await h.apply(fen, current.side, current.source === "camera", () => token === myToken && !dialog.hidden);
        if (token !== myToken || dialog.hidden) return;
        current.best = best;
        if (best) {
          const ev = (best.evalCp / 100).toFixed(1);
          resultEl.textContent = `${best.label.replace(" -> ", " → ")}   ·   ${best.evalCp >= 0 ? "+" : ""}${ev}`;
        } else {
          resultEl.textContent = checks(current.board)[current.turn] ? "Checkmate" : "Stalemate";
        }
        say(current.confidence && current.board.some((p, i) => p && current.confidence[i] < 0.65)
            ? "Check that the pieces match your board. Uncertain pieces have an orange outline."
            : "Check that the pieces match your board and confirm whose turn it is.");
        render();
      } catch (e) {
        if (token === myToken && !dialog.hidden) say((e && e.message) || "Could not analyze this position.");
      }
    }

    function setEditing(on) {
      editing = on;
      dialog.querySelector(".local-scan-edit").hidden = !on;
      q("edit").textContent = on ? "HIDE EDITOR" : "CORRECT PIECES";
      renderPalette();
    }

    async function run(kind, file) {
      if (pending) cancelWorker();
      const myToken = ++token;
      scan = null;
      content.hidden = true;
      setEditing(false);
      q("castling").checked = false;
      say(kind === "camera" ? "Capturing the board…" : "Opening photo…");
      try {
        let source, w, ht;
        if (kind === "camera") {
          const video = h.video;
          if (ChessCamera.isDemoMode() || !video.videoWidth || video.readyState < 2) {
            say("Enable your camera, or choose a photo that shows the whole chessboard.");
            return;
          }
          source = document.createElement("canvas");
          w = video.videoWidth; ht = video.videoHeight;
          source.width = w; source.height = ht;
          source.getContext("2d").drawImage(video, 0, 0, w, ht);
        } else {
          const url = URL.createObjectURL(file);
          try {
            source = new Image();
            source.src = url;
            await source.decode();
          } finally { URL.revokeObjectURL(url); }
          w = source.naturalWidth; ht = source.naturalHeight;
        }
        await new Promise(r => setTimeout(r, 0));
        if (token !== myToken || dialog.hidden) return;
        const rgba = resize(source, w, ht);
        if (token !== myToken || dialog.hidden) return;
        hooksOnProgress = msg => { if (token === myToken && !dialog.hidden) say(msg); };
        const result = await recognize(rgba);
        if (!result || token !== myToken || dialog.hidden) return;
        const c = checks(result.board);
        let turn = result.side;
        if (c.w !== c.b) turn = c.w ? "w" : "b";
        else if (placement(result.board) === "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR") turn = "w";
        scan = { board: result.board, confidence: result.confidence, side: result.side, turn, source: kind, best: null };
        content.hidden = false;
        await analyze();
      } catch (e) {
        if (token === myToken && !dialog.hidden) say((e && e.message) || "Could not scan the image.");
      }
    }

    function open() {
      previousFocus = document.activeElement;
      dialog.hidden = false;
      q("close").focus();
      run("camera");
    }
    function close() {
      if (dialog.hidden) return;
      const incomplete = scan && scan.dirty;
      token++;
      if (pending) cancelWorker();
      dialog.hidden = true;
      if (previousFocus && previousFocus.focus) previousFocus.focus();
      if (scan) {
        if (incomplete) h.status("SCAN EDITS NOT APPLIED");
      }
      scan = null;
      h.closed();
    }

    q("close").addEventListener("click", close);
    document.addEventListener("keydown", e => {
      if (dialog.hidden) return;
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const items = Array.from(dialog.querySelectorAll("button, select, input, summary, a[href]"))
          .filter(x => !x.disabled && x.getClientRects().length);
        if (!items.length) return;
        if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items[items.length-1].focus(); }
        else if (!e.shiftKey && document.activeElement === items[items.length-1]) { e.preventDefault(); items[0].focus(); }
      }
    });
    q("camera").addEventListener("click", () => run("camera"));
    q("photo").addEventListener("click", () => q("file").click());
    q("file").addEventListener("change", () => {
      const file = q("file").files[0];
      q("file").value = "";
      if (file) run("photo", file);
    });
    q("turn").addEventListener("change", () => {
      if (!scan) return;
      scan.turn = q("turn").value;
      analyze();
    });
    q("flip").addEventListener("click", () => {
      if (!scan) return;
      scan.side = scan.side === "w" ? "b" : "w";
      h.setSide(scan.side);
      render();
    });
    q("edit").addEventListener("click", () => { setEditing(!editing); render(); });
    q("apply").addEventListener("click", analyze);
    q("castling").addEventListener("change", () => {
      if (!scan) return;
      scan.dirty = true;
      scan.best = null;
      resultEl.textContent = "Analyze the corrected board to get a new move.";
      render();
    });
    q("cloud").addEventListener("click", () => { close(); h.cloud(); });

    const fallback = document.querySelector(".fallback-actions");
    if (fallback) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn"; b.textContent = "CHOOSE PHOTO";
      b.addEventListener("click", () => {
        previousFocus = document.activeElement;
        dialog.hidden = false;
        content.hidden = true;
        scan = null;
        say("Choose a photo that shows the whole chessboard.");
      });
      fallback.appendChild(b);
    }
    return { open, isOpen: () => !dialog.hidden };
  }

  window.ChessScanner = { attach };
})();
