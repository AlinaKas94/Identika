/**
 * Identika Web — Main Application Controller
 * Ports ComparisonViewModel.kt + Compose UI components cleanly to vanilla ES modules.
 */

import {
  clamp,
  createEnhancedCanvas,
  createThumbnailDataUrl,
  decodeOrientedImage,
  defaultPortraitCropNorm,
  isHeicFile,
  isSupportedImageFile,
  renderCroppedPortrait,
  rotateCanvas,
} from './engine/imageUtil.js?v=2.1.0';
import { renderAlignedOverlayPortrait } from './engine/arcFaceEmbedder.js?v=2.1.0';
import { TRAIT_LABELS, WebFaceEngine } from './engine/faceEngine.js?v=2.1.0';
import {
  copyCardImageToClipboard,
  copyTextToClipboard,
  downloadCardPng,
  ensureCardFontsLoaded,
  formatTraitBreakdownText,
  renderComparisonCard,
  shareCardImage,
} from './engine/cardExporter.js?v=2.1.0';
import {
  MAX_HISTORY_ENTRIES,
  blobToCanvas,
  clearHistoryEntries,
  computeHistoryTotalBytes,
  deleteHistoryEntry,
  formatHistoryBytesUk,
  listHistoryEntries,
  restoreHistoryEntries,
  saveHistoryEntry,
} from './engine/historyStore.js?v=2.1.0';
import { initAnalytics, trackEvent } from './engine/analytics.js?v=2.1.0';

const STORAGE_KEYS = {
  theme: 'identika.themeMode',
  cardTheme: 'identika.cardThemeMode',
  cardFormat: 'identika.cardFormatMode',
  engine: 'identika.engineMode',
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 37; // r = 37 in index.html SVG

const ICONS = {
  addPhoto:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 20H4V6h9V4H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2v-9h-2v9zm-7.79-3.17-1.96-2.36L5.5 18h11l-3.54-4.71zM20 4V1h-2v3h-3c.01.01 0 2 0 2h3v2.99c.01.01 2 0 2 0V6h3V4h-3z"/></svg>',
  tune:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"/></svg>',
  error:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z"/></svg>',
  info:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
  hub:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 16l-4-4V8.82C14.16 8.4 15 7.3 15 6c0-1.66-1.34-3-3-3S9 4.34 9 6c0 1.3.84 2.4 2 2.82V12l-4 4H3v5h5v-3.05l4-4.2 4 4.2V21h5v-5h-4z"/></svg>',
  arch:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.36 18.78 6.61 21l1.62-1.54 2.77-7.6c-.68-.17-1.28-.51-1.77-.98l-2.87 7.9zm8.41-7.9c-.49.47-1.1.81-1.77.98l2.77 7.6L17.39 21l.26-2.22-2.88-7.9zM15 8c0-1.3-.84-2.4-2-2.82V3h-2v2.18C9.84 5.6 9 6.7 9 8c0 1.66 1.34 3 3 3s3-1.34 3-3zm-3 1c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1z"/></svg>',
  add:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>',
  themeAuto:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.85 12.65h2.3L12 9l-1.15 3.65zM20 8.69V4h-4.69L12 .69 8.69 4H4v4.69L.69 12 4 15.31V20h4.69L12 23.31 15.31 20H20v-4.69L23.31 12 20 8.69zM14.3 16l-.7-2h-3.2l-.7 2H7.8L11 7h2l3.2 9h-1.9z"/></svg>',
  themeLight:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z"/></svg>',
  themeDark:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z"/></svg>',
  person:
    '<svg class="slot-placeholder-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.9c1.16 0 2.1.94 2.1 2.1s-.94 2.1-2.1 2.1S9.9 9.16 9.9 8s.94-2.1 2.1-2.1m0 9c2.97 0 6.1 1.46 6.1 2.1v1.1H5.9V17c0-.64 3.13-2.1 6.1-2.1M12 4C9.79 4 8 5.79 8 8s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 9c-2.67 0-8 1.34-8 4v3h16v-3c0-2.66-5.33-4-8-4z"/></svg>',
  group:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>',
};

const faceEngine = new WebFaceEngine();

const state = {
  persons: [],
  activePair: null, // "idA::idB"
  results: new Map(),
  engineMode: loadPref(STORAGE_KEYS.engine, 'ARCFACE'),
  arcFaceAvailable: true,
  themeMode: loadPref(STORAGE_KEYS.theme, 'SYSTEM'),
  cardThemeMode: loadPref(STORAGE_KEYS.cardTheme, 'LIGHT'),
  cardFormatMode: loadPref(STORAGE_KEYS.cardFormat, 'VERTICAL') === 'HORIZONTAL' ? 'HORIZONTAL' : 'VERTICAL',
  editingPersonId: null,
  replaceTargetId: null,
  facePickerPersonId: null,
  facePickerDraftIndex: 0,
  nextPersonNumber: 1,
  processingQueue: Promise.resolve(),
  copiedTraitsRecently: false,
  copiedTraitsTimer: null,
  analyzingStatusText: 'Аналізуємо портрети…',
  historySnapshot: null, // { id, timestamp, first, second, result }
};

// Crop editor scratch state
let cropDraft = { scale: 1, offsetX: 0, offsetY: 0 };
let cropDraftFaceIndex = 0;
let cropDraftEnhanced = false;
let cropDraftRotationDeg = 0;
let cropRotatedCache = { src: null, deg: 0, canvas: null };
let cropDragging = false;
let cropDragStart = { x: 0, y: 0, offsetX: 0, offsetY: 0 };
let resetCropGestures = () => {};
let snackbarTimer = null;
let swReady = false;
let overlayMode = 'SPLIT'; // 'SPLIT' | 'BLEND'
let overlayPercent = 50;
let overlayFirstCanvas = null;
let overlaySecondCanvas = null;
let overlayFirstLabel = 'Особа 1';
let overlaySecondLabel = 'Особа 2';
let historySaveTimer = null;
let historyThumbUrls = [];
let historyRenderToken = 0;
let historyRestoreToken = 0;
let previewRenderToken = 0;
let pendingUndoClear = null;
let pendingUndoClearTimer = null;
let pendingUndoHistoryBackup = null;
let pendingUndoHistoryTimer = null;
let swUpdateShown = false;
const trackedComparisonKeys = new Set();
const exportCanvas = document.createElement('canvas');

// Cached DOM elements
const els = {
  btnClearAll: document.getElementById('btn-clear-all'),
  btnHistory: document.getElementById('btn-history'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  themeIconSlot: document.getElementById('theme-icon-slot'),
  btnInfo: document.getElementById('btn-info'),
  slotFirst: document.getElementById('slot-first'),
  slotSecond: document.getElementById('slot-second'),
  scoreBadge: document.getElementById('score-badge'),
  scoreRingProgress: document.getElementById('score-ring-progress'),
  scoreBadgeSpinner: document.getElementById('score-badge-spinner'),
  scoreBadgeValue: document.getElementById('score-badge-value'),
  scoreNumber: document.getElementById('score-number'),
  engineToggleMobile: document.getElementById('engine-toggle-mobile'),
  engineToggleDesktop: document.getElementById('engine-toggle-desktop'),
  pairSwitcherSection: document.getElementById('pair-switcher-section'),
  pairSwitcherRow: document.getElementById('pair-switcher-row'),
  btnOpenMatrix: document.getElementById('btn-open-matrix'),
  addThirdWrap: document.getElementById('add-third-wrap'),
  btnAddThird: document.getElementById('btn-add-third'),
  snapshotActionsWrap: document.getElementById('snapshot-actions-wrap'),
  snapshotBannerLabel: document.getElementById('snapshot-banner-label'),
  btnExitSnapshot: document.getElementById('btn-exit-snapshot'),
  detailsArea: document.getElementById('details-area'),
  exportBar: document.getElementById('export-bar'),
  btnCopyCard: document.getElementById('btn-copy-card'),
  btnSaveCard: document.getElementById('btn-save-card'),
  btnPreviewCard: document.getElementById('btn-preview-card'),
  dropOverlay: document.getElementById('drop-overlay'),
  inputMulti: document.getElementById('input-multi-photo'),
  inputReplace: document.getElementById('input-replace-photo'),
  snackbar: document.getElementById('snackbar'),
  cropModal: document.getElementById('crop-modal'),
  cropFacesSection: document.getElementById('crop-faces-section'),
  cropFacesLabel: document.getElementById('crop-faces-label'),
  cropOpenPickerBtn: document.getElementById('crop-open-picker-btn'),
  cropFacesStrip: document.getElementById('crop-faces-strip'),
  cropFrame: document.getElementById('crop-canvas-frame'),
  cropCanvas: document.getElementById('crop-preview-canvas'),
  cropZoomSlider: document.getElementById('crop-zoom-slider'),
  cropZoomReadout: document.getElementById('crop-zoom-readout'),
  cropAutoBtn: document.getElementById('crop-auto-btn'),
  cropEnhanceBtn: document.getElementById('crop-enhance-btn'),
  cropRotateBtn: document.getElementById('crop-rotate-btn'),
  cropLabelInput: document.getElementById('crop-label-input'),
  cropReplaceBtn: document.getElementById('crop-replace-btn'),
  cropRemoveBtn: document.getElementById('crop-remove-btn'),
  cropSaveBtn: document.getElementById('crop-save-btn'),
  cropCloseBtn: document.getElementById('crop-close-btn'),
  facePickerModal: document.getElementById('face-picker-modal'),
  facePickerCanvas: document.getElementById('face-picker-canvas'),
  facePickerCloseBtn: document.getElementById('face-picker-close-btn'),
  facePickerStrip: document.getElementById('face-picker-strip'),
  facePickerConfirmBtn: document.getElementById('face-picker-confirm-btn'),
  facePickerAddBtn: document.getElementById('face-picker-add-btn'),
  overlayModal: document.getElementById('overlay-modal'),
  overlayCloseBtn: document.getElementById('overlay-close-btn'),
  overlayModeSplit: document.getElementById('overlay-mode-split'),
  overlayModeBlend: document.getElementById('overlay-mode-blend'),
  overlayFrame: document.getElementById('overlay-canvas-frame'),
  overlayCanvas: document.getElementById('overlay-canvas'),
  overlaySlider: document.getElementById('overlay-slider'),
  overlayLabelFirst: document.getElementById('overlay-label-first'),
  overlayLabelSecond: document.getElementById('overlay-label-second'),
  overlayPercentReadout: document.getElementById('overlay-percent-readout'),
  overlayHint: document.getElementById('overlay-hint'),
  previewModal: document.getElementById('preview-modal'),
  previewModalTitle: document.getElementById('preview-modal-title'),
  previewBox: document.getElementById('card-preview-box'),
  previewCanvas: document.getElementById('card-preview-canvas'),
  previewCloseBtn: document.getElementById('preview-close-btn'),
  chipFormatHorizontal: document.getElementById('chip-format-horizontal'),
  chipFormatVertical: document.getElementById('chip-format-vertical'),
  chipCardLight: document.getElementById('chip-card-light'),
  chipCardDark: document.getElementById('chip-card-dark'),
  sheetCopyBtn: document.getElementById('sheet-copy-btn'),
  sheetSaveBtn: document.getElementById('sheet-save-btn'),
  sheetShareBtn: document.getElementById('sheet-share-btn'),
  aboutModal: document.getElementById('about-modal'),
  aboutCloseBtn: document.getElementById('about-close-btn'),
  aboutDoneBtn: document.getElementById('about-done-btn'),
  aboutLiveMetrics: document.getElementById('about-live-metrics'),
  engineStatusBox: document.getElementById('engine-status-box'),
  engineRetryBtn: document.getElementById('engine-retry-btn'),
  matrixModal: document.getElementById('matrix-modal'),
  matrixCloseBtn: document.getElementById('matrix-close-btn'),
  matrixTopPairBtn: document.getElementById('matrix-top-pair-btn'),
  matrixTableWrap: document.getElementById('matrix-table-wrap'),
  matrixFootnote: document.getElementById('matrix-footnote'),
  historyModal: document.getElementById('history-modal'),
  historyCloseBtn: document.getElementById('history-close-btn'),
  historyStorageInfo: document.getElementById('history-storage-info'),
  historyClearBtn: document.getElementById('history-clear-btn'),
  historyList: document.getElementById('history-list'),
};

function loadPref(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors
  }
}

function pairKeyOf(a, b) {
  return a <= b ? `${a}::${b}` : `${b}::${a}`;
}

function deletePairsForPerson(personId) {
  for (const key of Array.from(state.results.keys())) {
    const [a, b] = key.split('::');
    if (a === personId || b === personId) state.results.delete(key);
  }
}

function releaseCanvas(canvas) {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function isCanvasReferencedElsewhere(canvas, excludePerson) {
  if (!canvas) return false;
  return state.persons.some(
    (p) =>
      p !== excludePerson &&
      (p.rawSourceCanvas === canvas ||
        p.enhancedSourceCanvas === canvas ||
        p.sourceCanvas === canvas ||
        p.croppedCanvas === canvas)
  );
}

function releaseUnsharedPersonCanvases(person, extraCanvases = []) {
  const unique = new Set(
    [
      person?.rawSourceCanvas,
      person?.enhancedSourceCanvas,
      person?.sourceCanvas,
      person?.croppedCanvas,
      ...extraCanvases,
    ].filter(Boolean)
  );
  for (const canvas of unique) {
    if (!isCanvasReferencedElsewhere(canvas, person)) {
      releaseCanvas(canvas);
    }
  }
}

function getActiveFirst() {
  if (state.historySnapshot) return state.historySnapshot.first;
  if (state.activePair) {
    const [idA] = state.activePair.split('::');
    const found = state.persons.find((p) => p.id === idA);
    if (found) return found;
  }
  return state.persons[0] || null;
}

function getActiveSecond() {
  if (state.historySnapshot) return state.historySnapshot.second;
  if (state.activePair) {
    const [, idB] = state.activePair.split('::');
    const found = state.persons.find((p) => p.id === idB);
    if (found) return found;
  }
  return state.persons[1] || null;
}

function getActiveResult() {
  if (state.historySnapshot) return state.historySnapshot.result;
  const a = getActiveFirst();
  const b = getActiveSecond();
  if (!a || !b) return null;
  return state.results.get(pairKeyOf(a.id, b.id)) || null;
}

function effectiveDarkTheme() {
  if (state.themeMode === 'DARK') return true;
  if (state.themeMode === 'LIGHT') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyTheme() {
  const isDark = effectiveDarkTheme();
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0d0f14' : '#f7f8fa');
  const icon =
    state.themeMode === 'LIGHT'
      ? ICONS.themeLight
      : state.themeMode === 'DARK'
        ? ICONS.themeDark
        : ICONS.themeAuto;
  const label =
    state.themeMode === 'LIGHT'
      ? 'Світла тема'
      : state.themeMode === 'DARK'
        ? 'Темна тема'
        : 'Системна тема';
  els.themeIconSlot.innerHTML = icon;
  els.btnThemeToggle.title = label;
}

function syncBodyScrollLock() {
  const anyOpen =
    !els.cropModal.classList.contains('hidden') ||
    !els.facePickerModal.classList.contains('hidden') ||
    !els.overlayModal.classList.contains('hidden') ||
    !els.previewModal.classList.contains('hidden') ||
    !els.matrixModal.classList.contains('hidden') ||
    !els.historyModal.classList.contains('hidden') ||
    !els.aboutModal.classList.contains('hidden');
  document.body.classList.toggle('modal-open', anyOpen);
}

function formatFacesCount(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} особа`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} особи`;
  return `${count} осіб`;
}

function showSnackbar(message, options = {}) {
  const { actionLabel = null, onAction = null, durationMs = actionLabel ? 5500 : 2600 } = options;
  const exportVisible = !els.exportBar.classList.contains('hidden');
  els.snackbar.style.bottom = exportVisible
    ? 'calc(88px + env(safe-area-inset-bottom))'
    : 'calc(24px + env(safe-area-inset-bottom))';

  els.snackbar.textContent = '';
  const textSpan = document.createElement('span');
  textSpan.className = 'snackbar-text';
  textSpan.textContent = message;
  els.snackbar.appendChild(textSpan);

  const hasAction = Boolean(actionLabel && typeof onAction === 'function');
  els.snackbar.classList.toggle('has-action', hasAction);
  if (hasAction) {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'snackbar-action';
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener('click', () => {
      clearTimeout(snackbarTimer);
      els.snackbar.classList.remove('visible');
      onAction();
    });
    els.snackbar.appendChild(actionBtn);
  }

  els.snackbar.classList.add('visible');
  clearTimeout(snackbarTimer);
  if (durationMs > 0) {
    snackbarTimer = setTimeout(() => {
      els.snackbar.classList.remove('visible');
    }, durationMs);
  }
}

function openMultiPicker() {
  els.inputMulti.value = '';
  els.inputMulti.click();
}

function openReplacePicker(personId) {
  state.replaceTargetId = personId;
  els.inputReplace.value = '';
  els.inputReplace.click();
}

function makeId() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function addFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => isSupportedImageFile(f));
  if (!files.length) return;

  finalizePendingUndoClear();
  historyRestoreToken++;
  if (state.historySnapshot) clearHistorySnapshot();
  const newEntries = files.map((file) => ({
    id: makeId(),
    file,
    label: `Особа ${state.nextPersonNumber++}`,
    rawSourceCanvas: null,
    enhancedSourceCanvas: null,
    sourceCanvas: null,
    enhanced: false,
    usedAutoEnhance: false,
    decodeErrorMessage: null,
    croppedCanvas: null,
    croppedUrl: null,
    thumbUrl: null,
    autoCropRectNorm: null,
    adjustment: { scale: 1, offsetX: 0, offsetY: 0 },
    detectedFaces: [],
    selectedFaceIndex: 0,
    features: null,
    status: 'ANALYZING',
    analysisToken: 0,
  }));

  state.persons.push(...newEntries);
  if (!state.activePair && state.persons.length >= 2) {
    state.activePair = pairKeyOf(state.persons[0].id, state.persons[1].id);
  }
  renderAll();

  for (const entry of newEntries) {
    enqueuePersonAnalysis(entry);
  }
}

