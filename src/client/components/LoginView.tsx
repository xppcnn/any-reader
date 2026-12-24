import { BookOpen, CircleExclamationPoint, Eye, EyeOff, Lock, Moon, Sun, User } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';

export interface LoginViewProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLogin: (username: string, password: string) => Promise<void>;
  notice?: string;
  modal?: boolean;
}

export function LoginView({ theme, onToggleTheme, onLogin, notice, modal = false }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError('请输入用户名和密码');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onLogin(trimmedUser, password);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '登录失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const formContent = (
    <main className="login-wrap">
      <div className="login-head">
        <div className="mark-lg">
          <BookOpen size={24} aria-hidden="true" />
        </div>
        <h1>Any Reader</h1>
        <p className="sub">私人数字书房 · 仅限本人访问</p>
      </div>

      {notice ? (
        <p className="login-notice" role="status">
          {notice}
        </p>
      ) : null}

      <form className="login-card" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="username">用户名</label>
          <div className="input-wrap">
            <User size={16} aria-hidden="true" />
            <input
              id="username"
              name="username"
              type="text"
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="输入用户名"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                setError(null);
              }}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="password">密码</label>
          <div className="input-wrap">
            <Lock size={16} aria-hidden="true" />
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="输入密码"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
            />
            <button
              className="reveal"
              type="button"
              aria-label={showPassword ? '隐藏密码' : '显示密码'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>
        {error ? (
          <p className="login-error" role="alert">
            <CircleExclamationPoint size={14} aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
        <button className="submit" type="submit" disabled={submitting}>
          {submitting ? '登录中…' : '登录'}
        </button>
      </form>

      <p className="footnote">
        <Lock size={12} aria-hidden="true" />
        登录状态以安全 Cookie 保存 7 天，活跃访问自动续期
      </p>
    </main>
  );

  if (modal) {
    return (
      <div className="login-modal-backdrop" role="dialog" aria-modal="true" aria-label="重新登录">
        {formContent}
      </div>
    );
  }

  return (
    <div className="login-page">
      <header className="corner">
        <div className="corner-brand">
          <span className="corner-mark">
            <BookOpen size={14} aria-hidden="true" />
          </span>
          Any Reader
        </div>
        <button className="icon-btn" type="button" aria-label="切换主题" title="切换主题" onClick={onToggleTheme}>
          {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
        </button>
      </header>
      {formContent}
    </div>
  );
}
