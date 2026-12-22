/**
 * Neural face embedder running in the browser via ONNX Runtime Web (WASM).
 * Uses EdgeFace-S (edgeface_s_gamma_05.onnx, Idiap Research Institute, FP32, ~14.1 MB):
 *   Input  [input]:     FLOAT32 [batch_size, 3, 112, 112], RGB NCHW normalized (pixel - 127.5) / 127.5
 *   Output [embedding]: FLOAT32 [batch_size, 512], L2-normalized embedding
 *
 * Pretrained weights follow EdgeFace's non-commercial CC BY-NC-SA 4.0 terms (educational/research use).
 *
 * Includes horizontal-flip TTA (averaging raw embeddings of original + horizontally mirrored
 * aligned face before L2 normalization) for higher stability under uneven lighting or slight head turns.
 *
 * Configured with single-threaded WASM so it works on GitHub Pages and Cloudflare Pages
 * without requiring COOP/COEP headers or SharedArrayBuffer.
 */

export const INPUT_SIZE = 112;
export const EMBEDDING_DIM = 512;
const MODEL_URL = './assets/edgeface_s_gamma_05.onnx';

const ORT_CDN_ESM = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
const ORT_WASM_DIR = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const PLANE_SIZE = INPUT_SIZE * INPUT_SIZE;

// Canonical InsightFace / ArcFace 112x112 5-point target landmarks
// [leftEye, rightEye, noseTip, mouthLeft, mouthRight]
const ARCFACE_REF_POINTS = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
];

export function estimateSimilarityTransform(src, dst = ARCFACE_REF_POINTS) {
  const n = src.length;
  if (n !== dst.length || n < 2) return null;

  let srcMeanX = 0;
  let srcMeanY = 0;
  let dstMeanX = 0;
  let dstMeanY = 0;
  for (let i = 0; i < n; i++) {
    srcMeanX += src[i].x;
    srcMeanY += src[i].y;
    dstMeanX += dst[i].x;
    dstMeanY += dst[i].y;
  }
  srcMeanX /= n;
  srcMeanY /= n;
  dstMeanX /= n;
  dstMeanY /= n;

  let varSrc = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i].x - srcMeanX;
    const sy = src[i].y - srcMeanY;
    const dx = dst[i].x - dstMeanX;
    const dy = dst[i].y - dstMeanY;
    varSrc += sx * sx + sy * sy;
    a += sx * dx + sy * dy;
    b += sx * dy - sy * dx;
  }
  if (varSrc < 1e-4) return null;

  const sCos = a / varSrc;
  const sSin = b / varSrc;
  const tx = dstMeanX - (sCos * srcMeanX - sSin * srcMeanY);
  const ty = dstMeanY - (sSin * srcMeanX + sCos * srcMeanY);

  // Canvas 2D setTransform(a, b, c, d, e, f): x' = ax + cy + e, y' = bx + dy + f
  return { a: sCos, b: sSin, c: -sSin, d: sCos, e: tx, f: ty };
}

export function l2Normalize(rawArray) {
  const count = Math.min(rawArray.length, EMBEDDING_DIM);
  const embedding = new Float32Array(EMBEDDING_DIM);

  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    const val = Number.isFinite(rawArray[i]) ? rawArray[i] : 0;
    embedding[i] = val;
    sumSq += val * val;
  }

  const norm = Math.sqrt(sumSq);
  if (norm > 1e-6) {
    const invNorm = 1 / norm;
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      embedding[i] *= invNorm;
    }
  }
  return embedding;
}

export function sumAndL2Normalize(embA, embB) {
  if (!embB) return l2Normalize(embA);
  const count = Math.min(embA.length, embB.length, EMBEDDING_DIM);
  const combined = new Float32Array(EMBEDDING_DIM);
  for (let i = 0; i < count; i++) {
    const a = Number.isFinite(embA[i]) ? embA[i] : 0;
    const b = Number.isFinite(embB[i]) ? embB[i] : 0;
    combined[i] = a + b;
  }
  return l2Normalize(combined);
}

export function packRgbaToNchwFloat(rgbaData, target = new Float32Array(3 * PLANE_SIZE)) {
  const invScale = 1 / 127.5;
  for (let p = 0, i = 0; p < PLANE_SIZE; p++, i += 4) {
    target[p] = (rgbaData[i] - 127.5) * invScale; // R
    target[PLANE_SIZE + p] = (rgbaData[i + 1] - 127.5) * invScale; // G
    target[PLANE_SIZE * 2 + p] = (rgbaData[i + 2] - 127.5) * invScale; // B
  }
  return target;
}

