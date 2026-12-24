const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const TOKEN_KEY = 'sfr_auth_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(message, { status = 500, code = 'API_ERROR', hint = null, details = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.details = details;
  }
}

export async function apiRequest(path, { method = 'GET', body = null, isFormData = false, auth = true } = {}) {
  const headers = {};
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let fetchBody;
  if (isFormData) {
    fetchBody = body;
  } else if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: fetchBody,
  });

  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const msg = typeof payload === 'object' ? payload?.message || `HTTP ${res.status}` : String(payload || res.statusText);
    throw new ApiError(msg, {
      status: res.status,
      code: typeof payload === 'object' ? payload?.error : 'HTTP_ERROR',
      hint: typeof payload === 'object' ? payload?.hint : null,
      details: typeof payload === 'object' ? payload?.details : null,
    });
  }

  return payload;
}

export async function downloadAuthenticatedFile(path, filename) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Download failed (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Connects to server-side SSE proxy using fetch streaming so Authorization Bearer header is sent safely
 * (browser EventSource cannot attach custom Authorization headers).
 */
export async function subscribeBulkProgress(jobId, { onUpdate, onError, onClose, signal }) {
  const token = getToken();
  try {
    const res = await fetch(`${API_BASE}/api/bulk/jobs/${encodeURIComponent(jobId)}/progress`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`SSE connection failed (HTTP ${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          onUpdate?.(JSON.parse(raw));
        } catch {
          // ignore malformed heartbeat
        }
      }
    }
    onClose?.();
  } catch (err) {
    if (err.name !== 'AbortError') {
      onError?.(err);
    }
  }
}
