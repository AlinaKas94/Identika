/**
 * Browser port of ImageDecoderUtil.kt
 * Handles EXIF-aware decoding, downscaling to 1600px max side,
 * 4:5 head-and-shoulders portrait cropping, and compact 96x120 thumbnails.
 */

export const MAX_DECODE_DIM = 1600;
export const PORTRAIT_ASPECT = 4 / 5;
export const PORTRAIT_OUT_WIDTH = 720;
export const PORTRAIT_OUT_HEIGHT = 900;
const THUMB_WIDTH = 96;
const THUMB_HEIGHT = 120;

const HEIC_TO_CDN_ESM = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/+esm';
const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const HEIC_EXT_RE = /\.(heic|heif)$/i;
const HEIC_MIME_RE = /^image\/(heic|heif)(-sequence)?$/i;
const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

let heicModulePromise = null;

async function loadHeicDecoder() {
  if (!heicModulePromise) {
    heicModulePromise = import(/* @vite-ignore */ HEIC_TO_CDN_ESM).catch((err) => {
      heicModulePromise = null;
      throw err;
    });
  }
  return heicModulePromise;
}

export function isSupportedImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return SUPPORTED_EXT_RE.test(file.name || '');
}

export async function isHeicFile(file) {
  if (!file) return false;
  if (HEIC_MIME_RE.test(file.type || '')) return true;
  if (HEIC_EXT_RE.test(file.name || '')) return true;

  try {
    if (typeof file.slice === 'function' && file.size >= 12) {
      const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const ftyp = String.fromCharCode(header[4], header[5], header[6], header[7]);
      if (ftyp === 'ftyp') {
        const brand = String.fromCharCode(header[8], header[9], header[10], header[11])
          .replace(/\0/g, ' ')
          .trim()
          .toLowerCase();
        if (HEIC_BRANDS.has(brand)) return true;
      }
    }
  } catch {
    // Ignore slice read failures
  }
  return false;
}

async function decodeHeicBlob(file, onStatus) {
  onStatus?.('Завантажуємо декодер HEIC…');
  const { heicTo } = await loadHeicDecoder();
  onStatus?.('Конвертуємо HEIC у браузері…');

  // ImageData produced by libheif has no EXIF metadata; passing imageOrientation: 'from-image'
  // can throw or behave inconsistently across browsers. Call without options and let the
  // orientation fallback handle any un-rotated EXIF photos cleanly.
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await heicTo({
        blob: file,
        type: 'bitmap',
      });
      if (bitmap && bitmap.width && bitmap.height) return bitmap;
    }
  } catch {
    // Fall back to JPEG blob path below
  }

  const jpegBlob = await heicTo({
    blob: file,
    type: 'image/jpeg',
    quality: 0.95,
  });
  return loadViaImgElement(jpegBlob);
}

export async function decodeOrientedImage(file, onStatus) {
  let bitmap = null;
  let heicDetected = false;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
    }
  } catch {
    bitmap = null;
  }

  let source = bitmap;
  let naturalW = bitmap ? bitmap.width : 0;
  let naturalH = bitmap ? bitmap.height : 0;

  if (!source) {
    try {
      source = await loadViaImgElement(file);
      naturalW = source.naturalWidth || source.width;
      naturalH = source.naturalHeight || source.height;
    } catch (nativeErr) {
      heicDetected = await isHeicFile(file);
      if (!heicDetected) throw nativeErr;

      source = await decodeHeicBlob(file, onStatus);
      bitmap = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap ? source : null;
      naturalW = source.naturalWidth || source.width;
      naturalH = source.naturalHeight || source.height;
    }
  }

  if (!naturalW || !naturalH) {
    if (bitmap?.close) bitmap.close();
    throw new Error('Invalid image dimensions');
  }

  // Scale down large photos cleanly while preserving aspect ratio
  const maxSide = Math.max(naturalW, naturalH);
  const scale = maxSide > MAX_DECODE_DIM ? MAX_DECODE_DIM / maxSide : 1;
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  // Ensure opaque RGB backing so MediaPipe CPU/WASM sees clean pixels even for transparent inputs
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, targetW, targetH);

  if (bitmap?.close) bitmap.close();
  if (source instanceof HTMLImageElement && source.dataset.objectUrl) {
    URL.revokeObjectURL(source.dataset.objectUrl);
  }

  return canvas;
}

function loadViaImgElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.dataset.objectUrl = url;
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function defaultPortraitCropNorm(width, height) {
  const imgAspect = width / height;
  if (imgAspect > PORTRAIT_ASPECT) {
    const cropW = (height * PORTRAIT_ASPECT) / width;
    const left = (1 - cropW) / 2;
    return { left, top: 0, right: left + cropW, bottom: 1 };
  }
  const cropH = width / PORTRAIT_ASPECT / height;
  const top = clamp((1 - cropH) * 0.28, 0, 1 - cropH);
  return { left: 0, top, right: 1, bottom: top + cropH };
}

