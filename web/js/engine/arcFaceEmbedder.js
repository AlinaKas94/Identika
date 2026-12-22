/**
 * ArcFace embedder running in the browser via ONNX Runtime Web (WASM).
 * Uses the bundled official InsightFace WebFace600K MobileFaceNet model (w600k_mbf.onnx, FP32):
 *   Input  [input.1]: FLOAT32 [1, 3, 112, 112], RGB NCHW normalized (pixel - 127.5) / 127.5
 *   Output [516]:     FLOAT32 [1, 512], L2-normalized embedding
 *
 * Configured with single-threaded WASM so it works on GitHub Pages and Cloudflare Pages
 * without requiring COOP/COEP headers or SharedArrayBuffer.
 */

export const INPUT_SIZE = 112;
export const EMBEDDING_DIM = 512;
const MODEL_URL = './assets/w600k_mbf.onnx';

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

export function packRgbaToNchwFloat(rgbaData, target = new Float32Array(3 * PLANE_SIZE)) {
  const invScale = 1 / 127.5;
  for (let p = 0, i = 0; p < PLANE_SIZE; p++, i += 4) {
    target[p] = (rgbaData[i] - 127.5) * invScale; // R
    target[PLANE_SIZE + p] = (rgbaData[i + 1] - 127.5) * invScale; // G
    target[PLANE_SIZE * 2 + p] = (rgbaData[i + 2] - 127.5) * invScale; // B
  }
  return target;
}

export class ArcFaceEmbedder {
  constructor() {
    this.ort = null;
    this.session = null;
    this.inputName = 'input.1';
    this.outputName = '516';
    this.initialized = false;
    this.initFailed = false;
    this.initPromise = null;
    this.errorReason = null;
    this.modelBytes = null;
    this.patchCanvas = document.createElement('canvas');
    this.patchCanvas.width = INPUT_SIZE;
    this.patchCanvas.height = INPUT_SIZE;
    this.patchCtx = this.patchCanvas.getContext('2d', { willReadFrequently: true });
    this.nchwBuffer = new Float32Array(3 * PLANE_SIZE);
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
      throw new Error(`Модель ArcFace: HTTP ${res.status} (${MODEL_URL})`);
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
        onStatus?.('Завантажуємо модель ArcFace WebFace600K (~13.6 МБ)…');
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
        this.inputName = session.inputNames?.[0] || 'input.1';
        this.outputName = session.outputNames?.[0] || '516';
        this.initialized = true;
        this.errorReason = null;
        return true;
      } catch (err) {
        console.warn('ArcFace ONNX unavailable, falling back to geometry/HOG:', err);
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

  async computeEmbedding(sourceCanvas, faceBox, fiveLandmarks, onStatus) {
    const ok = await this.ensureInitialized(onStatus);
    if (!ok || !this.session || !this.ort) return null;

    onStatus?.('Порівнюємо риси обличчя…');
    const usedFivePoint = this.alignFace112(sourceCanvas, faceBox, fiveLandmarks);
    const { Tensor } = this.ort;

    let inputTensor = null;
    let outputs = null;
    try {
      const t0 = performance.now();
      inputTensor = new Tensor('float32', new Float32Array(this.nchwBuffer), [
        1,
        3,
        INPUT_SIZE,
        INPUT_SIZE,
      ]);
      outputs = await this.session.run({ [this.inputName]: inputTensor });
      const outTensor = outputs[this.outputName] || Object.values(outputs)[0];
      if (!outTensor?.data) {
        throw new Error('Порожній вихід моделі ArcFace');
      }

      const embedding = l2Normalize(outTensor.data);
      const inferenceMs = Math.max(1, Math.round(performance.now() - t0));

      return {
        embedding,
        inferenceMs,
        usedFivePointAlignment: usedFivePoint,
      };
    } catch (err) {
      console.warn('ArcFace ONNX inference error:', err);
      this.errorReason = err?.message || String(err);
      return null;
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

  getStatusLabel() {
    if (this.initialized) {
      return this.errorReason
        ? `ArcFace WebFace600K (ONNX FP32) — помилка: ${this.errorReason}`
        : 'ArcFace WebFace600K (ONNX FP32)';
    }
    if (this.initFailed) {
      return this.errorReason
        ? `ArcFace недоступний (${this.errorReason}) — активний режим «За рисами»`
        : 'ArcFace недоступний — активний режим «За рисами»';
    }
    return 'ArcFace WebFace600K буде завантажено при першому аналізі';
  }
}
