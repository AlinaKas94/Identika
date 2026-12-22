/**
 * Local comparison history stored strictly on-device in IndexedDB.
 * Keeps at most the latest 5 comparisons with compressed 360x450 JPEG portrait blobs
 * so total storage stays tiny (~250-350 KB max for all 5 entries).
 */

export const MAX_HISTORY_ENTRIES = 5;
const DB_NAME = 'identika_history_v1';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const PORTRAIT_W = 360;
const PORTRAIT_H = 450;
const PORTRAIT_JPEG_QUALITY = 0.8;

let dbPromise = null;

function isIndexedDbAvailable() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openHistoryDb() {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      dbPromise = null;
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      resolve(null);
    };
    request.onblocked = () => {
      dbPromise = null;
      resolve(null);
    };
  });

  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

export function canvasToHistoryBlob(srcCanvas, width = PORTRAIT_W, height = PORTRAIT_H, quality = PORTRAIT_JPEG_QUALITY) {
  return new Promise((resolve) => {
    if (!srcCanvas || !srcCanvas.width || !srcCanvas.height || typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const target = document.createElement('canvas');
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    const srcAspect = srcCanvas.width / srcCanvas.height;
    const dstAspect = width / height;
    let sx = 0;
    let sy = 0;
    let sw = srcCanvas.width;
    let sh = srcCanvas.height;
    if (srcAspect > dstAspect) {
      sw = srcCanvas.height * dstAspect;
      sx = (srcCanvas.width - sw) / 2;
    } else {
      sh = srcCanvas.width / dstAspect;
      sy = (srcCanvas.height - sh) / 2;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, width, height);

    if (typeof target.toBlob === 'function') {
      target.toBlob(
        (blob) => {
          target.width = 0;
          target.height = 0;
          resolve(blob || null);
        },
        'image/jpeg',
        quality
      );
    } else {
      target.width = 0;
      target.height = 0;
      resolve(null);
    }
  });
}

export function blobToCanvas(blob) {
  return new Promise((resolve, reject) => {
    if (!blob) {
      reject(new Error('Missing portrait blob'));
      return;
    }
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || PORTRAIT_W;
      canvas.height = img.naturalHeight || PORTRAIT_H;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas 2D context unavailable'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode stored portrait'));
    };
    img.src = url;
  });
}