export function computeHeadAndShouldersCropNorm(faceBox, imgWidth, imgHeight) {
  const fw = Math.max(1, faceBox.width);
  const fh = Math.max(1, faceBox.height);
  const fcx = faceBox.left + fw / 2;
  const fcy = faceBox.top + fh / 2;

  let cropH = fh * 2.65;
  let cropW = cropH * PORTRAIT_ASPECT;

  if (cropW > imgWidth) {
    cropW = imgWidth;
    cropH = cropW / PORTRAIT_ASPECT;
  }
  if (cropH > imgHeight) {
    cropH = imgHeight;
    cropW = cropH * PORTRAIT_ASPECT;
  }

  const targetCenterY = fcy + fh * 0.26;
  const left = clamp(fcx - cropW / 2, 0, Math.max(0, imgWidth - cropW));
  const top = clamp(targetCenterY - cropH / 2, 0, Math.max(0, imgHeight - cropH));

  return {
    left: left / imgWidth,
    top: top / imgHeight,
    right: Math.min(1, (left + cropW) / imgWidth),
    bottom: Math.min(1, (top + cropH) / imgHeight),
  };
}

export function renderCroppedPortrait(sourceCanvas, baseCropNorm, adjustment = { scale: 1, offsetX: 0, offsetY: 0 }) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;

  const baseLeft = baseCropNorm.left * w;
  const baseTop = baseCropNorm.top * h;
  const baseWidth = Math.max(1, (baseCropNorm.right - baseCropNorm.left) * w);
  const baseHeight = Math.max(1, (baseCropNorm.bottom - baseCropNorm.top) * h);

  const safeScale = clamp(adjustment.scale ?? 1, 0.65, 3.0);
  let effW = baseWidth / safeScale;
  let effH = baseHeight / safeScale;

  if (effW > w) {
    effW = w;
    effH = effW / PORTRAIT_ASPECT;
  }
  if (effH > h) {
    effH = h;
    effW = effH * PORTRAIT_ASPECT;
  }

  const cx = baseLeft + baseWidth / 2 - (adjustment.offsetX ?? 0) * baseWidth;
  const cy = baseTop + baseHeight / 2 - (adjustment.offsetY ?? 0) * baseHeight;

  const left = clamp(cx - effW / 2, 0, Math.max(0, w - effW));
  const top = clamp(cy - effH / 2, 0, Math.max(0, h - effH));

  const sx = clamp(Math.round(left), 0, w - 1);
  const sy = clamp(Math.round(top), 0, h - 1);
  const sw = clamp(Math.round(effW), 1, w - sx);
  const sh = clamp(Math.round(effH), 1, h - sy);

  const output = document.createElement('canvas');
  output.width = PORTRAIT_OUT_WIDTH;
  output.height = PORTRAIT_OUT_HEIGHT;
  const ctx = output.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, PORTRAIT_OUT_WIDTH, PORTRAIT_OUT_HEIGHT);
  return output;
}

export function createThumbnailDataUrl(portraitCanvas) {
  const thumb = document.createElement('canvas');
  thumb.width = THUMB_WIDTH;
  thumb.height = THUMB_HEIGHT;
  const ctx = thumb.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(portraitCanvas, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  return thumb.toDataURL('image/jpeg', 0.86);
}

export function clamp(val, minVal, maxVal) {
  return Math.max(minVal, Math.min(maxVal, val));
}

/**
 * Rotates a canvas clockwise by 90, 180, or 270 degrees.
 */
export function rotateCanvas(sourceCanvas, degrees) {
  const deg = ((degrees % 360) + 360) % 360;
  if (deg === 0) return sourceCanvas;

  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const swap = deg === 90 || deg === 270;
  const out = document.createElement('canvas');
  out.width = swap ? sh : sw;
  out.height = swap ? sw : sh;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(sourceCanvas, -sw / 2, -sh / 2);
  return out;
}

/**
 * Extracts a padded region around a bounding box and optionally upscales small faces
 * so FaceLandmarker gets optimal resolution even on crowded group photos.
 * Returns { canvas, mapToSource(nx, ny) }.
 */
export function cropRegionCanvas(sourceCanvas, box, padRatio = 0.5, minSideTarget = 384, maxSideLimit = 640) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const baseSide = Math.max(1, box.width, box.height);
  const pad = baseSide * padRatio;

  const left = clamp(Math.floor(box.left - pad), 0, sw - 1);
  const top = clamp(Math.floor(box.top - pad), 0, sh - 1);
  const right = clamp(Math.ceil(box.left + box.width + pad), left + 1, sw);
  const bottom = clamp(Math.ceil(box.top + box.height + pad), top + 1, sh);
  const cropW = Math.max(1, right - left);
  const cropH = Math.max(1, bottom - top);

  const minSide = Math.min(cropW, cropH);
  const maxSide = Math.max(cropW, cropH);
  let scale = 1;
  if (minSide < minSideTarget) {
    scale = Math.min(minSideTarget / minSide, maxSideLimit / maxSide, 4);
  } else if (maxSide > maxSideLimit) {
    scale = maxSideLimit / maxSide;
  }

  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, left, top, cropW, cropH, 0, 0, outW, outH);

  return {
    canvas,
    mapToSource: (nx, ny) => ({
      x: clamp((left + nx * cropW) / sw, 0, 1),
      y: clamp((top + ny * cropH) / sh, 0, 1),
    }),
  };
}