function replacePersonFile(personId, file) {
  const person = state.persons.find((p) => p.id === personId);
  if (!person || !file) return;

  person.analysisToken = (person.analysisToken || 0) + 1;
  if (person.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(person.croppedUrl);
  releaseUnsharedPersonCanvases(person);
  person.file = file;
  person.rawSourceCanvas = null;
  person.enhancedSourceCanvas = null;
  person.sourceCanvas = null;
  person.enhanced = false;
  person.usedAutoEnhance = false;
  person.decodeErrorMessage = null;
  person.croppedCanvas = null;
  person.croppedUrl = null;
  person.thumbUrl = null;
  person.autoCropRectNorm = null;
  person.adjustment = { scale: 1, offsetX: 0, offsetY: 0 };
  person.detectedFaces = [];
  person.selectedFaceIndex = 0;
  person.features = null;
  person.status = 'ANALYZING';

  deletePairsForPerson(personId);

  closeCropModal();
  closeOverlayModal();
  if (state.facePickerPersonId === personId) closeFacePickerModal();
  renderAll();
  enqueuePersonAnalysis(person);
}

function removePerson(personId) {
  const idx = state.persons.findIndex((p) => p.id === personId);
  if (idx === -1) return;
  const [removed] = state.persons.splice(idx, 1);
  removed.analysisToken = (removed.analysisToken || 0) + 1;
  if (removed.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(removed.croppedUrl);
  releaseUnsharedPersonCanvases(removed);

  deletePairsForPerson(personId);

  if (state.persons.length < 2) {
    state.activePair = null;
    closeOverlayModal();
    closePreviewModal();
  } else if (state.activePair) {
    const [a, b] = state.activePair.split('::');
    const valid = state.persons.some((p) => p.id === a) && state.persons.some((p) => p.id === b);
    if (!valid) {
      state.activePair = pairKeyOf(state.persons[0].id, state.persons[1].id);
    }
  }
  if (!state.persons.length) {
    state.nextPersonNumber = 1;
  }

  closeCropModal();
  if (state.facePickerPersonId === personId) closeFacePickerModal();
  renderAll();
}

function clearHistorySnapshot() {
  if (!state.historySnapshot) return;
  const { first, second } = state.historySnapshot;
  if (first?.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(first.croppedUrl);
  if (second?.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(second.croppedUrl);
  releaseCanvas(first?.croppedCanvas);
  releaseCanvas(second?.croppedCanvas);
  state.historySnapshot = null;
}

function finalizePendingUndoClear() {
  if (pendingUndoClearTimer) {
    clearTimeout(pendingUndoClearTimer);
    pendingUndoClearTimer = null;
  }
  if (!pendingUndoClear) return;
  const parked = pendingUndoClear;
  pendingUndoClear = null;
  const snap = parked.historySnapshot;
  if (snap) {
    if (snap.first?.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(snap.first.croppedUrl);
    if (snap.second?.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(snap.second.croppedUrl);
    releaseCanvas(snap.first?.croppedCanvas);
    releaseCanvas(snap.second?.croppedCanvas);
  }
  for (const p of parked.persons) {
    p.analysisToken = (p.analysisToken || 0) + 1;
    if (p.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(p.croppedUrl);
    releaseUnsharedPersonCanvases(p);
  }
  parked.results.clear();
}

function undoClearAll() {
  if (!pendingUndoClear) return;
  if (pendingUndoClearTimer) {
    clearTimeout(pendingUndoClearTimer);
    pendingUndoClearTimer = null;
  }
  const restored = pendingUndoClear;
  pendingUndoClear = null;
  state.persons = restored.persons;
  state.results = restored.results;
  state.activePair = restored.activePair;
  state.nextPersonNumber = restored.nextPersonNumber;
  state.historySnapshot = restored.historySnapshot;
  for (const p of state.persons) {
    if (p.status === 'ANALYZING') {
      enqueuePersonAnalysis(p);
    }
  }
  renderAll();
  showSnackbar('Порівняння відновлено');
}

function clearAll() {
  const hadAnything = state.persons.length > 0 || Boolean(state.historySnapshot);
  if (!hadAnything) return;

  finalizePendingUndoClear();
  historyRestoreToken++;
  clearTimeout(historySaveTimer);
  clearTimeout(state.copiedTraitsTimer);
  state.copiedTraitsRecently = false;

  pendingUndoClear = {
    persons: [...state.persons],
    results: new Map(state.results),
    activePair: state.activePair,
    nextPersonNumber: state.nextPersonNumber,
    historySnapshot: state.historySnapshot,
  };

  state.historySnapshot = null;
  state.persons = [];
  state.results = new Map();
  state.activePair = null;
  state.nextPersonNumber = 1;
  closeCropModal();
  closeFacePickerModal();
  closeOverlayModal();
  closePreviewModal();
  closeMatrixModal();
  renderAll();

  pendingUndoClearTimer = setTimeout(finalizePendingUndoClear, 5500);
  showSnackbar('Порівняння очищено', {
    actionLabel: 'Відмінити',
    onAction: undoClearAll,
    durationMs: 5500,
  });
}

function enqueueQueuedTask(task) {
  const next = state.processingQueue
    .then(() => task())
    .catch((err) => console.error('Queue error:', err));
  state.processingQueue = next;
  return next;
}

function enqueuePersonAnalysis(person) {
  const token = (person.analysisToken || 0) + 1;
  person.analysisToken = token;
  return enqueueQueuedTask(() => analyzePerson(person, { token }));
}

function getOrCreateEnhancedSource(person) {
  if (!person.rawSourceCanvas) return null;
  if (!person.enhancedSourceCanvas) {
    person.enhancedSourceCanvas = createEnhancedCanvas(person.rawSourceCanvas, {
      smoothRadius: 1,
      sharpenAmount: 0.55,
      contrastStrength: 0.55,
      minSideTarget: 960,
      maxSideLimit: 1400,
    });
  }
  return person.enhancedSourceCanvas;
}

async function analyzePerson(person, options = {}) {
  const token = typeof options.token === 'number' ? options.token : person.analysisToken || 0;
  const isStale = () => !state.persons.includes(person) || (person.analysisToken || 0) !== token;
  if (isStale()) return;

  const updateAnalyzingStatus = (msg) => {
    if (isStale()) return;
    state.analyzingStatusText = msg;
    const statusEl = document.getElementById('analyzing-status-text');
    if (statusEl) statusEl.textContent = msg;
  };

  if (!person.rawSourceCanvas || options.forceRedecode) {
    try {
      updateAnalyzingStatus('Читаємо фото…');
      const decoded = await decodeOrientedImage(person.file, updateAnalyzingStatus);
      if (isStale()) {
        releaseCanvas(decoded);
        return;
      }
      if (person.rawSourceCanvas && !isCanvasReferencedElsewhere(person.rawSourceCanvas, person)) {
        releaseCanvas(person.rawSourceCanvas);
      }
      person.rawSourceCanvas = decoded;
      person.enhancedSourceCanvas = null;
      person.decodeErrorMessage = null;
    } catch (err) {
      console.warn('Decode failed:', err);
      if (isStale()) return;
      const isHeic = await isHeicFile(person.file);
      if (isStale()) return;
      person.decodeErrorMessage = isHeic
        ? 'Не вдалося розкодувати файл HEIC/HEIF у браузері. Перевірте інтернет-зʼєднання (для завантаження декодера) або збережіть фото у JPG/PNG.'
        : 'Перевірте файл зображення або спробуйте ще раз чи замініть фото.';
      person.status = 'DECODE_ERROR';
      trackEvent('error-decode', 'Decode error');
      state.analyzingStatusText = 'Аналізуємо портрети…';
      renderAll();
      return;
    }
  }

  if (isStale()) return;
  const sourceCanvas = person.enhanced
    ? getOrCreateEnhancedSource(person) || person.rawSourceCanvas
    : person.rawSourceCanvas;
  person.sourceCanvas = sourceCanvas;

  let analysis = null;
  try {
    analysis = await faceEngine.analyzeCanvas(sourceCanvas, updateAnalyzingStatus);
  } catch (err) {
    console.warn('Face analysis error:', err);
    faceEngine.lastDetectorError = err?.message || String(err);
    if (isStale()) return;
    const fallbackRect = defaultPortraitCropNorm(sourceCanvas.width, sourceCanvas.height);
    await applyCroppedCanvas(person, sourceCanvas, fallbackRect, { scale: 1, offsetX: 0, offsetY: 0 });
    person.status = 'NO_FACE';
    state.analyzingStatusText = 'Аналізуємо портрети…';
    showSnackbar(
      faceEngine.detectorReady
        ? 'Помилка аналізу обличчя — деталі у «?».'
        : 'Не вдалося завантажити модуль виявлення обличчя. Перевірте інтернет-зʼєднання.'
    );
    renderAll();
    return;
  }

  if (isStale()) {
    if (analysis?.orientedCanvas && analysis.orientedCanvas !== sourceCanvas) {
      releaseCanvas(analysis.orientedCanvas);
    }
    return;
  }

  if (!analysis) {
    const fallbackRect = defaultPortraitCropNorm(sourceCanvas.width, sourceCanvas.height);
    await applyCroppedCanvas(person, sourceCanvas, fallbackRect, { scale: 1, offsetX: 0, offsetY: 0 });
    person.status = 'NO_FACE';
    trackEvent('error-no-face', 'No face detected');
    state.analyzingStatusText = 'Аналізуємо портрети…';
    renderAll();
    return;
  }

  if (analysis.orientedCanvas && analysis.appliedRotationDeg) {
    const prevRaw = person.rawSourceCanvas;
    const prevEnh = person.enhancedSourceCanvas;
    if (person.enhanced) {
      person.enhancedSourceCanvas = analysis.orientedCanvas;
      if (prevRaw) {
        person.rawSourceCanvas = rotateCanvas(prevRaw, analysis.appliedRotationDeg);
      }
      if (prevEnh && prevEnh !== analysis.orientedCanvas && !isCanvasReferencedElsewhere(prevEnh, person)) {
        releaseCanvas(prevEnh);
      }
      if (prevRaw && !isCanvasReferencedElsewhere(prevRaw, person)) {
        releaseCanvas(prevRaw);
      }
    } else {
      person.rawSourceCanvas = analysis.orientedCanvas;
      person.enhancedSourceCanvas = null;
      if (prevRaw && prevRaw !== analysis.orientedCanvas && !isCanvasReferencedElsewhere(prevRaw, person)) {
        releaseCanvas(prevRaw);
      }
      if (prevEnh && !isCanvasReferencedElsewhere(prevEnh, person)) {
        releaseCanvas(prevEnh);
      }
    }
    person.sourceCanvas = analysis.orientedCanvas;
  }

  person.detectedFaces = analysis.detectedFaces || [];
  person.selectedFaceIndex = analysis.selectedFaceIndex || 0;
  person.usedAutoEnhance = Boolean(analysis.usedAutoEnhance);
  await applyCroppedCanvas(person, person.sourceCanvas, analysis.autoCropRectNorm, {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  });
  person.features = analysis.features;
  person.status = 'READY';

  if (!analysis.arcFaceAvailable && state.arcFaceAvailable) {
    state.arcFaceAvailable = false;
    state.engineMode = 'GEOMETRY_HOG';
    trackEvent('error-arcface-fallback', 'Neural model fallback');
    showSnackbar('Нейромодель не вдалося завантажити — тимчасово використовується режим «За рисами». Деталі у «?»');
  } else if (person.detectedFaces.length >= 2) {
    showSnackbar(
      `Знайдено ${formatFacesCount(person.detectedFaces.length)} — натисніть бейдж на фото, щоб обрати потрібну.`
    );
  } else if (analysis.appliedRotationDeg) {
    showSnackbar(`Фото автоматично повернуто на ${analysis.appliedRotationDeg}° для розпізнавання обличчя.`);
  } else if (person.usedAutoEnhance) {
    showSnackbar('Обличчя знайдено після автоматичного покращення фото.');
  }

  recomputeAllPairs(false);
  state.analyzingStatusText = 'Аналізуємо портрети…';
  renderAll();
  if (!els.previewModal.classList.contains('hidden')) {
    refreshPreviewCanvas();
  }
  scheduleHistorySave();
}

async function applyCroppedCanvas(person, sourceCanvas, baseRect, adjustment) {
  const prevCropped = person.croppedCanvas;
  const cropped = renderCroppedPortrait(sourceCanvas, baseRect, adjustment);
  person.autoCropRectNorm = baseRect;
  person.croppedCanvas = cropped;
  person.thumbUrl = createThumbnailDataUrl(cropped);
  if (person.croppedUrl?.startsWith('blob:')) URL.revokeObjectURL(person.croppedUrl);
  person.croppedUrl = cropped.toDataURL('image/jpeg', 0.92);
  if (
    prevCropped &&
    prevCropped !== cropped &&
    prevCropped !== person.rawSourceCanvas &&
    prevCropped !== person.enhancedSourceCanvas &&
    prevCropped !== person.sourceCanvas &&
    !isCanvasReferencedElsewhere(prevCropped, person)
  ) {
    releaseCanvas(prevCropped);
  }
}

function recomputeAllPairs(forceRecompute) {
  const ready = state.persons.filter((p) => p.features);
  if (ready.length < 2) return;
  if (forceRecompute) state.results.clear();

  for (let i = 0; i < ready.length; i++) {
    for (let j = i + 1; j < ready.length; j++) {
      const a = ready[i];
      const b = ready[j];
      const key = pairKeyOf(a.id, b.id);
      if (forceRecompute || !state.results.has(key)) {
        const res = faceEngine.compare(key, a.features, b.features, state.engineMode);
        state.results.set(key, res);
        if (!trackedComparisonKeys.has(key)) {
          trackedComparisonKeys.add(key);
          trackEvent('comparison-done', 'Comparison completed');
        }
      }
    }
  }
  scheduleHistorySave();
}

function setEngineMode(mode) {
  if (state.historySnapshot) {
    showSnackbar('Для зміни методу завантажте оригінали фото.');
    return;
  }
  if (mode === 'ARCFACE' && !state.arcFaceAvailable) {
    showSnackbar('Нейромодель недоступна — використовується порівняння за рисами.');
    return;
  }
  if (state.engineMode === mode) return;
  state.engineMode = mode;
  trackEvent(
    mode === 'ARCFACE' ? 'engine-switch-arcface' : 'engine-switch-geometry',
    mode === 'ARCFACE' ? 'Switch to Neural Model' : 'Switch to Geometry'
  );
  savePref(STORAGE_KEYS.engine, mode);
  recomputeAllPairs(true);
  renderAll();
  if (!els.previewModal.classList.contains('hidden')) {
    refreshPreviewCanvas();
  }
  scheduleHistorySave();
}

function renderAll() {
  const isSnapshot = Boolean(state.historySnapshot);
  els.btnClearAll.classList.toggle('hidden', state.persons.length === 0 && !isSnapshot);

  const first = getActiveFirst();
  const second = getActiveSecond();
  const result = getActiveResult();

  renderSlot(els.slotFirst, first, 'Особа 1');
  renderSlot(els.slotSecond, second, 'Особа 2');
  renderScoreBadge(first, second, result);
  renderEngineToggle(els.engineToggleMobile);
  renderEngineToggle(els.engineToggleDesktop);
  renderPairSwitcher();
  renderSnapshotBanner();
  renderDetailsArea(first, second, result);

  els.exportBar.classList.toggle('hidden', !result);
}

function renderSnapshotBanner() {
  const snap = state.historySnapshot;
  els.snapshotActionsWrap.classList.toggle('hidden', !snap);
  if (!snap) return;
  els.snapshotBannerLabel.textContent = `Знімок з історії · ${formatHistoryDateUk(snap.timestamp)}`;
  els.btnExitSnapshot.textContent =
    state.persons.length > 0 ? 'До поточного' : 'Нове порівняння';
}

function renderSlot(container, person, placeholderLabel) {
  if (!person) {
    const isTouchOnly = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    const hint = isTouchOnly ? 'Натисніть, щоб обрати' : 'Натисніть або перетягніть';
    container.innerHTML = `
      <button type="button" class="slot-empty-btn">
        <span class="slot-empty-icon">${ICONS.addPhoto}</span>
        <span class="slot-empty-title">${escapeHtml(placeholderLabel)}</span>
        <span class="slot-empty-sub">${hint}</span>
      </button>
      <div class="slot-label-spacer"></div>
    `;
    container.querySelector('button').addEventListener('click', openMultiPicker);
    return;
  }

  let overlay = '';
  if (person.status === 'ANALYZING') {
    overlay = `<div class="slot-analyzing-overlay"><div class="spinner"></div></div>`;
  } else if (person.status === 'NO_FACE' || person.status === 'DECODE_ERROR') {
    const label = person.status === 'NO_FACE' ? 'Обличчя не знайдено' : 'Помилка файлу';
    overlay = `<div class="slot-status-pill">${ICONS.error}<span>${label}</span></div>`;
  } else if (person.status === 'READY' && !person.isHistorySnapshot) {
    overlay = `<span class="slot-crop-chip" title="Підправити кадр">${ICONS.tune}</span>`;
  }

  const multiFaceCount =
    person.status === 'READY' && !person.isHistorySnapshot ? (person.detectedFaces?.length || 0) : 0;
  const facesChip =
    multiFaceCount >= 2
      ? `<button type="button" class="slot-faces-chip" data-action="pick-face" aria-label="Вибрати обличчя: знайдено ${formatFacesCount(multiFaceCount)}" data-testid="slot_faces_chip">${ICONS.group}<span>${formatFacesCount(multiFaceCount)}</span></button>`
      : '';

  const media = person.croppedUrl
    ? `<img src="${person.croppedUrl}" alt="Портрет: ${escapeHtml(person.label)}" />`
    : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">${ICONS.person}</div>`;

  const actionLabel = person.isHistorySnapshot
    ? `Портрет з історії: ${escapeHtml(person.label)}`
    : `Налаштувати портрет: ${escapeHtml(person.label)}`;

  container.innerHTML = `
    <div class="slot-media-wrap">
      <button type="button" class="slot-filled-btn" aria-label="${actionLabel}">
        ${media}
        ${overlay}
      </button>
      ${facesChip}
    </div>
    <div class="slot-label">${escapeHtml(person.label)}</div>
  `;
  container.querySelector('.slot-filled-btn').addEventListener('click', () => {
    if (person.isHistorySnapshot) {
      showSnackbar('Це знімок з історії — натисніть «Нове порівняння» для кадрування.');
      return;
    }
    openCropModal(person.id);
  });
  container.querySelector('[data-action="pick-face"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openFacePickerModal(person.id);
  });
}

function renderScoreBadge(first, second, result) {
  const showGauge =
    Boolean(result) ||
    (first?.status === 'ANALYZING' && Boolean(second)) ||
    (second?.status === 'ANALYZING' && Boolean(first));

  els.scoreBadge.classList.toggle('hidden', !showGauge);
  if (!showGauge) return;

  if (!result) {
    els.scoreBadge.disabled = true;
    els.scoreBadge.setAttribute('aria-label', 'Йде аналіз схожості');
    els.scoreBadgeSpinner.classList.remove('hidden');
    els.scoreBadgeValue.classList.add('hidden');
    els.scoreRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    return;
  }

  els.scoreBadge.disabled = false;
  const badgeAria = state.historySnapshot
    ? `Схожість ${result.overallPercent}% (знімок з історії)`
    : `Схожість ${result.overallPercent}% — натисніть, щоб порівняти накладкою`;
  els.scoreBadge.setAttribute('aria-label', badgeAria);
  els.scoreBadge.title = state.historySnapshot
    ? 'Накладка доступна для живого порівняння з оригіналами фото'
    : 'Натисніть, щоб порівняти накладкою';
  els.scoreBadgeSpinner.classList.add('hidden');
  els.scoreBadgeValue.classList.remove('hidden');
  els.scoreNumber.textContent = String(result.overallPercent);
  const offset = RING_CIRCUMFERENCE * (1 - clamp(result.overallPercent, 0, 100) / 100);
  requestAnimationFrame(() => {
    els.scoreRingProgress.style.strokeDashoffset = String(offset);
  });
}

function renderEngineToggle(mount) {
  const activeMode = state.historySnapshot
    ? state.historySnapshot.result?.engineMode || state.engineMode
    : state.engineMode;
  const arcActive = activeMode === 'ARCFACE';
  const lockArc = Boolean(state.historySnapshot) || !state.arcFaceAvailable;
  const lockGeo = Boolean(state.historySnapshot);
  mount.innerHTML = `
    <div class="engine-toggle" role="radiogroup" aria-label="Метод порівняння">
      <button type="button" class="engine-opt ${arcActive ? 'active' : ''}" data-mode="ARCFACE"
        ${lockArc && !arcActive ? 'disabled' : ''} data-testid="engine_toggle_arcface">
        ${ICONS.hub}
        <span>Нейромодель</span>
      </button>
      <button type="button" class="engine-opt ${!arcActive ? 'active' : ''}" data-mode="GEOMETRY_HOG"
        ${lockGeo && arcActive ? 'disabled' : ''} data-testid="engine_toggle_hog">
        ${ICONS.arch}
        <span>За рисами</span>
      </button>
    </div>
  `;
  mount.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => setEngineMode(btn.dataset.mode));
  });
}

function buildSortedPairs() {
  const count = state.persons.length;
  const pairs = [];
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const a = state.persons[i];
      const b = state.persons[j];
      const key = pairKeyOf(a.id, b.id);
      const score = state.results.get(key)?.overallPercent;
      pairs.push({
        i,
        j,
        a,
        b,
        key,
        score: typeof score === 'number' ? score : null,
      });
    }
  }
  pairs.sort((p1, p2) => {
    if (p1.score === null && p2.score === null) return p1.i - p2.i || p1.j - p2.j;
    if (p1.score === null) return 1;
    if (p2.score === null) return -1;
    return p2.score - p1.score || p1.i - p2.i || p1.j - p2.j;
  });
  return pairs;
}

function renderPairSwitcher() {
  const isSnapshot = Boolean(state.historySnapshot);
  const count = state.persons.length;
  els.addThirdWrap.classList.toggle('hidden', isSnapshot || count !== 2);
  els.pairSwitcherSection.classList.toggle('hidden', isSnapshot || count < 3);
  if (isSnapshot || count < 3) return;

  const pairs = buildSortedPairs();
  const scoredPairs = pairs.filter((p) => p.score !== null);
  const topScore = scoredPairs.length >= 2 ? scoredPairs[0].score : null;
  els.btnOpenMatrix.classList.toggle('hidden', scoredPairs.length < 2);

  const chips = pairs.map(({ i, j, a, b, key, score }) => {
    const isSelected = state.activePair === key;
    const isTop = topScore !== null && score === topScore;
    const titleText = `${a.label} і ${b.label}${score !== null ? ` · ${score}%` : ''}`;
    return `
      <button type="button" class="pair-chip ${isSelected ? 'active' : ''} ${isTop ? 'pair-chip-top' : ''}" data-pair="${key}" role="tab" aria-selected="${isSelected}" title="${escapeHtml(titleText)}" aria-label="${escapeHtml(titleText)}">
        <span class="pair-avatars">
          ${a.thumbUrl ? `<img class="mini-avatar" src="${a.thumbUrl}" alt="" />` : '<span class="mini-avatar"></span>'}
          ${b.thumbUrl ? `<img class="mini-avatar second" src="${b.thumbUrl}" alt="" />` : '<span class="mini-avatar second"></span>'}
        </span>
        ${isTop ? '<span class="pair-top-star" aria-hidden="true">★</span>' : ''}
        <span>${i + 1}–${j + 1}</span>
        ${score !== null ? `<span class="pair-score">· ${score}%</span>` : ''}
      </button>
    `;
  });

  chips.push(`
    <button type="button" class="pair-chip pair-chip-add" id="btn-pair-add-more">
      ${ICONS.add}
      <span>Додати</span>
    </button>
  `);

  els.pairSwitcherRow.innerHTML = chips.join('');
  els.pairSwitcherRow.querySelectorAll('[data-pair]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePair = btn.dataset.pair;
      renderAll();
      scheduleHistorySave();
    });
  });
  document.getElementById('btn-pair-add-more')?.addEventListener('click', openMultiPicker);
}

