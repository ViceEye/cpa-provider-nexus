import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { forget, instance, managementRejected, restore, saveLogin } from './auth.js';
import './nexus.css';

export function AccountActions({ login }) {
  if (!login?.logout) return null;
  return (
    <button
      type="button"
      className="nx-icon"
      title="退出登录"
      aria-label="退出登录并忘记凭据"
      onClick={login.logout}
    >
      <LogOut size={16} />
    </button>
  );
}

export function Access({ title, check, logo, children }) {
  const scope = instance();
  const [login, setLogin] = useState(null);
  const [secret, setSecret] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const active = useRef(null);
  const channel = useRef(null);
  const reset = () => {
    active.current?.abort();
    active.current = new AbortController();
    setLogin(null);
    setSecret('');
    setBusy(false);
    setNotice('');
    return active.current.signal;
  };
  async function logout(id, reason = '') {
    const signal = reset();
    setBusy(true);
    try {
      const cleared = await forget(scope, id);
      if (cleared) channel.current?.postMessage('logout');
      if (!signal.aborted) setNotice(reason);
    } catch {
      if (!signal.aborted) setNotice('本页已退出，浏览器拒绝清除存储，请清除此站点数据');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function connect(input) {
    const signal = reset();
    setBusy(true);
    try {
      const session = input ? { secret: input } : await restore(scope);
      if (signal.aborted) return;
      if (session.warning) setNotice(session.warning);
      if (!session.secret) return;
      const res = await fetch(check, {
        headers: { Authorization: `Bearer ${session.secret}` },
        cache: 'no-store',
        redirect: 'error',
        signal,
      });
      const body = await res.json().catch(() => null);
      if (signal.aborted) return;
      if (managementRejected(res.status, body) && !input)
        return logout(session.id, '管理密钥已失效');
      if (!res.ok || !body || !(body.plugin || Array.isArray(body.files))) {
        throw Error(res.status === 401 ? '管理密钥验证失败' : `连接失败（${res.status}），请重试`);
      }
      if (input) {
        Object.assign(session, await saveLogin(scope, input, remember, signal));
        if (signal.aborted) return;
        if (session.warning) setNotice(session.warning);
        channel.current?.postMessage(remember && !session.warning ? 'restore' : 'logout');
      }
      setLogin({
        secret: session.secret,
        signal,
        logout: () => logout(),
        expire: () => logout(session.id, '管理密钥已失效'),
      });
    } catch (e) {
      if (!signal.aborted) setNotice(e.message || '无法恢复登录，请重新连接');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    try {
      channel.current = new BroadcastChannel('nexus-access-v1:' + scope);
      channel.current.onmessage = ({ data }) => {
        if (data === 'logout') reset();
        if (data === 'restore') connect();
      };
    } catch {
      /* Refresh still checks the persisted record. */
    }
    const revalidate = (event) => {
      if (event.persisted) connect();
    };
    window.addEventListener('pageshow', revalidate);
    connect();
    return () => {
      window.removeEventListener('pageshow', revalidate);
      active.current?.abort();
      channel.current?.close();
    };
  }, [scope]);
  return (
    <>
      {notice && (
        <div className="nx-notice" role="alert">
          {notice}
        </div>
      )}
      {login ? (
        children(login)
      ) : (
        <main className="nx-access">
          <header className="nx-heading">
            {logo ? <img src={logo} alt="" /> : <KeyRound size={28} />}
            <h1>{title}</h1>
          </header>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (secret.trim()) connect(secret.trim());
            }}
          >
            <label htmlFor="nexus-key">CPA 管理密钥</label>
            <input
              id="nexus-key"
              type="password"
              autoComplete="current-password"
              required
              disabled={busy}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />{' '}
              在此设备上记住我
            </label>
            <button className="nx-primary" disabled={busy}>
              {busy ? '连接中…' : '连接'}
            </button>
          </form>
          <div>
            <button disabled={busy} onClick={() => connect()}>
              重试连接
            </button>
            <button disabled={busy} onClick={() => logout()}>
              忘记凭据
            </button>
          </div>
        </main>
      )}
    </>
  );
}
