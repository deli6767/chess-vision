// Chess Vision AR — Full Legal Chess Rules + Stockfish Worker (with instant PeSTO Alpha-Beta/Quiescence Worker fallback)
// Preserves exact window.ChessEngine interface:
//   reset(), getFen(), loadFen(fen), getTurn(), getBoard(), getLegalMoves(),
//   makeMove(from, to, promo), undo(), getHistory(), getBestMove(depth)
window.ChessEngine = (() => {
  "use strict";

  const FILES = "abcdefgh";
  const PIECE_NAMES = { p: "PAWN", n: "KNIGHT", b: "BISHOP", r: "ROOK", q: "QUEEN", k: "KING" };
  const PIECE_SPEECH = { p: "Pawn", n: "Knight", b: "Bishop", r: "Rook", q: "Queen", k: "King" };
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const CHAR_TO_PC = { P:1, N:2, B:3, R:4, Q:5, K:6, p:9, n:10, b:11, r:12, q:13, k:14 };
  const PC_TO_CHAR = { 1:"P", 2:"N", 3:"B", 4:"R", 5:"Q", 6:"K", 9:"p", 10:"n", 11:"b", 12:"r", 13:"q", 14:"k" };
  const pieceColor = (p) => (p === 0 ? 0 : (p < 8 ? 1 : -1));
  const pieceType = (p) => p & 7;
  const sqToAlg = (sq) => FILES[sq & 7] + (8 - (sq >> 3));
  const algToSq = (alg) => {
    if (!alg || alg.length < 2) return -1;
    const f = FILES.indexOf(alg[0].toLowerCase());
    const r = 8 - parseInt(alg[1], 10);
    return (f < 0 || r < 0 || r > 7) ? -1 : (r << 3) | f;
  };

  class ChessState {
    constructor(fen) {
      this.board = new Uint8Array(64);
      this.turn = 1;
      this.castle = 15;
      this.ep = -1;
      this.halfmove = 0;
      this.fullmove = 1;
      this.history = [];
      this.loadFen(fen || START_FEN);
    }

    loadFen(fen) {
      const parts = (fen || START_FEN).trim().split(/\s+/);
      const rows = parts[0].split("/");
      if (rows.length !== 8) return false;
      const next = new Uint8Array(64);
      for (let r = 0; r < 8; r++) {
        let f = 0;
        for (const ch of rows[r]) {
          if (ch >= "1" && ch <= "8") f += parseInt(ch, 10);
          else {
            if (!CHAR_TO_PC[ch] || f > 7) return false;
            next[(r << 3) | f] = CHAR_TO_PC[ch];
            f++;
          }
        }
        if (f !== 8) return false;
      }
      this.board = next;
      this.turn = parts[1] === "b" ? -1 : 1;
      this.castle = 0;
      const cs = parts[2] || "-";
      if (cs.includes("K")) this.castle |= 1;
      if (cs.includes("Q")) this.castle |= 2;
      if (cs.includes("k")) this.castle |= 4;
      if (cs.includes("q")) this.castle |= 8;
      this.ep = parts[3] && parts[3] !== "-" ? algToSq(parts[3]) : -1;
      this.halfmove = parseInt(parts[4] || "0", 10) || 0;
      this.fullmove = parseInt(parts[5] || "1", 10) || 1;
      this.history = [];
      return true;
    }

    fen() {
      let out = "";
      for (let r = 0; r < 8; r++) {
        let empty = 0;
        for (let f = 0; f < 8; f++) {
          const p = this.board[(r << 3) | f];
          if (!p) empty++;
          else {
            if (empty) { out += empty; empty = 0; }
            out += PC_TO_CHAR[p];
          }
        }
        if (empty) out += empty;
        if (r < 7) out += "/";
      }
      let cs = "";
      if (this.castle & 1) cs += "K";
      if (this.castle & 2) cs += "Q";
      if (this.castle & 4) cs += "k";
      if (this.castle & 8) cs += "q";
      return `${out} ${this.turn === 1 ? "w" : "b"} ${cs || "-"} ${this.ep >= 0 ? sqToAlg(this.ep) : "-"} ${this.halfmove} ${this.fullmove}`;
    }

    kingSq(side) {
      const target = side === 1 ? 6 : 14;
      for (let i = 0; i < 64; i++) if (this.board[i] === target) return i;
      return -1;
    }

    isSquareAttacked(sq, bySide) {
      const r = sq >> 3, f = sq & 7, b = this.board;
      const pP = bySide === 1 ? 1 : 9, pN = bySide === 1 ? 2 : 10, pB = bySide === 1 ? 3 : 11;
      const pR = bySide === 1 ? 4 : 12, pQ = bySide === 1 ? 5 : 13, pK = bySide === 1 ? 6 : 14;
      const pr = r + (bySide === 1 ? 1 : -1);
      if (pr >= 0 && pr < 8) {
        if (f > 0 && b[(pr << 3) | (f - 1)] === pP) return true;
        if (f < 7 && b[(pr << 3) | (f + 1)] === pP) return true;
      }
      const nd = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
      for (let i = 0; i < 8; i++) {
        const nr = r + nd[i][0], nf = f + nd[i][1];
        if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8 && b[(nr << 3) | nf] === pN) return true;
      }
      for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
        if (!dr && !df) continue;
        const nr = r + dr, nf = f + df;
        if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8 && b[(nr << 3) | nf] === pK) return true;
      }
      const ortho = [[-1,0],[1,0],[0,-1],[0,1]];
      for (let i = 0; i < 4; i++) {
        let nr = r + ortho[i][0], nf = f + ortho[i][1];
        while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
          const p = b[(nr << 3) | nf];
          if (p) { if (p === pR || p === pQ) return true; break; }
          nr += ortho[i][0]; nf += ortho[i][1];
        }
      }
      const diag = [[-1,-1],[-1,1],[1,-1],[1,1]];
      for (let i = 0; i < 4; i++) {
        let nr = r + diag[i][0], nf = f + diag[i][1];
        while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
          const p = b[(nr << 3) | nf];
          if (p) { if (p === pB || p === pQ) return true; break; }
          nr += diag[i][0]; nf += diag[i][1];
        }
      }
      return false;
    }

    inCheck(side = this.turn) {
      const ksq = this.kingSq(side);
      return ksq >= 0 && this.isSquareAttacked(ksq, -side);
    }

    generatePseudoMoves(capturesOnly = false) {
      const moves = [], b = this.board, side = this.turn;
      for (let sq = 0; sq < 64; sq++) {
        const p = b[sq];
        if (!p || pieceColor(p) !== side) continue;
        const t = pieceType(p), r = sq >> 3, f = sq & 7;
        if (t === 1) {
          const dir = side === 1 ? -1 : 1, startR = side === 1 ? 6 : 1, promoR = side === 1 ? 0 : 7;
          const nr = r + dir;
          if (!capturesOnly && nr >= 0 && nr < 8 && !b[(nr << 3) | f]) {
            const to = (nr << 3) | f;
            if (nr === promoR) { for (const pr of [5, 4, 3, 2]) moves.push({ from: sq, to, promo: pr }); }
            else {
              moves.push({ from: sq, to });
              if (r === startR && !b[((r + dir * 2) << 3) | f]) moves.push({ from: sq, to: ((r + dir * 2) << 3) | f, dbl: true });
            }
          }
          for (const df of [-1, 1]) {
            const nf = f + df;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            const to = (nr << 3) | nf, cap = b[to];
            if (cap && pieceColor(cap) === -side) {
              if (nr === promoR) { for (const pr of [5, 4, 3, 2]) moves.push({ from: sq, to, cap, promo: pr }); }
              else moves.push({ from: sq, to, cap });
            } else if (to === this.ep) {
              moves.push({ from: sq, to, ep: true, cap: side === 1 ? 9 : 1 });
            }
          }
        } else if (t === 2) {
          const nd = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
          for (let i = 0; i < 8; i++) {
            const nr = r + nd[i][0], nf = f + nd[i][1];
            if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
            const to = (nr << 3) | nf, cap = b[to];
            if (!cap) { if (!capturesOnly) moves.push({ from: sq, to }); }
            else if (pieceColor(cap) === -side) moves.push({ from: sq, to, cap });
          }
        } else if (t === 6) {
          for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
            if (!dr && !df) continue;
            const nr = r + dr, nf = f + df;
            if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
            const to = (nr << 3) | nf, cap = b[to];
            if (!cap) { if (!capturesOnly) moves.push({ from: sq, to }); }
            else if (pieceColor(cap) === -side) moves.push({ from: sq, to, cap });
          }
          if (!capturesOnly) {
            if (side === 1 && sq === 60) {
              if ((this.castle & 1) && !b[61] && !b[62] && b[63] === 4 &&
                  !this.isSquareAttacked(60, -1) && !this.isSquareAttacked(61, -1) && !this.isSquareAttacked(62, -1))
                moves.push({ from: 60, to: 62, castle: "K" });
              if ((this.castle & 2) && !b[59] && !b[58] && !b[57] && b[56] === 4 &&
                  !this.isSquareAttacked(60, -1) && !this.isSquareAttacked(59, -1) && !this.isSquareAttacked(58, -1))
                moves.push({ from: 60, to: 58, castle: "Q" });
            } else if (side === -1 && sq === 4) {
              if ((this.castle & 4) && !b[5] && !b[6] && b[7] === 12 &&
                  !this.isSquareAttacked(4, 1) && !this.isSquareAttacked(5, 1) && !this.isSquareAttacked(6, 1))
                moves.push({ from: 4, to: 6, castle: "k" });
              if ((this.castle & 8) && !b[3] && !b[2] && !b[1] && b[0] === 12 &&
                  !this.isSquareAttacked(4, 1) && !this.isSquareAttacked(3, 1) && !this.isSquareAttacked(2, 1))
                moves.push({ from: 4, to: 2, castle: "q" });
            }
          }
        } else {
          const dirs = t === 3 ? [[-1,-1],[-1,1],[1,-1],[1,1]]
            : t === 4 ? [[-1,0],[1,0],[0,-1],[0,1]]
            : [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
          for (let i = 0; i < dirs.length; i++) {
            let nr = r + dirs[i][0], nf = f + dirs[i][1];
            while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
              const to = (nr << 3) | nf, cap = b[to];
              if (!cap) { if (!capturesOnly) moves.push({ from: sq, to }); }
              else { if (pieceColor(cap) === -side) moves.push({ from: sq, to, cap }); break; }
              nr += dirs[i][0]; nf += dirs[i][1];
            }
          }
        }
      }
      return moves;
    }

    makeMove(m) {
      const b = this.board, moved = b[m.from];
      const undo = { m, moved, captured: b[m.to], castle: this.castle, ep: this.ep, halfmove: this.halfmove, fullmove: this.fullmove };
      b[m.from] = 0;
      b[m.to] = m.promo ? ((this.turn === 1 ? 0 : 8) | m.promo) : moved;
      if (m.ep) {
        const capSq = m.to + (this.turn === 1 ? 8 : -8);
        undo.epCapSq = capSq; undo.captured = b[capSq]; b[capSq] = 0;
      }
      if (m.castle) {
        if (m.castle === "K") { b[63] = 0; b[61] = 4; }
        else if (m.castle === "Q") { b[56] = 0; b[59] = 4; }
        else if (m.castle === "k") { b[7] = 0; b[5] = 12; }
        else if (m.castle === "q") { b[0] = 0; b[3] = 12; }
      }
      if (m.from === 60 || m.to === 60) this.castle &= ~3;
      if (m.from === 4 || m.to === 4) this.castle &= ~12;
      if (m.from === 63 || m.to === 63) this.castle &= ~1;
      if (m.from === 56 || m.to === 56) this.castle &= ~2;
      if (m.from === 7 || m.to === 7) this.castle &= ~4;
      if (m.from === 0 || m.to === 0) this.castle &= ~8;
      this.ep = m.dbl ? ((m.from + m.to) >> 1) : -1;
      if (pieceType(moved) === 1 || undo.captured) this.halfmove = 0; else this.halfmove++;
      if (this.turn === -1) this.fullmove++;
      this.turn = -this.turn;
      this.history.push(undo);
      return undo;
    }

    unmakeMove() {
      const undo = this.history.pop();
      if (!undo) return null;
      const b = this.board, m = undo.m;
      this.turn = -this.turn;
      this.castle = undo.castle; this.ep = undo.ep;
      this.halfmove = undo.halfmove; this.fullmove = undo.fullmove;
      b[m.from] = undo.moved;
      if (m.ep) { b[m.to] = 0; b[undo.epCapSq] = undo.captured; }
      else b[m.to] = undo.captured;
      if (m.castle) {
        if (m.castle === "K") { b[61] = 0; b[63] = 4; }
        else if (m.castle === "Q") { b[59] = 0; b[56] = 4; }
        else if (m.castle === "k") { b[5] = 0; b[7] = 12; }
        else if (m.castle === "q") { b[3] = 0; b[0] = 12; }
      }
      return undo;
    }

    legalMoves(capturesOnly = false) {
      const pseudo = this.generatePseudoMoves(capturesOnly), legal = [], mover = this.turn;
      for (let i = 0; i < pseudo.length; i++) {
        this.makeMove(pseudo[i]);
        if (!this.inCheck(mover)) legal.push(pseudo[i]);
        this.unmakeMove();
      }
      return legal;
    }

    moveToUci(m) {
      const pMap = { 2:"n", 3:"b", 4:"r", 5:"q" };
      return sqToAlg(m.from) + sqToAlg(m.to) + (m.promo ? pMap[m.promo] : "");
    }

    toUiMove(m) {
      const pMap = { 2:"n", 3:"b", 4:"r", 5:"q" };
      const pt = pieceType(this.board[m.from]);
      const piece = ["", "p", "n", "b", "r", "q", "k"][pt] || "p";
      return {
        from: sqToAlg(m.from),
        to: sqToAlg(m.to),
        piece,
        promo: m.promo ? pMap[m.promo] : null,
        castle: m.castle || null,
        ep: !!m.ep,
        cap: !!m.cap,
        uci: this.moveToUci(m),
      };
    }
  }

  // --- PeSTO Tapered Evaluation + Iterative Deepening Alpha-Beta + Quiescence ---
  const MAT_MG = [0, 82, 337, 365, 477, 1025, 0];
  const MAT_EG = [0, 94, 281, 297, 512, 936, 0];
  const PST_P = [0,0,0,0,0,0,0,0,50,50,50,50,50,50,50,50,12,12,22,32,32,22,12,12,6,6,12,27,27,12,6,6,0,0,4,24,24,4,0,0,5,-4,-10,2,2,-10,-4,5,5,10,10,-22,-22,10,10,5,0,0,0,0,0,0,0,0];
  const PST_N = [-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,2,2,0,-20,-40,-30,2,12,16,16,12,2,-30,-30,6,16,22,22,16,6,-30,-30,2,16,22,22,16,2,-30,-30,6,12,16,16,12,6,-30,-40,-20,0,6,6,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50];
  const PST_B = [-20,-10,-10,-10,-10,-10,-10,-20,-10,2,0,0,0,0,2,-10,-10,4,8,12,12,8,4,-10,-10,6,8,14,14,8,6,-10,-10,2,12,14,14,12,2,-10,-10,10,10,12,12,10,10,-10,-10,6,0,0,0,0,6,-10,-20,-10,-10,-10,-10,-10,-10,-20];
  const PST_R = [0,0,2,4,4,2,0,0,8,14,14,14,14,14,14,8,-4,0,0,0,0,0,0,-4,-4,0,0,0,0,0,0,-4,-4,0,0,0,0,0,0,-4,-4,0,0,0,0,0,0,-4,-4,0,0,0,0,0,0,-4,0,0,4,8,8,4,0,0];
  const PST_Q = [-20,-10,-10,-5,-5,-10,-10,-20,-10,0,2,0,0,0,0,-10,-10,2,6,6,6,6,0,-10,-5,0,6,8,8,6,0,-5,0,0,6,8,8,6,0,-5,-10,4,6,6,6,6,0,-10,-10,0,4,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20];
  const PST_K_MG = [-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-20,-30,-30,-40,-40,-30,-30,-20,-10,-20,-20,-20,-20,-20,-20,-10,20,20,0,0,0,0,20,20,20,32,12,0,0,12,32,20];
  const PST_K_EG = [-50,-30,-20,-20,-20,-20,-30,-50,-30,-10,0,0,0,0,-10,-30,-20,0,15,22,22,15,0,-20,-20,0,22,30,30,22,0,-20,-20,0,22,30,30,22,0,-20,-20,0,15,22,22,15,0,-20,-30,-10,0,0,0,0,-10,-30,-50,-30,-20,-20,-20,-20,-30,-50];
  const PST = [null, PST_P, PST_N, PST_B, PST_R, PST_Q, PST_K_MG];

  function evaluate(st) {
    const b = st.board, phaseW = [0, 0, 1, 1, 2, 4, 0];
    let mg = 0, eg = 0, phase = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (!p) continue;
      const t = pieceType(p), w = p < 8;
      const idx = w ? sq : ((7 - (sq >> 3)) << 3) | (sq & 7);
      const s = w ? 1 : -1;
      phase += phaseW[t];
      mg += s * (MAT_MG[t] + (t === 6 ? PST_K_MG[idx] : PST[t][idx]));
      eg += s * (MAT_EG[t] + (t === 6 ? PST_K_EG[idx] : PST[t][idx]));
    }
    const mgP = Math.min(24, phase);
    return (((mg * mgP + eg * (24 - mgP)) / 24) | 0) * st.turn;
  }

  function scoreMove(m, ttBestUci, st) {
    if (ttBestUci && st.moveToUci(m) === ttBestUci) return 1000000;
    let s = 0;
    if (m.cap) s += 10000 + MAT_MG[pieceType(m.cap)] * 10 - MAT_MG[pieceType(st.board[m.from])];
    if (m.promo) s += 9000 + MAT_MG[m.promo];
    if (m.castle) s += 400;
    return s;
  }

  function searchLocalSync(fen, maxDepth = 5, movetimeMs = 420) {
    const st = new ChessState(fen);
    const rootMoves = st.legalMoves();
    if (!rootMoves.length) return null;
    if (rootMoves.length === 1) return { uci: st.moveToUci(rootMoves[0]), evalCp: evaluate(st) * st.turn, depth: 1, engine: "local" };
    const deadline = Date.now() + movetimeMs;
    let nodes = 0, aborted = false;
    const MATE = 29000;

    function quiesce(alpha, beta, ply) {
      nodes++;
      if ((nodes & 2047) === 0 && Date.now() >= deadline) { aborted = true; return 0; }
      const stand = evaluate(st);
      if (stand >= beta) return beta;
      if (stand > alpha) alpha = stand;
      if (ply > 8) return alpha;
      const caps = st.legalMoves(true);
      caps.sort((a, b) => scoreMove(b, null, st) - scoreMove(a, null, st));
      for (let i = 0; i < caps.length; i++) {
        st.makeMove(caps[i]);
        const sc = -quiesce(-beta, -alpha, ply + 1);
        st.unmakeMove();
        if (aborted) return 0;
        if (sc >= beta) return beta;
        if (sc > alpha) alpha = sc;
      }
      return alpha;
    }

    function negamax(depth, alpha, beta, ply) {
      nodes++;
      if ((nodes & 2047) === 0 && Date.now() >= deadline) { aborted = true; return 0; }
      if (depth <= 0) return quiesce(alpha, beta, 0);
      const moves = st.legalMoves();
      if (!moves.length) return st.inCheck() ? (-MATE + ply) : 0;
      moves.sort((a, b) => scoreMove(b, null, st) - scoreMove(a, null, st));
      let best = -99999;
      for (let i = 0; i < moves.length; i++) {
        st.makeMove(moves[i]);
        const sc = -negamax(depth - 1, -beta, -alpha, ply + 1);
        st.unmakeMove();
        if (aborted) return 0;
        if (sc > best) best = sc;
        if (sc > alpha) alpha = sc;
        if (alpha >= beta) break;
      }
      return best;
    }

    let bestMove = rootMoves[0], bestScore = -99999, bestUci = null, doneDepth = 1;
    for (let d = 1; d <= maxDepth; d++) {
      aborted = false;
      rootMoves.sort((a, b) => scoreMove(b, bestUci, st) - scoreMove(a, bestUci, st));
      let iterBest = rootMoves[0], iterScore = -99999, alpha = -99999, beta = 99999;
      for (let i = 0; i < rootMoves.length; i++) {
        st.makeMove(rootMoves[i]);
        const sc = -negamax(d - 1, -beta, -alpha, 1);
        st.unmakeMove();
        if (aborted) break;
        if (sc > iterScore) { iterScore = sc; iterBest = rootMoves[i]; }
        if (sc > alpha) alpha = sc;
      }
      if (!aborted || d === 1) {
        bestMove = iterBest; bestScore = iterScore; bestUci = st.moveToUci(bestMove); doneDepth = d;
        if (Math.abs(bestScore) > MATE - 100) break;
      }
      if (Date.now() >= deadline) break;
    }
    return { uci: bestUci || st.moveToUci(bestMove), evalCp: Math.round(bestScore * st.turn), depth: doneDepth, engine: "local" };
  }

  // --- Non-blocking Stockfish CDN Worker + Local PeSTO Worker fallback ---
  let sfWorker = null, sfReady = false, sfFailed = false, sfResolve = null, sfLastEval = 0, sfLastDepth = 0;
  let localWorker = null, localReqId = 0;
  const localPending = new Map();

  function initStockfish() {
    if (sfWorker || sfFailed || typeof Worker === "undefined" || typeof Blob === "undefined") return;
    try {
      const cdn = "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js";
      const blob = new Blob([`importScripts("${cdn}");`], { type: "application/javascript" });
      sfWorker = new Worker(URL.createObjectURL(blob));
      sfWorker.onerror = () => { sfFailed = true; sfReady = false; if (sfResolve) { const r = sfResolve; sfResolve = null; r(null); } };
      sfWorker.onmessage = (e) => {
        const line = String(e.data || "");
        if (line === "uciok" || line === "readyok") { sfReady = true; return; }
        if (line.startsWith("info ")) {
          const dm = line.match(/\bdepth (\d+)/);
          if (dm) sfLastDepth = parseInt(dm[1], 10);
          const cm = line.match(/\bscore cp (-?\d+)/);
          const mm = line.match(/\bscore mate (-?\d+)/);
          if (cm) sfLastEval = parseInt(cm[1], 10);
          else if (mm) sfLastEval = (parseInt(mm[1], 10) > 0 ? 29000 : -29000);
        } else if (line.startsWith("bestmove ")) {
          const uci = line.split(/\s+/)[1];
          if (sfResolve) {
            const r = sfResolve; sfResolve = null;
            r(uci && uci !== "(none)" ? { uci, evalCp: sfLastEval, depth: sfLastDepth || 10, engine: "stockfish" } : null);
          }
        }
      };
      sfWorker.postMessage("uci");
      sfWorker.postMessage("isready");
    } catch (_) {
      sfFailed = true;
    }
  }

  function queryStockfish(fen, depth, movetimeMs) {
    if (!sfReady || !sfWorker || sfFailed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (sfResolve === resolve) { sfResolve = null; resolve(null); } }, movetimeMs + 900);
      sfLastEval = 0; sfLastDepth = 0;
      sfResolve = (res) => { clearTimeout(timer); resolve(res); };
      sfWorker.postMessage("stop");
      sfWorker.postMessage("position fen " + fen);
      sfWorker.postMessage(`go depth ${Math.min(14, Math.max(6, depth * 3))} movetime ${movetimeMs}`);
    });
  }

  function queryLocalWorker(fen, maxDepth, movetimeMs) {
    if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof document !== "undefined") {
      try {
        if (!localWorker) {
          const src = `
            const FILES="${FILES}";
            const CHAR_TO_PC=${JSON.stringify(CHAR_TO_PC)};
            const PC_TO_CHAR=${JSON.stringify(PC_TO_CHAR)};
            const START_FEN="${START_FEN}";
            const pieceColor=(p)=>(p===0?0:(p<8?1:-1));
            const pieceType=(p)=>p&7;
            const sqToAlg=${sqToAlg.toString()};
            const algToSq=${algToSq.toString()};
            ${ChessState.toString()}
            const MAT_MG=${JSON.stringify(MAT_MG)};
            const MAT_EG=${JSON.stringify(MAT_EG)};
            const PST_P=${JSON.stringify(PST_P)};
            const PST_N=${JSON.stringify(PST_N)};
            const PST_B=${JSON.stringify(PST_B)};
            const PST_R=${JSON.stringify(PST_R)};
            const PST_Q=${JSON.stringify(PST_Q)};
            const PST_K_MG=${JSON.stringify(PST_K_MG)};
            const PST_K_EG=${JSON.stringify(PST_K_EG)};
            const PST=[null,PST_P,PST_N,PST_B,PST_R,PST_Q,PST_K_MG];
            ${evaluate.toString()}
            ${scoreMove.toString()}
            ${searchLocalSync.toString()}
            self.onmessage=(e)=>{const {id,fen,maxDepth,movetimeMs}=e.data;self.postMessage({id,res:searchLocalSync(fen,maxDepth,movetimeMs)});};
          `;
          localWorker = new Worker(URL.createObjectURL(new Blob([src], { type: "application/javascript" })));
          localWorker.onmessage = (e) => {
            const cb = localPending.get(e.data.id);
            if (cb) { localPending.delete(e.data.id); cb(e.data.res); }
          };
        }
        return new Promise((resolve) => {
          const id = ++localReqId;
          localPending.set(id, resolve);
          localWorker.postMessage({ id, fen, maxDepth, movetimeMs });
        });
      } catch (_) { /* fallback below */ }
    }
    return new Promise((resolve) => setTimeout(() => resolve(searchLocalSync(fen, maxDepth, movetimeMs)), 0));
  }

  // --- Stateful public API matching ui.js ---
  const st = new ChessState(START_FEN);
  let moveHistory = [];

  function reset() { st.loadFen(START_FEN); moveHistory = []; }
  function loadFen(fen) { const ok = st.loadFen(fen); if (ok) moveHistory = []; return ok; }
  function getFen() { return st.fen(); }
  function getTurn() { return st.turn === 1 ? "w" : "b"; }
  function getBoard() {
    const grid = [];
    for (let r = 0; r < 8; r++) {
      const row = [];
      for (let f = 0; f < 8; f++) {
        const p = st.board[(r << 3) | f];
        row.push(p ? PC_TO_CHAR[p] : null);
      }
      grid.push(row);
    }
    return grid;
  }
  function getLegalMoves() { return st.legalMoves().map((m) => st.toUiMove(m)); }
  function makeMove(from, to, promo) {
    const legal = st.legalMoves();
    const wantPromo = (promo || "q").toLowerCase();
    const pMap = { 2:"n", 3:"b", 4:"r", 5:"q" };
    const found = legal.find((m) => sqToAlg(m.from) === from && sqToAlg(m.to) === to && (!m.promo || pMap[m.promo] === wantPromo));
    if (!found) return null;
    const uiMove = st.toUiMove(found);
    st.makeMove(found);
    moveHistory.push(uiMove);
    return uiMove;
  }
  function undo() {
    if (!st.unmakeMove()) return false;
    moveHistory.pop();
    return true;
  }

  function formatBestMove(uiMove, evalCp, depth, engineName) {
    const name = PIECE_NAMES[uiMove.piece] || "PIECE";
    const speechName = PIECE_SPEECH[uiMove.piece] || "Piece";
    let label = `${name} ${uiMove.from} -> ${uiMove.to}`;
    let spoken = `${speechName} ${uiMove.from[0]} ${uiMove.from[1]} ${uiMove.cap ? "takes" : "to"} ${uiMove.to[0]} ${uiMove.to[1]}`;
    if (uiMove.castle === "K" || uiMove.castle === "k") { label = "CASTLE KINGSIDE"; spoken = "Castle kingside"; }
    else if (uiMove.castle === "Q" || uiMove.castle === "q") { label = "CASTLE QUEENSIDE"; spoken = "Castle queenside"; }
    else if (uiMove.promo) {
      const pName = PIECE_NAMES[uiMove.promo] || "QUEEN";
      label += ` = ${pName}`;
      spoken += ` promotes to ${pName.toLowerCase()}`;
    }
    return {
      from: uiMove.from,
      to: uiMove.to,
      promo: uiMove.promo,
      piece: uiMove.piece,
      uci: uiMove.uci,
      evalCp: Math.round(evalCp),
      depth,
      engine: engineName,
      label,
      spoken,
    };
  }

  async function getBestMove(depth = 3) {
    const legal = getLegalMoves();
    if (!legal.length) return null;
    if (legal.length === 1) return formatBestMove(legal[0], evaluate(st) * st.turn, 1, "forced");

    const fen = st.fen();
    const movetimeMs = depth >= 4 ? 750 : depth >= 3 ? 480 : 280;
    const localMaxDepth = Math.min(6, Math.max(3, depth + 2));

    let raw = await queryStockfish(fen, depth, movetimeMs);
    if (!raw) raw = await queryLocalWorker(fen, localMaxDepth, movetimeMs);
    if (!raw || !raw.uci) return formatBestMove(legal[0], 0, 1, "local");

    const found = legal.find((m) => m.uci === raw.uci) || legal.find((m) => m.from === raw.uci.slice(0, 2) && m.to === raw.uci.slice(2, 4)) || legal[0];
    const whiteCp = raw.engine === "stockfish" ? (raw.evalCp * st.turn) : raw.evalCp;
    return formatBestMove(found, whiteCp, raw.depth, raw.engine);
  }

  if (typeof window !== "undefined") initStockfish();

  return {
    reset, getFen, loadFen, getTurn, getBoard,
    getHistory: () => moveHistory.slice(),
    getLegalMoves, makeMove, undo, getBestMove,
  };
})();