function renderDetailsArea(first, second, result) {
  const isAnalyzingAny = state.persons.some((p) => p.status === 'ANALYZING');
  const decodeErr =
    first?.status === 'DECODE_ERROR'
      ? first
      : second?.status === 'DECODE_ERROR'
        ? second
        : state.persons.find((p) => p.status === 'DECODE_ERROR');

  if (result) {
    const subtitle =
      result.engineMode === 'ARCFACE'
        ? 'Стислий розбір рис · за пропорціями зон'
        : 'Стислий розбір рис';
    const warningHtml = result.hasPoseWarning
      ? `<div class="warning-banner">${ICONS.info}<span>Одне з фото повернуте вбік — точність може бути нижчою. Найкраще підходить знімок анфас.</span></div>`
      : '';
    const qualityHintsHtml =
      Array.isArray(result.qualityHints) && result.qualityHints.length > 0
        ? `<div class="info-banner" data-testid="photo_quality_banner">${ICONS.info}<span>Умови зйомки: ${escapeHtml(result.qualityHints.join(', '))} — точність може бути дещо нижчою.</span></div>`
        : '';
    const autoEnhanceHtml =
      first?.usedAutoEnhance || second?.usedAutoEnhance || first?.enhanced || second?.enhanced
        ? `<div class="info-banner" data-testid="auto_enhance_banner">${ICONS.info}<span>Застосовано покращення зображення (згладжування пікселів і контраст), щоб надійніше знайти обличчя — точність на стиснутих фото може бути дещо нижчою.</span></div>`
        : '';
    const divergenceHtml = result.hasEngineDivergence
      ? `<div class="info-banner" data-testid="engine_divergence_banner">${ICONS.info}<span>Загальний відсоток рахує Нейромодель, а шкали нижче показують лише геометрію пропорцій зон — у різних людей вони можуть збігатися вище (середнє: ${result.avgTraitPercent}%).</span></div>`
      : '';
    const traitsHtml = result.traits
      .map(
        (t) => `
        <div class="trait-row">
          <div class="trait-row-head">
            <span class="trait-name">${TRAIT_LABELS[t.category]}</span>
            <span class="trait-pct">${t.scorePercent}%</span>
          </div>
          <div class="trait-bar-track">
            <div class="trait-bar-fill" data-width="${t.scorePercent}"></div>
          </div>
          <div class="trait-desc">${escapeHtml(t.description)}</div>
        </div>`
      )
      .join('');

    els.detailsArea.innerHTML = `
      <div class="card">
        <div class="trait-head">
          <div>
            <h2 class="trait-verdict">${escapeHtml(result.verdict)}</h2>
            <div class="trait-subtitle">${subtitle}</div>
          </div>
          <span class="score-pill">${result.overallPercent}%</span>
        </div>
        ${warningHtml}
        ${qualityHintsHtml}
        ${autoEnhanceHtml}
        ${divergenceHtml}
        <div class="traits-list">${traitsHtml}</div>
        <hr class="divider" />
        <p class="trait-summary">${escapeHtml(result.summary)}</p>
        <div class="trait-actions">
          <button type="button" id="btn-copy-traits" class="copy-pill ${state.copiedTraitsRecently ? 'copied' : ''}" data-testid="copy_traits_text_button">
            ${state.copiedTraitsRecently ? ICONS.check : ICONS.copy}
            <span>${state.copiedTraitsRecently ? 'Скопійовано' : 'Скопіювати текст'}</span>
          </button>
        </div>
      </div>
    `;

    // Animate progress bars
    requestAnimationFrame(() => {
      els.detailsArea.querySelectorAll('.trait-bar-fill').forEach((bar) => {
        bar.style.width = `${bar.dataset.width}%`;
      });
    });

    document.getElementById('btn-copy-traits')?.addEventListener('click', async () => {
      const text = formatTraitBreakdownText(first.label, second.label, result);
      const ok = await copyTextToClipboard(text);
      if (ok) {
        trackEvent('traits-copy', 'Copy traits text');
        state.copiedTraitsRecently = true;
        showSnackbar('Розбір рис скопійовано в буфер обміну');
        renderDetailsArea(first, second, result);
        clearTimeout(state.copiedTraitsTimer);
        state.copiedTraitsTimer = setTimeout(() => {
          state.copiedTraitsRecently = false;
          renderDetailsArea(getActiveFirst(), getActiveSecond(), getActiveResult());
        }, 1600);
      } else {
        showSnackbar('Не вдалося скопіювати текст');
      }
    });
    return;
  }

  if (decodeErr) {
    const errMsg =
      decodeErr.decodeErrorMessage ||
      'Перевірте файл зображення або спробуйте ще раз чи замініть фото.';
    els.detailsArea.innerHTML = `
      <div class="error-card">
        <h2 class="error-card-title">Не вдалося відкрити вибране фото</h2>
        <p class="error-card-body">${escapeHtml(errMsg)}</p>
        <div class="btn-row">
          <button type="button" id="btn-retry-decode" class="btn btn-primary">Повторити</button>
          <button type="button" id="btn-replace-decode" class="btn btn-outlined">Замінити фото</button>
        </div>
      </div>
    `;
    document.getElementById('btn-retry-decode')?.addEventListener('click', () => {
      decodeErr.status = 'ANALYZING';
      renderAll();
      enqueuePersonAnalysis(decodeErr);
    });
    document.getElementById('btn-replace-decode')?.addEventListener('click', () => {
      openReplacePicker(decodeErr.id);
    });
    return;
  }

  const noFacePerson =
    first?.status === 'NO_FACE'
      ? first
      : second?.status === 'NO_FACE'
        ? second
        : state.persons.find((p) => p.status === 'NO_FACE');

  if (noFacePerson && !isAnalyzingAny) {
    const canEnhanceRetry = Boolean(noFacePerson.rawSourceCanvas) && !noFacePerson.enhanced;
    const canRotateRetry = Boolean(noFacePerson.rawSourceCanvas);
    els.detailsArea.innerHTML = `
      <div class="error-card">
        <h2 class="error-card-title">Обличчя не знайдено</h2>
        <p class="error-card-body">Спробуйте покращити фото, повернути на 90° або відкрийте портрет, наблизьте потрібне обличчя й натисніть «Готово».</p>
        <div class="btn-row">
          ${canEnhanceRetry ? `<button type="button" id="btn-enhance-retry" class="btn btn-primary" data-testid="enhance_retry_button">Покращити й повторити</button>` : ''}
          <button type="button" id="btn-replace-noface" class="btn btn-outlined">Замінити фото</button>
        </div>
        ${canRotateRetry ? `<button type="button" id="btn-rotate-noface" class="text-btn" data-testid="rotate_retry_button" style="align-self:center;margin-top:2px;">Повернути на 90° і повторити</button>` : ''}
      </div>
    `;
    document.getElementById('btn-enhance-retry')?.addEventListener('click', () => {
      noFacePerson.enhanced = true;
      noFacePerson.enhancedSourceCanvas = createEnhancedCanvas(noFacePerson.rawSourceCanvas, {
        smoothRadius: 2,
        sharpenAmount: 0.45,
        contrastStrength: 0.7,
        minSideTarget: 960,
        maxSideLimit: 1400,
      });
      noFacePerson.status = 'ANALYZING';
      renderAll();
      enqueuePersonAnalysis(noFacePerson);
    });
    document.getElementById('btn-rotate-noface')?.addEventListener('click', () => {
      noFacePerson.rawSourceCanvas = rotateCanvas(noFacePerson.rawSourceCanvas, 90);
      noFacePerson.enhancedSourceCanvas = null;
      noFacePerson.status = 'ANALYZING';
      renderAll();
      enqueuePersonAnalysis(noFacePerson);
    });
    document.getElementById('btn-replace-noface')?.addEventListener('click', () => {
      openReplacePicker(noFacePerson.id);
    });
    return;
  }

  if (isAnalyzingAny) {
    els.detailsArea.innerHTML = `
      <div class="card analyzing-card">
        <div class="spinner"></div>
        <span id="analyzing-status-text">${escapeHtml(state.analyzingStatusText)}</span>
      </div>
    `;
    return;
  }

  if (state.persons.length === 1) {
    els.detailsArea.innerHTML = `
      <div class="card empty-card">
        <p class="empty-card-sub">Додайте ще одне фото, щоб побачити відсоток схожості</p>
        <button type="button" id="btn-add-second" class="btn btn-primary btn-block" data-testid="add_second_photo_button">
          ${ICONS.addPhoto}
          <span>Додати фото</span>
        </button>
      </div>
    `;
    document.getElementById('btn-add-second')?.addEventListener('click', openMultiPicker);
    return;
  }

  els.detailsArea.innerHTML = `
    <div class="card empty-card">
      <h2 class="empty-card-title">Порівняйте портрети</h2>
      <p class="empty-card-sub">Оберіть два або більше фото для швидкого порівняння рис і створення картки.</p>
      <button type="button" id="btn-add-primary" class="btn btn-primary btn-block" data-testid="add_photo_primary_button">
        ${ICONS.addPhoto}
        <span>Обрати фото (2+)</span>
      </button>
      <div class="paste-hint">Підтримується перетягування файлів і вставка з буфера (Ctrl+V)</div>
    </div>
  `;
  document.getElementById('btn-add-primary')?.addEventListener('click', openMultiPicker);
}