/**
 * Pure Canvas2D image enhancement tuned for pixelated, compressed, or low-res portraits.
 * Works identically in Chrome, Safari, Firefox, and Android WebView (no ctx.filter dependency).
 */
export function createEnhancedCanvas(sourceCanvas, options = {}) {
  const {
    smoothRadius = 1,
    sharpenAmount = 0.55,
    contrastStrength = 0.55,
    minSideTarget = 960,
    maxSideLimit = 1400,
    forceOriginalSize = false,
  } = options;

  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const minSide = Math.min(srcW, srcH);
  const maxSide = Math.max(srcW, srcH);

  let targetW = srcW;
  let targetH = srcH;
  if (!forceOriginalSize && minSide < minSideTarget && maxSide < maxSideLimit) {
    const upScale = Math.min(
      minSideTarget / Math.max(1, minSide),
      maxSideLimit / Math.max(1, maxSide),
      2.5
    );
    if (upScale > 1.05) {
      targetW = Math.max(1, Math.round(srcW * upScale));
      targetH = Math.max(1, Math.round(srcH * upScale));
    }
  }

  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  const src = imgData.data;

  // 1. Separable box-blur approximation (2 passes ≈ Gaussian) to suppress pixel-grid/JPEG blocks
  let working = src;
  if (smoothRadius >= 1) {
    working = separableBlurRGBA(src, targetW, targetH, smoothRadius);
    if (smoothRadius >= 2) {
      working = separableBlurRGBA(working, targetW, targetH, Math.max(1, smoothRadius - 1));
    }
  }

  // 2. Mild unsharp mask on smoothed image to restore eye/nose/lip contour clarity
  const detailBase =
    sharpenAmount > 0.01 ? separableBlurRGBA(working, targetW, targetH, Math.max(1, smoothRadius)) : null;

  const result = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    if (detailBase) {
      result[i] = clamp(Math.round(working[i] + sharpenAmount * (working[i] - detailBase[i])), 0, 255);
      result[i + 1] = clamp(
        Math.round(working[i + 1] + sharpenAmount * (working[i + 1] - detailBase[i + 1])),
        0,
        255
      );
      result[i + 2] = clamp(
        Math.round(working[i + 2] + sharpenAmount * (working[i + 2] - detailBase[i + 2])),
        0,
        255
      );
    } else {
      result[i] = working[i];
      result[i + 1] = working[i + 1];
      result[i + 2] = working[i + 2];
    }
    result[i + 3] = src[i + 3];
  }

  // 3. Gentle percentile luminance stretch (capped so well-exposed photos aren't distorted)
  if (contrastStrength > 0.01) {
    applyGentleAutoContrast(result, targetW * targetH, contrastStrength);
  }

  imgData.data.set(result);
  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Generates targeted fallback canvases used automatically when standard face detection misses a face.
 * Returns { canvas, mapBack(nx, ny) } so detected landmarks map precisely back to sourceCanvas space.
 */
