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

/** Ask where to save a file. Pass text, or base64 for binary. Resolves true if saved. */
export async function saveFile({ name, text, base64 }) {
  return call('saveFile', { name, text, base64 });
}

/** Ask the user to choose a file. Resolves { name, text } or null. */
export async function openFile() {
  return call('openFile');
}