/* Crop Adjust Modal */
function renderFaceStrip(stripEl, faces, activeIndex, onSelect) {
  stripEl.innerHTML = faces
    .map(
      (face, idx) => `
      <button type="button" class="face-thumb-btn ${idx === activeIndex ? 'active' : ''}" data-face-idx="${idx}" role="option" aria-selected="${idx === activeIndex}">
        <img src="${face.thumbUrl}" alt="Обличчя ${idx + 1}" />
        <span class="face-thumb-label">Обличчя ${idx + 1}</span>
      </button>`
    )
    .join('');
  stripEl.querySelectorAll('[data-face-idx]').forEach((btn) => {
    btn.addEventListener('click', () => onSelect(Number(btn.dataset.faceIdx)));
  });
}

function openCropModal(personId) {
  const person = state.persons.find((p) => p.id === personId);
  if (!person) return;
  state.editingPersonId = personId;
  cropDraft = { ...person.adjustment };
  cropDraftFaceIndex = person.selectedFaceIndex || 0;
  cropDraftEnhanced = Boolean(person.enhanced);
  cropDraftRotationDeg = 0;
  els.cropLabelInput.value = person.label;
  els.cropZoomSlider.value = String(cropDraft.scale);
  els.cropZoomReadout.textContent = `${cropDraft.scale.toFixed(1)}×`;
  els.cropAutoBtn.disabled =
    cropDraft.scale === 1 && cropDraft.offsetX === 0 && cropDraft.offsetY === 0;
  els.cropEnhanceBtn.classList.toggle('active', cropDraftEnhanced);
  els.cropEnhanceBtn.setAttribute('aria-pressed', String(cropDraftEnhanced));
  els.cropEnhanceBtn.classList.toggle('hidden', !person.rawSourceCanvas);
  els.cropRotateBtn.classList.toggle('hidden', !person.rawSourceCanvas);

  const faces = person.detectedFaces || [];
  const hasMulti = faces.length >= 2;
  els.cropFacesSection.classList.toggle('hidden', !hasMulti);
  if (hasMulti) {
    els.cropFacesLabel.textContent = `Обличчя на фото (${faces.length})`;
    refreshCropFaceStrip(person);
  }

  drawCropPreview();
  els.cropModal.classList.remove('hidden');
  syncBodyScrollLock();
}

function refreshCropFaceStrip(person) {
  const faces = person.detectedFaces || [];
  if (faces.length < 2) return;
  renderFaceStrip(els.cropFacesStrip, faces, cropDraftFaceIndex, (idx) => {
    if (idx === cropDraftFaceIndex) return;
    cropDraftFaceIndex = idx;
    cropDraft = { scale: 1, offsetX: 0, offsetY: 0 };
    els.cropZoomSlider.value = '1';
    els.cropZoomReadout.textContent = '1.0×';
    els.cropAutoBtn.disabled = true;
    refreshCropFaceStrip(person);
    drawCropPreview();
  });
}

function closeCropModal() {
  state.editingPersonId = null;
  cropDragging = false;
  cropDraftRotationDeg = 0;
  releaseCanvas(cropRotatedCache.canvas);
  cropRotatedCache = { src: null, deg: 0, canvas: null };
  els.cropCanvas.width = 0;
  els.cropCanvas.height = 0;
  resetCropGestures();
  els.cropModal.classList.add('hidden');
  syncBodyScrollLock();
}

function drawCropPreview() {
  const person = state.persons.find((p) => p.id === state.editingPersonId);
  if (!person) return;
  const ctx = els.cropCanvas.getContext('2d');
  if (!ctx) return;
  if (els.cropCanvas.width !== 720 || els.cropCanvas.height !== 900) {
    els.cropCanvas.width = 720;
    els.cropCanvas.height = 900;
  }
  ctx.clearRect(0, 0, els.cropCanvas.width, els.cropCanvas.height);

  const selectedFace = person.detectedFaces?.[cropDraftFaceIndex];
  const baseCanvas = cropDraftEnhanced
    ? getOrCreateEnhancedSource(person) || person.sourceCanvas
    : person.rawSourceCanvas || person.sourceCanvas;
  let previewSource = baseCanvas;
  if (baseCanvas && cropDraftRotationDeg !== 0) {
    if (cropRotatedCache.src !== baseCanvas || cropRotatedCache.deg !== cropDraftRotationDeg) {
      releaseCanvas(cropRotatedCache.canvas);
      cropRotatedCache = {
        src: baseCanvas,
        deg: cropDraftRotationDeg,
        canvas: rotateCanvas(baseCanvas, cropDraftRotationDeg),
      };
    }
    previewSource = cropRotatedCache.canvas;
  }
  const baseRect =
    cropDraftRotationDeg !== 0 && previewSource
      ? defaultPortraitCropNorm(previewSource.width, previewSource.height)
      : selectedFace?.autoCropRectNorm || person.autoCropRectNorm;

  if (previewSource && baseRect) {
    const rendered = renderCroppedPortrait(previewSource, baseRect, cropDraft);
    ctx.drawImage(rendered, 0, 0);
    releaseCanvas(rendered);
  } else if (person.croppedCanvas) {
    ctx.drawImage(person.croppedCanvas, 0, 0);
  }
}