export function createDetectionFallbackCanvas(sourceCanvas, variant) {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;

  if (variant === 'padded_soft') {
    const padRatio = 0.28;
    const base = createEnhancedCanvas(sourceCanvas, {
      smoothRadius: 1,
      sharpenAmount: 0.3,
      contrastStrength: 0.35,
      minSideTarget: 720,
      maxSideLimit: 1100,
    });
    const bw = base.width;
    const bh = base.height;
    const padX = Math.round(bw * padRatio);
    const padY = Math.round(bh * padRatio);
    const canvas = document.createElement('canvas');
    canvas.width = bw + padX * 2;
    canvas.height = bh + padY * 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, padX, padY);
    return {
      canvas,
      mapBack: (nx, ny) => ({
        x: clamp((nx * canvas.width - padX) / bw, 0, 1),
        y: clamp((ny * canvas.height - padY) / bh, 0, 1),
      }),
    };
  }

  if (variant === 'deblock_strong') {
    // Down-and-up smooth pass dissolves coarse mosaic/pixel blocks before sharpening contours
    const maxSide = Math.max(srcW, srcH);
    const softScale = maxSide > 520 ? 0.52 : 1.0;
    const softW = Math.max(96, Math.round(srcW * softScale));
    const softH = Math.max(96, Math.round(srcH * softScale));
    const softCanvas = document.createElement('canvas');
    softCanvas.width = softW;
    softCanvas.height = softH;
    const sctx = softCanvas.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(sourceCanvas, 0, 0, softW, softH);

    const canvas = createEnhancedCanvas(softCanvas, {
      smoothRadius: 2,
      sharpenAmount: 0.35,
      contrastStrength: 0.65,
      minSideTarget: 840,
      maxSideLimit: 1280,
    });
    return {
      canvas,
      mapBack: (nx, ny) => ({ x: nx, y: ny }),
    };
  }

  // Default: 'upscaled_smooth'
  const canvas = createEnhancedCanvas(sourceCanvas, {
    smoothRadius: 1,
    sharpenAmount: 0.45,
    contrastStrength: 0.5,
    minSideTarget: 880,
    maxSideLimit: 1320,
  });
  return {
    canvas,
    mapBack: (nx, ny) => ({ x: nx, y: ny }),
  };
}

function separableBlurRGBA(src, w, h, radius) {
  const r = Math.max(1, Math.min(4, Math.round(radius)));
  const win = r * 2 + 1;
  const temp = new Uint8ClampedArray(src.length);
  const dst = new Uint8ClampedArray(src.length);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let dx = -r; dx <= r; dx++) {
      const cx = clamp(dx, 0, w - 1);
      const p = rowOff + cx * 4;
      sr += src[p];
      sg += src[p + 1];
      sb += src[p + 2];
    }
    for (let x = 0; x < w; x++) {
      const outP = rowOff + x * 4;
      temp[outP] = (sr / win) | 0;
      temp[outP + 1] = (sg / win) | 0;
      temp[outP + 2] = (sb / win) | 0;
      temp[outP + 3] = src[outP + 3];

      const remX = clamp(x - r, 0, w - 1);
      const addX = clamp(x + r + 1, 0, w - 1);
      const remP = rowOff + remX * 4;
      const addP = rowOff + addX * 4;
      sr += src[addP] - src[remP];
      sg += src[addP + 1] - src[remP + 1];
      sb += src[addP + 2] - src[remP + 2];
    }
  }

  // Vertical pass
  const stride = w * 4;
  for (let x = 0; x < w; x++) {
    const colOff = x * 4;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let dy = -r; dy <= r; dy++) {
      const cy = clamp(dy, 0, h - 1);
      const p = cy * stride + colOff;
      sr += temp[p];
      sg += temp[p + 1];
      sb += temp[p + 2];
    }
    for (let y = 0; y < h; y++) {
      const outP = y * stride + colOff;
      dst[outP] = (sr / win) | 0;
      dst[outP + 1] = (sg / win) | 0;
      dst[outP + 2] = (sb / win) | 0;
      dst[outP + 3] = temp[outP + 3];

      const remY = clamp(y - r, 0, h - 1);
      const addY = clamp(y + r + 1, 0, h - 1);
      const remP = remY * stride + colOff;
      const addP = addY * stride + colOff;
      sr += temp[addP] - temp[remP];
      sg += temp[addP + 1] - temp[remP + 1];
      sb += temp[addP + 2] - temp[remP + 2];
    }
  }

  return dst;
}

function applyGentleAutoContrast(rgba, pixelCount, strength) {
  const hist = new Uint32Array(256);
  const sampleStep = pixelCount > 250000 ? 4 : 1;
  let total = 0;
  for (let p = 0; p < pixelCount; p += sampleStep) {
    const i = p * 4;
    const lum = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    hist[clamp(lum, 0, 255)]++;
    total++;
  }
  if (total < 16) return;

  const lowTarget = total * 0.015;
  const highTarget = total * 0.985;
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total - highTarget) {
      high = v;
      break;
    }
  }

  const span = high - low;
  if (span >= 225 || span < 25) return; // Already well-contrasted or flat image

  const targetGain = clamp(240 / span, 1, 1.45);
  const effGain = 1 + (targetGain - 1) * strength;
  const effLow = low * strength * 0.6;

  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = clamp(Math.round((rgba[i] - effLow) * effGain), 0, 255);
    rgba[i + 1] = clamp(Math.round((rgba[i + 1] - effLow) * effGain), 0, 255);
    rgba[i + 2] = clamp(Math.round((rgba[i + 2] - effLow) * effGain), 0, 255);
  }
}
