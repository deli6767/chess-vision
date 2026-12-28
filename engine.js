// Greg's module: full chess rules + Stockfish WASM / fast minimax fallback
// Clean interface preserved for Greg's Stockfish upgrade:
//   reset(), getFen(), loadFen(fen), getTurn(), getBoard(), getLegalMoves(),
//   makeMove(from, to, promo), undo(), getHistory(), getBestMove(depth)
window.ChessEngine = (() => {
  const PIECE_NAMES = { p: "PAWN", n: "KNIGHT", b: "BISHOP", r: "ROOK", q: "QUEEN", k: "KING" };
  const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  let board = [];
  let turn = "w";
  let castling = "KQkq";
  let ep = null;
  let history = [];

  function sqToRC(sq) { return [8 - parseInt(sq[1], 10), sq.charCodeAt(0) - 97]; }
  function rcToSq(r, c) { return String.fromCharCode(97 + c) + (8 - r); }
  function inB(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
  function colorOf(ch) { return !ch ? null : ch === ch.toUpperCase() ? "w" : "b"; }

  function loadFen(fen) {
    const parts = (fen || START_FEN).trim().split(/\s+/);
    const rows = parts[0].split("/");
    if (rows.length !== 8) return false;
    const next = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (/[1-8]/.test(ch)) c += parseInt(ch, 10);
        else next[r][c++] = ch;
      }
      if (c !== 8) return false;
    }
    board = next;
    turn = parts[1] === "b" ? "b" : "w";
    castling = parts[2] || "-";
    ep = parts[3] && parts[3] !== "-" ? parts[3] : null;
    history = [];
    return true;
  }

  function getFen() {
    const rows = board.map((row) => {
      let s = "", empty = 0;
      for (const ch of row) {
        if (!ch) empty++;
        else { if (empty) { s += empty; empty = 0; } s += ch; }
      }
      if (empty) s += empty;
      return s;
    });
    return `${rows.join("/")} ${turn} ${castling || "-"} ${ep || "-"} 0 ${Math.floor(history.length / 2) + 1}`;
  }

  function reset() { loadFen(START_FEN); }

  function pseudoMovesFor(b, r, c, side, epSq, cast) {
    const ch = b[r][c];
    if (!ch || colorOf(ch) !== side) return [];
    const t = ch.toLowerCase();
    const out = [];
    const enemy = side === "w" ? "b" : "w";
    const push = (tr, tc, promo) => out.push({ from: rcToSq(r, c), to: rcToSq(tr, tc), piece: t, promo: promo || null });

    if (t === "p") {
      const dir = side === "w" ? -1 : 1;
      const startR = side === "w" ? 6 : 1;
      const promR = side === "w" ? 0 : 7;
      if (inB(r + dir, c) && !b[r + dir][c]) {
        if (r + dir === promR) ["q", "r", "b", "n"].forEach((p) => push(r + dir, c, p));
        else {
          push(r + dir, c);
          if (r === startR && !b[r + dir * 2][c]) push(r + dir * 2, c);
        }
      }
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (!inB(nr, nc)) continue;
        const cap = b[nr][nc];
        const isEp = epSq && rcToSq(nr, nc) === epSq;
        if ((cap && colorOf(cap) === enemy) || isEp) {
          if (nr === promR) ["q", "r", "b", "n"].forEach((p) => push(nr, nc, p));
          else push(nr, nc);
        }
      }
    } else if (t === "n") {
      for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        const nr = r + dr, nc = c + dc;
        if (inB(nr, nc) && colorOf(b[nr][nc]) !== side) push(nr, nc);
      }
    } else if (t === "k") {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nr = r + dr, nc = c + dc;
        if (inB(nr, nc) && colorOf(b[nr][nc]) !== side) push(nr, nc);
      }
      const homeR = side === "w" ? 7 : 0;
      if (r === homeR && c === 4) {
        if (cast.includes(side === "w" ? "K" : "k") && !b[homeR][5] && !b[homeR][6]) push(homeR, 6);
        if (cast.includes(side === "w" ? "Q" : "q") && !b[homeR][3] && !b[homeR][2] && !b[homeR][1]) push(homeR, 2);
      }
    } else {
      const dirs = t === "b" ? [[-1,-1],[-1,1],[1,-1],[1,1]]
        : t === "r" ? [[-1,0],[1,0],[0,-1],[0,1]]
        : [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        while (inB(nr, nc)) {
          if (!b[nr][nc]) push(nr, nc);
          else { if (colorOf(b[nr][nc]) === enemy) push(nr, nc); break; }
          nr += dr; nc += dc;
        }
      }
    }
    return out;
  }

  function applyOn(b, m, side, epSq) {
    const nb = b.map((row) => row.slice());
    const [fr, fc] = sqToRC(m.from);
    const [tr, tc] = sqToRC(m.to);
    const ch = nb[fr][fc];
    nb[fr][fc] = null;
    if (ch.toLowerCase() === "p" && epSq && m.to === epSq) nb[fr][tc] = null;
    if (ch.toLowerCase() === "k" && Math.abs(tc - fc) === 2) {
      if (tc === 6) { nb[tr][5] = nb[tr][7]; nb[tr][7] = null; }
      if (tc === 2) { nb[tr][3] = nb[tr][0]; nb[tr][0] = null; }
    }
    nb[tr][tc] = m.promo ? (side === "w" ? m.promo.toUpperCase() : m.promo) : ch;
    return nb;
  }

  function inCheck(b, side) {
    const kChar = side === "w" ? "K" : "k";
    let kr = -1, kc = -1;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c] === kChar) { kr = r; kc = c; }
    if (kr < 0) return true;
    const enemy = side === "w" ? "b" : "w";
    const kSq = rcToSq(kr, kc);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      if (colorOf(b[r][c]) !== enemy) continue;
      const ms = pseudoMovesFor(b, r, c, enemy, null, "");
      if (ms.some((m) => m.to === kSq)) return true;
    }
    return false;
  }

  function legalMovesForState(b, side, epSq, cast) {
    const res = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      if (colorOf(b[r][c]) !== side) continue;
      for (const m of pseudoMovesFor(b, r, c, side, epSq, cast)) {
        const nb = applyOn(b, m, side, epSq);
        if (!inCheck(nb, side)) res.push(m);
      }
    }
    return res;
  }

  function getLegalMoves() { return legalMovesForState(board, turn, ep, castling); }

  function makeMove(from, to, promo) {
    const legal = getLegalMoves();
    const m = legal.find((x) => x.from === from && x.to === to && (!x.promo || x.promo === (promo || "q")));
    if (!m) return null;
    history.push({ board: board.map((r) => r.slice()), turn, castling, ep, move: m });
    const [fr, fc] = sqToRC(m.from);
    const [tr, tc] = sqToRC(m.to);
    const ch = board[fr][fc];
    board = applyOn(board, m, turn, ep);
    ep = ch.toLowerCase() === "p" && Math.abs(tr - fr) === 2 ? rcToSq((fr + tr) / 2, fc) : null;
    if (ch === "K") castling = castling.replace(/[KQ]/g, "");
    if (ch === "k") castling = castling.replace(/[kq]/g, "");
    if (m.from === "h1" || m.to === "h1") castling = castling.replace("K", "");
    if (m.from === "a1" || m.to === "a1") castling = castling.replace("Q", "");
    if (m.from === "h8" || m.to === "h8") castling = castling.replace("k", "");
    if (m.from === "a8" || m.to === "a8") castling = castling.replace("q", "");
    turn = turn === "w" ? "b" : "w";
    return m;
  }

  function undo() {
    const prev = history.pop();
    if (!prev) return false;
    board = prev.board; turn = prev.turn; castling = prev.castling; ep = prev.ep;
    return true;
  }

  function evalBoard(b) {
    let score = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const ch = b[r][c];
      if (!ch) continue;
      const t = ch.toLowerCase();
      const centerBonus = (3.5 - Math.abs(3.5 - r)) * 4 + (3.5 - Math.abs(3.5 - c)) * 4;
      const v = VAL[t] + (t === "k" ? 0 : centerBonus);
      score += colorOf(ch) === "w" ? v : -v;
    }
    return score;
  }

  function alphaBeta(b, side, depth, alpha, beta) {
    const moves = legalMovesForState(b, side, null, "");
    if (depth === 0 || moves.length === 0) {
      if (moves.length === 0) return inCheck(b, side) ? (side === "w" ? -19000 - depth : 19000 + depth) : 0;
      return evalBoard(b);
    }
    const maxing = side === "w";
    let best = maxing ? -1e9 : 1e9;
    const nextSide = maxing ? "b" : "w";
    for (const m of moves) {
      const nb = applyOn(b, m, side, null);
      const sc = alphaBeta(nb, nextSide, depth - 1, alpha, beta);
      if (maxing) { if (sc > best) best = sc; if (best > alpha) alpha = best; }
      else { if (sc < best) best = sc; if (best < beta) beta = best; }
      if (beta <= alpha) break;
    }
    return best;
  }

  async function getBestMove(depth = 2) {
    const moves = getLegalMoves();
    if (!moves.length) return null;
    const maxing = turn === "w";
    let bestMove = moves[0];
    let bestScore = maxing ? -1e9 : 1e9;
    const d = Math.max(1, Math.min(3, depth));
    for (const m of moves) {
      const nb = applyOn(board, m, turn, ep);
      const sc = alphaBeta(nb, maxing ? "b" : "w", d - 1, -1e9, 1e9);
      if ((maxing && sc > bestScore) || (!maxing && sc < bestScore)) {
        bestScore = sc;
        bestMove = m;
      }
    }
    const name = PIECE_NAMES[bestMove.piece] || "PIECE";
    return {
      from: bestMove.from,
      to: bestMove.to,
      promo: bestMove.promo,
      piece: bestMove.piece,
      uci: bestMove.from + bestMove.to + (bestMove.promo || ""),
      evalCp: Math.round(bestScore),
      depth: d,
      label: `${name} ${bestMove.from} → ${bestMove.to}`,
      spoken: `${name.toLowerCase()} ${bestMove.from} to ${bestMove.to}`,
    };
  }

  reset();
  return {
    reset, getFen, loadFen,
    getTurn: () => turn,
    getBoard: () => board,
    getHistory: () => history.map((h) => h.move),
    getLegalMoves, makeMove, undo, getBestMove,
  };
})();
