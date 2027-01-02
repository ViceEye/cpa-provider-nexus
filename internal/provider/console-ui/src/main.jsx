import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { RequestHistory } from './RequestHistory.jsx';
import { AccountActions, Access } from './Access.jsx';
import { managedFetch } from './auth.js';
import { identify, identity, observed, quotaScheduler, resolveQuota } from './quota.js';
import { OfficialQuota, officialQuota, officialProviders } from './officialQuota.jsx';
import { expandPlans, fingerprint, persistPlans } from './plans.js';
import { LayoutGrid, List, MoreHorizontal, Plus, Copy, Pencil, X, RefreshCw, Clock, Download, Trash2, Boxes, ArrowLeft, ChevronDown } from 'lucide-react';
import antigravityIcon from './assets/antigravity.svg';
import claudeIcon from './assets/claude.svg';
import clineIcon from './assets/cline.svg';
import codexIcon from './assets/codex.svg';
import geminiIcon from './assets/gemini.svg';
import grokIcon from './assets/grok.svg';
import kimiIcon from './assets/kimi-light.svg';
import nexusIcon from './assets/nexus.svg';
import qwenIcon from './assets/qwen.svg';
import vertexIcon from './assets/vertex.svg';

const API = '/v0/management/plugins/cpa-provider-nexus';
const NEXUS_PLUGIN_ID = 'cpa-provider-nexus';
// CPA native management API (same origin, same Bearer). auth-files is the
// single source of truth for per-credential success/failed counts and
// per-provider quota signals across every provider, not just Kiro.
const MGMT = '/v0/management';

const ICONS = {
  codex: codexIcon,
  claude: claudeIcon,
  gemini: geminiIcon,
  aistudio: geminiIcon,
  antigravity: antigravityIcon,
  xai: grokIcon,
  grok: grokIcon,
  cline: clineIcon,
  kimi: kimiIcon,
  qwen: qwenIcon,
  vertex: vertexIcon,
  kiro: nexusIcon,
};

const TYPE_COLORS = {
  qwen: { bg: '#ede5fd', text: '#5530c7' },
  gemini: { bg: '#e3f2fd', text: '#1565c0' },
  aistudio: { bg: '#f0f2f5', text: '#2f343c' },
  claude: { bg: '#fbece4', text: '#c05621' },
  codex: { bg: '#eae7ff', text: '#3538d4' },
  cline: { bg: '#dff3ee', text: '#246b5c' },
  kimi: { bg: '#dce8ff', text: '#0560cf' },
  antigravity: { bg: '#e0f7fa', text: '#006064' },
  xai: { bg: '#f3f4f6', text: '#111827', border: '1px solid #d1d5db' },
  grok: { bg: '#f3f4f6', text: '#111827', border: '1px solid #d1d5db' },
  vertex: { bg: '#e4edfd', text: '#2b5fbc' },
  kiro: { bg: '#eee7ff', text: '#6a4bd4' },
  workbuddy: { bg: '#e0edff', text: '#006eff' },
  unknown: { bg: '#f0f0f0', text: '#666666', border: '1px dashed #999999' },
};

const normalizeKey = (v) => String(v || '').trim().toLowerCase();
const typeColor = (key) => TYPE_COLORS[key] || TYPE_COLORS.unknown;
const iconFor = (key) => ICONS[key] || null;
const typeLabel = (key) => ({workbuddy:'WorkBuddy',xai:'xAI'}[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Unknown'));
const esc = (v) => String(v ?? '');

function OAuthLoginIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 21a8 8 0 0 1 13.292-6" />
      <circle cx="10" cy="8" r="5" />
      <path d="m16 19 2 2 4-4" />
    </svg>
  );
}

function RefreshIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

function BackIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </svg>
  );
}

async function request(path, key, options = {}) {
  const base = options.base ?? API;
  const response = await managedFetch(base + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  }, key);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(data.message || data.error || `HTTP ${response.status}`), { status: response.status });
  return data;
}

async function fetchAuthFileModels(name, key) {
  const data = await request(`/auth-files/models?name=${encodeURIComponent(name)}`, key, { base: MGMT });
  return Array.isArray(data.models) ? data.models : [];
}

async function downloadAuthFile(name, key) {
  const response = await managedFetch(
    `${MGMT}/auth-files/download?name=${encodeURIComponent(name)}`,
    {}, key
  );
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Some management-panel paths HTML-escape query separators. OAuth URLs must
// reach Kiro with literal ampersands or its query parameters are corrupted.
function cleanOAuthURL(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#38;|&#x26;/gi, '&');
}

function codexAccountId(file) {
  const t = file?.id_token || {};
  return (
    t['chatgpt_account_id'] ||
    t['chatgpt-account-id'] ||
    file?.chatgpt_account_id ||
    file?.account_id ||
    ''
  );
}

function fmtNum(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return v % 1 === 0 ? v.toLocaleString('en-US') : v.toFixed(2);
}

function WorkBuddyQuota({ account }) {
  const periods = { daily: '每日', weekly: '每周', monthly: '每月', bonus: '赠送包' };
  const billing = account.billing;
  const check = billing?.checkin;
  const bill = billing?.statement;
  const credits = n => n == null ? '—' : n.toLocaleString('en-US', {maximumFractionDigits: 10});
  const spend = row => `${row.calls} 次 · ${credits(row.credits)} 积分`;
  return (
    <div className="quotaBox">
      {billing && <>
        <div className="nx-split"><strong>可用 {credits(billing.available)} 积分</strong><span>冻结 {credits(billing.frozen)}</span></div>
        <div className="nx-split">
          <span>{check?.active === false ? '签到活动已结束' : check?.today_checked_in == null ? '签到状态未知' : check.today_checked_in ? `今日已签到 +${credits(check.today_credit)}` : '今日未签到'}</span>
          {check?.cumulative_days != null && <span>累计 {check.cumulative_days} 天</span>}
        </div>
      </>}
      {account.usage?.length ? account.usage.map((item, i) => {
        const { usage_limit: limit, current_usage: used, remaining, cadence, period_end: end } = item;
        const pct = limit > 0 ? Math.max(0, Math.min(100, remaining / limit * 100)) : null;
        return (
          <div className="quotaItem" key={i}>
            <div className="nx-split">
              <span>{periods[cadence] || '积分'} · {item.display_name}</span>
              <b>{pct == null ? '无可用额度' : `剩余 ${Number(pct.toFixed(2))}%`}</b>
            </div>
            {pct != null && <div className="quotaBar">
              <i style={{width:`${pct}%`,background:pct < 15 ? 'var(--nx-bad)' : 'var(--nx-ok)'}} />
            </div>}
            <div className="nx-split">
              <span>已用 {fmtNum(used)} / {fmtNum(limit)}</span>
              <span>剩余 {fmtNum(remaining)} credit</span>
            </div>
            {end && <small className="muted">{cadence === 'bonus' ? '到期日' : '重置日'} {end}</small>}
          </div>
        );
      }) : <div className="quotaEmpty">暂无有效积分包</div>}
      {billing && (bill ? <div className="quotaItem">
        <div className="nx-split"><strong>消费明细</strong><small>{bill.date} UTC+8</small></div>
        {bill.partial && <strong>数据不完整，仅统计已获取的记录</strong>}
        <div className="nx-split"><span>今日</span><span>{spend(bill.today)}</span></div>
        <div className="nx-split"><span>本月</span><span>{spend(bill.month)}</span></div>
        {Object.entries(bill.models).map(([model, row]) =>
          <div key={model} className="nx-split"><span>{model}</span><span>{spend(row)}</span></div>)}
      </div> : <div className="quotaEmpty">消费明细暂不可用</div>)}
    </div>
  );
}

function QuotaSection({ account, brandIcon }) {
  if (account?.error) {
    return <div className="quotaError">额度获取失败：{account.error}</div>;
  }
  const usage = account?.usage || [];
  return (
    <div className="quotaBox">
      <div className="quotaHead">
        <span className="quotaTitle">
          {brandIcon && <img src={brandIcon} alt="" className="quotaBrandIcon" />}
          {esc(account?.subscription || '订阅')}
        </span>
        {account?.next_reset && <span className="quotaReset">重置于 {formatDate(account.next_reset)}</span>}
      </div>
      {usage.length === 0 && <div className="quotaEmpty">无用量数据</div>}
      {usage.map((u, i) => {
        const pct = Number(u.usage_percent) || 0;
        const barPct = Math.max(0, Math.min(100, pct));
        const over = pct > 100;
        const barClass = over || pct >= 90 ? 'barLow' : pct >= 50 ? 'barMed' : 'barHigh';
        const overages = Number(u.current_overages) || 0;
        const charges = Number(u.overage_charges) || 0;
        const currency = esc(u.currency || 'USD');
        return (
          <div className="quotaItem" key={i}>
            <div className="quotaItemHead">
              <span>{esc(u.display_name || u.resource_type)}</span>
              <span className="quotaItemNums">
                {fmtNum(u.current_usage)} / {fmtNum(u.usage_limit)} {esc(u.unit || '')}
              </span>
            </div>
            <div className="quotaBar">
              <i className={barClass} style={{ width: `${barPct}%` }} />
            </div>
            <div className="quotaItemFoot">
              <span>{over ? '已超额' : `剩余 ${fmtNum(u.remaining)}`}</span>
              <span className={over ? 'overPct' : ''}>已用 {pct.toFixed(1)}%</span>
            </div>
            {u.cadence === 'trial' && u.period_end && <small className="muted">试用到期 {formatDate(u.period_end)}</small>}
            {u.next_reset && u.next_reset !== account.next_reset && <small className="muted">重置于 {formatDate(u.next_reset)}</small>}
            {over && (
              <div className="overageRow">
                <span>超额 {fmtNum(overages)} {esc(u.unit || '')}</span>
                <span className="overageCharge">
                  约 {charges.toFixed(2)} {currency}
                  {Number(u.overage_rate) > 0 && ` · 单价 ${Number(u.overage_rate)} ${currency}`}
                </span>
              </div>
            )}
            {!over && charges > 0 && (
              <div className="overageRow">
                <span>超额费用</span>
                <span className="overageCharge">约 {charges.toFixed(2)} {currency}</span>
              </div>
            )}
          </div>
        );
      })}
      {account?.overage_status && (
        <div className="quotaMeta">超额计费：{account.overage_status === 'ENABLED' ? '已开启' : esc(account.overage_status)}</div>
      )}
    </div>
  );
}

function ClockIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function PlayIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.53.85l9.5-6.5a1 1 0 0 0 0-1.7l-9.5-6.5A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function InfoIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

function formatCountdown(when) {
  if (!when) return '';
  const target = new Date(when).getTime();
  if (!Number.isFinite(target)) return '';
  let seconds = Math.ceil((target - Date.now()) / 1000);
  if (seconds <= 0) return '';
  const days = Math.floor(seconds / 86400);
  seconds %= 86400;
  const hours = Math.floor(seconds / 3600);
  seconds %= 3600;
  const minutes = Math.floor(seconds / 60);
  seconds %= 60;
  const parts = [];
  if (days) parts.push(`${days}天`);
  if (hours || days) parts.push(`${hours}小时`);
  if (minutes || hours || days) parts.push(`${minutes}分`);
  parts.push(`${seconds}秒`);
  return parts.join('');
}

function normalizeClineModelStates(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => ({ model: item?.model || item?.id || '', ...(item || {}) }))
      .filter((item) => item.model);
  }
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value)
    .map(([model, state]) => ({ model, ...(state && typeof state === 'object' ? state : {}) }))
    .sort((a, b) => a.model.localeCompare(b.model));
}