async function applyFaceSelectionToPerson(person, faceIndex, customAdjustment) {
  const face = person.detectedFaces?.[faceIndex];
  if (!face || !person.sourceCanvas) return;

  const token = (person.analysisToken || 0) + 1;
  person.analysisToken = token;
  person.selectedFaceIndex = faceIndex;
  const adj = customAdjustment || { scale: 1, offsetX: 0, offsetY: 0 };
  person.adjustment = { ...adj };

  deletePairsForPerson(person.id);

  await applyCroppedCanvas(person, person.sourceCanvas, face.autoCropRectNorm, adj);

  if (face.features && (face.arcFaceAvailable || !state.arcFaceAvailable)) {
    person.features = face.features;
    person.status = 'READY';
    recomputeAllPairs(false);
    renderAll();
    if (!els.previewModal.classList.contains('hidden')) {
      refreshPreviewCanvas();
    }
    return;
  }

  person.status = 'ANALYZING';
  renderAll();
  enqueueQueuedTask(async () => {
    const isStale = () => !state.persons.includes(person) || (person.analysisToken || 0) !== token;
    if (isStale()) return;
    try {
      const extracted = await faceEngine.extractFaceFeatures(person.sourceCanvas, face, (msg) => {
        if (isStale()) return;
        state.analyzingStatusText = msg;
        const statusEl = document.getElementById('analyzing-status-text');
        if (statusEl) statusEl.textContent = msg;
      });
      if (isStale()) return;
      person.features = extracted.features;
      person.status = extracted.features ? 'READY' : 'NO_FACE';
    } catch (err) {
      console.warn('Face switch extraction failed:', err);
      if (isStale()) return;
      person.features = null;
      person.status = 'NO_FACE';
      showSnackbar('Не вдалося проаналізувати обране обличчя — спробуйте ще раз.');
    }
    state.analyzingStatusText = 'Аналізуємо портрети…';
    recomputeAllPairs(false);
    renderAll();
    if (!els.previewModal.classList.contains('hidden')) {
      refreshPreviewCanvas();
    }
  });
}

async function saveCropModal() {
  const person = state.persons.find((p) => p.id === state.editingPersonId);
  if (!person) return;
  const cleanLabel = els.cropLabelInput.value.trim().slice(0, 24) || person.label;
  person.label = cleanLabel;

  const rotatedChanged = cropDraftRotationDeg !== 0 && Boolean(person.rawSourceCanvas);
  const enhanceChanged = cropDraftEnhanced !== Boolean(person.enhanced);
  if ((rotatedChanged || enhanceChanged) && person.rawSourceCanvas) {
    if (rotatedChanged) {
      person.rawSourceCanvas = rotateCanvas(person.rawSourceCanvas, cropDraftRotationDeg);
      person.enhancedSourceCanvas = null;
    }
    person.enhanced = cropDraftEnhanced;
    person.adjustment = { scale: 1, offsetX: 0, offsetY: 0 };
    person.detectedFaces = [];
    person.selectedFaceIndex = 0;
    person.features = null;
    person.status = 'ANALYZING';
    deletePairsForPerson(person.id);
    closeCropModal();
    renderAll();
    enqueuePersonAnalysis(person);
    showSnackbar(
      rotatedChanged
        ? 'Фото повернуто — оновлюємо аналіз'
        : person.enhanced
          ? 'Покращення якості увімкнено — оновлюємо аналіз'
          : 'Повернено оригінал фото'
    );
    return;
  }

  const faceChanged =
    (person.detectedFaces?.length || 0) >= 2 && cropDraftFaceIndex !== person.selectedFaceIndex;

  if (faceChanged) {
    closeCropModal();
    await applyFaceSelectionToPerson(person, cropDraftFaceIndex, cropDraft);
    showSnackbar(`Обрано обличчя ${cropDraftFaceIndex + 1}`);
    return;
  }

  const changed =
    cropDraft.scale !== person.adjustment.scale ||
    cropDraft.offsetX !== person.adjustment.offsetX ||
    cropDraft.offsetY !== person.adjustment.offsetY;

  person.adjustment = { ...cropDraft };
  if (changed && person.sourceCanvas && person.autoCropRectNorm) {
    await applyCroppedCanvas(person, person.sourceCanvas, person.autoCropRectNorm, person.adjustment);
    // If NO_FACE photo was zoomed/re-framed around a specific face, automatically re-detect inside that crop!
    if (person.status === 'NO_FACE' && (cropDraft.scale > 1.05 || cropDraft.offsetX !== 0 || cropDraft.offsetY !== 0)) {
      person.rawSourceCanvas = person.croppedCanvas;
      person.enhancedSourceCanvas = null;
      person.sourceCanvas = person.croppedCanvas;
      person.adjustment = { scale: 1, offsetX: 0, offsetY: 0 };
      person.status = 'ANALYZING';
      closeCropModal();
      renderAll();
      enqueuePersonAnalysis(person);
      showSnackbar('Шукаємо обличчя у вибраному кадрі…');
      return;
    }
  }

  closeCropModal();
  renderAll();
  if (!els.previewModal.classList.contains('hidden')) {
    refreshPreviewCanvas();
  }
  scheduleHistorySave();
}

/* Multi-Face Picker Modal */
function openFacePickerModal(personId) {
  const person = state.persons.find((p) => p.id === personId);
  if (!person || !person.sourceCanvas || (person.detectedFaces?.length || 0) < 2) return;
  state.facePickerPersonId = personId;
  state.facePickerDraftIndex = person.selectedFaceIndex || 0;
  trackEvent('feature-face-picker', 'Open face picker');
  renderFacePickerModal();
  els.facePickerModal.classList.remove('hidden');
  syncBodyScrollLock();
}

function closeFacePickerModal() {
  state.facePickerPersonId = null;
  releaseCanvas(els.facePickerCanvas);
  els.facePickerModal.classList.add('hidden');
  syncBodyScrollLock();
}

function renderFacePickerModal() {
  const person = state.persons.find((p) => p.id === state.facePickerPersonId);
  if (!person || !person.sourceCanvas) return;
  const faces = person.detectedFaces || [];
  const draftIdx = clamp(state.facePickerDraftIndex, 0, Math.max(0, faces.length - 1));
  state.facePickerDraftIndex = draftIdx;

  // Draw source image + interactive numbered face boxes
  const src = person.sourceCanvas;
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(src.width, src.height));
  const cw = Math.max(1, Math.round(src.width * scale));
  const ch = Math.max(1, Math.round(src.height * scale));
  const canvas = els.facePickerCanvas;
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(src, 0, 0, cw, ch);

  const primaryColor = effectiveDarkTheme() ? '#7b8cff' : '#4658d8';
  const strokeW = Math.max(3, Math.round(Math.min(cw, ch) * 0.0065));

  // Draw unselected boxes first, selected on top
  const order = faces.map((_, i) => i).sort((a, b) => (a === draftIdx ? 1 : b === draftIdx ? -1 : 0));
  for (const idx of order) {
    const f = faces[idx];
    const x = f.boxNorm.left * cw;
    const y = f.boxNorm.top * ch;
    const bw = (f.boxNorm.right - f.boxNorm.left) * cw;
    const bh = (f.boxNorm.bottom - f.boxNorm.top) * ch;
    const isSel = idx === draftIdx;
    const radius = Math.max(8, Math.min(bw, bh) * 0.14);

    if (isSel) {
      ctx.fillStyle = effectiveDarkTheme() ? 'rgba(123, 140, 255, 0.16)' : 'rgba(70, 88, 216, 0.14)';
      drawRoundedRectPath(ctx, x, y, bw, bh, radius);
      ctx.fill();
    }

    ctx.lineWidth = isSel ? strokeW * 1.45 : strokeW;
    ctx.strokeStyle = isSel ? primaryColor : 'rgba(255, 255, 255, 0.88)';
    drawRoundedRectPath(ctx, x, y, bw, bh, radius);
    ctx.stroke();

    if (!isSel) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(17, 19, 26, 0.45)';
      drawRoundedRectPath(ctx, x, y, bw, bh, radius);
      ctx.stroke();
    }

    // Numbered pill badge above (or inside top-left if near edge)
    const pillSize = Math.max(24, Math.round(Math.min(cw, ch) * 0.055));
    const px = clamp(x, 4, cw - pillSize - 4);
    const py = y >= pillSize + 8 ? y - pillSize - 6 : y + 6;
    ctx.fillStyle = isSel ? primaryColor : 'rgba(17, 19, 26, 0.78)';
    ctx.beginPath();
    ctx.arc(px + pillSize / 2, py + pillSize / 2, pillSize / 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(pillSize * 0.54)}px Manrope, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), px + pillSize / 2, py + pillSize / 2 + 0.5);
  }

  renderFaceStrip(els.facePickerStrip, faces, draftIdx, (idx) => {
    state.facePickerDraftIndex = idx;
    renderFacePickerModal();
  });

  els.facePickerConfirmBtn.textContent = `Обрати обличчя ${draftIdx + 1}`;
  els.facePickerAddBtn.classList.toggle('hidden', draftIdx === person.selectedFaceIndex);
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

async function addFaceAsSeparatePerson(sourcePerson, faceIndex) {
  const face = sourcePerson.detectedFaces?.[faceIndex];
  if (!face || !sourcePerson.sourceCanvas) return;

  const newEntry = {
    id: makeId(),
    file: sourcePerson.file,
    label: `Особа ${state.nextPersonNumber++}`,
    rawSourceCanvas: sourcePerson.rawSourceCanvas,
    enhancedSourceCanvas: sourcePerson.enhancedSourceCanvas,
    sourceCanvas: sourcePerson.sourceCanvas,
    enhanced: Boolean(sourcePerson.enhanced),
    usedAutoEnhance: Boolean(sourcePerson.usedAutoEnhance),
    decodeErrorMessage: null,
    croppedCanvas: null,
    croppedUrl: null,
    thumbUrl: null,
    autoCropRectNorm: face.autoCropRectNorm,
    adjustment: { scale: 1, offsetX: 0, offsetY: 0 },
    detectedFaces: sourcePerson.detectedFaces,
    selectedFaceIndex: faceIndex,
    features: null,
    status: 'ANALYZING',
    analysisToken: 0,
  };

  state.persons.push(newEntry);
  if (state.persons.length >= 2) {
    state.activePair = pairKeyOf(sourcePerson.id, newEntry.id);
  }
  closeFacePickerModal();
  await applyCroppedCanvas(newEntry, newEntry.sourceCanvas, face.autoCropRectNorm, newEntry.adjustment);
  renderAll();

  enqueueQueuedTask(async () => {
    if (!state.persons.includes(newEntry)) return;
    try {
      const extracted = await faceEngine.extractFaceFeatures(newEntry.sourceCanvas, face, (msg) => {
        state.analyzingStatusText = msg;
        const statusEl = document.getElementById('analyzing-status-text');
        if (statusEl) statusEl.textContent = msg;
      });
      if (!state.persons.includes(newEntry)) return;
      newEntry.features = extracted.features;
      newEntry.status = extracted.features ? 'READY' : 'NO_FACE';
    } catch (err) {
      console.warn('Add face extraction failed:', err);
      if (!state.persons.includes(newEntry)) return;
      newEntry.features = null;
      newEntry.status = 'NO_FACE';
      showSnackbar('Не вдалося проаналізувати додане обличчя.');
    }
    state.analyzingStatusText = 'Аналізуємо портрети…';
    recomputeAllPairs(false);
    renderAll();
    if (newEntry.status === 'READY') {
      showSnackbar(`Додано обличчя ${faceIndex + 1} як «${newEntry.label}»`);
    }
  });
}

/* Comparison Card Preview Modal (16:9 / 3:4) */
function openPreviewModal() {
  if (!getActiveResult()) return;
  syncCardPreviewControls();
  refreshPreviewCanvas();
  els.previewModal.classList.remove('hidden');
  syncBodyScrollLock();
}

function closePreviewModal() {
  els.previewModal.classList.add('hidden');
  syncBodyScrollLock();
}

function syncCardPreviewControls() {
  const isVertical = state.cardFormatMode === 'VERTICAL';
  els.chipFormatHorizontal.classList.toggle('active', !isVertical);
  els.chipFormatHorizontal.setAttribute('aria-pressed', String(!isVertical));
  els.chipFormatVertical.classList.toggle('active', isVertical);
  els.chipFormatVertical.setAttribute('aria-pressed', String(isVertical));

  const isLight = state.cardThemeMode === 'LIGHT';
  els.chipCardLight.classList.toggle('active', isLight);
  els.chipCardLight.setAttribute('aria-pressed', String(isLight));
  els.chipCardDark.classList.toggle('active', !isLight);
  els.chipCardDark.setAttribute('aria-pressed', String(!isLight));

  if (els.previewModalTitle) {
    els.previewModalTitle.textContent = isVertical
      ? 'Вертикальна картка 3:4'
      : 'Горизонтальна картка 16:9';
  }
  if (els.previewBox) {
    els.previewBox.classList.toggle('vertical', isVertical);
  }
}

async function refreshPreviewCanvas() {
  const token = ++previewRenderToken;
  const first = getActiveFirst();
  const second = getActiveSecond();
  const result = getActiveResult();
  if (!first || !second || !result) return;
  await ensureCardFontsLoaded();
  if (token !== previewRenderToken || els.previewModal.classList.contains('hidden')) return;
  renderComparisonCard(
    els.previewCanvas,
    first,
    second,
    result,
    state.cardThemeMode,
    state.cardFormatMode
  );
}

async function renderCardForExport(usePreviewTheme) {
  const first = getActiveFirst();
  const second = getActiveSecond();
  const result = getActiveResult();
  if (!first || !second || !result) return null;
  await ensureCardFontsLoaded();
  const theme = usePreviewTheme
    ? state.cardThemeMode
    : effectiveDarkTheme()
      ? 'DARK'
      : 'LIGHT';
  return renderComparisonCard(
    exportCanvas,
    first,
    second,
    result,
    theme,
    state.cardFormatMode
  );
}

