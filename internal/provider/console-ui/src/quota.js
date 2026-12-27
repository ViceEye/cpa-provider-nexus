const normalized = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const number = (n) =>
  (typeof n === 'number' || (typeof n === 'string' && n.trim())) && Number.isFinite(Number(n))
    ? Number(n)
    : null;
const text = (value) => (typeof value === 'string' ? value.slice(0, 180) : '');
const rows = (list) => (Array.isArray(list) ? list : []);
const pct = (value) =>
  number(value) == null ? null : Math.max(0, Math.min(100, 100 - Number(value)));
const nexus = new Set(['kiro', 'cline', 'workbuddy']);

export function identify(file, extra, providers = [], native = new Set()) {
  const host = normalized(file.provider || file.type || extra?.provider);
  const kind = normalized(extra?.kind || file.kind);
  const provider = host === 'nexus' && nexus.has(kind) ? kind : host || 'unknown';
  const registered = rows(providers).some((p) =>
    [p?.provider, ...rows(p?.supported_providers)].some((id) => id && normalized(id) === host),
  );
  const standard = Boolean(
    file.supports_quota || file.quota_provider || file.quota_probe || registered,
  );
  const fallback =
    nexus.has(provider) || host === 'nexus'
      ? 'nexus'
      : native.has(provider) && file.account_type !== 'api_key'
        ? provider
        : null;
  return {
    host,
    provider,
    standard,
    fallback,
    canRefresh: Boolean(file.auth_index && (standard || fallback)),
  };
}

export function standardQuota(payload) {
  const sub = payload.subscription ?? {};
  const metrics = rows(payload.summary)
    .filter((m) => number(m?.value) !== null)
    .map((m) => ({
      label: text(m.label || m.key),
      value: number(m.value),
      unit: text(m.currency || m.unit),
    }));
  const offset = number(payload.serverTimeOffsetMs ?? payload.server_time_offset_ms) ?? 0;
  const windows = rows(payload.groups).flatMap((g) =>
    rows(g?.buckets).map((b) => {
      const fraction = number(b?.remainingFraction ?? b?.remaining_fraction);
      const reset = b?.resetTime ?? b?.reset_time;
      return {
        label: [text(g.displayName || g.display_name), text(b?.window || b?.description)]
          .filter(Boolean)
          .join(' · '),
        remaining: fraction === null ? null : Math.min(100, Math.max(0, fraction * 100)),
        reset: reset && Number.isFinite(Date.parse(reset)) ? Date.parse(reset) - offset : null,
      };
    }),
  );
  const plan = text(sub.plan || sub.tierName || sub.tier_name || sub.tierId || sub.tier_id);
  if (!windows.length && !metrics.length && !plan) throw Error('额度接口未返回有效数据');
  return { plan, windows, metrics };
}

export function observed(file) {
  // Prefer one account snapshot. Model observations often repeat the same
  // headers and must never be mixed across timestamps or shown as raw text.
  const candidates = [
    ['', file.quota],
    ...Object.entries(file.model_quotas || {}).sort(
      ([, a], [, b]) => (Date.parse(b?.observed_at) || 0) - (Date.parse(a?.observed_at) || 0),
    ),
  ];
  let fallback = null;
  for (const [model, bucket] of candidates) {
    const entries = Object.entries(bucket?.signals || {});
    if (!entries.length) continue;
    const signals = Object.fromEntries(entries.map(([name, value]) => [normalized(name), value]));
    const windows = [];
    const metrics = [];
    const time = bucket.observed_at;
    if (file.provider === 'codex') {
      for (const prefix of ['primary', 'secondary']) {
        const get = (key) => number(signals[`x-codex-${prefix}-${key}`]);
        const remaining = pct(get('used-percent'));
        if (remaining == null) continue;
        const minutes = get('window-minutes');
        const label =
          minutes === 10080
            ? '每周'
            : minutes > 0
              ? minutes % 60 === 0
                ? `${minutes / 60} 小时`
                : `${minutes} 分钟`
              : prefix === 'primary'
                ? '主窗口'
                : '次窗口';
        const epoch = get('reset-at');
        const seconds = get('reset-after-seconds');
        const reset =
          epoch > 0
            ? epoch < 1e12
              ? epoch * 1000
              : epoch
            : seconds != null && seconds >= 0 && Number.isFinite(Date.parse(time))
              ? Date.parse(time) + seconds * 1000
              : null;
        windows.push({ label, remaining, reset });
      }
    }
    const left = number(
      signals.remaining ?? signals.left ?? signals['x-ratelimit-remaining-requests'],
    );
    if (left != null && !windows.length) metrics.push({ label: '剩余', value: left, unit: '' });
    const summary = { model, time, windows, metrics };
    if (windows.length || metrics.length) return summary;
    if (!fallback && time) fallback = summary;
  }
  return fallback;
}

