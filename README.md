# Chess Vision — Live Camera AR Chess HUD

Point your phone or PC camera at a real chessboard, lock the 4 corners, and get a live AR best-move overlay (cyan board outline, neon-green move box & arrow, `PAWN e7 → e5` callout, and optional voice whisper).

Live site: https://deli6767.github.io/chess-vision/

## Module Ownership (clean parallel pushes)
- `index.html`, `style.css`, `ui.js` — **Hoppy** (HUD shell, mobile touch controls, 4-corner drag, Tap-to-Fix 8×8 board drawer, state wiring, QA)
- `camera.js` — **Smith** (`window.ChessCamera`: live camera stream, 4-corner homography warp, glowing cyan/green AR overlay, Web Speech callout)
- `engine.js` — **Greg** (`window.ChessEngine`: full chess rules + Stockfish WASM / Web Worker best-move engine)
- `vision.js` — **Greg** (`window.ChessVision`: 8×8 perspective-warped square-diff move detector + hand-in-frame stability lock)
