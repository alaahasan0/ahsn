// Local API client: JSON fetch helpers and a self-reconnecting WebSocket.
// Everything is same-origin; the dashboard makes no other network requests.

export class ApiError extends Error {
  constructor(status, detail, body) {
    super(detail || `Request failed (${status})`);
    this.status = status;
    this.detail = detail;
    this.body = body;
  }
}

async function request(method, path, body) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch (err) {
    throw new ApiError(0, 'The NetIntel service is not reachable. Is it still running?');
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    let detail = data && typeof data === 'object' ? data.detail : null;
    if (Array.isArray(detail)) detail = detail.map((d) => d.msg || String(d)).join('; ');
    if (detail && typeof detail === 'object') detail = detail.message || JSON.stringify(detail);
    throw new ApiError(res.status, detail || `${res.status} ${res.statusText}`, data);
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
};

// ---- WebSocket hub -------------------------------------------------------

const listeners = new Map(); // type -> Set<fn>
const statusListeners = new Set();
let socket = null;
let retry = 0;
let connected = false;
let timer = null;

function setStatus(v) {
  connected = v;
  statusListeners.forEach((fn) => { try { fn(v); } catch (e) { console.warn(e); } });
}

function connect() {
  clearTimeout(timer);
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws`);
  } catch {
    schedule();
    return;
  }
  socket = ws;
  ws.onopen = () => { retry = 0; setStatus(true); };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    const set = listeners.get(msg.type);
    if (set) set.forEach((fn) => { try { fn(msg.data); } catch (e) { console.warn(e); } });
    const any = listeners.get('*');
    if (any) any.forEach((fn) => { try { fn(msg); } catch (e) { console.warn(e); } });
  };
  ws.onclose = () => { if (socket === ws) { setStatus(false); schedule(); } };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
}

function schedule() {
  retry = Math.min(retry + 1, 6);
  const delay = Math.min(30000, 500 * 2 ** retry);
  timer = setTimeout(connect, delay);
}

export const live = {
  start() { if (!socket) connect(); },
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type).delete(fn);
  },
  onStatus(fn) { statusListeners.add(fn); fn(connected); return () => statusListeners.delete(fn); },
  get connected() { return connected; },
};

// Wait for a job to finish. Uses WS job messages when available and polls as a fallback.
export function watchJob(jobId, onUpdate) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (job) => {
      if (done) return;
      done = true;
      off();
      clearInterval(poll);
      if (job.status === 'error') reject(Object.assign(new Error(job.message || 'Job failed'), { job }));
      else resolve(job);
    };
    const handle = (job) => {
      if (!job || job.id !== jobId || done) return;
      onUpdate && onUpdate(job);
      if (job.status === 'done' || job.status === 'error') finish(job);
    };
    const off = live.on('job', handle);
    const poll = setInterval(async () => {
      try { handle(await api.get(`/api/jobs/${encodeURIComponent(jobId)}`)); } catch (e) {
        if (e.status === 404) { done = true; off(); clearInterval(poll); reject(e); }
      }
    }, 1500);
  });
}