export async function resolveQuota(file, adapters) {
  if (!file.canRefresh) throw Error('无主动查询能力');
  if (file.fallback && file.fallback !== 'nexus' && adapters.official)
    return { source: 'official', data: await adapters.official(file) };
  if (file.standard) {
    try {
      return { source: 'CPA', data: standardQuota(await adapters.standard(file)) };
    } catch (e) {
      if (
        !file.fallback ||
        ![404, 405, 501].includes(e.status) ||
        (e.status === 404 && /auth not found/i.test(e.message))
      )
        throw e;
    }
  }
  if (!file.fallback) throw Error('无可用适配器');
  return { source: file.fallback, data: await adapters[file.fallback](file) };
}

export const identity = (f) => JSON.stringify([f.host, f.provider, f.auth_index, f.id, f.modified]);

// One scheduler per authenticated page. A card unmount never cancels a batch.
export function quotaScheduler(fetchOne, publish, signal, now = Date.now) {
  const cache = new Map(),
    pending = new Map(),
    jobs = [];
  let active = 0;
  function pump() {
    while (active < 4 && jobs.length) {
      const { file, id, resolve } = jobs.shift();
      active++;
      Promise.resolve()
        .then(() => {
          signal.throwIfAborted();
          return fetchOne(file);
        })
        .then(
          (value) => {
            if (!signal.aborted) cache.set(id, { ...value, updated: now() });
            return 'success';
          },
          (error) => {
            if (!signal.aborted)
              cache.set(id, { ...cache.get(id), error: error?.message || '查询失败' });
            return 'failed';
          },
        )
        .then((status) => {
          active--;
          pending.delete(id);
          if (!signal.aborted) publish(id, { ...cache.get(id), loading: false });
          resolve(status);
          pump();
        });
    }
  }
  signal.addEventListener('abort', () => cache.clear(), { once: true });
  function refresh(file, force = false) {
    const id = identity(file),
      old = cache.get(id);
    if (!file.canRefresh || signal.aborted) return Promise.resolve('skipped');
    if (pending.has(id)) return pending.get(id);
    if (!force && old?.updated && !old.error && now() - old.updated < 60000)
      return Promise.resolve('success');
    const job = new Promise((resolve) => jobs.push({ file, id, resolve }));
    pending.set(id, job);
    publish(id, { ...old, loading: true });
    pump();
    return job;
  }
  return {
    refresh,
    async batch(files, progress) {
      const unique = [...new Map(files.map((f) => [identity(f), f])).values()];
      const stats = {
        total: unique.length,
        pending: unique.length,
        success: 0,
        skipped: 0,
        failed: 0,
      };
      progress({ ...stats });
      await Promise.all(
        unique.map(async (f) => {
          const result = await refresh(f, true);
          stats[result]++;
          stats.pending--;
          if (!signal.aborted) progress({ ...stats });
        }),
      );
      return stats;
    },
  };
}
