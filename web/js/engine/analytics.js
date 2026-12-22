/**
 * Privacy-first, cookie-less analytics via GoatCounter (optional).
 *
 * To activate:
 *   1. Sign up free at https://www.goatcounter.com and choose a site code (e.g. "identika").
 *   2. Put that code in GOATCOUNTER_CODE below and redeploy.
 *   3. View stats at https://<YOUR_CODE>.goatcounter.com
 *
 * Zero cookies, zero localStorage IDs, zero images/filenames/labels/scores sent.
 * Automatically disabled when GOATCOUNTER_CODE is empty or running on localhost.
 */

export const GOATCOUNTER_CODE = 'alik';

let initialized = false;

export function isValidGoatCounterCode(code) {
  return (
    typeof code === 'string' &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(code.trim()) &&
    code.trim().toLowerCase() !== 'your-code' &&
    code.trim().toLowerCase() !== 'your_code'
  );
}

export function isLocalHost(hostname) {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '' ||
    hostname.endsWith('.local')
  );
}

export function initAnalytics(code = GOATCOUNTER_CODE) {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return false;
  const cleanCode = String(code || '').trim();
  if (!isValidGoatCounterCode(cleanCode)) return false;
  if (window.location?.protocol !== 'https:' && window.location?.protocol !== 'http:') return false;
  if (isLocalHost(window.location?.hostname || '')) return false;

  initialized = true;

  // Prevent automatic errors if adblockers block gc.zgo.at
  if (document.querySelector('script[data-goatcounter]')) return true;

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://gc.zgo.at/count.js';
  script.dataset.goatcounter = `https://${cleanCode}.goatcounter.com/count`;
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
  return true;
}

export function trackEvent(path, title = '') {
  if (!initialized || typeof window === 'undefined') return false;
  if (typeof window.goatcounter?.count !== 'function') return false;
  try {
    const cleanPath = String(path || '').trim().replace(/^\/+/, '');
    if (!cleanPath) return false;
    window.goatcounter.count({
      path: cleanPath,
      title: String(title || cleanPath),
      event: true,
    });
    return true;
  } catch {
    return false;
  }
}
