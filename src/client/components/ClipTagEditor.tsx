import { Plus, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_CLIP_TAGS, normalizeClipTag, type ClipTagSummary } from '../../shared/clips';

export interface ClipTagEditorProps {
  tags: string[];
  allTags: ClipTagSummary[];
  busy?: boolean;
  onChangeTags: (nextTags: string[]) => void;
  onClickTag?: (tag: string) => void;
  addLabel?: string;
  compact?: boolean;
}

export function ClipTagEditor({
  tags,
  allTags,
  busy = false,
  onChangeTags,
  onClickTag,
  addLabel = '标签',
  compact = false,
}: ClipTagEditorProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node | null)) {
        setOpen(false);
        setInput('');
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const appliedLower = useMemo(() => new Set(tags.map((t) => t.toLowerCase())), [tags]);

  const suggestions = useMemo(() => {
    const q = input.trim().toLowerCase();
    return allTags
      .filter((item) => !appliedLower.has(item.name.toLowerCase()))
      .filter((item) => (!q ? true : item.name.toLowerCase().includes(q)))
      .slice(0, 10);
  }, [allTags, appliedLower, input]);

  const normalizedInput = normalizeClipTag(input);
  const canAddCustom =
    Boolean(normalizedInput) &&
    tags.length < MAX_CLIP_TAGS &&
    !appliedLower.has(normalizedInput!.toLowerCase()) &&
    !suggestions.some((s) => s.name.toLowerCase() === normalizedInput!.toLowerCase());

  const addTag = (raw: string) => {
    const clean = normalizeClipTag(raw);
    if (!clean || tags.length >= MAX_CLIP_TAGS || appliedLower.has(clean.toLowerCase())) return;
    const canonical = allTags.find((item) => item.name.toLowerCase() === clean.toLowerCase())?.name ?? clean;
    onChangeTags([...tags, canonical]);
    setInput('');
    if (tags.length + 1 >= MAX_CLIP_TAGS) setOpen(false);
  };

  const removeTag = (target: string) => {
    onChangeTags(tags.filter((t) => t !== target));
  };

  return (
    <div ref={wrapRef} className={`clip-tags-row${compact ? ' is-compact' : ''}`}>
      {tags.map((tag) => (
        <span key={tag} className="clip-tag-pill">
          {onClickTag ? (
            <button
              type="button"
              className="clip-tag-pill-label"
              onClick={() => onClickTag(tag)}
              title={`按标签「${tag}」筛选`}
            >
              <Tag size={10} aria-hidden="true" />
              {tag}
            </button>
          ) : (
            <span className="clip-tag-pill-label">
              <Tag size={10} aria-hidden="true" />
              {tag}
            </span>
          )}
          <button
            type="button"
            className="clip-tag-pill-remove"
            disabled={busy}
            aria-label={`移除标签 ${tag}`}
            onClick={() => removeTag(tag)}
          >
            <X size={10} aria-hidden="true" />
          </button>
        </span>
      ))}

      {tags.length < MAX_CLIP_TAGS ? (
        <div className="clip-tag-add-wrap">
          <button
            type="button"
            className={`clip-tag-add-btn${open ? ' is-open' : ''}`}
            disabled={busy}
            aria-expanded={open}
            aria-label={`添加${addLabel}`}
            onClick={() => setOpen((v) => !v)}
          >
            <Plus size={11} aria-hidden="true" />
            {addLabel}
          </button>

          {open ? (
            <div className="clip-tag-popover" role="dialog" aria-label="编辑标签">
              <input
                ref={inputRef}
                type="text"
                className="clip-tag-popover-input"
                value={input}
                placeholder="输入新标签回车，或点选下方…"
                aria-label="输入标签名"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (normalizedInput) addTag(normalizedInput);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    setOpen(false);
                    setInput('');
                  }
                }}
              />
              <div className="clip-tag-popover-list">
                {canAddCustom && normalizedInput ? (
                  <button
                    type="button"
                    className="clip-tag-option is-create"
                    onClick={() => addTag(normalizedInput)}
                  >
                    <Plus size={12} aria-hidden="true" />
                    新建标签「{normalizedInput}」
                  </button>
                ) : null}
                {suggestions.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    className="clip-tag-option"
                    onClick={() => addTag(item.name)}
                  >
                    <span>{item.name}</span>
                    <span className="clip-tag-option-count">{item.count}</span>
                  </button>
                ))}
                {!canAddCustom && suggestions.length === 0 ? (
                  <span className="clip-tag-empty-tip">输入标签名按回车添加（最多 {MAX_CLIP_TAGS} 个）</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
