export function configShape(s) {
  return {
    id: s.id,
    provider: s.provider.trim().toLowerCase(),
    auth_index: s.auth_index.trim(),
    model: s.model.trim().replace(/^(?:nexus|codex|antigravity|claude)\//i, ''),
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
  for (const point of [{ time: draft.time, model: draft.model }, ...others]) {
    const entry = configShape({ ...draft, ...point, id: editing || makeId() });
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
export async function persistPlans(read, write, before, next) {
  if (fingerprint(await read()) !== before) throw Error('其他页面已修改计划，请重新载入后再编辑');
  await write(next.map(configShape));
  const actual = await read();
  if (fingerprint(actual) !== fingerprint(next)) throw Error('保存后回读不一致，请刷新计划核对');
  return actual;
}
