// Identical protocol in both independently built Nexus resources.
export function instance(base = '/v0/management', origin = location.origin) {
  const url = new URL(base, origin);
  if (url.origin !== origin || url.username || url.password) throw Error('仅允许同源管理端');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

async function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('nexus-access-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('sessions');
    open.onblocked = open.onerror = () => reject(Error('无法访问浏览器存储'));
    open.onsuccess = () => resolve(open.result);
  });
}

async function record(scope, update) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', update ? 'readwrite' : 'readonly');
      const store = tx.objectStore('sessions');
      const read = store.get(scope);
      let result;
      read.onsuccess = () => {
        result = read.result;
        if (!update) return;
        const next = update(result);
        if (next === undefined) return;
        if (next === null) store.delete(scope);
        else store.put(next, scope);
        result = next;
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || Error('存储失败'));
    });
  } finally {
    db.close();
  }
}

export async function seal(scope, secret) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder();
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bytes.encode(scope) },
    key,
    bytes.encode(secret),
  );
  return { key, iv, data };
}

export async function unseal(scope, { key, iv, data }) {
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: new TextEncoder().encode(scope),
      },
      key,
      data,
    ),
  );
}

const temporary = (scope) => 'nexus-tab-v1:' + scope;
const legacy = ['nexus-management-key', 'cpa-nexus-management.management-key'];
function clearTab(scope, id) {
  try {
    if (id) {
      const tab = JSON.parse(sessionStorage.getItem(temporary(scope)));
      if (tab?.id && tab.id !== id) return;
    }
    for (const key of [temporary(scope), ...legacy]) sessionStorage.removeItem(key);
  } catch {
    /* In-memory login still works. */
  }
}

export async function restore(scope) {
  let tab, old;
  try {
    tab = JSON.parse(sessionStorage.getItem(temporary(scope)));
    old = legacy.map((key) => sessionStorage.getItem(key)).find(Boolean);
  } catch {
    /* Storage may be denied in an embedded browser. */
  }
  let saved;
  try {
    saved = await record(scope);
  } catch {
    return { secret: tab?.secret || old, warning: '浏览器存储受限，无法恢复长期登录' };
  }
  if (saved?.data) return { secret: await unseal(scope, saved), id: saved.id };
  if (tab?.secret && tab.id === saved?.id) return tab;
  return { secret: saved ? '' : old };
}

export async function saveLogin(scope, secret, remember, signal) {
  const id = crypto.randomUUID?.() ?? String(Date.now());
  let warning = '';
  let encrypted;
  if (remember) {
    try {
      encrypted = await seal(scope, secret);
    } catch {
      warning = '无法加密，仅在当前会话使用';
    }
  }
  signal?.throwIfAborted();
  clearTab(scope);
  try {
    await record(scope, () => (signal?.aborted ? undefined : { id, ...encrypted }));
  } catch {
    return { id, warning: '浏览器存储不可用，仅本页有效；请检查旧的记住记录' };
  }
  signal?.throwIfAborted();
  if (!encrypted) {
    try {
      sessionStorage.setItem(temporary(scope), JSON.stringify({ id, secret }));
    } catch {
      warning = '浏览器存储受限，仅本页有效';
    }
  }
  return { id, warning };
}

export async function forget(scope, id) {
  clearTab(scope, id);
  // Keep a tombstone so an old sessionStorage copy cannot resurrect a login.
  const saved = await record(scope, (current) =>
    id && current?.id !== id ? undefined : { signedOut: true },
  );
  return Boolean(saved?.signedOut);
}

export function managementRejected(status, body) {
  return (
    status === 401 && /^(invalid|missing) management key$/i.test(String(body?.error ?? '').trim())
  );
}

export async function managedFetch(url, options, login) {
  if (login.signal.aborted) throw Error('登录已变更');
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    redirect: 'error',
    signal: login.signal,
    headers: { ...options?.headers, Authorization: `Bearer ${login.secret}` },
  });
  if (
    response.status === 401 &&
    managementRejected(
      401,
      await response
        .clone()
        .json()
        .catch(() => null),
    )
  ) {
    if (!login.signal.aborted) await login.expire();
    throw Error('管理密钥已失效');
  }
  if (login.signal.aborted) throw Error('登录已变更');
  return response;
}
