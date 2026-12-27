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
const native = new Set(['codex', 'antigravity', 'claude', 'kimi', 'xai', 'grok']);
const nexus = new Set(['kiro', 'cline', 'workbuddy']);

export function identify(file, extra, providers = []) {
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

export function claudeQuota(data, profile = {}) {
  const windows = [];
  const labels = {
    five_hour: '5 小时',
    seven_day: '每周',
    seven_day_opus: 'Opus 周额度',
    seven_day_sonnet: 'Sonnet 周额度',
    iguana_necktie: 'Fable 周额度',
  };
  for (const [key, w] of Object.entries(data)) {
    if (number(w?.utilization) !== null)
      windows.push({
        label: labels[key] || key,
        remaining: pct(w.utilization),
        reset: w.resets_at,
      });
  }
  for (const w of rows(data.limits)) {
    if (number(w?.percent) === null || w.is_active === false) continue;
    const model = text(w.scope?.model?.display_name);
    if (/^fable( 5)?$/i.test(model)) {
      const i = windows.findIndex((v) => v.label === labels.iguana_necktie);
      if (i >= 0) windows.splice(i, 1);
    }
    windows.push({ label: model || text(w.kind), remaining: pct(w.percent), reset: w.resets_at });
  }
  const account = profile?.account;
  const plan = account?.has_claude_max
    ? 'Max'
    : account?.has_claude_pro
      ? 'Pro'
      : text(profile?.organization?.organization_type);
  const extra = data.extra_usage;
  const metrics =
    extra?.is_enabled && number(extra.used_credits) != null
      ? [{ label: '额外用量', value: extra.used_credits, unit: text(extra.currency) }]
      : [];
  if (!windows.length && !metrics.length) throw Error('Claude 暂无额度窗口');
  return { windows, plan, metrics };
}

export function kimiQuota(data) {
  const windows = [],
    metrics = [];
  for (const item of [
    ...rows(data.limits),
    ...(data.usage ? [{ detail: data.usage, name: '每周' }] : []),
  ]) {
    const d = item?.detail ?? item;
    const limit = number(d?.limit),
      used = number(d?.used),
      left = number(d?.remaining) ?? (limit != null && used != null ? limit - used : null);
    const label =
      text(item?.name || d?.name) ||
      (item?.window?.duration
        ? `${item.window.duration} ${text(item.window.timeUnit)}`
        : `窗口 ${windows.length + 1}`);
    if (left == null && limit == null) continue;
    windows.push({
      label,
      remaining:
        left != null && limit > 0 ? Math.max(0, Math.min(100, (left / limit) * 100)) : null,
      reset: d.resetTime || d.reset_time || d.resetsAt || d.resets_at || d.resetAt || d.reset_at,
    });
    if (left != null)
      metrics.push({
        label: `${label} 剩余`,
        value: left,
        unit: limit == null ? '' : `/ ${limit}`,
      });
  }
  if (!windows.length) throw Error('Kimi 暂无额度窗口');
  return { windows, metrics };
}

export function xaiQuota(data) {
  const windows = [],
    metrics = [];
  const cents = (v) => number(v?.val ?? v);
  for (const [i, payload] of data.entries()) {
    const c = payload?.config;
    if (!c) continue;
    const period = c.currentPeriod ?? c.current_period;
    const reset = period?.end || c.billingPeriodEnd || c.billing_period_end;
    const label = /week/i.test(period?.type)
      ? '每周'
      : /month/i.test(period?.type)
        ? '每月'
        : i
          ? '每月'
          : '每周';
    const limit = cents(c.monthlyLimit ?? c.monthly_limit),
      used = cents(c.used);
    const percent =
      number(c.creditUsagePercent ?? c.credit_usage_percent) ??
      (limit > 0 && used != null ? (used / limit) * 100 : null);
    if (percent != null) windows.push({ label, remaining: pct(percent), reset });
    if (used != null) metrics.push({ label: `${label}已用`, value: used / 100, unit: 'USD' });
    if (limit != null) metrics.push({ label: `${label}上限`, value: limit / 100, unit: 'USD' });
    for (const item of rows(c.productUsage ?? c.product_usage)) {
      windows.push({
        label: `${label} · ${text(item.product)}`,
        remaining: pct(item.usagePercent ?? item.usage_percent),
        reset,
      });
    }
  }
  if (!windows.length && !metrics.length) throw Error('无可查询账单，未发起模型调用');
  return { windows, metrics };
}

export async function nativeQuota(file, call) {
  const read = async (url, headers = {}) => {
    const response = await call({
      authIndex: file.auth_index,
      method: 'GET',
      url,
      header: { Authorization: 'Bearer $TOKEN$', ...headers },
    });
    if (response.statusCode < 200 || response.statusCode >= 300)
      throw Object.assign(Error(`上游 HTTP ${response.statusCode}`), {
        status: response.statusCode,
      });
    return response.body || {};
  };
  if (file.provider === 'claude') {
    const headers = { 'anthropic-beta': 'oauth-2025-04-20', 'Content-Type': 'application/json' };
    const data = await read('https://api.anthropic.com/api/oauth/usage', headers);
    const profile = await read('https://api.anthropic.com/api/oauth/profile', headers).catch(
      () => null,
    );
    return claudeQuota(data, profile);
  }
  if (file.provider === 'kimi')
    return kimiQuota(await read('https://api.kimi.com/coding/v1/usages'));
  if (!['xai', 'grok'].includes(file.provider)) throw Error('不支持主动额度查询');
  const headers = {
    'x-xai-token-auth': 'xai-grok-cli',
    'x-grok-client-version': '0.2.91',
    'user-agent': 'grok-pager/0.2.91 grok-shell/0.2.91 (macos; aarch64)',
  };
  if (file.user_id) headers['x-userid'] = file.user_id;
  const base = 'https://cli-chat-proxy.grok.com/v1/billing';
  const weekly = await read(base + '?format=credits', headers).catch((e) => {
    if (e.status !== 404) throw e;
    return null;
  });
  return xaiQuota([
    weekly,
    await read(base, headers).catch((e) => {
      if (!weekly) throw e;
      return null;
    }),
  ]);
}

function compareQuotaWindows(a, b) {
  const rank = ({ window }) => {
    const key = window.trim().toLowerCase();
    if (['5h', 'five-hour', 'five_hour'].includes(key)) return 0;
    return ['weekly', 'week'].includes(key) ? 1 : 2;
  };
  return rank(a) - rank(b);
}

export function geminiModelGroups(payload) {
  const pools = new Map();
  for (const [model, entry] of Object.entries(payload?.models ?? {})) {
    if (!/^gemini-/i.test(model)) continue;
    const info = entry?.quotaInfo ?? entry?.quota_info;
    const remainingFraction = number(info?.remainingFraction ?? info?.remaining_fraction);
    if (remainingFraction === null || remainingFraction < 0 || remainingFraction > 1) continue;
    const resetTime = text(info.resetTime ?? info.reset_time);
    const key = JSON.stringify([remainingFraction, resetTime]);
    if (!pools.has(key)) pools.set(key, { remainingFraction, resetTime, models: [] });
    pools.get(key).models.push(model);
  }
  if (!pools.size) return [];
  const buckets = [...pools.values()].map(({ remainingFraction, resetTime, models }, i) => ({
    id: `gemini-model-${i}`, window: '', remainingFraction, resetTime,
    label: pools.size === 1 ? 'Gemini 模型额度' : models.sort()[0],
    description: models.join(', '),
  }));
  return [{ id: 'gemini-models', label: 'Gemini models', buckets }];
}

export async function collectAntigravityQuota(urls, fetchSummary) {
  const groups = new Map();
  let serverTimeOffsetMs = null;
  let failure = Error('Antigravity 返回了空的额度分组');
  for (const url of urls) {
    let summary;
    try {
      summary = await fetchSummary(url);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      failure = error;
      if ([401, 403, 429].includes(error.status)) break;
      continue;
    }
    if (!groups.size && summary.groups.length) serverTimeOffsetMs = summary.serverTimeOffsetMs;
    // A successful daily endpoint can omit the entire Gemini pool.
    for (const group of summary.groups) {
      const merged = groups.get(group.id) ?? { ...group, buckets: [] };
      for (const bucket of group.buckets) {
        if (!merged.buckets.some((b) => b.id === bucket.id)) merged.buckets.push(bucket);
      }
      merged.buckets.sort(compareQuotaWindows);
      groups.set(group.id, merged);
    }
    if (summary.groups.some((g) => g.buckets.some((b) => /^gemini-/i.test(b.id)))) break;
  }
  if (!groups.size) throw failure;
  return { groups: [...groups.values()], serverTimeOffsetMs };
}

export async function resolveQuota(file, adapters) {
  if (!file.canRefresh) throw Error('无主动查询能力');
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