function estimateJsonBytes(obj) {
  try {
    const json = JSON.stringify(obj);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch {
    return 0;
  }
}

export function computeHistoryTotalBytes(entries) {
  return (entries || []).reduce((sum, entry) => {
    if (typeof entry.sizeBytes === 'number' && Number.isFinite(entry.sizeBytes)) {
      return sum + entry.sizeBytes;
    }
    const blobBytes = (entry.firstBlob?.size || 0) + (entry.secondBlob?.size || 0);
    return sum + blobBytes;
  }, 0);
}

export function formatHistoryBytesUk(bytes) {
  if (!bytes || bytes <= 0) return '0 КБ';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} МБ`;
}

export function sanitizeResultForHistory(result) {
  if (!result) return null;
  const metrics = result.metrics
    ? {
        cosineSimilarity:
          typeof result.metrics.cosineSimilarity === 'number'
            ? Number(result.metrics.cosineSimilarity.toFixed(4))
            : undefined,
        avgInferenceMs:
          typeof result.metrics.avgInferenceMs === 'number'
            ? Math.round(result.metrics.avgInferenceMs)
            : undefined,
        alternateModeLabel: result.metrics.alternateModeLabel || undefined,
        alternateModePercent:
          typeof result.metrics.alternateModePercent === 'number'
            ? result.metrics.alternateModePercent
            : undefined,
      }
    : undefined;

  return {
    pairKey: String(result.pairKey || ''),
    overallPercent: Math.round(Math.max(0, Math.min(100, Number(result.overallPercent) || 0))),
    verdict: String(result.verdict || ''),
    summary: String(result.summary || ''),
    engineMode: result.engineMode === 'ARCFACE' ? 'ARCFACE' : 'GEOMETRY_HOG',
    hasPoseWarning: Boolean(result.hasPoseWarning),
    qualityHints: Array.isArray(result.qualityHints)
      ? result.qualityHints.slice(0, 6).map((h) => String(h || '')).filter(Boolean)
      : [],
    hasEngineDivergence: Boolean(result.hasEngineDivergence),
    avgTraitPercent:
      typeof result.avgTraitPercent === 'number' && Number.isFinite(result.avgTraitPercent)
        ? Math.round(Math.max(0, Math.min(100, result.avgTraitPercent)))
        : undefined,
    traits: Array.isArray(result.traits)
      ? result.traits.slice(0, 5).map((t) => ({
          category: String(t.category || ''),
          scorePercent: Math.round(Math.max(0, Math.min(100, Number(t.scorePercent) || 0))),
          description: String(t.description || ''),
        }))
      : [],
    metrics,
  };
}

export function trimHistoryEntries(entries, maxEntries = MAX_HISTORY_ENTRIES) {
  const sorted = [...entries].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return {
    keep: sorted.slice(0, maxEntries),
    removeIds: sorted.slice(maxEntries).map((e) => e.id),
  };
}

export async function saveHistoryEntry({
  id,
  firstLabel,
  secondLabel,
  firstCanvas,
  secondCanvas,
  firstEnhanced = false,
  secondEnhanced = false,
  result,
  timestamp = Date.now(),
}) {
  const db = await openHistoryDb();
  if (!db || !id || !firstCanvas || !secondCanvas || !result) return false;

  const cleanResult = sanitizeResultForHistory(result);
  if (!cleanResult) return false;

  const [firstBlob, secondBlob] = await Promise.all([
    canvasToHistoryBlob(firstCanvas),
    canvasToHistoryBlob(secondCanvas),
  ]);
  if (!firstBlob || !secondBlob) return false;

  const safeFirstLabel = String(firstLabel || 'Особа 1').slice(0, 24);
  const safeSecondLabel = String(secondLabel || 'Особа 2').slice(0, 24);
  const metaPayload = {
    id: String(id),
    timestamp,
    engineMode: cleanResult.engineMode,
    firstLabel: safeFirstLabel,
    secondLabel: safeSecondLabel,
    firstEnhanced: Boolean(firstEnhanced),
    secondEnhanced: Boolean(secondEnhanced),
    result: cleanResult,
  };
  const sizeBytes = firstBlob.size + secondBlob.size + estimateJsonBytes(metaPayload);

  const record = {
    ...metaPayload,
    firstBlob,
    secondBlob,
    sizeBytes,
  };

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    const all = await reqPromise(store.getAll());
    const { removeIds } = trimHistoryEntries(all, MAX_HISTORY_ENTRIES);
    for (const removeId of removeIds) {
      store.delete(removeId);
    }
    await txDone(tx);
    return true;
  } catch (err) {
    console.warn('History save failed:', err);
    return false;
  }
}

export async function listHistoryEntries() {
  const db = await openHistoryDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const all = await reqPromise(store.getAll());
    await txDone(tx);
    return (all || []).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  } catch (err) {
    console.warn('History load failed:', err);
    return [];
  }
}

export async function deleteHistoryEntry(id) {
  const db = await openHistoryDb();
  if (!db || !id) return false;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    await txDone(tx);
    return true;
  } catch (err) {
    console.warn('History delete failed:', err);
    return false;
  }
}

export async function clearHistoryEntries() {
  const db = await openHistoryDb();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    await txDone(tx);
    return true;
  } catch (err) {
    console.warn('History clear failed:', err);
    return false;
  }
}

export async function restoreHistoryEntries(entries) {
  const db = await openHistoryDb();
  if (!db || !Array.isArray(entries) || !entries.length) return false;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const { keep } = trimHistoryEntries(entries, MAX_HISTORY_ENTRIES);
    for (const entry of keep) {
      if (entry && entry.id) store.put(entry);
    }
    await txDone(tx);
    return true;
  } catch (err) {
    console.warn('History restore failed:', err);
    return false;
  }
}
