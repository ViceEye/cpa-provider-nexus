export function configShape(s) {
  const provider = s.provider.trim().toLowerCase();
  return {
    id: s.id?.trim(),
    provider: ['gemini', 'google'].includes(provider) ? 'antigravity' : provider,
    auth_index: s.auth_index.trim(),
    model: s.model.trim().replace(/^(?:nexus\/)?(?:codex\/)?(?:antigravity\/)?(?:claude\/)?/, ''),
    time: s.time.trim(),
    timezone: s.timezone.trim(),
    enabled: s.enabled !== false,
  };
}
export function fingerprint(list) {
  if (!Array.isArray(list)) throw Error('计划列表格式无效');
  return JSON.stringify(list.map(configShape).sort((a, b) => a.id.localeCompare(b.id)));
}
export function expandPlans(
  existing,
  draft,
  others,
  editing,
  makeId = () => 'qt-' + crypto.randomUUID(),
) {
  const next = editing ? existing.filter((s) => s.id !== editing) : [...existing];
  if (editing && next.length === existing.length) throw Error('计划已被删除');
  const keys = new Set(next.map(signature));
  for (const [index, point] of [{ time: draft.time, model: draft.model }, ...others].entries()) {
    const entry = configShape({ ...draft, ...point, id: (index === 0 && editing) || makeId() });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(entry.time) || !entry.model || !entry.auth_index)
      throw Error('请补齐账户、时间和模型');
    if (keys.has(signature(entry)) || next.some((s) => s.id === entry.id))
      throw Error('该账户已有相同的模型、时间和时区');
    keys.add(signature(entry));
    next.push(entry);
  }
  return next;
}
function signature(s) {
  const entry = configShape(s);
  const zone = new Intl.DateTimeFormat('en', { timeZone: entry.timezone }).resolvedOptions()
    .timeZone;
  return JSON.stringify([entry.auth_index, entry.provider, entry.time, zone, entry.model]);
}
function indexed(list) {
  const result = new Map();
  for (const item of list) {
    if (!item.id || result.has(item.id)) throw Error('计划 ID 缺失或重复，未覆盖原配置');
    result.set(item.id, configShape(item));
  }
  return result;
}

// Replay only this editor's changes. Never drop an unrelated account's plans.
export function mergePlans(before, next, current) {
  const original = indexed(before),
    proposed = indexed(next),
    merged = indexed(current);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const id of new Set([...original.keys(), ...proposed.keys()])) {
    const was = original.get(id),
      want = proposed.get(id),
      now = merged.get(id);
    if (same(was, want) || same(want, now)) continue;
    if (!same(was, now)) throw Error('其他页面已修改同一条计划，请重新载入后核对');
    if (want) merged.set(id, want);
    else merged.delete(id);
  }
  const list = [...merged.values()];
  if (new Set(list.map(signature)).size !== list.length)
    throw Error('该账户已有相同的时间、模型和时区');
  return list;
}

export async function persistPlans(
  read,
  write,
  before,
  next,
  { readConfig, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {},
) {
  const current = await read();
  const merged = mergePlans(before, next, current);
  const desired = fingerprint(merged);
  const existing = fingerprint(current);
  const checkConfig = async () => {
    if (!readConfig) return null;
    const configured = await readConfig();
    if (!Array.isArray(configured)) throw Error('无法核对已保存的计划');
    // Older YAML entries may omit IDs, which the scheduler derives on load.
    const known = new Map([...current, ...merged].map((s) => [signature(s), s.id]));
    return fingerprint(
      configured.map((s) => {
        const row = {
          ...s,
          timezone: s.timezone || 'UTC',
          enabled: s.enabled === true,
          time: String(s.time).padStart(5, '0'),
        };
        row.id ||= known.get(signature(row));
        if (!row.id) throw Error('配置内存在未识别计划，请先核对');
        return row;
      }),
    );
  };
  const persisted = await checkConfig();
  if (persisted !== null && persisted !== existing && persisted !== desired) {
    throw Error('已保存的配置与调度器不同，请重新载入后核对');
  }
  if (desired === existing && (persisted === null || persisted === desired)) return current;
  if (persisted !== desired) await write(merged);
  // PATCH persists before CPA's file watcher reconfigures the plugin.
  // Only poll reads: retrying a write can overwrite another editor's changes.
  for (const ms of [0, 100, 200, 400, 800, 1200, 1600, 2000]) {
    if (ms) await pause(ms);
    let actual;
    try {
      actual = await read();
    } catch (error) {
      if (error.name === 'AbortError' || (error.status && error.status < 500)) throw error;
      continue;
    }
    const seen = fingerprint(actual);
    if (seen === desired) return actual;
    if (seen !== existing) {
      const rebased = mergePlans(before, next, actual);
      if (fingerprint(rebased) === seen) return actual;
    }
  }
  if ((await checkConfig()) === desired) {
    throw Error('配置已保存，调度器尚未生效。请重新载入核对，无需重复提交');
  }
  throw Error('未能确认保存结果，请重新载入核对');
}
