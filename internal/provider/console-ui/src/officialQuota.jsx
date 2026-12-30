import React from 'react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import zh from '@/i18n/locales/zh-CN.json';
import { apiClient } from '@/services/api/client';
import { QUOTA_ADAPTERS } from '@/features/quota/providers';
import { QUOTA_CLASS_KEYS } from '@/features/quota/types';

const i18n = i18next.createInstance();
const ready = i18n.init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: zh } },
  interpolation: { escapeValue: false } });
const classes = Object.fromEntries(QUOTA_CLASS_KEYS.map(k => [k, k]));
const aliases = { grok: 'xai', 'github-copilot': 'copilot' };
export const officialProviders = new Set([
  ...Object.keys(QUOTA_ADAPTERS).filter(type => type !== 'plugin'), ...Object.keys(aliases),
]);
let session;

export async function officialQuota(login, file) {
  await ready;
  login.signal.throwIfAborted();
  if (session !== login) {
    session = login;
    apiClient.setConfig({ apiBase: location.origin, managementKey: login.secret }, { newSession: true });
    login.signal.addEventListener('abort', () => {
      if (session !== login) return;
      session = undefined;
      apiClient.setConfig({ apiBase: location.origin, managementKey: '' }, { newSession: true });
    }, { once: true });
  }
  const type = aliases[file.provider] ?? file.provider;
  const adapter = QUOTA_ADAPTERS[type];
  const t = i18n.t.bind(i18n);
  try {
    let data = await adapter.fetchQuota(file, t);
    login.signal.throwIfAborted();
    if (adapter.enrichQuota) data = await adapter.enrichQuota(file, data, t);
    login.signal.throwIfAborted();
    return { type, state: adapter.buildSuccessState(data) };
  } catch (error) {
    const status = Number(error?.status);
    throw Error(status ? `额度查询失败 HTTP ${status}` : '额度查询失败');
  }
}

export function OfficialQuota({ value }) {
  const { Body } = QUOTA_ADAPTERS[value.type];
  return <I18nextProvider i18n={i18n}>
    <div className={`quotaSection${value.type === 'antigravity' ? ' antigravityQuotaSection' : ''}`}>
      <Body quota={value.state} classes={classes}/>
    </div>
  </I18nextProvider>;
}