function clineModelLabel(model) {
  return String(model || '').replace(/^nexus\//i, '');
}

function ClineQuotaSection({ account, brandIcon }) {
  const states = normalizeClineModelStates(account?.model_quotas);
  const [, setClock] = useState(0);
  const hasCountdown = states.some((state) => state.status === 'limited' && formatCountdown(state.reset_at));
  useEffect(() => {
    if (!hasCountdown) return undefined;
    const timer = setInterval(() => setClock((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [hasCountdown]);

  if (account?.error) {
    return <div className="quotaError">额度获取失败：{account.error}</div>;
  }

  const balance = account?.balance ?? account?.quotas?.[0]?.remaining;
  const limited = states.filter((state) => state.status === 'limited');
  const available = states.filter((state) => state.status === 'available');
  const activeLimited = limited.filter((state) => !state.reset_at || formatCountdown(state.reset_at));
  const summary = activeLimited.length
    ? `已限制 ${activeLimited.length} 个模型`
    : available.length
      ? `最近确认 ${available.length} 个模型可用`
      : '待检测';
  const summaryClass = activeLimited.length ? 'clineStatusLimited' : available.length ? 'clineStatusAvailable' : 'clineStatusPending';

  return (
    <div className="quotaBox clineQuotaBox">
      <div className="quotaHead">
        <span className="quotaTitle">
          {brandIcon && <img src={brandIcon} alt="" className="quotaBrandIcon" />}
          {esc(account?.plan || 'Cline')}
        </span>
        {account?.email && <span className="quotaReset" title={account.email}>{account.email}</span>}
      </div>

      {balance != null && (
        <div className="clineCredits">
          <span>账户余额</span>
          <strong>{account.unit === 'USD' ? Number(balance).toLocaleString('en-US', {
            style: 'currency', currency: 'USD', maximumFractionDigits: 6,
          }) : `${fmtNum(balance)} credit`}</strong>
        </div>
      )}
      {account.usage?.map(row => (
        <div className="quotaItem" key={row.resource_type}>
          <div className="nx-split">
            <span>{row.display_name}限额</span>
            <b>剩余 {fmtNum(row.remaining)}%</b>
          </div>
          <div className="quotaBar">
            <i style={{width:`${row.remaining}%`,background:row.remaining < 15 ? 'var(--nx-bad)' : 'var(--nx-ok)'}} />
          </div>
          {row.next_reset && <small className="muted">重置于 {formatDate(row.next_reset)}</small>}
        </div>
      ))}

      <div className="clineFreeStatus">
        <div className="clineFreeStatusHead">
          <span className="quotaItemHeadLabel">免费推理状态</span>
          <span className={`clineStatus ${summaryClass}`}>{summary}</span>
        </div>
        {!states.length ? (
          <div className="quotaEmpty">待检测：等待一次真实模型请求结果</div>
        ) : (
          <div className="clineModelList">
            {states.map((state) => {
              const countdown = state.status === 'limited' ? formatCountdown(state.reset_at) : '';
              const expired = state.status === 'limited' && state.reset_at && !countdown;
              let label = '待确认';
              let className = 'clineStatusPending';
              if (state.status === 'available') {
                label = '最近可用';
                className = 'clineStatusAvailable';
              } else if (state.status === 'limited') {
                label = countdown ? `限制中 · ${countdown}` : expired ? '等待真实请求确认' : '已达到上限';
                className = countdown ? 'clineStatusLimited' : 'clineStatusPending';
              }
              return (
                <div className="clineModelRow" key={state.model}>
                  <code>{clineModelLabel(state.model)}</code>
                  <span className={`clineStatus ${className}`}>{label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="quotaMeta">状态来自最近一次真实请求；刷新只查询账户余额，不会主动调用模型</div>
    </div>
  );
}

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function formatFileSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return '-';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(2)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatModified(value) {
  const normalized = typeof value === 'string' ? value.trim() : value;
  if (normalized === '' || normalized == null) return '';
  const raw = Number(normalized);
  const date = Number.isFinite(raw)
    ? new Date(raw < 1e12 ? raw * 1000 : raw)
    : new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(date.getDate())}/${p(date.getMonth() + 1)}/${date.getFullYear()}, ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

const HEALTHY_AUTH_FILE_STATUS_MESSAGES = new Set(['ok', 'healthy', 'ready', 'success', 'available']);

function authFileStatusMessage(file) {
  const raw = file?.status_message ?? file?.statusMessage;
  if (typeof raw === 'string') return raw.trim()==='credential_quota'?'凭证额度受限':raw.trim();
  if (raw == null) return '';
  return String(raw).trim();
}

function hasAuthFileStatusWarning(file) {
  const status = normalizeKey(file?.status);
  if (file?.unavailable === true || status === 'error') return true;
  const message = authFileStatusMessage(file);
  return Boolean(message) && !HEALTHY_AUTH_FILE_STATUS_MESSAGES.has(message.toLowerCase());
}

// normalizeAuthFiles maps CPA /auth-files records to the card shape and
// dedupes credentials that point at the same underlying file. Exact repeats
// of the same path + auth_index are one CPA registration viewed twice and are
// silently collapsed; different registrations still keep the warning.
function normalizeAuthFiles(files, details=[], providers=[]) {
  const records=new Map(details.filter(d=>d.auth_index).map(d=>[d.auth_index,d]));
  const byKey = new Map();
  for (const f of files) {
    const rawId = f.id || f.name || '';
    const extra=records.get(f.auth_index);
    const capability=identify(f,extra,providers,officialProviders);
    const {provider}=capability;
    const dedupKey = JSON.stringify([provider,rawId,f.auth_index]);
    const mapped = {
      ...capability,
      name: f.name || rawId,
      id: rawId,
      auth_index: f.auth_index || '',
      path: f.path || f.source || '',
      provider,
      type: provider,
      project_id: f.project_id || f.projectId || f.metadata?.project_id || f.attributes?.project_id || f.attributes?.gemini_virtual_project || extra?.project_id || '',
      user_id:f.user_id || f.sub || f.metadata?.user_id || f.attributes?.user_id,
      quota:f.quota,
      account_type: f.account_type,
      label: f.label || f.email || rawId,
      email: f.email || (f.account_type==='api_key' ? '' : f.account) || '',
      disabled: !!f.disabled,
      status: f.status || '',
      status_message: f.status_message ?? f.statusMessage ?? '',
      statusMessage: f.statusMessage ?? f.status_message ?? '',
      unavailable: f.unavailable === true || normalizeKey(f.unavailable) === 'true',
      success: Number(f.success) || 0,
      failed: Number(f.failed) || 0,
      recent_requests: f.recent_requests ?? f.recentRequests,
      model_quotas: extra?.model_quotas || f.model_quotas || null,
      id_token: {chatgpt_account_id:codexAccountId(f),chatgpt_subscription_active_until:f.id_token?.chatgpt_subscription_active_until},
      size: Number(f.size) || 0,
      modified: f.modified ?? f.modtime ?? f.updated_at ?? f.last_refresh ?? '',
      priority: Number.isSafeInteger(Number(f.priority)) ? Number(f.priority) : undefined,
      weight: Number.isSafeInteger(Number(f.weight)) ? Number(f.weight) : undefined,
      note: typeof f.note === 'string' ? f.note.trim() : '',
    };
    const existing = byKey.get(dedupKey);
    if (!existing) {
      byKey.set(dedupKey, mapped);
    } else {
      // Merge counts, prefer the entry that carries quota signals, and flag
      // that CPA has this credential registered more than once.
      existing.success = Math.max(existing.success, mapped.success);
      existing.failed = Math.max(existing.failed, mapped.failed);
      existing.recent_requests = existing.recent_requests || mapped.recent_requests;
      existing.model_quotas = existing.model_quotas || mapped.model_quotas;
      existing.size = existing.size || mapped.size;
      existing.modified = existing.modified || mapped.modified;
      existing.priority ??= mapped.priority;
      existing.weight ??= mapped.weight;
      existing.note = existing.note || mapped.note;
      existing.status = existing.status || mapped.status;
      existing.status_message = existing.status_message || mapped.status_message;
      existing.statusMessage = existing.statusMessage || mapped.statusMessage;
      existing.unavailable = existing.unavailable || mapped.unavailable;
      const sameRegistration =
        String(existing.path || '').trim() === String(mapped.path || '').trim() &&
        String(existing.auth_index || '').trim() === String(mapped.auth_index || '').trim();
      if (!sameRegistration) existing.duplicate_count = (existing.duplicate_count || 1) + 1;
    }
  }
  return Array.from(byKey.values());
}

// Relative label like "21天前" / "5天后" for an ISO/epoch time vs now.
function relTimeLabel(when) {
  if (!when) return '';
  const t = typeof when === 'number' ? when * 1000 : new Date(when).getTime();
  if (!Number.isFinite(t)) return '';
  const diffDays = Math.round((t - Date.now()) / 86400000);
  if (diffDays === 0) return '今天';
  return diffDays > 0 ? `${diffDays}天后` : `${-diffDays}天前`;
}

function GenericQuota({data}) {
  return <div className="quotaBox">
    {data.plan && <strong>{data.plan}</strong>}
    {data.metrics?.map((m,i)=><div className="nx-split" key={i}><span>{m.label}</span><b>{String(m.value)} {m.unit}</b></div>)}
    {data.windows?.map((w,i)=><div className="quotaItem" key={i}>
      <div className="nx-split"><span>{w.label}</span><b>{w.remaining==null?'未知':`剩余 ${Number(w.remaining.toFixed(2))}%`}</b></div>
      {w.remaining!=null && <div className="quotaBar"><i style={{width:`${w.remaining}%`,background:w.remaining<15?'var(--nx-bad)':'var(--nx-ok)'}}/></div>}
      {w.reset && <small className="muted">重置于 {formatDate(w.reset)}</small>}
    </div>)}
  </div>;
}

function Card({ file, mgmtKey, onChanged, result, refresh, planCount, onOpenQuotaTrigger }) {
  const [compact,setCompact]=useState(false);
  const providerKey = normalizeKey(file.provider || file.type || 'kiro');
  const color = typeColor(providerKey);
  const label = typeLabel(providerKey);
  const icon = iconFor(providerKey);
  const rawAccount = file.email || file.label || file.name || 'Kiro account';
  const account = providerKey === 'cline' && normalizeKey(rawAccount) === 'kiro' ? 'Cline' : rawAccount;
  const fileName = file.name || '';
  const disabled = !!file.disabled;
  const rawStatusMessage = authFileStatusMessage(file);
  const statusWarning = hasAuthFileStatusWarning(file);
  const isKiro = providerKey === 'kiro';
  const isCline = providerKey === 'cline';
  const quota = result?.data;
  const observation = quota ? null : observed(file);
  const isAntigravity = providerKey === 'antigravity';
  const isCodex = providerKey === 'codex';
  const avatarStyle = { backgroundColor: color.bg, color: color.text, ...(color.border ? { border: color.border } : {}) };

  const [relogin, setRelogin] = useState('');
  const [reloginUrl, setReloginUrl] = useState('');
  const [reloginState, setReloginState] = useState('');
  const [reloginCallback, setReloginCallback] = useState('');
  const [reloginVerifyUrl, setReloginVerifyUrl] = useState('');
  const [reloginUserCode, setReloginUserCode] = useState('');
  const [models, setModels] = useState(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState('');
  const displayedClineQuota = quota || (isCline && file.model_quotas ? { model_quotas: file.model_quotas } : null);

  // 收起重新登录流程的三个步骤框（成功后调用，保留状态提示文案）。
  const closeReloginFlow = useCallback(() => {
    setReloginUrl('');
    setReloginState('');
    setReloginCallback('');
    setReloginVerifyUrl('');
    setReloginUserCode('');
  }, []);

  const showModels = useCallback(async () => {
    setModelsLoading(true);
    setActionError('');
    try {
      setModels(await fetchAuthFileModels(file.id, mgmtKey));
    } catch (e) {
      setActionError(`模型获取失败：${e.message}`);
    } finally {
      setModelsLoading(false);
    }
  }, [file.id, mgmtKey]);

  const downloadFile = useCallback(async () => {
    setActionError('');
    try {
      await downloadAuthFile(file.name, mgmtKey);
    } catch (e) {
      setActionError(`下载失败：${e.message}`);
    }
  }, [file.name, mgmtKey]);

  const toggleStatus = useCallback(async () => {
    setStatusUpdating(true);
    setActionError('');
    try {
      await request('/auth-files/status', mgmtKey, {
        base: MGMT,
        method: 'PATCH',
        body: JSON.stringify({ name: file.name, disabled: !disabled }),
      });
      await onChanged();
    } catch (e) {
      setActionError(`状态更新失败：${e.message}`);
    } finally {
      setStatusUpdating(false);
    }
  }, [disabled, file.name, mgmtKey, onChanged]);

  const deleteFile = useCallback(async () => {
    if (!window.confirm(`确定删除认证文件“${file.name}”吗？`)) return;
    setDeleting(true);
    setActionError('');
    try {
      await request('/auth-files', mgmtKey, {
        base: MGMT,
        method: 'DELETE',
        body: JSON.stringify({ names: [file.name] }),
      });
      onChanged();
    } catch (e) {
      setActionError(`删除失败：${e.message}`);
    } finally {
      setDeleting(false);
    }
  }, [file.name, mgmtKey, onChanged]);

  const startRelogin = useCallback(async () => {
    if (!file.auth_index) {
      setRelogin('该凭证无运行时 auth_index，无法重新登录');
      return;
    }
    setRelogin('启动中…');
    setReloginUrl('');
    setReloginState('');
    setReloginCallback('');
    setReloginVerifyUrl('');
    setReloginUserCode('');
    try {
      const started = await request('/oauth/relogin/start', mgmtKey, {
        method: 'POST',
        body: JSON.stringify({ auth_index: file.auth_index }),
      });
      if (!started.url || !started.state) throw Error('登录启动失败');
      const cleanURL = cleanOAuthURL(started.url);
      const browserFlow = /app\.kiro\.dev\/signin/i.test(cleanURL);
      setReloginUrl(cleanURL);
      setReloginState(started.state);
      setRelogin(browserFlow ? '打开登录链接，在浏览器完成登录后把跳转到的 localhost 回调 URL 粘贴到下方。' : '打开设备验证链接并完成授权，面板会自动等待登录完成。');
      window.open(cleanURL, '_blank', 'noopener');
      if (!browserFlow) {
        const poll = async () => {
          try {
            const s = await request(`/oauth/relogin/status?state=${encodeURIComponent(started.state)}`, mgmtKey);
            if (s.status === 'success') { setRelogin('重新登录成功'); closeReloginFlow(); onChanged(); }
            else if (s.status === 'error') setRelogin(`失败：${s.message || '未知错误'}`);
            else setTimeout(poll, 2000);
          } catch (e) { setRelogin(`失败：${e.message}`); }
        };
        poll();
      }
    } catch (e) {
      setRelogin(`失败：${e.message}`);
    }
  }, [mgmtKey, file.auth_index, onChanged, closeReloginFlow]);

  const submitReloginCallback = useCallback(async () => {
    const redirect = reloginCallback.trim();
    if (!redirect || !reloginState) return;
    setRelogin('提交回调 URL…');
    try {
      const r = await request('/oauth/callback', mgmtKey, { method: 'POST', body: JSON.stringify({ redirect_url: redirect }) });
      if (r.status === 'continue' && r.url) {
        const verify = cleanOAuthURL(r.url);
        setReloginVerifyUrl(verify); setReloginUserCode(r.user_code || '');
        setRelogin('组织登录：打开下方验证链接并确认设备代码，然后等待完成。');
        window.open(verify, '_blank', 'noopener');
      } else if (r.status === 'accepted') setRelogin('回调已接收，等待完成…');
      else throw Error(r.message || `意外响应：${r.status || '未知'}`);
      const poll = async () => {
        try {
          const s = await request(`/oauth/relogin/status?state=${encodeURIComponent(reloginState)}`, mgmtKey);
          if (s.status === 'success') { setRelogin('重新登录成功'); closeReloginFlow(); onChanged(); }
          else if (s.status === 'error') setRelogin(`失败：${s.message || '未知错误'}`);
          else setTimeout(poll, 2000);
        } catch (e) { setRelogin(`失败：${e.message}`); }
      };
      poll();
    } catch (e) { setRelogin(`回调提交失败：${e.message}`); }
  }, [mgmtKey, onChanged, reloginCallback, reloginState, closeReloginFlow]);

  return (
    <article className={`card ${disabled ? 'cardDisabled' : ''}`}>
      <header className="head">
        <div className="avatar" style={avatarStyle}>
          {icon ? <img src={icon} alt="" className="avatarImage" /> : <span className="avatarFallback">{label.slice(0, 1)}</span>}
        </div>
        <div className="identity">
          <div className="badgeRow">
            <span className="typeBadge" style={avatarStyle}>{label}</span>
            <span className={`stateBadge ${disabled ? 'stateDisabled' : statusWarning ? 'stateWarning' : 'stateActive'}`}>
              <span className="stateDot" aria-hidden="true" />
              {disabled ? '停用' : statusWarning ? '警告' : rawStatusMessage ? '健康' : '启用'}
            </span>
          </div>
          <span className="account" title={account}>{account}</span>
        </div>
        <button type="button" className="nx-icon nx-collapse" aria-expanded={!compact} title={compact?'展开详情':'收起详情'} onClick={()=>setCompact(!compact)}><ChevronDown size={16}/></button>
      </header>

      {!compact && fileName && <p className="fileName" title={fileName}>{fileName}</p>}

      {file.duplicate_count > 1 && (
        <p className="dupNote">⚠ 该凭证在 CPA 中注册了 {file.duplicate_count} 次（同一文件），已合并显示。建议在认证文件里删除多余条目。</p>
      )}

      {rawStatusMessage && statusWarning && (
        <div className="warning" title={rawStatusMessage}>
          <InfoIcon size={14} />
          <span>{rawStatusMessage}</span>
        </div>
      )}

      <RequestHistory success={file.success} failure={file.failed} recent={file.recent_requests} />

      {!compact && <div className="metaRow">
        <span>{formatFileSize(file.size)}</span>
        {formatModified(file.modified) && (
          <>
            <span className="metaDivider" aria-hidden="true">·</span>
            <span>{formatModified(file.modified)}</span>
          </>
        )}
        {file.priority !== undefined && (
          <>
            <span className="metaDivider" aria-hidden="true">·</span>
            <span className="metaPriority">优先级 {file.priority}</span>
          </>
        )}
        {file.weight !== undefined && (
          <>
            <span className="metaDivider" aria-hidden="true">·</span>
            <span className="metaWeight">权重 {file.weight}</span>
          </>
        )}
      </div>}

      <div className={`nx-quota${compact?' compact':''}`} aria-busy={!!result?.loading}>
        {result?.source==='nexus' && quota?.warning && <div className="muted" role="status">{quota.warning}</div>}
        {result?.loading && !quota && !observation && !displayedClineQuota ? <div className="nx-loading" role="status">正在查询额度</div> :
          quota ? (result.source==='official' ? <OfficialQuota value={quota}/> :
          result.source==='nexus' && providerKey==='workbuddy' ? <WorkBuddyQuota account={quota}/> :
          result.source==='nexus' ? (isCline ? <ClineQuotaSection account={quota} brandIcon={icon}/> : <QuotaSection account={quota} brandIcon={icon}/>) :
          <GenericQuota data={quota}/>) :
          isCline && displayedClineQuota ? <ClineQuotaSection account={displayedClineQuota} brandIcon={icon}/> :
          observation?.windows.length || observation?.metrics.length ? <GenericQuota data={observation}/> :
          file.canRefresh ? <button className="quotaLookup" disabled={result?.loading} onClick={()=>refresh(file,true)}>
            <RefreshCw size={14} className={result?.loading?'spinning':''}/>{result?.loading?'正在查询额度':'点击此处刷新额度'}
          </button> : <div className="quotaMeta">暂无主动额度接口</div>}
        {observation && <small className="muted">最近观测{observation.model && ` · ${observation.model}`}{observation.time && ` · ${formatDate(observation.time)}`}</small>}
        {result?.updated && <small className="muted">更新于 {formatDate(result.updated)}</small>}
        {result?.error && <div className="quotaError">{quota?'数据已过期 · ':''}{result.error}</div>}
      </div>
      {models && (
        <div className="modelsPanel">
          <div className="modelsHead">
            <strong>支持的模型</strong>
            <button className="modelsClose" onClick={() => setModels(null)} aria-label="关闭模型列表">×</button>
          </div>
          {models.length ? (
            <div className="modelsList">
              {models.map((model) => (
                <div className="modelItem" key={model.id || model.model_id}>
                  <span>{model.display_name || model.id || model.model_id}</span>
                  {(model.display_name && model.id && model.display_name !== model.id) && <code>{model.id}</code>}
                </div>
              ))}
            </div>
          ) : <div className="quotaEmpty">该凭证暂无可用模型</div>}
        </div>
      )}

      <footer className="actions">
        <div className="actionsMain">
          <button className="btn modelButton" onClick={showModels} disabled={modelsLoading} title="查看支持的模型">
            {modelsLoading ? '加载中…' : <><Boxes size={14} /><span>模型</span></>}
          </button>
          {file.account_type !== 'api_key' && (isCodex || isAntigravity || providerKey === 'claude') && (
            <button className="btn" onClick={() => onOpenQuotaTrigger?.(file.auth_index)} disabled={!file.auth_index} title="设置每日 Quota 唤醒" aria-label="设置每日 Quota 唤醒">
              <Clock size={15} /> {planCount}
            </button>
          )}
          <button
            className="btn iconButton"
            onClick={() => refresh(file,true)}
            title="刷新额度"
            disabled={result?.loading || !file.canRefresh}
          ><RefreshCw size={15} className={result?.loading?'spinning':''}/></button>
          <details className="nx-more" onKeyDown={e=>{if(e.key==='Escape')e.currentTarget.open=false}}
            onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}>
            <summary title="更多操作" aria-label="更多操作"><MoreHorizontal size={17}/></summary>
            <div onClick={e=>{e.currentTarget.parentElement.open=false}}>
              <button className="btn" onClick={downloadFile}><Download size={15}/>下载认证文件</button>
              {isKiro && <button className="btn" onClick={startRelogin}><RefreshCw size={15}/>重新登录</button>}
              <button className="btn dangerButton" onClick={deleteFile} disabled={deleting}><Trash2 size={15}/>删除认证文件</button>
            </div>
          </details>
        </div>
        <div className="toggleWrap">
          <span className="toggleLabel">{disabled ? '已停用' : '已启用'}</span>
          <button
            type="button"
            className="toggle"
            role="switch"
            aria-label={`${label} · ${account} 凭证启用状态`}
            aria-busy={statusUpdating}
            aria-checked={!disabled}
            onClick={toggleStatus}
            disabled={statusUpdating}
            title={disabled ? '启用认证文件' : '停用认证文件'}
          >
            <span className="toggleThumb" />
          </button>
        </div>
      </footer>
      {(relogin || actionError) && <div className="reloginNote">{relogin || actionError}</div>}
      {reloginUrl && (
        <div className="oauthFlow reloginFlow">
          <div className="oauthStep">
            <span className="oauthStepLabel">{/app\.kiro\.dev\/signin/i.test(reloginUrl) ? '1. 登录链接' : '设备验证链接'}</span>
            <code className="oauthUrl">{reloginUrl}</code>
            <div className="oauthActions">
              <button className="btn" onClick={() => window.open(reloginUrl, '_blank', 'noopener')}>打开</button>
              <button className="btn" onClick={() => navigator.clipboard?.writeText(reloginUrl)}>复制</button>
            </div>
          </div>
          {/app\.kiro\.dev\/signin/i.test(reloginUrl) && (
            <div className="oauthStep">
              <span className="oauthStepLabel">2. 粘贴回调 URL</span>
              <textarea className="oauthInput" rows={2} value={reloginCallback} onChange={(e) => setReloginCallback(e.target.value)} placeholder="http://localhost:3128/signin/callback?..." />
              <div className="oauthActions"><button className="btn btnPrimary" onClick={submitReloginCallback} disabled={!reloginCallback.trim()}>提交回调 URL</button></div>
            </div>
          )}
          {reloginVerifyUrl && (
            <div className="oauthStep">
              <span className="oauthStepLabel">3. 组织验证链接{reloginUserCode ? `（设备代码 ${reloginUserCode}）` : ''}</span>
              <code className="oauthUrl">{reloginVerifyUrl}</code>
              <div className="oauthActions"><button className="btn" onClick={() => window.open(reloginVerifyUrl, '_blank', 'noopener')}>打开</button><button className="btn" onClick={() => navigator.clipboard?.writeText(reloginVerifyUrl)}>复制</button></div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function quotaTriggerAccountLabel(file) {
  return [typeLabel(file?.provider),file?.email || file?.label || file?.name || file?.auth_index || '未命名凭证'].join(' · ');
}

function quotaTriggerTimestamp(value, timeZone) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return date.toLocaleString('zh-CN',{timeZone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  } catch { return date.toISOString(); }
}

function quotaTriggerModelValue(model) {
  const raw = typeof model === 'string'
    ? model
    : model?.id ?? model?.model_id ?? model?.modelId ?? model?.name ?? '';
  return String(raw || '')
    .trim()
    .replace(/^(?:nexus|codex|antigravity|claude)\//i, '');
}

function quotaTriggerModelLabel(model, value) {
  if (typeof model === 'string') return value;
  return String(model?.display_name ?? model?.displayName ?? model?.name ?? value).trim() || value;
}

function normalizeQuotaTriggerModels(models) {
  const seen = new Set();
  return (Array.isArray(models) ? models : [])
    .map((model) => {
      const value = quotaTriggerModelValue(model);
      return value ? { value, label: quotaTriggerModelLabel(model, value) } : null;
    })
    .filter((model) => {
      if (!model || seen.has(model.value)) return false;
      seen.add(model.value);
      return true;
    });
}

function QuotaTriggerPanel({ mgmtKey, files, targetAuthIndex, onClose, onChanged }) {
  const candidates = useMemo(
    () => files.filter((file) => file.account_type !== 'api_key' && ['codex', 'antigravity', 'claude'].includes(normalizeKey(file.provider || file.type)) && file.auth_index),
    [files]
  );
  const browserTimezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [schedules, setSchedules] = useState([]);
  const [modelsByCredential, setModelsByCredential] = useState({});
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [points,setPoints] = useState([]);
  const [needsReview,setNeedsReview]=useState(false);
  const timezones=useMemo(()=>[...new Set([browserTimezone,'UTC','Asia/Shanghai',...(Intl.supportedValuesOf?.('timeZone') || [])])],[browserTimezone]);
  const base=useRef(null);
  const revision=useRef(0);
  const dialog=useRef(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({
    id: '',
    provider: 'codex',
    auth_index: '',
    model: '',
    time: '08:30',
    timezone: browserTimezone,
    enabled: true,
  });

  const candidateFor = useCallback(
    authIndex => candidates.find(file=>file.auth_index===authIndex) || null,
    [candidates]
  );

  const formFor = useCallback(
    (authIndex, current = {}) => {
      const candidate = candidateFor(authIndex);
      const provider = normalizeKey(candidate?.provider || candidate?.type || current.provider || 'codex');
      return {
        id: current.id || '',
        provider,
        auth_index: candidate?.auth_index || current.auth_index || '',
        model: quotaTriggerModelValue(current.model),
        time: current.time || '08:30',
        timezone: current.timezone || browserTimezone,
        enabled: current.enabled !== false,
      };
    },
    [browserTimezone, candidateFor]
  );

  const load = useCallback(async () => {
    const rev=++revision.current;
    setLoading(true);
    try {
      const data = await request('/quota-triggers', mgmtKey);
      if(rev===revision.current && Array.isArray(data.schedules)) setSchedules(data.schedules);
    } catch (e) {
      setFormError(`计划读取失败：${e.message}`);
    } finally {
      if(rev===revision.current)setLoading(false);
    }
  }, [mgmtKey]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (saving || formOpen || runningId) return;
    const timer = window.setInterval(load, 30000);
    return () => window.clearInterval(timer);
  }, [load,saving,formOpen,runningId]);

  const persist = useCallback(
    async (nextSchedules, expected=schedules) => {
      revision.current++;
      setLoading(false);
      setSaving(true);
      setFormError('');
      setNotice('');
      setNeedsReview(false);
      try {
        const save=()=>persistPlans(
          async()=> (await request('/quota-triggers',mgmtKey)).schedules,
          entries=>request(`/plugins/${NEXUS_PLUGIN_ID}/config`, mgmtKey, {
            base: MGMT,method:'PATCH',body: JSON.stringify({quota_triggers:entries.length ? entries : null}),
          }),expected,nextSchedules,{
            readConfig:async()=> (await request(`/plugins/${NEXUS_PLUGIN_ID}/config`,mgmtKey,{base:MGMT})).quota_triggers ?? [],
          });
        const actual=navigator.locks ? await navigator.locks.request('nexus-quota-plans',save) : await save();
        setSchedules(actual);
        setNotice('计划已保存');
        onChanged?.();
        return true;
      } catch (e) {
        setFormError(e.message);
        setNeedsReview(true);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [schedules, mgmtKey, onChanged]
  );

  const saveForm = useCallback(
    async (event) => {
      event.preventDefault();
      if (saving || needsReview) return;
      const authIndex = form.auth_index.trim();
      if (!authIndex) {
        setFormError('请选择凭证');
        return;
      }
      const model = quotaTriggerModelValue(form.model);
      if (!model) {
        setFormError(modelsError || '请选择该凭证的可用模型');
        return;
      }
      if (!/^\d{2}:\d{2}$/.test(form.time)) {
        setFormError('时间格式无效');
        return;
      }
      if (!form.timezone.trim()) {
        setFormError('请填写时区');
        return;
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: form.timezone.trim() }).format();
      } catch {
        setFormError('时区无效，请使用例如 Asia/Shanghai 的时区名称');
        return;
      }
      const file=candidateFor(authIndex);
      if (!file || file.disabled || file.provider!==form.provider) {
        setFormError('账户已失效、停用或模型不在可用清单中');
        return;
      }
      let next;
      setSaving(true);
      try {
        next=expandPlans(base.current,{...form,model},points,editingId);
        const current=normalizeQuotaTriggerModels(await fetchAuthFileModels(file.id,mgmtKey));
        if ([model,...points.map(p=>p.model)].some(id=>!current.some(m=>m.value===id))) {
          setModelsByCredential(old=>({...old,[authIndex]:current}));
          throw Error('模型已不在该账户的可用清单中');
        }
      } catch(e){setSaving(false);setFormError(e.message);return;}
      if (await persist(next,base.current)) {
        setEditingId('');
        setFormOpen(false);
      }
    },
    [editingId, form, modelsError, persist, saving, needsReview, points, mgmtKey, candidateFor]
  );

  const startNew = useCallback(
    (authIndex = targetAuthIndex) => {
      base.current=schedules;
      setNeedsReview(false);
      setPoints([]);
      setEditingId('');
      setForm(formFor(authIndex || (candidates.length===1 ? candidates[0].auth_index : '')));
      setFormError('');
      setNotice('');
      setFormOpen(true);
    },
    [candidates, formFor, targetAuthIndex,schedules]
  );

  const editSchedule = useCallback(
    (schedule,copy=false) => {
      base.current=schedules;
      setNeedsReview(false);
      setPoints([]);
      setEditingId(copy?'':schedule.id);
      setForm({...formFor(schedule.auth_index, schedule),time:copy?'':schedule.time});
      setFormError('');
      setNotice('');
      setFormOpen(true);
    },
    [formFor,schedules]
  );

  const removeSchedule = useCallback(
    async (schedule) => {
      if (!window.confirm(`删除「${quotaTriggerAccountLabel(candidateFor(schedule.auth_index) || schedule)}」的 ${schedule.time} ${schedule.timezone} · ${schedule.model} 计划？`)) return;
      await persist(schedules.filter((item) => item.id !== schedule.id));
      if (editingId === schedule.id) {
        setEditingId('');
        setFormOpen(false);
      }
    },
    [candidateFor, editingId, persist, schedules]
  );

  const toggleSchedule = useCallback(
    async (schedule) => {
      const file=candidateFor(schedule.auth_index);
      if(!schedule.enabled && (!file || file.disabled || file.provider!==schedule.provider)) return setFormError('此计划的凭证已不可用');
      await persist(schedules.map((item) => (item.id === schedule.id ? { ...item, enabled: item.enabled === false } : item)));
    },
    [candidateFor, persist, schedules]
  );

  const runNow = useCallback(
    async (schedule) => {
      const file=candidateFor(schedule.auth_index);
      if(!schedule.enabled || !file || file.disabled || file.provider!==schedule.provider) return setFormError('计划或凭证已不可用');
      if(!window.confirm(`立即为「${quotaTriggerAccountLabel(file)}」调用 ${schedule.model}？本次唤醒会产生一次真实模型请求。`)) return;
      setRunningId(schedule.id);
      setFormError('');
      setNotice('');
      try {
        const current=normalizeQuotaTriggerModels(await fetchAuthFileModels(file.id,mgmtKey));
        if (!current.some(m=>m.value===quotaTriggerModelValue(schedule.model))) throw Error('模型已不在该账户的可用清单中');
        const latest=await request('/quota-triggers',mgmtKey);
        if (fingerprint(latest.schedules)!==fingerprint(schedules)) throw Error('计划已变更，请刷新后重试');
        const result = await request('/quota-triggers/run', mgmtKey, {
          method: 'POST',
          body: JSON.stringify({ id: schedule.id }),
        });
        if (result.status === 'success') setNotice(`${quotaTriggerAccountLabel(file)} 已完成一次唤醒请求`);
        else setFormError(result.message || '唤醒失败');
        await load();
        onChanged?.();
      } catch (e) {
        setFormError(`立即触发失败：${e.message}`);
      } finally {
        setRunningId('');
      }
    },
    [candidateFor, load, mgmtKey, onChanged,schedules]
  );

  const selectedCandidate = formOpen ? candidateFor(form.auth_index) : null;
  const selectedCredentialKey = selectedCandidate?.auth_index || '';
  const availableModels = selectedCredentialKey ? modelsByCredential[selectedCredentialKey] || [] : [];
  const modelOptions = useMemo(() => {
    const options = [...availableModels];
    const selectedModel = quotaTriggerModelValue(form.model);
    if (selectedModel && !options.some((model) => model.value === selectedModel)) {
      options.unshift({ value: selectedModel, label: `${selectedModel}（当前计划）` });
    }
    return options;
  }, [availableModels, form.model]);

  useEffect(() => {
    const candidate = selectedCandidate;
    const credentialKey = candidate?.auth_index || '';
    if (!credentialKey || !candidate?.id) {
      setModelsLoading(false);
      setModelsError('');
      return undefined;
    }

    if (Object.prototype.hasOwnProperty.call(modelsByCredential, credentialKey)) {
      const options = modelsByCredential[credentialKey];
      setModelsLoading(false);
      setModelsError('');
      if (options.length) {
        setForm((current) => (
          (!current.auth_index || current.auth_index === candidate.auth_index) && !current.model
            ? { ...current, model: options[0].value }
            : current
        ));
      }
      return undefined;
    }

    let cancelled = false;
    setModelsLoading(true);
    setModelsError('');
    fetchAuthFileModels(candidate.id, mgmtKey)
      .then((models) => {
        if (cancelled) return;
        const options = normalizeQuotaTriggerModels(models);
        setModelsByCredential((current) => ({ ...current, [credentialKey]: options }));
        if (options.length) {
          setForm((current) => (
            (!current.auth_index || current.auth_index === candidate.auth_index) && !current.model
              ? { ...current, model: options[0].value }
              : current
          ));
        }
      })
      .catch((error) => {
        if (!cancelled) setModelsError(`可用模型获取失败：${error.message}`);
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mgmtKey, modelsByCredential, selectedCandidate?.auth_index, selectedCandidate?.id]);

  const busy = saving || Boolean(runningId);
  const leaveEditor = () => {
    if (needsReview) onChanged?.();
    setEditingId('');
    setFormOpen(false);
    setNeedsReview(false);
    setFormError('');
    setNotice('');
    load();
  };
  const shown=schedules.filter(s=>!targetAuthIndex || s.auth_index===targetAuthIndex)
    .sort((a,b)=>a.auth_index.localeCompare(b.auth_index) || a.time.localeCompare(b.time) || a.model.localeCompare(b.model));
  useEffect(()=>{
    const previous=document.activeElement;
    const node=dialog.current;
    node.showModal();
    return ()=>{node.close();previous?.focus()};
  },[]);

  useEffect(()=>{dialog.current.scrollTop=0;},[formOpen,formError]);

  return (
    <div
      className="quotaTriggerModalBackdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <dialog ref={dialog} onCancel={event=>{event.preventDefault();if(!busy)formOpen?leaveEditor():onClose()}}
        className="panel quotaTriggerPanel quotaTriggerModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quota-trigger-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="quotaTriggerHead">
          <button type="button" className="btn iconButton" onClick={formOpen?leaveEditor:onClose} disabled={busy} title={formOpen?'返回计划列表':'关闭计划弹窗'} aria-label={formOpen?'返回计划列表':'关闭计划弹窗'}>
            {formOpen?<ArrowLeft size={17}/>:<X size={17}/>}
          </button>
          <div>
            <div className="quotaTriggerTitle"><h2 id="quota-trigger-title">{formOpen?(editingId?'编辑唤醒计划':'新建唤醒计划'):'Quota 唤醒计划'}</h2></div>
          </div>
        </div>

        {(formError || notice) && <div role={formError?'alert':'status'} className={formError ? 'errorBox triggerMessage' : 'triggerSuccess'}>{formError || notice}
          {needsReview && <button type="button" className="btn" onClick={leaveEditor}>重新载入计划</button>}
        </div>}

        {formOpen ? (
          <form className="quotaTriggerForm" onSubmit={saveForm}>
            <div className="triggerFormGrid">
              <label className="triggerField">
                <span>指定账户</span>
                <select
                  value={form.auth_index}
                  onChange={(event) => {
                    const candidate = candidateFor(event.target.value);
                    setPoints(old=>old.map(point=>({...point,model:''})));
                    const nextProvider = normalizeKey(candidate?.provider || candidate?.type || 'codex');
                    setForm((current) => ({
                      ...current,
                      provider: nextProvider,
                      auth_index: event.target.value,
                      model: '',
                    }));
                  }}
                  disabled={!candidates.length || saving || Boolean(targetAuthIndex)}
                >
                  <option value="">选择 Codex、Antigravity 或 Claude 凭证</option>
                  {candidates.map((file) => <option key={file.auth_index} value={file.auth_index} disabled={file.disabled}>{quotaTriggerAccountLabel(file)}{file.disabled?'（停用）':''}</option>)}
                </select>
              </label>
              <label className="triggerField">
                <span>时区</span>
                <select value={form.timezone} onChange={e=>setForm({...form,timezone:e.target.value})} disabled={saving}>
                  {[...new Set([form.timezone,...timezones])].map(zone=><option key={zone}>{zone}</option>)}
                </select>
              </label>
            </div>
            <div className="nx-times">
              <div className="nx-point muted"><span>每天</span><span>唤醒模型</span></div>
              {[form,...points].map((point,i)=>{
                const change=patch=>i===0?setForm(old=>({...old,...patch})):setPoints(old=>old.map((row,j)=>j===i-1?{...row,...patch}:row));
                return <div className="nx-point" key={i}>
                  <input type="time" required disabled={saving} aria-label={`时间 ${i+1}`} value={point.time} onChange={e=>change({time:e.target.value})}/>
                  <select required aria-label={`模型 ${i+1}`} value={point.model} disabled={saving||modelsLoading||!availableModels.length} onChange={e=>change({model:e.target.value})}>
                    {!point.model && <option value="">{modelsLoading?'加载中…':'选择模型'}</option>}
                    {modelOptions.map(m=><option key={m.value} value={m.value} title={m.value}>{m.label}</option>)}
                  </select>
                  {i>0 && <button type="button" disabled={saving} className="nx-icon" title="移除时间" onClick={()=>setPoints(points.filter((_,j)=>j!==i-1))}><X size={15}/></button>}
                </div>;
              })}
              {selectedCandidate && (modelsError || (!modelsLoading&&!availableModels.length)) && <span className="quotaError">{modelsError||'该凭证暂无可用模型'}</span>}
              <button type="button" className="btn" disabled={!form.model || busy}
                onClick={()=>setPoints([...points,{time:'',model:points.at(-1)?.model||form.model}])}><Plus size={14}/>添加时间</button>
            </div>
            <label className="nx-enable"><input type="checkbox" disabled={saving} checked={form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>启用计划</label>
            <div className="quotaTriggerFormActions">
              <span className="muted">{form.enabled?`每天 ${points.length+1} 次真实模型请求`:'保存后保持停用'}</span>
              <div>
                <button type="button" className="btn" onClick={leaveEditor} disabled={busy}>取消编辑</button>
                <button type="submit" className="btn btnPrimary" disabled={busy || needsReview || modelsLoading || !availableModels.length || !form.model.trim() || points.some(p=>!p.time || !p.model)}>{saving ? '保存中…' : '保存计划'}</button>
              </div>
            </div>
          </form>
        ) : (
        <div className="quotaTriggerList">
          <div className="quotaTriggerListHead"><span className="muted">{loading ? '读取中…' : `${shown.length} 条计划`}</span>
            <button type="button" className="btn btnPrimary quotaTriggerNew" onClick={() => startNew()} disabled={busy || needsReview || loading || !candidates.some(c=>!c.disabled&&(!targetAuthIndex||c.auth_index===targetAuthIndex))}><Plus size={15}/>新建唤醒计划</button>
          </div>
          {targetAuthIndex && <strong className="nx-plan-label">{candidateFor(targetAuthIndex)?quotaTriggerAccountLabel(candidateFor(targetAuthIndex)):'账户不可用'}{candidateFor(targetAuthIndex)?.disabled?' · 已停用':''}</strong>}
          {!loading && !shown.length && <div className="quotaEmpty">暂无计划</div>}
          {shown.map((schedule,index) => {
            const candidate = candidateFor(schedule.auth_index);
            const file = candidate?.provider === schedule.provider ? candidate : null;
            const isRunning = runningId === schedule.id || schedule.running;
            const status = schedule.last_status === 'success'
              ? `上次成功 ${quotaTriggerTimestamp(schedule.last_run_at,schedule.timezone)}`
              : schedule.last_status === 'error'
                ? `上次失败：${schedule.last_error || '未知错误'}`
                : schedule.last_status === 'running'
                  ? '正在执行…'
                  : '尚未执行';
            return (
              <React.Fragment key={schedule.id}>
              {!targetAuthIndex && shown[index-1]?.auth_index!==schedule.auth_index && <div className="nx-plan-group"><h3 className="nx-plan-label">{file?quotaTriggerAccountLabel(file)+(file.disabled?' · 已停用':''):`${schedule.auth_index} · 账户不可用`}</h3>
                {file&&!file.disabled && <button type="button" className="btn iconButton" title="为此账户添加时间" disabled={busy || needsReview} onClick={()=>startNew(file.auth_index)}><Plus size={16}/></button>}
              </div>}
              <div className={`quotaTriggerRow${schedule.enabled === false ? ' quotaTriggerRowDisabled' : ''}`}>
                <div className="quotaTriggerRowMain">
                  <div className="quotaTriggerRowTitle">
                    <strong>{schedule.time} · {schedule.model}</strong>
                  </div>
                  <div className="quotaTriggerRowMeta">{schedule.timezone} · {!file || file.disabled?'账户不可用':!schedule.enabled?'已停用':schedule.next_run_at?`下次 ${quotaTriggerTimestamp(schedule.next_run_at,schedule.timezone)}`:'已启用'}</div>
                  {schedule.last_status && schedule.last_status!=='pending' && <div className={`quotaTriggerRowStatus ${schedule.last_status === 'error' ? 'quotaTriggerStatusError' : 'quotaTriggerStatusSuccess'}`} title={schedule.last_error || status}>{status}</div>}
                </div>
                <div className="quotaTriggerRowActions" inert={needsReview || loading || busy ? true : undefined}>
                  <button type="button" className="toggle" role="switch" aria-label={`${schedule.time} ${schedule.model} 计划启用状态`} aria-checked={schedule.enabled !== false} onClick={() => toggleSchedule(schedule)} disabled={busy || isRunning || (!schedule.enabled && (!file || file.disabled))} title={schedule.enabled === false ? '启用计划' : '停用计划'}><span className="toggleThumb" /></button>
                  <button type="button" className="btn iconButton" onClick={() => runNow(schedule)} disabled={!file || file.disabled || busy || isRunning || !schedule.enabled} title="立即触发" aria-label="立即触发">{isRunning ? <RefreshIcon /> : <PlayIcon />}</button>
                  <button type="button" className="btn iconButton" onClick={() => editSchedule(schedule,true)} disabled={!file || file.disabled || busy} title="复制计划" aria-label="复制计划"><Copy size={15}/></button>
                  <button type="button" className="btn iconButton" onClick={() => editSchedule(schedule)} disabled={!file || file.disabled || saving || isRunning} title="编辑计划" aria-label="编辑计划"><Pencil size={15}/></button>
                  <button type="button" className="btn iconButton dangerButton" onClick={() => removeSchedule(schedule)} disabled={saving || isRunning} title="删除计划" aria-label="删除计划"><Trash2 size={15}/></button>
                </div>
              </div>
              </React.Fragment>
            );
          })}
        </div>)}
      </dialog>
    </div>
  );
}

const OAUTH_PROVIDERS = {
  kiro: {
    label: 'Kiro',
    title: 'Kiro OAuth',
    description: '通过浏览器授权新增一个凭证',
    icon: ICONS.kiro,
    className: 'oauthProviderKiro',
  },
  cline: {
    label: 'Cline',
    title: 'Cline OAuth',
    description: '通过浏览器授权新增一个凭证',
    icon: clineIcon,
    className: 'oauthProviderCline',
  },
  'workbuddy-cn': {
    label: 'WorkBuddy CN',
    title: 'WorkBuddy 国内版',
    description: '腾讯云 CodeBuddy 扫码授权',
    icon: '',
    className: 'oauthProviderWorkbuddy',
  },
  'workbuddy-intl': {
    label: 'WorkBuddy Intl',
    title: 'WorkBuddy 国际版',
    description: 'CodeBuddy.ai 国际版授权',
    icon: '',
    className: 'oauthProviderWorkbuddy',
  },
};

function OAuthBrandIcon({ provider, size = 22 }) {
  const [failed, setFailed] = useState(false);
  const item = OAUTH_PROVIDERS[provider];
  const useCardStyle = provider === 'cline';
  const color = typeColor(provider);
  const cardStyle = useCardStyle
    ? { backgroundColor: color.bg, color: color.text, ...(color.border ? { border: color.border } : {}) }
    : undefined;
  return (
    <span className={`oauthBrandIcon ${item.className} ${useCardStyle ? 'oauthBrandIconCard' : ''}`} style={cardStyle}>
      {failed || !item.icon ? (
        <span className="oauthBrandFallback">{item.label.slice(0, 1)}</span>
      ) : (
        <img src={item.icon} alt="" width={size} height={size} onError={() => setFailed(true)} />
      )}
    </span>
  );
}

function OAuthProviderPage({ mgmtKey, onChanged, onBack }) {
  const [provider, setProvider] = useState('');
  return (
    <section className="oauthPage">
      <div className="panel oauthPageHead">
        <button type="button" className="btn iconButton" onClick={provider ? () => setProvider('') : onBack} title="返回">
          <BackIcon />
        </button>
        <div>
          <h2>OAuth 登录</h2>
          <span className="muted">选择要添加的凭证类型</span>
        </div>
      </div>

      {provider ? (
        <OAuthPanel provider={provider} mgmtKey={mgmtKey} onChanged={onChanged} onBack={() => setProvider('')} />
      ) : (
        <div className="oauthProviderGrid">
          {Object.entries(OAUTH_PROVIDERS).map(([key, item]) => (
            <button type="button" className={`oauthProviderCard ${item.className}`} key={key} onClick={() => setProvider(key)}>
              <span className="oauthProviderIcon"><OAuthBrandIcon provider={key} /></span>
              <span className="oauthProviderCopy">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
              </span>
              <span className="oauthProviderArrow" aria-hidden="true">→</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function OAuthPanel({ provider, mgmtKey, onChanged, onBack }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [signinUrl, setSigninUrl] = useState('');
  const [state, setState] = useState('');
  const [verifyUrl, setVerifyUrl] = useState('');
  const [userCode, setUserCode] = useState('');
  const [callback, setCallback] = useState('');

  const reset = () => {
    setSigninUrl('');
    setState('');
    setVerifyUrl('');
    setUserCode('');
    setCallback('');
  };

  // Poll the plugin login session until the credential lands or fails.
  const poll = useCallback(
    async (st) => {
      try {
        const s = await request(`/console/oauth/status?state=${encodeURIComponent(st)}`, mgmtKey);
        if (s.status === 'success') {
          setStatus('登录成功，已保存新凭证');
          setBusy(false);
          reset();
          onChanged();
        } else if (s.status === 'error') {
          setStatus(`失败：${s.message || '未知错误'}`);
          setBusy(false);
        } else {
          setTimeout(() => poll(st), 2500);
        }
      } catch (e) {
        setStatus(`失败：${e.message}`);
        setBusy(false);
      }
    },
    [mgmtKey, onChanged]
  );

  const providerInfo = OAUTH_PROVIDERS[provider];
  const isCline = provider === 'cline';
  const isWorkBuddy = provider === 'workbuddy-cn' || provider === 'workbuddy-intl';

  // Step 1: ask the plugin for the provider sign-in URL + state.
  const startLogin = useCallback(async () => {
    setBusy(true);
    setStatus('启动中…');
    reset();
    try {
      const started = await request('/console/oauth/start', mgmtKey, {
        method: 'POST',
        body: JSON.stringify(isCline ? { login_mode: 'cline' } : isWorkBuddy ? { login_mode: provider } : {}),
      });
      if (!started.url || !started.state) throw Error('登录启动失败');
      const cleanURL = cleanOAuthURL(started.url);
      setSigninUrl(cleanURL);
      setState(started.state);
      const browserFlow = isCline || /app\.kiro\.dev\/signin/i.test(cleanURL);
      setStatus(
        browserFlow
          ? `打开 ${providerInfo.label} 登录链接，在浏览器完成登录后把跳转到的 localhost 回调 URL 粘贴到下方。`
          : '打开设备验证链接并完成授权，面板会自动等待登录完成。'
      );
      window.open(cleanURL, '_blank', 'noopener');
      // aws-device returns the AWS verification URL directly and never emits
      // a browser callback; poll immediately after the user approves it.
      if (!browserFlow) poll(started.state);
    } catch (e) {
      setStatus(`失败：${e.message}`);
      setBusy(false);
    }
  }, [isCline, isWorkBuddy, provider, mgmtKey, poll, providerInfo.label]);

  // Step 2: submit the pasted localhost callback URL. Org logins return a
  // device verification URL to open; personal logins carry the code directly.
  const submitCallback = useCallback(async () => {
    const redirect = callback.trim();
    if (!redirect) return;
    setStatus('提交回调 URL…');
    try {
      const r = await request(
        isCline ? `/console/oauth/status?state=${encodeURIComponent(state)}` : '/oauth/callback',
        mgmtKey,
        {
          method: 'POST',
          body: JSON.stringify(isCline ? { callback_url: redirect } : { redirect_url: redirect }),
        }
      );
      if (r.status === 'success') {
        setStatus('登录成功，已保存新凭证');
        setBusy(false);
        reset();
        onChanged();
      } else if (r.status === 'error') {
        setStatus(`失败：${r.message || '未知错误'}`);
        setBusy(false);
      } else if (r.status === 'continue' && r.url) {
        setVerifyUrl(r.url);
        setUserCode(r.user_code || '');
        setStatus('组织登录：打开下方验证链接并确认设备代码，然后等待完成。');
        window.open(r.url, '_blank', 'noopener');
        poll(r.state || state);
      } else if (r.status === 'accepted') {
        setStatus('回调已接收，等待完成…');
        poll(r.state || state);
      } else {
        setStatus(`意外响应：${r.status || '未知'}`);
      }
    } catch (e) {
      setStatus(`回调提交失败：${e.message}`);
    }
  }, [callback, isCline, mgmtKey, poll, state]);

  const copy = (text) => navigator.clipboard?.writeText(text);
  const browserFlow = isCline || /app\.kiro\.dev\/signin/i.test(signinUrl);

  return (
    <section className="panel oauthPanel">
      <div className="oauthFlowHead">
        <button type="button" className="btn iconButton" onClick={onBack} title="返回登录方式">
          <BackIcon />
        </button>
        <div>
          <div className="oauthProviderTitle"><OAuthBrandIcon provider={provider} size={18} /><h3>{providerInfo.title}</h3></div>
          <span className="muted">通过浏览器授权新增一个凭证</span>
        </div>
        <button className="btn btnPrimary" onClick={startLogin} disabled={busy && !signinUrl}>
          {busy && !signinUrl ? '进行中…' : signinUrl ? '重新开始' : '开始登录'}
        </button>
      </div>

      {signinUrl && (
        <div className="oauthFlow">
          <div className="oauthStep">
            <span className="oauthStepLabel">{browserFlow ? '1. 登录链接' : '设备验证链接'}</span>
            <code className="oauthUrl">{signinUrl}</code>
            <div className="oauthActions">
              <button className="btn" onClick={() => window.open(signinUrl, '_blank', 'noopener')}>打开</button>
              <button className="btn" onClick={() => copy(signinUrl)}>复制</button>
            </div>
          </div>

          {browserFlow && (
            <div className="oauthStep">
              <span className="oauthStepLabel">2. 粘贴回调 URL</span>
              <textarea
                className="oauthInput"
                rows={2}
                value={callback}
                onChange={(e) => setCallback(e.target.value)}
                placeholder={isCline ? 'http://localhost:3128/auth?...' : 'http://localhost:3128/signin/callback?...'}
              />
              <div className="oauthActions">
                <button className="btn btnPrimary" onClick={submitCallback} disabled={!callback.trim()}>提交回调 URL</button>
              </div>
            </div>
          )}

          {verifyUrl && (
            <div className="oauthStep">
              <span className="oauthStepLabel">3. 组织验证链接{userCode ? `（设备代码 ${userCode}）` : ''}</span>
              <code className="oauthUrl">{verifyUrl}</code>
              <div className="oauthActions">
                <button className="btn" onClick={() => window.open(verifyUrl, '_blank', 'noopener')}>打开</button>
                <button className="btn" onClick={() => copy(verifyUrl)}>复制</button>
              </div>
            </div>
          )}
        </div>
      )}

      {status && <span className="muted oauthStatus">{status}</span>}
    </section>
  );
}

function App({ login: key }) {
  const [files, setFiles] = useState([]);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [results,setResults] = useState({});
  const [progress,setProgress] = useState(null);
  const [query,setQuery] = useState('');
  const [state,setState] = useState('all');
  const [sort,setSort] = useState('default');
  const [compact,setCompact] = useState(false);
  const [plans,setPlans] = useState([]);
  const generation=useRef(0);
  const scheduler=useMemo(()=>{
    const adapters={
      official:f=>officialQuota(key,f),
      standard:f=>request('/quota/fetch',key,{base:MGMT,method:'POST',body:JSON.stringify({auth_index:f.auth_index})}),
      nexus:async f=>{
        const res=await request('/quotaRequest',key,{method:'POST',body:JSON.stringify({auth_index:f.auth_index})});
        const account=res.accounts?.find(a=>a.auth_index===f.auth_index);
        if(!account || account.error || account.status==='error') throw Error('该账户额度查询失败');
        return account;
      },
    };
    return quotaScheduler(f=>resolveQuota(f,adapters),(id,value)=>setResults(old=>({...old,[id]:value})),key.signal);
  },[key]);
  const [oauthPageOpen, setOauthPageOpen] = useState(false);
  const [quotaTriggerOpen, setQuotaTriggerOpen] = useState(false);
  const [quotaTriggerTarget, setQuotaTriggerTarget] = useState('');

  const openQuotaTrigger = useCallback((authIndex = '') => {
    setQuotaTriggerTarget(authIndex);
    setQuotaTriggerOpen(true);
  }, []);

  const load = useCallback(async () => {
    if (!key) return;
    const current=++generation.current;
    setLoading(true);
    setError('');
    try {
      const [af,extra,registry,triggers]=await Promise.all([
        request('/auth-files',key,{base:MGMT}),
        request('/credentials',key).catch(()=>null),
        request('/quota/providers',key,{base:MGMT}).catch(()=>null),
        request('/quota-triggers',key).catch(()=>null),
      ]);
      if(current!==generation.current || key.signal.aborted)return;
      const next=normalizeAuthFiles(af.files || [],extra?.credentials,registry?.providers);
      setFiles(next);
      setFilter(old=>next.some(f=>f.provider===old)?old:'all');
      setPlans(triggers?.schedules ?? []);
    } catch (e) {
      if(current===generation.current)setError(e.message);
    } finally {
      if(current===generation.current)setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    load();
  }, [load]);

  const enabled = useMemo(() => files.filter((f) => !f.disabled).length, [files]);
  const visible=files.filter(f=>(filter==='all'||f.provider===filter) &&
    (state==='all'||(state==='disabled'?f.disabled:state==='error'?hasAuthFileStatusWarning(f):!f.disabled)) &&
    [f.label,f.email,f.name,f.provider].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  if(sort!=='default')visible.sort((a,b)=>sort==='name'?a.label.localeCompare(b.label):sort==='success'?b.success-a.success:b.failed-a.failed);
  const failed=files.filter(f=>results[identity(f)]?.error);
  const refreshing=Boolean(progress?.pending);

  return (
    <div className={window.parent===window?'page':'page embedded'}>
      <div className="nx-kicker">CLI Proxy API · Plugin Resource</div>
      <div className="nx-heading">
        <img src={nexusIcon} alt="" />
        <h1>Nexus Console</h1>
        <AccountActions login={key} />
      </div>


      {key && oauthPageOpen ? (
        <OAuthProviderPage mgmtKey={key} onChanged={load} onBack={() => setOauthPageOpen(false)} />
      ) : (
        <>
      <section className="panel toolbar">
        <div>
          <h2>认证文件</h2>
          <span className="muted">{files.length} 个凭证 · {enabled} 个启用</span>
        </div>
        <div className="toolbarActions">
          <button className="btn" onClick={()=>setOauthPageOpen(true)}><Plus size={15}/>添加账户</button>
          <button className="btn" onClick={() => openQuotaTrigger()} disabled={!key} title="设置每日 Quota 唤醒计划">
            <ClockIcon />
            <span>Quota 计划</span>
          </button>
          <button className="btn btnPrimary" onClick={load} disabled={loading} title="重新拉取凭证列表">
            {loading ? '刷新中…' : '刷新列表'}
          </button>
        </div>
      </section>

      {key && quotaTriggerOpen && (
        <QuotaTriggerPanel
          mgmtKey={key}
          files={files}
          targetAuthIndex={quotaTriggerTarget}
          onClose={() => setQuotaTriggerOpen(false)}
          onChanged={load}
        />
      )}

      <div className="nx-tabs">
        <div role="group" aria-label="提供方">
          {['all',...new Set(files.map(f=>f.provider))].map(p=><button key={p} aria-pressed={filter===p} onClick={()=>setFilter(p)}>{p==='all'?'全部':typeLabel(p)}</button>)}
        </div>
        <button className="refreshAllBtn" disabled={refreshing || !files.length} onClick={()=>scheduler.batch(files,setProgress)}><RefreshCw size={15} className={refreshing?'spinning':''}/>刷新全部额度</button>
      </div>
      <div className="nx-filters">
        <input type="search" aria-label="搜索账户" placeholder="搜索账户、文件或提供方" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="状态筛选" value={state} onChange={e=>setState(e.target.value)}>
          <option value="all">全部状态</option><option value="enabled">已启用</option><option value="disabled">已停用</option><option value="error">异常</option>
        </select>
        <select aria-label="排序" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="default">默认排序</option><option value="name">账户名称</option><option value="success">成功次数</option><option value="failed">失败次数</option>
        </select>
        <button className="btn" disabled={refreshing || !visible.length} onClick={()=>scheduler.batch(visible,setProgress)}>刷新筛选结果 · {visible.length}</button>
        <div className="nx-view"><button className="nx-icon" title="卡片视图" aria-pressed={!compact} onClick={()=>setCompact(false)}><LayoutGrid size={16}/></button>
          <button className="nx-icon" title="紧凑列表" aria-pressed={compact} onClick={()=>setCompact(true)}><List size={16}/></button></div>
      </div>
      {(progress || failed.length>0) && <div className="nx-progress" role="status">
        {progress && <span>{progress.total-progress.pending} / {progress.total} · 成功 {progress.success} · 失败 {progress.failed} · 跳过 {progress.skipped} · 等待 {progress.pending}</span>}
        {failed.length>0 && <button className="btn" disabled={refreshing} onClick={()=>scheduler.batch(failed,setProgress)}>重试失败项 · {failed.length}</button>}
      </div>}
      {error && <div className="errorBox">{error}</div>}

      <section className={`grid ${compact?'nx-list':''}`}>
        {visible.map((f) => (
          <Card key={identity(f)} file={f} mgmtKey={key} onChanged={load} result={results[identity(f)]} refresh={scheduler.refresh} planCount={plans.filter(s=>s.auth_index===f.auth_index).length} onOpenQuotaTrigger={openQuotaTrigger} />
        ))}
        {!loading && !visible.length && (
          <div className="empty">{key ? '没有匹配的认证文件' : '请输入 Management Key，然后点击保存'}</div>
        )}
      </section>
        </>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <Access title="Nexus Console" logo={nexusIcon} check={`${MGMT}/auth-files`}>{login => <App login={login} />}</Access>
);
