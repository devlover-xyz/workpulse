const TOKEN_KEY = 'workpulse_token';

export const auth = {
  get token() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(token) {
    try { localStorage.setItem(TOKEN_KEY, token); } catch { /* private mode */ }
  },
  clear() {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ }
  },
};

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith('/auth/')) {
    auth.clear();
    window.dispatchEvent(new Event('workpulse:logout'));
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data; // e.g. { code: 'overlap', conflicts: [...] } when manual time clashes
    throw err;
  }
  return data;
}

export function qs(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  return `?${q}`;
}

export function screenshotUrl(id) {
  return `/api/screenshots/${id}/image?token=${encodeURIComponent(auth.token || '')}`;
}

export async function download(path, filename) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${auth.token}` } });
  if (!res.ok) throw new Error('Export failed');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Approves or rejects a manual entry. Approving time that overlaps other entries first asks
 * `confirmOverlap(entry, conflicts)` (resolves true to go ahead), then replaces the overlap.
 */
export async function reviewWithOverwrite(entry, status, confirmOverlap) {
  const patch = (overwrite) => api(`/entries/${entry.id}`, { method: 'PATCH', body: { status, overwrite } });
  try {
    return await patch(false);
  } catch (err) {
    if (err.data?.code !== 'overlap') throw err;
    if (!(await confirmOverlap(entry, err.data.conflicts))) return null;
    return patch(true);
  }
}