/* About Modal */
function openAboutModal() {
  const result = getActiveResult();
  if (result) {
    const methodLabel = result.engineMode === 'ARCFACE' ? 'EdgeFace-S' : 'За рисами';
    const cosineBlock =
      typeof result.metrics?.cosineSimilarity === 'number'
        ? `<div data-testid="about_raw_cosine"><div class="metric-label">Cosine</div><div class="metric-value">${result.metrics.cosineSimilarity.toFixed(3)}</div></div>`
        : '';
    const timeBlock =
      typeof result.metrics?.avgInferenceMs === 'number'
        ? `<div><div class="metric-label">Час аналізу</div><div class="metric-value">${result.metrics.avgInferenceMs} мс</div></div>`
        : '';
    const altBlock =
      result.metrics?.alternateModeLabel && typeof result.metrics?.alternateModePercent === 'number'
        ? `<div class="about-alt-note">Метод «${escapeHtml(result.metrics.alternateModeLabel)}»: ${result.metrics.alternateModePercent}%</div>`
        : '';
    els.aboutLiveMetrics.innerHTML = `
      <div class="about-metrics-head">
        <span>Результат поточної пари</span>
        <span>${escapeHtml(methodLabel)}</span>
      </div>
      <div class="about-metrics-grid">
        <div>
          <div class="metric-label">Схожість</div>
          <div class="metric-value">${result.overallPercent}%</div>
        </div>
        ${cosineBlock}
        ${timeBlock}
      </div>
      ${altBlock}
    `;
    els.aboutLiveMetrics.classList.remove('hidden');
  } else {
    els.aboutLiveMetrics.classList.add('hidden');
  }
  const offlineNote = swReady ? ' · Офлайн-кеш активний' : '';
  els.engineStatusBox.textContent = `${faceEngine.getEngineStatusSummary()}${offlineNote}`;
  els.engineRetryBtn.classList.toggle('hidden', !faceEngine.arcFace.initFailed);
  els.aboutModal.classList.remove('hidden');
  syncBodyScrollLock();
}

function closeAboutModal() {
  els.aboutModal.classList.add('hidden');
  syncBodyScrollLock();
}

/* Face Overlay Comparison Modal ("Шторка" / "Прозорість") */
function openOverlayModal() {
  if (state.historySnapshot) {
    showSnackbar('Накладка доступна для живого порівняння з оригіналами фото.');
    return;
  }
  const first = getActiveFirst();
  const second = getActiveSecond();
  const result = getActiveResult();
  if (!first || !second || !result) return;

  const faceA = first.detectedFaces?.[first.selectedFaceIndex];
  const faceB = second.detectedFaces?.[second.selectedFaceIndex];
  if (!first.sourceCanvas || !second.sourceCanvas) return;

  overlayFirstLabel = first.label || 'Особа 1';
  overlaySecondLabel = second.label || 'Особа 2';
  overlayFirstCanvas = renderAlignedOverlayPortrait(
    first.sourceCanvas,
    faceA?.box,
    faceA?.fiveLandmarks,
    480,
    600
  );
  overlaySecondCanvas = renderAlignedOverlayPortrait(
    second.sourceCanvas,
    faceB?.box,
    faceB?.fiveLandmarks,
    480,
    600
  );
  overlayPercent = 50;
  els.overlaySlider.value = '50';
  els.overlayLabelFirst.textContent = overlayFirstLabel;
  els.overlayLabelSecond.textContent = overlaySecondLabel;
  syncOverlayModeUI();
  renderOverlayCanvas();
  els.overlayModal.classList.remove('hidden');
  trackEvent('feature-overlay', 'Open overlay comparison');
  syncBodyScrollLock();
}

function closeOverlayModal() {
  releaseCanvas(overlayFirstCanvas);
  releaseCanvas(overlaySecondCanvas);
  overlayFirstCanvas = null;
  overlaySecondCanvas = null;
  releaseCanvas(els.overlayCanvas);
  els.overlayModal.classList.add('hidden');
  syncBodyScrollLock();
}

function syncOverlayModeUI() {
  const isSplit = overlayMode === 'SPLIT';
  els.overlayModeSplit.classList.toggle('active', isSplit);
  els.overlayModeSplit.setAttribute('aria-selected', String(isSplit));
  els.overlayModeBlend.classList.toggle('active', !isSplit);
  els.overlayModeBlend.setAttribute('aria-selected', String(!isSplit));
  els.overlayFrame.classList.toggle('mode-blend', !isSplit);
  const pct = Math.round(overlayPercent);
  els.overlayPercentReadout.textContent = isSplit ? `${pct}%` : `${100 - pct}% / ${pct}%`;
  els.overlayHint.textContent = isSplit
    ? 'Рухайте шторку прямо по фото або повзунком, щоб порівняти вирівняні обличчя.'
    : 'Повзунок плавно змінює прозорість між двома вирівняними обличчями.';
}

function renderOverlayCanvas() {
  if (!overlayFirstCanvas || !overlaySecondCanvas) return;
  const canvas = els.overlayCanvas;
  if (canvas.width !== 480 || canvas.height !== 600) {
    canvas.width = 480;
    canvas.height = 600;
  }
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  const ratio = clamp(overlayPercent / 100, 0, 1);

  if (overlayMode === 'BLEND') {
    ctx.globalAlpha = 1;
    ctx.drawImage(overlayFirstCanvas, 0, 0, w, h);
    ctx.globalAlpha = ratio;
    ctx.drawImage(overlaySecondCanvas, 0, 0, w, h);
    ctx.globalAlpha = 1;
  } else {
    const splitX = Math.round(w * ratio);
    // Left side: Person 1
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, h);
    ctx.clip();
    ctx.drawImage(overlayFirstCanvas, 0, 0, w, h);
    ctx.restore();

    // Right side: Person 2
    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, 0, w - splitX, h);
    ctx.clip();
    ctx.drawImage(overlaySecondCanvas, 0, 0, w, h);
    ctx.restore();

    // Crisp vertical divider & handle
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(splitX - 1.5, 0, 3, h);

    const handleX = clamp(splitX, 18, w - 18);
    const handleY = h * 0.5;
    ctx.beginPath();
    ctx.arc(handleX, handleY, 18, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Tiny chevron arrows inside handle
    ctx.strokeStyle = '#1e2436';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(handleX - 5, handleY - 5);
    ctx.lineTo(handleX - 9, handleY);
    ctx.lineTo(handleX - 5, handleY + 5);
    ctx.moveTo(handleX + 5, handleY - 5);
    ctx.lineTo(handleX + 9, handleY);
    ctx.lineTo(handleX + 5, handleY + 5);
    ctx.stroke();
  }

  const pct = Math.round(overlayPercent);
  els.overlayPercentReadout.textContent = overlayMode === 'BLEND' ? `${100 - pct}% / ${pct}%` : `${pct}%`;
}

