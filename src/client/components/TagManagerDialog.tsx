import { Check, Pencil, Tag, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { normalizeClipTag, type ClipTagSummary } from '../../shared/clips';

export interface TagManagerDialogProps {
  open: boolean;
  tags: ClipTagSummary[];
  onRename: (from: string, to: string) => Promise<void>;
  onDelete: (tag: string) => Promise<void>;
  onClose: () => void;
}

export function TagManagerDialog({ open, tags, onRename, onDelete, onClose }: TagManagerDialogProps) {
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busyTag, setBusyTag] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEditingTag(null);
    setDraftName('');
    setConfirmDelete(null);
    setError(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const submitRename = async (from: string) => {
    const clean = normalizeClipTag(draftName);
    if (!clean) {
      setError('标签名不能为空且不超过 24 字');
      return;
    }
    if (clean === from) {
      setEditingTag(null);
      setError(null);
      return;
    }
    setBusyTag(from);
    setError(null);
    try {
      await onRename(from, clean);
      setEditingTag(null);
      setDraftName('');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '重命名失败');
    } finally {
      setBusyTag(null);
    }
  };

  const submitDelete = async (tag: string) => {
    setBusyTag(tag);
    setError(null);
    try {
      await onDelete(tag);
      setConfirmDelete(null);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '删除标签失败');
    } finally {
      setBusyTag(null);
    }
  };

  return (
    <>
      <div className="upload-backdrop" onClick={onClose} />
      <div className="upload-dialog tag-mgr-dialog" role="dialog" aria-modal="true" aria-label="管理剪藏标签">
        <div className="upload-head">
          <span className="upload-title">
            <Tag size={16} aria-hidden="true" />
            管理标签（{tags.length}）
          </span>
          <button className="icon-btn" type="button" aria-label="关闭" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="upload-hint">
          重命名为已有标签名称将自动合并两个标签下的文章；删除标签不会删除文章本身。
        </p>

        {error ? (
          <p className="upload-notice" role="alert">
            {error}
          </p>
        ) : null}

        {tags.length === 0 ? (
          <p className="tag-mgr-empty">还没有任何标签，在剪藏卡片上点「+ 标签」或使用 AI 自动打标即可创建。</p>
        ) : (
          <ul className="tag-mgr-list">
            {tags.map((item) => {
              const isEditing = editingTag === item.name;
              const isConfirming = confirmDelete === item.name;
              const isBusy = busyTag === item.name;
              return (
                <li key={item.name} className="tag-mgr-row">
                  {isEditing ? (
                    <div className="tag-mgr-edit">
                      <input
                        type="text"
                        className="tag-mgr-input"
                        value={draftName}
                        aria-label={`重命名 ${item.name}`}
                        disabled={isBusy}
                        onChange={(e) => setDraftName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void submitRename(item.name);
                          else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            e.nativeEvent.stopImmediatePropagation();
                            setEditingTag(null);
                          }
                        }}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="btn-primary clip-btn"
                        disabled={isBusy}
                        onClick={() => void submitRename(item.name)}
                      >
                        <Check size={13} aria-hidden="true" />
                        保存
                      </button>
                      <button
                        type="button"
                        className="btn-ghost clip-btn"
                        disabled={isBusy}
                        onClick={() => setEditingTag(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="tag-mgr-name">
                        <Tag size={13} aria-hidden="true" />
                        <span>{item.name}</span>
                        <span className="tag-mgr-count">{item.count} 篇</span>
                      </span>
                      <div className="tag-mgr-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`重命名 ${item.name}`}
                          title="重命名 / 合并"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDelete(null);
                            setEditingTag(item.name);
                            setDraftName(item.name);
                          }}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </button>
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              className="btn-ghost clip-btn clip-btn-danger-solid"
                              disabled={isBusy}
                              onClick={() => void submitDelete(item.name)}
                            >
                              确认删除
                            </button>
                            <button
                              type="button"
                              className="btn-ghost clip-btn"
                              disabled={isBusy}
                              onClick={() => setConfirmDelete(null)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`删除标签 ${item.name}`}
                            title="删除标签"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingTag(null);
                              setConfirmDelete(item.name);
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
