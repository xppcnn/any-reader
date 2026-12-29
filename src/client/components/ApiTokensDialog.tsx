import { Check, Copy, KeyRound, ShieldAlert, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { normalizeTokenName, type ApiTokenInfo, type TokenScope } from '../../shared/auth';
import { ApiRequestError, createPatToken, fetchApiTokens, revokeApiTokenById } from '../api';

export interface ApiTokensDialogProps {
  open: boolean;
  onClose: () => void;
  onUnauthorized?: () => void;
}

const SCOPE_OPTIONS: Array<{ value: TokenScope; label: string; hint: string }> = [
  { value: 'clip', label: '仅剪藏', hint: '仅允许读取与提交剪藏（适合 iOS 快捷指令、Raycast），无法访问私有文档或删除数据。' },
  { value: 'read', label: '只读', hint: '可读取目录、文档、摘录、翻译与剪藏，禁止任何写入与删除操作。' },
  { value: 'full', label: '完全权限', hint: '拥有全部业务读写删权限（适合原生客户端），但不可管理其他 API 令牌。' },
];

const TTL_OPTIONS: Array<{ value: string; label: string; days: number | null }> = [
  { value: '30', label: '30 天', days: 30 },
  { value: '90', label: '90 天（推荐）', days: 90 },
  { value: '365', label: '365 天', days: 365 },
  { value: 'never', label: '永不过期', days: null },
];

const SCOPE_LABEL: Record<TokenScope, string> = {
  clip: '仅剪藏',
  read: '只读',
  full: '完全权限',
};

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to textarea copy on insecure LAN HTTP origins.
    }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function formatDateTime(ms: number | null): string {
  if (!ms) return '未使用';
  try {
    return new Date(ms).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function ApiTokensDialog({ open, onClose, onUnauthorized }: ApiTokensDialogProps) {
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<TokenScope>('clip');
  const [ttlKey, setTtlKey] = useState('90');
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [createdScope, setCreatedScope] = useState<TokenScope>('clip');
  const [copied, setCopied] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchApiTokens();
      setTokens(res.tokens);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(err instanceof Error && err.message ? err.message : '加载令牌列表失败');
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!open) {
      setCreatedToken(null);
      setCopied(false);
      setConfirmRevokeId(null);
      setError(null);
      return;
    }
    void loadTokens();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loadTokens, onClose]);

  if (!open) return null;

  const selectedScopeMeta = SCOPE_OPTIONS.find((item) => item.value === scope) ?? SCOPE_OPTIONS[0]!;
  const selectedTtl = TTL_OPTIONS.find((item) => item.value === ttlKey) ?? TTL_OPTIONS[1]!;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const cleanName = normalizeTokenName(name);
    if (!cleanName) {
      setError('请输入令牌名称（1–60 字）');
      return;
    }
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const res = await createPatToken({
        name: cleanName,
        scope,
        expiresInDays: selectedTtl.days,
      });
      setCreatedToken(res.token);
      setCreatedScope(res.tokenInfo.scope);
      setTokens((prev) => [res.tokenInfo, ...prev]);
      setName('');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(err instanceof Error && err.message ? err.message : '生成令牌失败');
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    if (!createdToken) return;
    const ok = await copyText(createdToken);
    if (ok) {
      setCopied(true);
    } else {
      setError('复制失败，请手动选中上方令牌复制');
    }
  };

  const handleRevoke = async (id: string) => {
    setRevokingId(id);
    setError(null);
    try {
      await revokeApiTokenById(id);
      setTokens((prev) => prev.filter((item) => item.id !== id));
      setConfirmRevokeId(null);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(err instanceof Error && err.message ? err.message : '吊销令牌失败');
    } finally {
      setRevokingId(null);
    }
  };

  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://your-reader.example';
  const curlExample =
    createdScope === 'read'
      ? `curl -H "Authorization: Bearer ${createdToken ?? '<YOUR_TOKEN>'}" "${origin}/api/tree"`
      : `curl -X POST "${origin}/api/clips" \\\n  -H "Authorization: Bearer ${createdToken ?? '<YOUR_TOKEN>'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"url":"https://example.com/article"}'`;

  return (
    <>
      <div className="upload-backdrop" onClick={onClose} />
      <div className="upload-dialog tokens-dialog" role="dialog" aria-modal="true" aria-label="API 令牌管理">
        <div className="settings-grabber" aria-hidden="true" />
        <div className="upload-head">
          <span className="upload-title">
            <KeyRound size={16} aria-hidden="true" />
            API 令牌（{tokens.length}）
          </span>
          <button className="icon-btn" type="button" aria-label="关闭" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="tokens-body">
          <p className="upload-hint">
          为 iOS 快捷指令、Raycast、脚本或原生客户端签发独立 Bearer 令牌。服务端仅保存 SHA-256 哈希，随时可单端吊销。
        </p>

        {error ? (
          <p className="upload-notice" role="alert">
            {error}
          </p>
        ) : null}

        {createdToken ? (
          <div className="tokens-secret-card" role="status">
            <div className="tokens-secret-head">
              <ShieldAlert size={15} aria-hidden="true" />
              <span>请立即保存此令牌，关闭弹窗后将无法再次查看完整明文</span>
            </div>
            <code className="tokens-secret-value">{createdToken}</code>
            <div className="tokens-secret-actions">
              <button className="btn-primary tokens-copy-btn" type="button" onClick={() => void handleCopy()}>
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? '已复制' : '复制令牌'}
              </button>
            </div>
            <details className="tokens-example">
              <summary>查看调用示例（curl / iOS 快捷指令）</summary>
              <pre className="tokens-example-code">{curlExample}</pre>
            </details>
          </div>
        ) : null}

        <form className="tokens-form" onSubmit={(e) => void handleCreate(e)}>
          <div className="tokens-form-row">
            <input
              type="text"
              className="tokens-name-input"
              aria-label="令牌名称"
              placeholder="例如：iPhone 快捷指令 / Mac 客户端"
              maxLength={60}
              value={name}
              disabled={creating}
              onChange={(e) => setName(e.target.value)}
            />
            <select
              className="tokens-ttl-select"
              aria-label="令牌有效期"
              value={ttlKey}
              disabled={creating}
              onChange={(e) => setTtlKey(e.target.value)}
            >
              {TTL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="seg settings-seg" role="group" aria-label="令牌权限范围">
            {SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={scope === opt.value}
                disabled={creating}
                onClick={() => setScope(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="tokens-scope-hint">{selectedScopeMeta.hint}</p>

          <button className="btn-primary tokens-submit-btn" type="submit" disabled={creating || !name.trim()}>
            {creating ? '生成中…' : '生成令牌'}
          </button>
        </form>

        <div className="tokens-list-wrap">
          {loading ? (
            <p className="tag-mgr-empty">正在加载令牌…</p>
          ) : tokens.length === 0 ? (
            <p className="tag-mgr-empty">暂无活跃令牌，可在上方生成一个新令牌。</p>
          ) : (
            <ul className="tag-mgr-list tokens-list">
              {tokens.map((item) => {
                const isConfirming = confirmRevokeId === item.id;
                const isBusy = revokingId === item.id;
                const isExpired = item.expiresAt !== null && item.expiresAt <= Date.now();
                return (
                  <li key={item.id} className="tag-mgr-row tokens-row">
                    <div className="tokens-row-main">
                      <div className="tokens-row-title">
                        <span className="tag-mgr-name">{item.name}</span>
                        <span className={`tokens-badge tokens-badge-${item.kind}`}>
                          {item.kind === 'pat' ? 'PAT' : '设备'}
                        </span>
                        <span className={`tokens-badge tokens-badge-scope-${item.scope}`}>
                          {SCOPE_LABEL[item.scope]}
                        </span>
                        {isExpired ? <span className="tokens-badge tokens-badge-expired">已过期</span> : null}
                      </div>
                      <div className="tokens-row-meta">
                        <code>{item.tokenPrefix}…</code>
                        <span>最近使用：{formatDateTime(item.lastUsedAt)}</span>
                        <span>到期：{item.expiresAt ? formatDateTime(item.expiresAt) : '永不过期'}</span>
                      </div>
                    </div>
                    <div className="tokens-row-actions">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            className="tokens-btn tokens-btn-danger"
                            disabled={isBusy}
                            onClick={() => void handleRevoke(item.id)}
                          >
                            {isBusy ? '吊销中…' : '确认吊销'}
                          </button>
                          <button
                            type="button"
                            className="tokens-btn"
                            disabled={isBusy}
                            onClick={() => setConfirmRevokeId(null)}
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="tokens-btn"
                          disabled={isBusy}
                          onClick={() => setConfirmRevokeId(item.id)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          吊销
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          </div>
        </div>
      </div>
    </>
  );
}
