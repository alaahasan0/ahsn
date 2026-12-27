/*
 * Platform bridge. Inside the native Mac app (macos/), the page can talk to
 * Swift through window.webkit.messageHandlers.salary. In a normal browser
 * none of this exists and every helper is a no-op.
 */

const handler = globalThis.webkit?.messageHandlers?.salary;

/** True when running inside the Salary Tracker Mac app. */
export const isMacApp = !!handler;

async function call(type, payload = {}) {
  if (!handler) throw new Error('Not running in the Mac app');
  return handler.postMessage({ type, ...payload });
}

/** Text of the data file on disk, or null if there is none yet. */
export async function readDataFile() {
  return isMacApp ? call('readData') : null;
}

/** Write the full data snapshot (JSON text) to the data file on disk. */
export async function writeDataFile(json) {
  if (!isMacApp) return false;
  return call('writeData', { json });
}

/** { dataFile, folder } paths on disk. */
export async function dataFileInfo() {
  return isMacApp ? call('info') : null;
}

/** Show the data file in Finder. */
export async function revealDataFile() {
  if (isMacApp) await call('revealData');
}

/**
 * Save a file. Mac app: a Save dialog. Browser: a download.
 * Pass text, or base64 for binary. Resolves true if saved.
 */
export async function saveFile({ name, text, base64, mime = 'application/octet-stream' }) {
  if (isMacApp) return call('saveFile', { name, text, base64 });
  const blob = base64
    ? new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: mime })
    : new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/** Ask the user to choose a file. Resolves { name, text } or null. */
export async function openFile({ accept = '.json,application/json' } = {}) {
  if (isMacApp) return call('openFile');
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      resolve(file ? { name: file.name, text: await file.text() } : null);
    });
    input.addEventListener('cancel', () => { input.remove(); resolve(null); });
    document.body.append(input);
    input.click();
  });
}

/** Bytes → base64 (for binary files such as PDF and Excel). */
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