export function flipNchwHorizontal(src, dst = new Float32Array(3 * PLANE_SIZE), size = INPUT_SIZE) {
  const plane = size * size;
  for (let c = 0; c < 3; c++) {
    const cOff = c * plane;
    for (let y = 0; y < size; y++) {
      const rowOff = cOff + y * size;
      for (let x = 0; x < size; x++) {
        dst[rowOff + x] = src[rowOff + (size - 1 - x)];
      }
    }
  }
  return dst;
}

/**
 * Aligns a face onto a larger portrait canvas (default 480x600) using the same
 * 5-point similarity transform as ArcFace so two faces line up pixel-for-pixel
 * inside the interactive overlay ("шторка" / "прозорість") comparison modal.
 */
export function renderAlignedOverlayPortrait(
  sourceCanvas,
  faceBox,
  fiveLandmarks,
  outW = 480,
  outH = 600
) {
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f1219';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const eyeScale = (outW * 0.3) / (73.5318 - 38.2946);
  const dstRef = ARCFACE_REF_POINTS.map((p) => ({
    x: (p.x - 55.9132) * eyeScale + outW / 2,
    y: (p.y - 51.5988) * eyeScale + outH * 0.44,
  }));

  const matrix =
    fiveLandmarks && fiveLandmarks.length === 5
      ? estimateSimilarityTransform(fiveLandmarks, dstRef)
      : null;

  if (matrix) {
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else if (faceBox) {
    const cx = faceBox.left + faceBox.width / 2;
    const cy = faceBox.top + faceBox.height / 2;
    const side = Math.max(1, faceBox.width, faceBox.height) * 1.45;
    const scale = outW / side;
    ctx.setTransform(scale, 0, 0, scale, outW / 2 - cx * scale, outH * 0.5 - cy * scale);
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  return canvas;
}

export class ArcFaceEmbedder {
  constructor() {
    this.ort = null;
    this.session = null;
    this.inputName = 'input';
    this.outputName = 'embedding';
    this.initialized = false;
    this.initFailed = false;
    this.initPromise = null;
    this.errorReason = null;
    this.modelBytes = null;
    this.ttaEnabled = true;
    this.patchCanvas = document.createElement('canvas');
    this.patchCanvas.width = INPUT_SIZE;
    this.patchCanvas.height = INPUT_SIZE;
    this.patchCtx = this.patchCanvas.getContext('2d', { willReadFrequently: true });
    this.nchwBuffer = new Float32Array(3 * PLANE_SIZE);
    this.nchwFlipBuffer = new Float32Array(3 * PLANE_SIZE);
  }

  resetForRetry() {
    if (this.initialized) return;
    this.initFailed = false;
    this.errorReason = null;
  }

  async fetchModelBytes() {
    if (this.modelBytes) return this.modelBytes;
    const modelUrl = new URL(MODEL_URL, document.baseURI).href;
    const res = await fetch(modelUrl, { cache: 'default' });
    if (!res.ok) {
      throw new Error(`Модель EdgeFace-S: HTTP ${res.status} (${MODEL_URL})`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 1_000_000) {
      throw new Error(`Пошкоджений або неповний файл моделі (${bytes.length} байт)`);
    }
    // ONNX ModelProto starts with field 1 (ir_version, varint tag 0x08)
    if (bytes[0] !== 0x08) {
      throw new Error(
        `Невірний формат файлу моделі ONNX (перший байт 0x${bytes[0].toString(16).padStart(2, '0')})`
      );
    }
    this.modelBytes = bytes;
    return bytes;
  }

  async ensureInitialized(onStatus) {
    if (this.initialized) return true;
    if (this.initFailed) return false;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        onStatus?.('Завантажуємо модель EdgeFace-S (~14.1 МБ)…');
        const [ortMod, modelBytes] = await Promise.all([
          this.ort ? Promise.resolve(this.ort) : import(/* @vite-ignore */ ORT_CDN_ESM),
          this.fetchModelBytes(),
        ]);
        this.ort = ortMod;

        // Configure single-threaded WASM so SharedArrayBuffer / COOP-COEP are not required
        ortMod.env.wasm.wasmPaths = ORT_WASM_DIR;
        ortMod.env.wasm.numThreads = 1;
        ortMod.env.wasm.proxy = false;

        // Pass a copy so cached bytes stay intact if session creation ever needs retry
        const session = await ortMod.InferenceSession.create(modelBytes.slice(), {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });

        this.session = session;
        this.inputName = session.inputNames?.[0] || 'input';
        this.outputName = session.outputNames?.[0] || 'embedding';
        this.initialized = true;
        this.errorReason = null;
        return true;
      } catch (err) {
        console.warn('EdgeFace-S ONNX unavailable, falling back to geometry/HOG:', err);
        this.errorReason = err?.message || String(err);
        this.initFailed = true;
        return false;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  alignFace112(sourceCanvas, faceBox, fiveLandmarks) {
    const ctx = this.patchCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const matrix =
      fiveLandmarks && fiveLandmarks.length === 5
        ? estimateSimilarityTransform(fiveLandmarks, ARCFACE_REF_POINTS)
        : null;

    const usedFivePoint = Boolean(matrix);
    if (matrix) {
      ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      ctx.drawImage(sourceCanvas, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      const cx = faceBox.left + faceBox.width / 2;
      const cy = faceBox.top + faceBox.height / 2;
      const side = Math.max(1, faceBox.width, faceBox.height) * 1.15;
      const scale = INPUT_SIZE / side;
      ctx.setTransform(scale, 0, 0, scale, INPUT_SIZE / 2 - cx * scale, INPUT_SIZE / 2 - cy * scale);
      ctx.drawImage(sourceCanvas, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    const imgData = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
    packRgbaToNchwFloat(imgData, this.nchwBuffer);
    return usedFivePoint;
  }

  async runSinglePass(nchwData) {
    const { Tensor } = this.ort;
    let inputTensor = null;
    let outputs = null;
    try {
      inputTensor = new Tensor('float32', new Float32Array(nchwData), [1, 3, INPUT_SIZE, INPUT_SIZE]);
      outputs = await this.session.run({ [this.inputName]: inputTensor });
      const outTensor = outputs[this.outputName] || Object.values(outputs)[0];
      if (!outTensor?.data) {
        throw new Error('Порожній вихід моделі EdgeFace-S');
      }
      return new Float32Array(outTensor.data);
    } finally {
      try {
        inputTensor?.dispose?.();
        if (outputs) {
          for (const tensor of Object.values(outputs)) {
            tensor?.dispose?.();
          }
        }
      } catch {
        // Ignore tensor cleanup failures
      }
    }
  }

  async computeEmbedding(sourceCanvas, faceBox, fiveLandmarks, onStatus) {
    const ok = await this.ensureInitialized(onStatus);
    if (!ok || !this.session || !this.ort) return null;

    onStatus?.('Порівнюємо риси обличчя…');
    const usedFivePoint = this.alignFace112(sourceCanvas, faceBox, fiveLandmarks);

    try {
      const t0 = performance.now();
      const rawOriginal = await this.runSinglePass(this.nchwBuffer);

      let rawFlipped = null;
      if (this.ttaEnabled) {
        try {
          flipNchwHorizontal(this.nchwBuffer, this.nchwFlipBuffer, INPUT_SIZE);
          rawFlipped = await this.runSinglePass(this.nchwFlipBuffer);
        } catch (ttaErr) {
          console.warn('EdgeFace-S TTA flip pass skipped:', ttaErr);
        }
      }

      const embedding = rawFlipped
        ? sumAndL2Normalize(rawOriginal, rawFlipped)
        : l2Normalize(rawOriginal);
      const inferenceMs = Math.max(1, Math.round(performance.now() - t0));

      return {
        embedding,
        inferenceMs,
        usedFivePointAlignment: usedFivePoint,
        ttaUsed: Boolean(rawFlipped),
      };
    } catch (err) {
      console.warn('EdgeFace-S ONNX inference error:', err);
      this.errorReason = err?.message || String(err);
      return null;
    }
  }

  getStatusLabel() {
    if (this.initialized) {
      const mode = this.ttaEnabled ? 'ONNX FP32 · TTA' : 'ONNX FP32';
      return this.errorReason
        ? `EdgeFace-S (${mode}) — помилка: ${this.errorReason}`
        : `EdgeFace-S (${mode})`;
    }
    if (this.initFailed) {
      return this.errorReason
        ? `EdgeFace-S недоступний (${this.errorReason}) — активний режим «За рисами»`
        : 'EdgeFace-S недоступний — активний режим «За рисами»';
    }
    return 'EdgeFace-S буде завантажено при першому аналізі';
  }
}