async function retryArcFaceLoad() {
  els.engineRetryBtn.disabled = true;
  els.engineRetryBtn.textContent = 'Завантажуємо EdgeFace-S…';
  faceEngine.resetArcFaceForRetry();

  await enqueueQueuedTask(async () => {
    const ok = await faceEngine.arcFace.ensureInitialized((msg) => {
      els.engineStatusBox.textContent = msg;
    });

    if (ok) {
      state.arcFaceAvailable = true;
      state.engineMode = 'ARCFACE';
      savePref(STORAGE_KEYS.engine, 'ARCFACE');

      for (const person of [...state.persons]) {
        const token = (person.analysisToken || 0) + 1;
        person.analysisToken = token;
        const face = person.detectedFaces?.[person.selectedFaceIndex];
        if (person.sourceCanvas && face) {
          face.features = null;
          face.arcFaceAvailable = null;
          try {
            const extracted = await faceEngine.extractFaceFeatures(person.sourceCanvas, face);
            if (!state.persons.includes(person) || (person.analysisToken || 0) !== token) continue;
            person.features = extracted.features;
            if (extracted.features) person.status = 'READY';
          } catch (err) {
            console.warn('Feature re-extraction failed after model retry:', err);
          }
        }
      }

      recomputeAllPairs(true);
      renderAll();
      if (!els.previewModal.classList.contains('hidden')) refreshPreviewCanvas();
      scheduleHistorySave();
      showSnackbar('Нейромодель успішно завантажено!');
      closeAboutModal();
    } else {
      const offlineNote = swReady ? ' · Офлайн-кеш активний' : '';
      els.engineStatusBox.textContent = `${faceEngine.getEngineStatusSummary()}${offlineNote}`;
      showSnackbar('Не вдалося завантажити нейромодель — деталі вказано внизу.');
    }
  });

  els.engineRetryBtn.disabled = false;
  els.engineRetryBtn.textContent = 'Спробувати завантажити EdgeFace-S ще раз';
  els.engineRetryBtn.classList.toggle('hidden', !faceEngine.arcFace.initFailed);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

/* Similarity Matrix Modal (3+ photos) */
function openMatrixModal() {
  if (state.persons.length < 3 || state.historySnapshot) return;
  renderMatrixModal();
  els.matrixModal.classList.remove('hidden');
  trackEvent('feature-matrix', 'Open similarity matrix');
  syncBodyScrollLock();
}

function closeMatrixModal() {
  els.matrixModal.classList.add('hidden');
  syncBodyScrollLock();
}

function renderMatrixModal() {
  const persons = state.persons;
  const pairs = buildSortedPairs();
  const scoredPairs = pairs.filter((p) => p.score !== null);
  const topPair = scoredPairs.length >= 2 ? scoredPairs[0] : null;

  if (topPair) {
    const topCount = scoredPairs.filter((p) => p.score === topPair.score).length;
    const labelText =
      topCount > 1
        ? `★ Найвища схожість (${topCount} пари)`
        : `★ Найближча пара: ${escapeHtml(topPair.a.label)} і ${escapeHtml(topPair.b.label)}`;
    els.matrixTopPairBtn.classList.remove('hidden');
    els.matrixTopPairBtn.innerHTML = `<span>${labelText}</span><strong>${topPair.score}%</strong>`;
    els.matrixTopPairBtn.onclick = () => {
      state.activePair = topPair.key;
      closeMatrixModal();
      renderAll();
      scheduleHistorySave();
    };
  } else {
    els.matrixTopPairBtn.classList.add('hidden');
    els.matrixTopPairBtn.onclick = null;
  }

  const colHeaders = persons
    .map(
      (p, idx) => `
      <th class="matrix-head-cell" scope="col" title="${escapeHtml(p.label)}">
        <div class="matrix-person-tag col">
          ${p.thumbUrl ? `<img class="matrix-avatar" src="${p.thumbUrl}" alt="" />` : '<span class="matrix-avatar"></span>'}
          <span>#${idx + 1}</span>
        </div>
      </th>`
    )
    .join('');

  const rows = persons
    .map((rowP, r) => {
      const cells = persons
        .map((colP, c) => {
          if (r === c) return '<td class="matrix-diag" aria-hidden="true">—</td>';
          const key = pairKeyOf(rowP.id, colP.id);
          const score = state.results.get(key)?.overallPercent;
          if (typeof score !== 'number') {
            return '<td><button type="button" class="matrix-cell" disabled>…</button></td>';
          }
          const isActive = state.activePair === key;
          const isTop = topPair !== null && score === topPair.score;
          const tint = Math.round(clamp(score, 0, 100) * 0.28);
          const bgStyle = `background: color-mix(in srgb, var(--primary) ${tint}%, var(--surface-variant));`;
          const aria = `${rowP.label} і ${colP.label}: ${score}%`;
          return `<td><button type="button" class="matrix-cell ${isActive ? 'active' : ''} ${isTop ? 'top' : ''}" data-matrix-pair="${key}" style="${bgStyle}" aria-label="${escapeHtml(aria)}" title="${escapeHtml(aria)}">${isTop ? '<span class="matrix-cell-star" aria-hidden="true">★</span>' : ''}${score}%</button></td>`;
        })
        .join('');

      return `
        <tr>
          <th class="matrix-head-cell matrix-row-head" scope="row" title="${escapeHtml(rowP.label)}">
            <div class="matrix-person-tag">
              ${rowP.thumbUrl ? `<img class="matrix-avatar" src="${rowP.thumbUrl}" alt="" />` : '<span class="matrix-avatar"></span>'}
              <span class="matrix-person-name">#${r + 1} ${escapeHtml(rowP.label)}</span>
            </div>
          </th>
          ${cells}
        </tr>`;
    })
    .join('');

  els.matrixTableWrap.innerHTML = `
    <table class="matrix-table" aria-label="Таблиця схожості між усіма фото">
      <thead>
        <tr>
          <th aria-hidden="true"></th>
          ${colHeaders}
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  els.matrixTableWrap.querySelectorAll('[data-matrix-pair]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePair = btn.dataset.matrixPair;
      closeMatrixModal();
      renderAll();
      scheduleHistorySave();
    });
  });

  const engineLabel = state.engineMode === 'ARCFACE' ? 'Нейромодель' : 'За рисами';
  els.matrixFootnote.textContent = `Режим: ${engineLabel}. Натисніть будь-яку клітинку, щоб відкрити пару.`;
}

/* Local Comparison History (IndexedDB, last 5 entries) */
function personHistorySignature(person) {
  const f = person?.file;
  const faceIdx = person?.selectedFaceIndex || 0;
  if (f) return `${f.name}:${f.size}:${f.lastModified}:f${faceIdx}`;
  return String(person?.id || 'unknown');
}

function makeHistoryEntryId(first, second, engineMode) {
  const sigA = personHistorySignature(first);
  const sigB = personHistorySignature(second);
  const pairSig = sigA <= sigB ? `${sigA}__${sigB}` : `${sigB}__${sigA}`;
  return `${pairSig}__${engineMode}`;
}

function scheduleHistorySave() {
  if (state.historySnapshot) return;
  clearTimeout(historySaveTimer);
  historySaveTimer = setTimeout(() => {
    const first = getActiveFirst();
    const second = getActiveSecond();
    const result = getActiveResult();
    if (
      state.historySnapshot ||
      !first ||
      !second ||
      !result ||
      first.status !== 'READY' ||
      second.status !== 'READY' ||
      !first.croppedCanvas ||
      !second.croppedCanvas
    ) {
      return;
    }
    const id = makeHistoryEntryId(first, second, result.engineMode);
    saveHistoryEntry({
      id,
      firstLabel: first.label,
      secondLabel: second.label,
      firstCanvas: first.croppedCanvas,
      secondCanvas: second.croppedCanvas,
      firstEnhanced: Boolean(first.usedAutoEnhance || first.enhanced),
      secondEnhanced: Boolean(second.usedAutoEnhance || second.enhanced),
      result,
    }).catch(() => {});
  }, 700);
}

function formatHistoryDateUk(timestamp) {
  if (!timestamp) return '';
  try {
    return new Date(timestamp).toLocaleString('uk-UA', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function revokeHistoryThumbUrls() {
  for (const url of historyThumbUrls) {
    URL.revokeObjectURL(url);
  }
  historyThumbUrls = [];
}

async function openHistoryModal() {
  els.historyModal.classList.remove('hidden');
  trackEvent('feature-history', 'Open history modal');
  syncBodyScrollLock();
  await renderHistoryModal();
}

function closeHistoryModal() {
  historyRenderToken++;
  els.historyModal.classList.add('hidden');
  revokeHistoryThumbUrls();
  syncBodyScrollLock();
}

async function renderHistoryModal() {
  const token = ++historyRenderToken;
  let entries = [];
  try {
    entries = await listHistoryEntries();
  } catch (err) {
    console.warn('Failed to render history:', err);
  }
  if (token !== historyRenderToken || els.historyModal.classList.contains('hidden')) return;

  revokeHistoryThumbUrls();
  const totalBytes = computeHistoryTotalBytes(entries);
  els.historyStorageInfo.textContent = `${entries.length} / ${MAX_HISTORY_ENTRIES} · ${formatHistoryBytesUk(totalBytes)}`;
  els.historyClearBtn.classList.toggle('hidden', entries.length === 0);

  if (!entries.length) {
    els.historyList.innerHTML = `
      <div class="history-empty">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z" />
        </svg>
        <strong>Історія порожня</strong>
        <span>Готові порівняння зʼявляться тут автоматично.</span>
      </div>
    `;
    return;
  }

  const itemsHtml = entries
    .map((entry) => {
      const urlA = entry.firstBlob ? URL.createObjectURL(entry.firstBlob) : '';
      const urlB = entry.secondBlob ? URL.createObjectURL(entry.secondBlob) : '';
      if (urlA) historyThumbUrls.push(urlA);
      if (urlB) historyThumbUrls.push(urlB);
      const engineName = entry.engineMode === 'ARCFACE' ? 'Нейромодель' : 'За рисами';
      const dateStr = formatHistoryDateUk(entry.timestamp);
      const pct = entry.result?.overallPercent ?? 0;
      const title = `${entry.firstLabel || 'Особа 1'} і ${entry.secondLabel || 'Особа 2'}`;
      return `
        <div class="history-item" data-testid="history_item">
          <button type="button" class="history-item-open" data-history-open="${escapeHtml(entry.id)}">
            <span class="history-avatars">
              ${urlA ? `<img class="history-avatar" src="${urlA}" alt="" />` : '<span class="history-avatar"></span>'}
              ${urlB ? `<img class="history-avatar second" src="${urlB}" alt="" />` : '<span class="history-avatar second"></span>'}
            </span>
            <span class="history-item-text">
              <span class="history-item-title">${escapeHtml(title)}</span>
              <span class="history-item-meta">${escapeHtml(dateStr)} · ${engineName}</span>
            </span>
            <span class="history-score-pill">${pct}%</span>
          </button>
          <button type="button" class="icon-btn history-delete-btn" data-history-delete="${escapeHtml(entry.id)}" aria-label="Видалити запис">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>
      `;
    })
    .join('');

  els.historyList.innerHTML = itemsHtml;

  els.historyList.querySelectorAll('[data-history-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = entries.find((e) => e.id === btn.dataset.historyOpen);
      if (target) restoreHistorySnapshot(target);
    });
  });

  els.historyList.querySelectorAll('[data-history-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await deleteHistoryEntry(btn.dataset.historyDelete);
      } finally {
        await renderHistoryModal();
      }
    });
  });
}

async function restoreHistorySnapshot(entry) {
  const token = ++historyRestoreToken;
  try {
    const [firstCanvas, secondCanvas] = await Promise.all([
      blobToCanvas(entry.firstBlob),
      blobToCanvas(entry.secondBlob),
    ]);
    if (token !== historyRestoreToken) {
      releaseCanvas(firstCanvas);
      releaseCanvas(secondCanvas);
      return;
    }

    const firstUrl = URL.createObjectURL(entry.firstBlob);
    const secondUrl = URL.createObjectURL(entry.secondBlob);

    finalizePendingUndoClear();
    clearTimeout(historySaveTimer);
    clearTimeout(state.copiedTraitsTimer);
    state.copiedTraitsRecently = false;
    clearHistorySnapshot();
    state.historySnapshot = {
      id: entry.id,
      timestamp: entry.timestamp,
      first: {
        id: `hist_a_${entry.id}`,
        label: entry.firstLabel || 'Особа 1',
        status: 'READY',
        croppedCanvas: firstCanvas,
        croppedUrl: firstUrl,
        usedAutoEnhance: Boolean(entry.firstEnhanced),
        isHistorySnapshot: true,
      },
      second: {
        id: `hist_b_${entry.id}`,
        label: entry.secondLabel || 'Особа 2',
        status: 'READY',
        croppedCanvas: secondCanvas,
        croppedUrl: secondUrl,
        usedAutoEnhance: Boolean(entry.secondEnhanced),
        isHistorySnapshot: true,
      },
      result: entry.result,
    };

    closeHistoryModal();
    closeOverlayModal();
    closeCropModal();
    closePreviewModal();
    closeMatrixModal();
    renderAll();
    showSnackbar('Відкрито порівняння з історії');
  } catch (err) {
    if (token !== historyRestoreToken) return;
    console.warn('Failed to restore history entry:', err);
    showSnackbar('Не вдалося відкрити запис з історії');
  }
}

/* Wire Events */
function initEvents() {
  els.btnClearAll.addEventListener('click', clearAll);
  els.btnHistory.addEventListener('click', openHistoryModal);
  els.btnThemeToggle.addEventListener('click', () => {
    state.themeMode =
      state.themeMode === 'SYSTEM'
        ? 'LIGHT'
        : state.themeMode === 'LIGHT'
          ? 'DARK'
          : 'SYSTEM';
    savePref(STORAGE_KEYS.theme, state.themeMode);
    applyTheme();
    const label =
      state.themeMode === 'SYSTEM'
        ? 'Системна тема'
        : state.themeMode === 'LIGHT'
          ? 'Світла тема'
          : 'Темна тема';
    showSnackbar(label);
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.themeMode === 'SYSTEM') applyTheme();
  });

  els.scoreBadge.addEventListener('click', openOverlayModal);
  els.overlayCloseBtn.addEventListener('click', closeOverlayModal);
  els.overlayModal.addEventListener('click', (e) => {
    if (e.target === els.overlayModal) closeOverlayModal();
  });
  els.overlayModeSplit.addEventListener('click', () => {
    overlayMode = 'SPLIT';
    syncOverlayModeUI();
    renderOverlayCanvas();
  });
  els.overlayModeBlend.addEventListener('click', () => {
    overlayMode = 'BLEND';
    syncOverlayModeUI();
    renderOverlayCanvas();
  });
  els.overlaySlider.addEventListener('input', () => {
    overlayPercent = clamp(parseFloat(els.overlaySlider.value) || 0, 0, 100);
    renderOverlayCanvas();
  });
  let overlayDragging = false;
  const updateOverlayFromPointer = (clientX) => {
    const rect = els.overlayFrame.getBoundingClientRect();
    if (!rect.width) return;
    overlayPercent = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    els.overlaySlider.value = String(Math.round(overlayPercent));
    renderOverlayCanvas();
  };
  els.overlayFrame.addEventListener('pointerdown', (e) => {
    overlayDragging = true;
    els.overlayFrame.setPointerCapture?.(e.pointerId);
    updateOverlayFromPointer(e.clientX);
  });
  els.overlayFrame.addEventListener('pointermove', (e) => {
    if (!overlayDragging) return;
    updateOverlayFromPointer(e.clientX);
  });
  const endOverlayDrag = () => {
    overlayDragging = false;
  };
  els.overlayFrame.addEventListener('pointerup', endOverlayDrag);
  els.overlayFrame.addEventListener('pointercancel', endOverlayDrag);

  els.btnInfo.addEventListener('click', openAboutModal);
  els.aboutCloseBtn.addEventListener('click', closeAboutModal);
  els.aboutDoneBtn.addEventListener('click', closeAboutModal);
  els.engineRetryBtn.addEventListener('click', retryArcFaceLoad);
  els.aboutModal.addEventListener('click', (e) => {
    if (e.target === els.aboutModal) closeAboutModal();
  });

  els.btnAddThird.addEventListener('click', openMultiPicker);
  els.btnOpenMatrix.addEventListener('click', openMatrixModal);
  els.btnExitSnapshot.addEventListener('click', () => {
    historyRestoreToken++;
    clearHistorySnapshot();
    renderAll();
  });
  els.matrixCloseBtn.addEventListener('click', closeMatrixModal);
  els.matrixModal.addEventListener('click', (e) => {
    if (e.target === els.matrixModal) closeMatrixModal();
  });
  els.historyCloseBtn.addEventListener('click', closeHistoryModal);
  els.historyModal.addEventListener('click', (e) => {
    if (e.target === els.historyModal) closeHistoryModal();
  });
  els.historyClearBtn.addEventListener('click', async () => {
    els.historyClearBtn.disabled = true;
    try {
      const backup = await listHistoryEntries();
      await clearHistoryEntries();
      await renderHistoryModal();
      if (pendingUndoHistoryTimer) clearTimeout(pendingUndoHistoryTimer);
      pendingUndoHistoryBackup = backup.length ? backup : null;
      if (pendingUndoHistoryBackup) {
        pendingUndoHistoryTimer = setTimeout(() => {
          pendingUndoHistoryBackup = null;
          pendingUndoHistoryTimer = null;
        }, 5500);
        showSnackbar('Історію порівнянь очищено', {
          actionLabel: 'Відмінити',
          onAction: async () => {
            if (!pendingUndoHistoryBackup) return;
            const entriesToRestore = pendingUndoHistoryBackup;
            pendingUndoHistoryBackup = null;
            if (pendingUndoHistoryTimer) {
              clearTimeout(pendingUndoHistoryTimer);
              pendingUndoHistoryTimer = null;
            }
            const ok = await restoreHistoryEntries(entriesToRestore);
            if (!els.historyModal.classList.contains('hidden')) {
              await renderHistoryModal();
            }
            showSnackbar(ok ? 'Історію відновлено' : 'Не вдалося відновити історію');
          },
          durationMs: 5500,
        });
      } else {
        showSnackbar('Історію порівнянь очищено');
      }
    } finally {
      els.historyClearBtn.disabled = false;
    }
  });
  els.inputMulti.addEventListener('change', () => addFiles(els.inputMulti.files));
  els.inputReplace.addEventListener('change', () => {
    const file = els.inputReplace.files?.[0];
    if (file && state.replaceTargetId) {
      replacePersonFile(state.replaceTargetId, file);
    }
    state.replaceTargetId = null;
  });

  // Export bar actions
  els.btnCopyCard.addEventListener('click', async () => {
    const canvas = await renderCardForExport(false);
    if (!canvas) return;
    const ok = await copyCardImageToClipboard(canvas);
    if (ok) {
      const suffix = state.cardFormatMode === 'VERTICAL' ? '3x4' : '16x9';
      trackEvent(`card-copy-${suffix}`, `Copy card ${suffix}`);
    }
    showSnackbar(
      ok
        ? 'Картку порівняння скопійовано в буфер обміну'
        : 'Браузер не дозволяє копіювати PNG — натисніть «Зберегти»'
    );
  });
  els.btnSaveCard.addEventListener('click', async () => {
    const canvas = await renderCardForExport(false);
    if (!canvas) return;
    const suffix = state.cardFormatMode === 'VERTICAL' ? '3x4' : '16x9';
    const ok = await downloadCardPng(canvas, suffix);
    if (ok) trackEvent(`card-save-${suffix}`, `Save card ${suffix}`);
    showSnackbar(ok ? 'Картку збережено у форматі PNG' : 'Не вдалося створити картку порівняння');
  });
  els.btnPreviewCard.addEventListener('click', openPreviewModal);

  // Preview modal actions
  els.previewCloseBtn.addEventListener('click', closePreviewModal);
  els.previewModal.addEventListener('click', (e) => {
    if (e.target === els.previewModal) closePreviewModal();
  });
  els.chipFormatHorizontal.addEventListener('click', () => {
    state.cardFormatMode = 'HORIZONTAL';
    savePref(STORAGE_KEYS.cardFormat, 'HORIZONTAL');
    syncCardPreviewControls();
    refreshPreviewCanvas();
  });
  els.chipFormatVertical.addEventListener('click', () => {
    state.cardFormatMode = 'VERTICAL';
    savePref(STORAGE_KEYS.cardFormat, 'VERTICAL');
    syncCardPreviewControls();
    refreshPreviewCanvas();
  });
  els.chipCardLight.addEventListener('click', () => {
    state.cardThemeMode = 'LIGHT';
    savePref(STORAGE_KEYS.cardTheme, 'LIGHT');
    syncCardPreviewControls();
    refreshPreviewCanvas();
  });
  els.chipCardDark.addEventListener('click', () => {
    state.cardThemeMode = 'DARK';
    savePref(STORAGE_KEYS.cardTheme, 'DARK');
    syncCardPreviewControls();
    refreshPreviewCanvas();
  });
  els.sheetCopyBtn.addEventListener('click', async () => {
    const canvas = await renderCardForExport(true);
    if (!canvas) return;
    const ok = await copyCardImageToClipboard(canvas);
    if (ok) {
      const suffix = state.cardFormatMode === 'VERTICAL' ? '3x4' : '16x9';
      trackEvent(`card-copy-${suffix}`, `Copy card ${suffix}`);
    }
    showSnackbar(
      ok
        ? 'Картку порівняння скопійовано в буфер обміну'
        : 'Браузер не дозволяє копіювати PNG — натисніть «Зберегти PNG»'
    );
  });
  els.sheetSaveBtn.addEventListener('click', async () => {
    const canvas = await renderCardForExport(true);
    if (!canvas) return;
    const suffix = state.cardFormatMode === 'VERTICAL' ? '3x4' : '16x9';
    const ok = await downloadCardPng(canvas, suffix);
    if (ok) trackEvent(`card-save-${suffix}`, `Save card ${suffix}`);
    showSnackbar(ok ? 'Картку збережено у форматі PNG' : 'Не вдалося створити картку порівняння');
  });
  els.sheetShareBtn.addEventListener('click', async () => {
    const result = getActiveResult();
    const canvas = await renderCardForExport(true);
    if (!canvas || !result) return;
    const suffix = state.cardFormatMode === 'VERTICAL' ? '3x4' : '16x9';
    const shared = await shareCardImage(canvas, result, suffix);
    if (shared) {
      trackEvent(`card-share-${suffix}`, `Share card ${suffix}`);
    } else {
      await downloadCardPng(canvas, suffix);
      trackEvent(`card-save-${suffix}`, `Save card ${suffix}`);
      showSnackbar('Картку завантажено — надішліть файл у потрібний месенджер');
    }
  });

  // Crop modal events
  els.cropCloseBtn.addEventListener('click', closeCropModal);
  els.cropModal.addEventListener('click', (e) => {
    if (e.target === els.cropModal) closeCropModal();
  });
  els.cropAutoBtn.addEventListener('click', () => {
    cropDraft = { scale: 1, offsetX: 0, offsetY: 0 };
    els.cropZoomSlider.value = '1';
    els.cropZoomReadout.textContent = '1.0×';
    els.cropAutoBtn.disabled = true;
    drawCropPreview();
  });
  els.cropEnhanceBtn.addEventListener('click', () => {
    cropDraftEnhanced = !cropDraftEnhanced;
    els.cropEnhanceBtn.classList.toggle('active', cropDraftEnhanced);
    els.cropEnhanceBtn.setAttribute('aria-pressed', String(cropDraftEnhanced));
    drawCropPreview();
  });
  els.cropRotateBtn.addEventListener('click', () => {
    cropDraftRotationDeg = (cropDraftRotationDeg + 90) % 360;
    cropDraft = { scale: 1, offsetX: 0, offsetY: 0 };
    els.cropZoomSlider.value = '1';
    els.cropZoomReadout.textContent = '1.0×';
    els.cropAutoBtn.disabled = true;
    drawCropPreview();
  });
  els.cropZoomSlider.addEventListener('input', () => {
    const nextScale = clamp(parseFloat(els.cropZoomSlider.value) || 1, 1, 3);
    const maxOffset = Math.max(0, (nextScale - 1) / (2 * nextScale));
    cropDraft.scale = nextScale;
    cropDraft.offsetX = clamp(cropDraft.offsetX, -maxOffset, maxOffset);
    cropDraft.offsetY = clamp(cropDraft.offsetY, -maxOffset, maxOffset);
    els.cropZoomReadout.textContent = `${nextScale.toFixed(1)}×`;
    els.cropAutoBtn.disabled =
      cropDraft.scale === 1 && cropDraft.offsetX === 0 && cropDraft.offsetY === 0;
    drawCropPreview();
  });
  // Multi-pointer crop gestures: 1-finger/mouse drag + 2-finger pinch-to-zoom & pan
  const activePointers = new Map();
  let pinchState = null;
  let cropRafId = 0;

  resetCropGestures = () => {
    activePointers.clear();
    pinchState = null;
    cropDragging = false;
    if (cropRafId) {
      cancelAnimationFrame(cropRafId);
      cropRafId = 0;
    }
  };

  const scheduleCropPreview = () => {
    if (cropRafId) return;
    cropRafId = requestAnimationFrame(() => {
      cropRafId = 0;
      drawCropPreview();
    });
  };

  const syncCropControls = () => {
    els.cropZoomSlider.value = String(cropDraft.scale);
    els.cropZoomReadout.textContent = `${cropDraft.scale.toFixed(1)}×`;
    els.cropAutoBtn.disabled =
      cropDraft.scale === 1 && cropDraft.offsetX === 0 && cropDraft.offsetY === 0;
  };

  const captureGestureBaseline = () => {
    const pts = Array.from(activePointers.values());
    if (pts.length >= 2) {
      const [p1, p2] = pts;
      pinchState = {
        dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        scale: cropDraft.scale,
        offsetX: cropDraft.offsetX,
        offsetY: cropDraft.offsetY,
      };
      cropDragging = false;
    } else if (pts.length === 1) {
      pinchState = null;
      cropDragging = true;
      cropDragStart = {
        x: pts[0].x,
        y: pts[0].y,
        offsetX: cropDraft.offsetX,
        offsetY: cropDraft.offsetY,
      };
    } else {
      pinchState = null;
      cropDragging = false;
    }
  };

  els.cropFrame.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      els.cropFrame.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic or detached pointer capture failures
    }
    captureGestureBaseline();
  });

  els.cropFrame.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = els.cropFrame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    if (activePointers.size >= 2 && pinchState) {
      const [p1, p2] = Array.from(activePointers.values());
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const nextScale = clamp(pinchState.scale * (dist / pinchState.dist), 1, 3);
      const maxOffset = Math.max(0, (nextScale - 1) / (2 * nextScale));
      const dx = (midX - pinchState.midX) / rect.width / nextScale;
      const dy = (midY - pinchState.midY) / rect.height / nextScale;
      cropDraft.scale = nextScale;
      cropDraft.offsetX = clamp(pinchState.offsetX + dx, -maxOffset, maxOffset);
      cropDraft.offsetY = clamp(pinchState.offsetY + dy, -maxOffset, maxOffset);
      syncCropControls();
      scheduleCropPreview();
    } else if (cropDragging && activePointers.size === 1) {
      const maxOffset = Math.max(0, (cropDraft.scale - 1) / (2 * cropDraft.scale));
      const dx = (e.clientX - cropDragStart.x) / rect.width / cropDraft.scale;
      const dy = (e.clientY - cropDragStart.y) / rect.height / cropDraft.scale;
      cropDraft.offsetX = clamp(cropDragStart.offsetX + dx, -maxOffset, maxOffset);
      cropDraft.offsetY = clamp(cropDragStart.offsetY + dy, -maxOffset, maxOffset);
      syncCropControls();
      scheduleCropPreview();
    }
  });

  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    captureGestureBaseline();
  };
  els.cropFrame.addEventListener('pointerup', endPointer);
  els.cropFrame.addEventListener('pointercancel', endPointer);

  els.cropFrame.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      const nextScale = clamp(cropDraft.scale + delta, 1, 3);
      const maxOffset = Math.max(0, (nextScale - 1) / (2 * nextScale));
      cropDraft.scale = nextScale;
      cropDraft.offsetX = clamp(cropDraft.offsetX, -maxOffset, maxOffset);
      cropDraft.offsetY = clamp(cropDraft.offsetY, -maxOffset, maxOffset);
      syncCropControls();
      scheduleCropPreview();
    },
    { passive: false }
  );

  els.cropReplaceBtn.addEventListener('click', () => {
    if (state.editingPersonId) {
      const targetId = state.editingPersonId;
      closeCropModal();
      openReplacePicker(targetId);
    }
  });
  els.cropRemoveBtn.addEventListener('click', () => {
    if (state.editingPersonId) removePerson(state.editingPersonId);
  });
  els.cropSaveBtn.addEventListener('click', saveCropModal);
  els.cropOpenPickerBtn.addEventListener('click', () => {
    const targetId = state.editingPersonId;
    if (!targetId) return;
    closeCropModal();
    openFacePickerModal(targetId);
  });

  // Face picker modal events
  els.facePickerCloseBtn.addEventListener('click', closeFacePickerModal);
  els.facePickerModal.addEventListener('click', (e) => {
    if (e.target === els.facePickerModal) closeFacePickerModal();
  });
  els.facePickerCanvas.addEventListener('click', (e) => {
    const person = state.persons.find((p) => p.id === state.facePickerPersonId);
    if (!person) return;
    const rect = els.facePickerCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const faces = person.detectedFaces || [];
    if (!faces.length) return;

    // Hit-test smallest box containing the tap point (handles overlapping boxes)
    let matchedIdx = -1;
    let bestArea = Infinity;
    faces.forEach((f, idx) => {
      const b = f.boxNorm;
      if (nx >= b.left - 0.015 && nx <= b.right + 0.015 && ny >= b.top - 0.015 && ny <= b.bottom + 0.015) {
        const area = (b.right - b.left) * (b.bottom - b.top);
        if (area < bestArea) {
          bestArea = area;
          matchedIdx = idx;
        }
      }
    });

    // If tap was just outside a box, pick nearest face center
    if (matchedIdx === -1) {
      let bestDist = Infinity;
      faces.forEach((f, idx) => {
        const cx = (f.boxNorm.left + f.boxNorm.right) / 2;
        const cy = (f.boxNorm.top + f.boxNorm.bottom) / 2;
        const d = Math.hypot(nx - cx, ny - cy);
        if (d < bestDist && d < 0.22) {
          bestDist = d;
          matchedIdx = idx;
        }
      });
    }

    if (matchedIdx !== -1 && matchedIdx !== state.facePickerDraftIndex) {
      state.facePickerDraftIndex = matchedIdx;
      renderFacePickerModal();
    }
  });
  els.facePickerConfirmBtn.addEventListener('click', async () => {
    const person = state.persons.find((p) => p.id === state.facePickerPersonId);
    const chosenIdx = state.facePickerDraftIndex;
    closeFacePickerModal();
    if (!person) return;
    if (chosenIdx !== person.selectedFaceIndex) {
      await applyFaceSelectionToPerson(person, chosenIdx, { scale: 1, offsetX: 0, offsetY: 0 });
      showSnackbar(`Обрано обличчя ${chosenIdx + 1}`);
    }
  });
  els.facePickerAddBtn.addEventListener('click', async () => {
    const person = state.persons.find((p) => p.id === state.facePickerPersonId);
    const chosenIdx = state.facePickerDraftIndex;
    if (!person) return;
    await addFaceAsSeparatePerson(person, chosenIdx);
  });

  // Global drag & drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      dragDepth++;
      els.dropOverlay.classList.remove('hidden');
    }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

  // Paste image from clipboard (Ctrl+V)
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && isSupportedImageFile(f)) files.push(f);
      }
    }
    if (files.length) addFiles(files);
  });

  // Escape closes active modal
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.facePickerModal.classList.contains('hidden')) closeFacePickerModal();
    else if (!els.overlayModal.classList.contains('hidden')) closeOverlayModal();
    else if (!els.cropModal.classList.contains('hidden')) closeCropModal();
    else if (!els.previewModal.classList.contains('hidden')) closePreviewModal();
    else if (!els.matrixModal.classList.contains('hidden')) closeMatrixModal();
    else if (!els.historyModal.classList.contains('hidden')) closeHistoryModal();
    else if (!els.aboutModal.classList.contains('hidden')) closeAboutModal();
  });

  // Mobile swipe-down-to-dismiss on bottom sheet handle & header
  attachSheetSwipeDismiss(els.facePickerModal, closeFacePickerModal);
  attachSheetSwipeDismiss(els.overlayModal, closeOverlayModal);
  attachSheetSwipeDismiss(els.cropModal, closeCropModal);
  attachSheetSwipeDismiss(els.previewModal, closePreviewModal);
  attachSheetSwipeDismiss(els.matrixModal, closeMatrixModal);
  attachSheetSwipeDismiss(els.historyModal, closeHistoryModal);
  attachSheetSwipeDismiss(els.aboutModal, closeAboutModal);
}

function attachSheetSwipeDismiss(backdrop, onClose) {
  const card = backdrop.querySelector('.modal-card');
  const handle = backdrop.querySelector('.sheet-handle');
  const header = backdrop.querySelector('.modal-header');
  if (!card) return;

  let startY = null;
  let currentDy = 0;
  let activePointerId = null;
  let sheetAnimTimer = null;

  const isMobileSheet = () => window.matchMedia('(max-width: 639px)').matches;

  const onDown = (e) => {
    if (!isMobileSheet()) return;
    // Don't hijack taps on close buttons inside the header
    if (e.target.closest('button')) return;
    if (sheetAnimTimer) {
      clearTimeout(sheetAnimTimer);
      sheetAnimTimer = null;
    }
    startY = e.clientY;
    currentDy = 0;
    activePointerId = e.pointerId;
    card.style.transition = 'none';
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore unsupported pointer capture
    }
  };

  const onMove = (e) => {
    if (startY === null || e.pointerId !== activePointerId) return;
    const dy = Math.max(0, e.clientY - startY);
    currentDy = dy;
    card.style.transform = `translateY(${dy}px)`;
    const rgb = effectiveDarkTheme() ? '6, 8, 12' : '17, 19, 26';
    const baseAlpha = effectiveDarkTheme() ? 0.72 : 0.45;
    backdrop.style.backgroundColor = `rgba(${rgb}, ${Math.max(0.08, baseAlpha - dy / 500)})`;
  };

  const onUp = (e) => {
    if (startY === null || e.pointerId !== activePointerId) return;
    const shouldClose = currentDy > 90;
    startY = null;
    activePointerId = null;
    card.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
    backdrop.style.backgroundColor = '';

    if (sheetAnimTimer) clearTimeout(sheetAnimTimer);
    if (shouldClose) {
      card.style.transform = 'translateY(100%)';
      sheetAnimTimer = setTimeout(() => {
        sheetAnimTimer = null;
        if (!backdrop.classList.contains('hidden')) {
          onClose();
        }
        card.style.transition = '';
        card.style.transform = '';
      }, 170);
    } else {
      card.style.transform = '';
      sheetAnimTimer = setTimeout(() => {
        sheetAnimTimer = null;
        card.style.transition = '';
      }, 210);
    }
    currentDy = 0;
  };

  [handle, header].forEach((zone) => {
    if (!zone) return;
    zone.addEventListener('pointerdown', onDown);
    zone.addEventListener('pointermove', onMove);
    zone.addEventListener('pointerup', onUp);
    zone.addEventListener('pointercancel', onUp);
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const isLocal =
    location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (location.protocol !== 'https:' && !isLocal) return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || swUpdateShown) return;
    swUpdateShown = true;
    swReady = true;
    showSnackbar('Доступне оновлення сайту', {
      actionLabel: 'Оновити',
      onAction: () => location.reload(),
      durationMs: 0,
    });
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        if (reg.active || reg.installing || reg.waiting) {
          swReady = Boolean(reg.active || navigator.serviceWorker.controller);
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'activated') {
              swReady = true;
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Service Worker registration skipped:', err);
      });
  });
}

applyTheme();
initEvents();
renderAll();
initAnalytics();
registerServiceWorker();
