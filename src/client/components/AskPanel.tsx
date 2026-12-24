import { ArrowUp, Bookmark, Check, Copy, History, Maximize2, MessageSquarePlus, Minimize2, RotateCw, Sparkles, Square, Trash2, X } from 'lucide-react';
import 'katex/dist/katex.min.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { AnnotationQAEntry, QaHistoryEntry } from '../../shared/types';
import { ApiRequestError, askAi, deleteQaEntry, fetchQaHistory } from '../api';
import { renderAnswerHtml } from '../ai/answer-markdown';
import type { AskTarget } from '../ai/context';

export interface AskPanelProps {
  target: AskTarget;
  docPath: string;
  onClose: () => void;
  onToast: (message: string) => void;
  onAutoSave: (turn: { target: AskTarget; question: string; answer: string }) => Promise<void> | void;
  onSaveToExcerpt: (turns: AnnotationQAEntry[], target: AskTarget) => Promise<void> | void;
  onUnauthorized?: () => void;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface PendingTurn {
  question: string;
  summarizeDocument?: boolean;
}

const MAX_HISTORY_CHARS = 6000;
const NEAR_BOTTOM_PX = 48;
const TEXT_PROMPTS = ['解释这段', '举个例子', '翻译', '提炼要点'];
const IMAGE_PROMPTS = ['讲讲这张图', '按步骤拆解', '结合上下文解释', '提取图中文字'];
const FULL_SUMMARY_LABEL = '总结全文';
const FULL_SUMMARY_QUESTION = '请总结这篇文档的核心内容、关键观点与实用要点。';
const DISMISS_DISTANCE_PX = 90;
const DISMISS_FLICK_MIN_PX = 40;
const DISMISS_FLICK_VELOCITY = 0.55;

/** Requires a deliberate pull distance or fast downward flick so accidental brushes bounce back. */
export function shouldDismissSheet(offsetY: number, velocityPxPerMs: number): boolean {
  if (offsetY <= 0) return false;
  if (offsetY >= DISMISS_DISTANCE_PX) return true;
  return offsetY >= DISMISS_FLICK_MIN_PX && velocityPxPerMs >= DISMISS_FLICK_VELOCITY;
}

function targetKindLabel(target: AskTarget): string {
  if (target.targetType === 'free') return '自由提问';
  if (target.targetType === 'document') return '全文总结';
  if (target.targetType === 'image') return '图片';
  if (target.targetType === 'mermaid') return '图表';
  if (target.targetType === 'pdf_page') return 'PDF 页图';
  return '文字选区';
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function AskPanel({ target, docPath, onClose, onToast, onAutoSave, onSaveToExcerpt, onUnauthorized }: AskPanelProps) {
  const [activeTarget, setActiveTarget] = useState<AskTarget>(target);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedTurn, setFailedTurn] = useState<PendingTurn | null>(null);
  const [lastTurn, setLastTurn] = useState<PendingTurn | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyEntries, setHistoryEntries] = useState<QaHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [savingExcerpt, setSavingExcerpt] = useState(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [draggingSheet, setDraggingSheet] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sheetDragRef = useRef<{ pointerId: number; startY: number; lastY: number; lastTime: number; velocity: number } | null>(null);
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setActiveTarget(target);
  }, [target]);

  useEffect(() => {
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (!coarse) inputRef.current?.focus();
    return () => {
      abortRef.current?.abort();
      if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
  }, [input, historyOpen]);

  useEffect(() => {
    if (historyOpen || !stickToBottomRef.current) return;
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streaming, error, historyOpen]);

  const handleBodyScroll = () => {
    const element = bodyRef.current;
    if (!element) return;
    stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= NEAR_BOTTOM_PX;
  };

  const isFree = activeTarget.targetType === 'free';
  const isDocument = activeTarget.targetType === 'document';
  const showContextCard = !isFree && !isDocument;
  const canSaveExcerpt = showContextCard || isDocument;
  const prompts = isFree || isDocument ? [] : activeTarget.targetType === 'text' ? TEXT_PROMPTS : IMAGE_PROMPTS;
  const filteredHistory = useMemo(() => {
    const needle = historyQuery.trim().toLowerCase();
    if (!needle) return historyEntries;
    return historyEntries.filter((entry) =>
      `${entry.question}\n${entry.answer}\n${entry.quote}`.toLowerCase().includes(needle),
    );
  }, [historyEntries, historyQuery]);
  const currentTurnsSignature = useMemo(
    () => messages.map((m) => `${m.role}:${m.content.length}`).join('|'),
    [messages],
  );
  const isExcerptSaved = Boolean(savedSignature && savedSignature === currentTurnsSignature);

  const sendPrompt = useCallback(
    async (
      rawQuestion: string,
      options?: { summarizeDocument?: boolean; reuseLastUser?: boolean; replaceLastAssistant?: boolean },
    ) => {
      const question = rawQuestion.trim();
      if (!question || streaming) return;
      const useFullDoc = Boolean(options?.summarizeDocument && activeTarget.documentText);
      const effectiveTarget: AskTarget = useFullDoc
        ? {
            ...activeTarget,
            targetType: 'document',
            quote: FULL_SUMMARY_LABEL,
            surroundingText: activeTarget.documentText ?? '',
          }
        : activeTarget;
      if (useFullDoc) setActiveTarget(effectiveTarget);

      setInput('');
      setError(null);
      setFailedTurn(null);
      stickToBottomRef.current = true;

      let baseMessages = messages;
      if (options?.replaceLastAssistant && baseMessages.length >= 2 && baseMessages[baseMessages.length - 1]?.role === 'assistant') {
        baseMessages = baseMessages.slice(0, -1);
      }
      const reusingUser = Boolean(
        (options?.reuseLastUser || options?.replaceLastAssistant) &&
          baseMessages.length >= 1 &&
          baseMessages[baseMessages.length - 1]?.role === 'user',
      );
      const priorSource = reusingUser ? baseMessages.slice(0, -1) : baseMessages;
      const prior = priorSource
        .filter((message) => message.content.trim())
        .slice(-12)
        .map((message) => ({
          role: message.role,
          content: message.content.length > MAX_HISTORY_CHARS ? message.content.slice(0, MAX_HISTORY_CHARS) : message.content,
        }));

      const displayQuestion = useFullDoc ? FULL_SUMMARY_LABEL : question;
      setLastTurn({ question, summarizeDocument: useFullDoc });
      setMessages(
        reusingUser
          ? [...baseMessages, { role: 'assistant', content: '' }]
          : [...baseMessages, { role: 'user', content: displayQuestion }, { role: 'assistant', content: '' }],
      );
      setStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let answer = '';
      let failed = false;
      try {
        await askAi(
          {
            docPath,
            targetType: effectiveTarget.targetType,
            quote: effectiveTarget.quote,
            surroundingText: effectiveTarget.surroundingText,
            sectionTitle: effectiveTarget.sectionTitle,
            blockAnchor: effectiveTarget.blockAnchor,
            startOffset: effectiveTarget.startOffset,
            endOffset: effectiveTarget.endOffset,
            assetKey: effectiveTarget.assetKey,
            imageKey: effectiveTarget.imageKey,
            imageDataUrl: effectiveTarget.imageDataUrl,
            mermaidSource: effectiveTarget.mermaidSource,
            question: useFullDoc
              ? activeTarget.documentTruncated
                ? `${FULL_SUMMARY_QUESTION}（注：文档过长，仅提供了前段正文）`
                : FULL_SUMMARY_QUESTION
              : question,
            history: prior,
          },
          {
            onDelta: (text) => {
              answer += text;
              setMessages((prev) => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last && last.role === 'assistant') next[next.length - 1] = { ...last, content: last.content + text };
                return next;
              });
            },
            onError: (message) => {
              failed = true;
              setError(message);
            },
          },
          controller.signal,
        );
      } catch (err: unknown) {
        if (!controller.signal.aborted) {
          if (err instanceof ApiRequestError && err.status === 401) {
            onUnauthorized?.();
            return;
          }
          failed = true;
          setError(errorMessage(err, 'AI 请求失败，请稍后重试'));
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
      }
      if (controller.signal.aborted) {
        if (!answer.trim()) {
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant' && !last.content) next.pop();
            return next;
          });
        }
        return;
      }
      if (failed && !answer.trim()) {
        setFailedTurn({ question, summarizeDocument: useFullDoc });
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant' && !last.content) next.pop();
          return next;
        });
        return;
      }
      if (answer.trim()) {
        try {
          await onAutoSave({ target: effectiveTarget, question: displayQuestion, answer });
        } catch (err: unknown) {
          if (err instanceof ApiRequestError && err.status === 401) onUnauthorized?.();
          setError('回答已生成，但自动保存失败：' + errorMessage(err, '网络错误'));
        }
      }
    },
    [activeTarget, docPath, messages, onAutoSave, onUnauthorized, streaming],
  );

  const stopStreaming = () => {
    abortRef.current?.abort();
  };

  const copyMessage = (content: string) => {
    void navigator.clipboard?.writeText(content).catch(() => undefined);
    onToast('已复制');
  };

  const saveToExcerpt = async () => {
    if (savingExcerpt || isExcerptSaved) return;
    const turns: AnnotationQAEntry[] = [];
    for (let index = 0; index < messages.length - 1; index += 1) {
      const current = messages[index];
      const next = messages[index + 1];
      if (current?.role === 'user' && current.content.trim() && next?.role === 'assistant' && next.content.trim()) {
        turns.push({ question: current.content, answer: next.content, createdAt: Date.now() });
      }
    }
    if (turns.length === 0) return;
    setSavingExcerpt(true);
    try {
      await onSaveToExcerpt(turns, activeTarget);
      setSavedSignature(currentTurnsSignature);
      onToast('已存到摘录');
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(errorMessage(err, '存到摘录失败'));
    } finally {
      setSavingExcerpt(false);
    }
  };

  const handlePanelClick = (event: ReactMouseEvent<HTMLElement>) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    const copyBtn = targetEl?.closest<HTMLButtonElement>('[data-copy-ai-code]');
    if (!copyBtn) return;
    const code = copyBtn.closest('.ask-codeblock')?.querySelector('pre code')?.textContent ?? '';
    if (!code) return;
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    copyBtn.textContent = '已复制';
    window.setTimeout(() => {
      copyBtn.textContent = '复制';
    }, 1500);
    onToast('代码已复制');
  };

  const resumeFromHistory = (entry: QaHistoryEntry) => {
    setMessages([
      { role: 'user', content: entry.question },
      { role: 'assistant', content: entry.answer },
    ]);
    setLastTurn({ question: entry.question });
    setFailedTurn(null);
    setError(null);
    setSavedSignature(null);
    setHistoryOpen(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const entries = await fetchQaHistory(docPath, 100);
      setHistoryEntries(entries);
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(errorMessage(err, '历史加载失败'));
    } finally {
      setHistoryLoading(false);
    }
  };

  const removeHistoryEntry = async (id: string) => {
    try {
      await deleteQaEntry(id);
      setHistoryEntries((prev) => prev.filter((entry) => entry.id !== id));
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setError(errorMessage(err, '删除失败'));
    }
  };

  const submitInput = () => {
    void sendPrompt(input);
  };

  const handleSheetPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dismissing || event.button !== 0) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    if ((event.target as Element | null)?.closest('button')) return;
    const now = performance.now();
    sheetDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: now,
      velocity: 0,
    };
    setDraggingSheet(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleSheetPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastTime = now;
    const dy = event.clientY - drag.startY;
    setDragOffset(dy >= 0 ? dy : Math.max(-14, dy * 0.18));
  };

  const finishSheetDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sheetDragRef.current = null;
    setDraggingSheet(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore if already released
    }
    const dy = event.clientY - drag.startY;
    if (shouldDismissSheet(dy, drag.velocity)) {
      setDismissing(true);
      dismissTimerRef.current = window.setTimeout(() => {
        dismissTimerRef.current = null;
        onClose();
      }, 180);
    } else {
      setDragOffset(0);
    }
  };

  const sheetStyle: CSSProperties | undefined =
    dismissing
      ? { transform: 'translate3d(0, 100%, 0)' }
      : dragOffset !== 0
        ? { transform: `translate3d(0, ${Math.round(dragOffset)}px, 0)` }
        : undefined;

  return (
    <aside
      className={`ask-panel${sheetExpanded ? ' is-expanded' : ''}${draggingSheet ? ' is-dragging' : ''}${dismissing ? ' is-dismissing' : ''}`}
      style={sheetStyle}
      aria-label="AI 伴读"
      onClick={handlePanelClick}
    >
      <div
        className="ask-panel-drag-zone"
        onPointerDown={handleSheetPointerDown}
        onPointerMove={handleSheetPointerMove}
        onPointerUp={finishSheetDrag}
        onPointerCancel={finishSheetDrag}
      >
        <div className="ask-panel-grabber" aria-hidden="true" />
        <header className="ask-panel-head">
          <span className="ask-mark">
            <Sparkles size={15} aria-hidden="true" />
          </span>
          <span className="ask-title">AI 伴读</span>
          {!isFree ? <span className="ask-kind">{targetKindLabel(activeTarget)}</span> : null}
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="icon-btn ask-expand-btn"
            aria-label={sheetExpanded ? '收起高度' : '展开全屏'}
            title={sheetExpanded ? '收起高度' : '展开全屏'}
            onClick={() => setSheetExpanded((v) => !v)}
          >
            {sheetExpanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="本文问答历史"
            aria-pressed={historyOpen}
            title="本文问答历史"
            onClick={() => (historyOpen ? setHistoryOpen(false) : void openHistory())}
          >
            <History size={16} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" aria-label="关闭伴读" title="关闭伴读" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>
      </div>

        {historyOpen ? (
          <div className="ask-body ask-history">
            <div className="ask-history-head">
              <button type="button" className="btn-ghost ask-history-back" onClick={() => setHistoryOpen(false)}>
                ← 返回对话
              </button>
              <span className="ask-history-count">
                本文历史 · {filteredHistory.length}
                {historyQuery.trim() ? ` / ${historyEntries.length}` : ''} 轮
              </span>
            </div>
            {historyEntries.length > 0 ? (
              <input
                type="search"
                className="ask-history-search"
                aria-label="搜索问答历史"
                placeholder="搜索问题、回答或原文…"
                value={historyQuery}
                onChange={(event) => setHistoryQuery(event.target.value)}
              />
            ) : null}
            {historyLoading ? <div className="doc-state">正在读取历史…</div> : null}
            {!historyLoading && historyEntries.length === 0 ? (
              <p className="toc-empty">本文还没有问答记录。</p>
            ) : null}
            {!historyLoading && historyEntries.length > 0 && filteredHistory.length === 0 ? (
              <p className="toc-empty">没有匹配的问答记录。</p>
            ) : null}
            {filteredHistory.map((entry) => (
              <article className="ask-history-item" key={entry.id}>
                {entry.quote ? <p className="ask-history-quote">{entry.quote}</p> : null}
                <div className="ask-history-q">
                  <span>问</span>
                  {entry.question}
                </div>
                <div
                  className="ask-answer ask-history-a"
                  dangerouslySetInnerHTML={{ __html: renderAnswerHtml(entry.answer) }}
                />
                <div className="ask-history-meta">
                  <span>{new Date(entry.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  <span style={{ flex: 1 }} />
                  <button
                    type="button"
                    className="btn-ghost ask-history-act"
                    onClick={() => copyMessage(entry.answer)}
                  >
                    <Copy size={12} aria-hidden="true" />
                    复制
                  </button>
                  <button
                    type="button"
                    className="btn-ghost ask-history-act"
                    onClick={() => resumeFromHistory(entry)}
                  >
                    <MessageSquarePlus size={12} aria-hidden="true" />
                    继续追问
                  </button>
                  <button type="button" className="icon-btn" aria-label="删除这条问答" title="删除" onClick={() => void removeHistoryEntry(entry.id)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <>
            {showContextCard ? (
              <div className="ask-context">
                {activeTarget.previewKind !== 'text' ? (
                  <div className="ask-context-media">
                    {activeTarget.previewKind === 'image' && activeTarget.previewSrc ? (
                      <img src={activeTarget.previewSrc} alt="" />
                    ) : (
                      <Sparkles size={18} aria-hidden="true" />
                    )}
                  </div>
                ) : null}
                <div className="ask-context-info">
                  <p className="ask-context-quote">{activeTarget.quote || activeTarget.assetKey || '（无原文）'}</p>
                </div>
              </div>
            ) : activeTarget.documentTruncated ? (
              <div className="ask-doc-notice">长文档提示：全文总结覆盖前 2.4 万字正文</div>
            ) : null}

            <div className="ask-body" ref={bodyRef} onScroll={handleBodyScroll}>
              {messages.map((message, index) => {
                if (message.role === 'user') {
                  return (
                    <div className="ask-msg ask-msg-user" key={index}>
                      <div className="ask-bubble-user">{message.content}</div>
                    </div>
                  );
                }
                const isLastMessage = index === messages.length - 1;
                const isStreamingMessage = streaming && isLastMessage;
                if (!message.content && !isStreamingMessage) return null;
                return (
                  <div className="ask-msg ask-msg-assistant" key={index}>
                    <div className="ask-role">
                      <Sparkles size={13} aria-hidden="true" />
                      伴读回答
                      {isStreamingMessage ? (
                        <span className="ask-streaming">
                          <span className="ask-dot" aria-hidden="true" />
                          生成中
                        </span>
                      ) : null}
                    </div>
                    <div
                      className="ask-answer"
                      dangerouslySetInnerHTML={{
                        __html: renderAnswerHtml(message.content) + (isStreamingMessage ? '<span class="ask-caret"></span>' : ''),
                      }}
                    />
                    {!isStreamingMessage && message.content ? (
                      <div className="ask-answer-actions">
                        <button type="button" className="btn-ghost ask-action-btn" onClick={() => copyMessage(message.content)}>
                          <Copy size={14} aria-hidden="true" />
                          复制
                        </button>
                        {isLastMessage && lastTurn ? (
                          <button
                            type="button"
                            className="btn-ghost ask-action-btn"
                            disabled={streaming}
                            onClick={() =>
                              void sendPrompt(lastTurn.question, {
                                summarizeDocument: lastTurn.summarizeDocument,
                                replaceLastAssistant: true,
                              })
                            }
                          >
                            <RotateCw size={13} aria-hidden="true" />
                            重新生成
                          </button>
                        ) : null}
                        {canSaveExcerpt ? (
                          <button
                            type="button"
                            className={isExcerptSaved ? 'btn-ghost ask-action-btn' : 'btn-primary ask-action-btn'}
                            disabled={savingExcerpt || isExcerptSaved}
                            onClick={() => void saveToExcerpt()}
                          >
                            {isExcerptSaved ? <Check size={14} aria-hidden="true" /> : <Bookmark size={14} aria-hidden="true" />}
                            {savingExcerpt ? '保存中…' : isExcerptSaved ? '已存摘录' : '存到摘录'}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {error ? (
                <div className="ask-error" role="alert">
                  <span className="ask-error-text">{error}</span>
                  {failedTurn ? (
                    <button
                      type="button"
                      className="btn-ghost ask-retry-btn"
                      disabled={streaming}
                      onClick={() =>
                        void sendPrompt(failedTurn.question, {
                          summarizeDocument: failedTurn.summarizeDocument,
                          reuseLastUser: true,
                        })
                      }
                    >
                      <RotateCw size={13} aria-hidden="true" />
                      重试
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="ask-composer">
              <div className="ask-composer-card">
                <textarea
                  ref={inputRef}
                  rows={1}
                  aria-label="提问输入框"
                  placeholder={isFree ? '问点什么…' : '继续追问…'}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-form-type="other"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
                    if (coarse) return;
                    event.preventDefault();
                    submitInput();
                  }}
                />
                <div className="ask-composer-bar">
                  <div className="ask-composer-tools" role="group" aria-label="快捷指令">
                    {isFree ? (
                      target.documentText ? (
                        <button
                          type="button"
                          className="ask-tool-chip is-primary"
                          disabled={streaming}
                          onClick={() => void sendPrompt(FULL_SUMMARY_LABEL, { summarizeDocument: true })}
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          {FULL_SUMMARY_LABEL}
                        </button>
                      ) : null
                    ) : (
                      prompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          className="ask-tool-chip"
                          disabled={streaming}
                          onClick={() => void sendPrompt(prompt)}
                        >
                          {prompt}
                        </button>
                      ))
                    )}
                  </div>
                  {streaming ? (
                    <button
                      type="button"
                      className="ask-send-btn is-stop"
                      aria-label="停止生成"
                      title="停止生成"
                      onClick={stopStreaming}
                    >
                      <Square size={12} fill="currentColor" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ask-send-btn"
                      aria-label="发送"
                      disabled={!input.trim()}
                      onClick={submitInput}
                    >
                      <ArrowUp size={17} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </aside>
  );
}
