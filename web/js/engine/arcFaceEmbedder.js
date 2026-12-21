/**
 * Browser port of ArcFaceEmbedder.kt using LiteRT.js (@litertjs/core)
 * Loads the bundled quantized MobileNetV2 ArcFace model (MS1M, 512-d, UINT8):
 *   Input  [0]: UINT8 [1, 112, 112, 3], RGB 0..255
 *   Output [0]: UINT8 [1, 512], scale=0.04355792701244354, zero_point=127
 *
 * Works on GitHub Pages and Cloudflare Pages without requiring COOP/COEP headers.
 */

export const INPUT_SIZE = 112;
export const EMBEDDING_DIM = 512;
const MODEL_URL = './assets/arcface_ms1m_quant.tflite';
const OUTPUT_SCALE = 0.04355792701244354;
const OUTPUT_ZERO_POINT = 127;

const LITERT_CDN_ESM = 'https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/+esm';
const LITERT_WASM_DIR = 'https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/wasm/';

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

export function dequantizeAndNormalize(rawArray) {
  const count = Math.min(rawArray.length, EMBEDDING_DIM);
  const embedding = new Float32Array(EMBEDDING_DIM);
  const isQuantized =
    rawArray instanceof Uint8Array ||
    rawArray instanceof Uint8ClampedArray ||
    rawArray instanceof Int8Array;

  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    let val = rawArray[i];
    if (isQuantized) {
      val = ((val & 0xff) - OUTPUT_ZERO_POINT) * OUTPUT_SCALE;
    }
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

export class ArcFaceEmbedder {
  constructor() {
    this.litert = null;
    this.model = null;
    this.accelerator = null;
    this.initialized = false;
    this.initFailed = false;
    this.initPromise = null;
    this.errorReason = null;
    this.patchCanvas = document.createElement('canvas');
    this.patchCanvas.width = INPUT_SIZE;
    this.patchCanvas.height = INPUT_SIZE;
    this.patchCtx = this.patchCanvas.getContext('2d', { willReadFrequently: true });
    this.rgbBuffer = new Uint8Array(INPUT_SIZE * INPUT_SIZE * 3);
  }

  async ensureInitialized(onStatus) {
    if (this.initialized) return true;
    if (this.initFailed) return false;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        onStatus?.('Завантажуємо модель ArcFace (~13 МБ)…');
        const mod = await import(/* @vite-ignore */ LITERT_CDN_ESM);
        this.litert = mod;
        await mod.loadLiteRt(LITERT_WASM_DIR);

        // Try WebGPU first when available, otherwise WASM single-thread fallback
        const candidates = navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'];
        let loaded = null;
        let usedAccel = null;
        let lastErr = null;

        for (const accel of candidates) {
          try {
            loaded = await mod.loadAndCompile(MODEL_URL, { accelerator: accel });
            usedAccel = accel;
            break;
          } catch (err) {
            lastErr = err;
            console.warn(`LiteRT ArcFace init failed on ${accel}, trying fallback`, err);
          }
        }

        if (!loaded) {
          throw lastErr || new Error('Unable to compile ArcFace model');
        }

        this.model = loaded;
        this.accelerator = usedAccel;
        this.initialized = true;
        return true;
      } catch (err) {
        console.warn('ArcFace Web unavailable, falling back to geometry/HOG:', err);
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
    let j = 0;
    for (let i = 0; i < imgData.length; i += 4) {
      this.rgbBuffer[j++] = imgData[i]; // R
      this.rgbBuffer[j++] = imgData[i + 1]; // G
      this.rgbBuffer[j++] = imgData[i + 2]; // B
    }
    return usedFivePoint;
  }

  async computeEmbedding(sourceCanvas, faceBox, fiveLandmarks, onStatus) {
    const ok = await this.ensureInitialized(onStatus);
    if (!ok || !this.model || !this.litert) return null;

    onStatus?.('Порівнюємо риси обличчя…');
    const usedFivePoint = this.alignFace112(sourceCanvas, faceBox, fiveLandmarks);
    const { Tensor } = this.litert;

    let inputTensor = null;
    let outputTensors = null;
    try {
      const t0 = performance.now();
      inputTensor = new Tensor(new Uint8Array(this.rgbBuffer), [1, INPUT_SIZE, INPUT_SIZE, 3]);
      outputTensors = await this.model.run(inputTensor);
      const outTensor = Array.isArray(outputTensors) ? outputTensors[0] : outputTensors;

      let readable = outTensor;
      let moved = null;
      if (this.accelerator === 'webgpu' && typeof outTensor.moveTo === 'function') {
        moved = await outTensor.moveTo('wasm');
        readable = moved;
      }

      const raw = readable.toTypedArray();
      const embedding = dequantizeAndNormalize(raw);
      const inferenceMs = Math.max(1, Math.round(performance.now() - t0));

      if (moved?.delete) moved.delete();
      return {
        embedding,
        inferenceMs,
        usedFivePointAlignment: usedFivePoint,
      };
    } catch (err) {
      console.warn('ArcFace inference error:', err);
      return null;
    } finally {
      try {
        inputTensor?.delete?.();
        if (Array.isArray(outputTensors)) {
          outputTensors.forEach((t) => t?.delete?.());
        } else {
          outputTensors?.delete?.();
        }
      } catch {
        // Ignore tensor cleanup failures
      }
    }
  }

  getStatusLabel() {
    if (this.initialized) return `ArcFace LiteRT (${this.accelerator.toUpperCase()})`;
    if (this.initFailed) return 'ArcFace недоступний — активний режим «За рисами»';
    return 'ArcFace буде завантажено при першому аналізі';
  }
}
