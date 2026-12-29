// On-device chess recognition using ChessQ Lite V6 (noncommercial use).
const runtime = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/";
const modelUrl = "https://huggingface.co/joelseytre/chessq-lite/resolve/a0393fdd5a7dfafd1a6d91e0d9b7c50aeacff025/cq-vit-s-644-v6-seed1-onnx-int8-r1.onnx";
const modelHash = "b5469a816bbc0c0574c4c02da6aff95286b1e3c90cb233e4e3d8750e1eed6e51";
let loading = null;

async function hex(buffer) {
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
}

async function getModelBytes() {
  let cache = null;
  try {
    cache = await caches.open("chess-vision-models-v1");
    const cached = await cache.match(modelUrl);
    if (cached) {
      const bytes = await cached.arrayBuffer();
      if (await hex(await crypto.subtle.digest("SHA-256", bytes)) === modelHash) return new Uint8Array(bytes);
      await cache.delete(modelUrl);
    }
  } catch (_) {}

  const response = await fetch(modelUrl, { credentials: "omit" });
  if (!response.ok) throw new Error("Could not download the recognition model. Check your connection and try again.");
  const total = Number(response.headers.get("content-length")) || 35905331;
  let bytes;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0, last = -1;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      const pct = Math.min(100, Math.floor(received / total * 100));
      if (pct !== last) {
        last = pct;
        self.postMessage({ type: "progress", message: `Downloading recognition model… ${pct}%` });
      }
    }
    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (await hex(await crypto.subtle.digest("SHA-256", bytes)) !== modelHash)
    throw new Error("The recognition model download was incomplete. Please try again.");
  try {
    if (cache) await cache.put(modelUrl, new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } }));
  } catch (_) {}
  return bytes;
}

async function load() {
  self.postMessage({ type: "progress", message: "Loading free board recognition…" });
  const ort = await import(runtime + "ort.wasm.min.mjs");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = runtime;
  const bytes = await getModelBytes();
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  return { ort, session };
}

self.onmessage = async ({ data }) => {
  let input, output;
  try {
    if (!loading) loading = load().catch(err => { loading = null; throw err; });
    const { ort, session } = await loading;
    self.postMessage({ type: "progress", message: "Reading the pieces…" });
    const n = data.size;
    if (n !== 644 || data.rgba.length !== n * n * 4) throw new Error("Invalid image data.");
    const tensor = new Float32Array(3 * n * n);
    const means = [0.485, 0.456, 0.406], stds = [0.229, 0.224, 0.225];
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < n * n; i++) {
        tensor[c * n * n + i] = (data.rgba[i * 4 + c] / 255 - means[c]) / stds[c];
      }
    }
    input = new ort.Tensor("float32", tensor, [1, 3, n, n]);
    output = await session.run({ image: input });
    const logits = output.logits.data;
    if (!logits || logits.length !== 64 * 13) throw new Error("Unexpected recognition result.");
    const pieces = ".PNBRQKpnbrqk";
    const board = [], confidence = [];
    for (let i = 0; i < 64; i++) {
      const row = Array.from(logits.slice(i * 13, i * 13 + 13));
      if (!row.every(Number.isFinite)) throw new Error("Unexpected recognition result.");
      let best = 0;
      for (let j = 1; j < 13; j++) if (row[j] > row[best]) best = j;
      board.push(best ? pieces[best] : null);
      const sum = row.reduce((a, v) => a + Math.exp(v - row[best]), 0);
      confidence.push(1 / sum);
    }
    const d = output.direction.data;
    const side = d[0] < Math.fround(Math.cos(100 * Math.PI / 180)) ? "b" : "w";
    self.postMessage({ type: "result", board, confidence, side });
  } catch (err) {
    self.postMessage({ type: "error", message: (err && err.message) || "Could not read the board." });
  } finally {
    if (input) input.dispose();
    if (output) for (const t of Object.values(output)) t.dispose();
  }
};
