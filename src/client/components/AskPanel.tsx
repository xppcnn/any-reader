import { ArrowUp, Bookmark, Copy, History, Sparkles, Square, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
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

const TEXT_PROMPTS = ['解释这段', '举个例子', '翻译', '提炼要点'];
const IMAGE_PROMPTS = ['讲讲这张图', '按步骤拆解', '结合上下文解释', '提取图中文字'];
const FULL_SUMMARY_LABEL = '总结全文';
const FULL_SUMMARY_QUESTION = '请总结这篇文档的核心内容、关键观点与实用要点。';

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
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<QaHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [savingExcerpt, setSavingExcerpt] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streaming, historyOpen]);

  const isFree = target.targetType === 'free';
  const prompts = isFree ? [] : target.targetType === 'text' ? TEXT_PROMPTS : IMAGE_PROMPTS;

  const sendPrompt = useCallback(
    async (rawQuestion: string, options?: { summarizeDocument?: boolean }) => {
      const question = rawQuestion.trim();
      if (!question || streaming) return;
      const useFullDoc = Boolean(options?.summarizeDocument && target.documentText);
      const effectiveTarget: AskTarget = useFullDoc
        ? {
            ...target,
            targetType: 'document',
            quote: FULL_SUMMARY_LABEL,
            surroundingText: target.documentText ?? '',
          }
        : target;
      setInput('');
      setError(null);
      const prior = messages
        .filter((message) => message.content.trim())
        .slice(-12)
        .map((message) => ({ role: message.role, content: message.content }));
      const displayQuestion = useFullDoc ? FULL_SUMMARY_LABEL : question;
      setMessages((prev) => [...prev, { role: 'user', content: displayQuestion }, { role: 'assistant', content: '' }]);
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
              ? target.documentTruncated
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
    [docPath, messages, onAutoSave, onUnauthorized, streaming, target],
  );

  const stopStreaming = () => {
    abortRef.current?.abort();
  };

  const copyMessage = (content: string) => {
    void navigator.clipboard?.writeText(content).catch(() => undefined);
    onToast('已复制');
  };

  const saveToExcerpt = async () => {
    if (savingExcerpt) return;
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
      await onSaveToExcerpt(turns, target);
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

  const metaLine = [target.sectionTitle, target.blockAnchor].filter(Boolean).join(' · ');

  return (
    <>
      <div className="ask-panel-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="ask-panel" aria-label="AI 伴读">
        <header className="ask-panel-head">
          <span className="ask-mark">
            <Sparkles size={15} aria-hidden="true" />
          </span>
          <span className="ask-title">AI 伴读</span>
          <span className="ask-kind">{targetKindLabel(target)}</span>
          <span style={{ flex: 1 }} />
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

        {historyOpen ? (
          <div className="ask-body ask-history" ref={bodyRef}>
            <div className="ask-history-head">
              <button type="button" className="btn-ghost ask-history-back" onClick={() => setHistoryOpen(false)}>
                ← 返回对话
              </button>
              <span className="ask-history-count">本文历史 · {historyEntries.length} 轮</span>
            </div>
            {historyLoading ? <div className="doc-state">正在读取历史…</div> : null}
            {!historyLoading && historyEntries.length === 0 ? (
              <p className="toc-empty">本文还没有问答记录。</p>
            ) : null}
            {historyEntries.map((entry) => (
              <article className="ask-history-item" key={entry.id}>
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
                  <button type="button" className="icon-btn" aria-label="删除这条问答" title="删除" onClick={() => void removeHistoryEntry(entry.id)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <>
            {isFree ? (
              <div className="ask-context ask-context-free">
                <div className="ask-context-info">
                  <div className="ask-context-label">当前文档 · 不自动附带正文</div>
                  <p className="ask-context-quote">{target.sectionTitle || docPath}</p>
                </div>
              </div>
            ) : (
              <div className="ask-context">
                {target.previewKind !== 'text' ? (
                  <div className="ask-context-media">
                    {target.previewKind === 'image' && target.previewSrc ? (
                      <img src={target.previewSrc} alt="" />
                    ) : (
                      <Sparkles size={18} aria-hidden="true" />
                    )}
                  </div>
                ) : null}
                <div className="ask-context-info">
                  <div className="ask-context-label">提问对象 · {targetKindLabel(target)}</div>
                  <p className="ask-context-quote">{target.quote || target.assetKey || '（无原文）'}</p>
                  {metaLine ? <div className="ask-context-meta">{metaLine}</div> : null}
                </div>
              </div>
            )}

            <div className="ask-body" ref={bodyRef}>
              {isFree ? (
                target.documentText ? (
                  <div className="ask-quick" role="group" aria-label="快捷指令">
                    <button
                      type="button"
                      className="ask-chip ask-chip-accent"
                      disabled={streaming}
                      onClick={() => void sendPrompt(FULL_SUMMARY_LABEL, { summarizeDocument: true })}
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      {FULL_SUMMARY_LABEL}
                      {target.documentTruncated ? '（前 2.4 万字）' : ''}
                    </button>
                  </div>
                ) : null
              ) : (
                <div className="ask-quick" role="group" aria-label="快捷指令">
                  {prompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="ask-chip"
                      disabled={streaming}
                      onClick={() => void sendPrompt(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}

              {messages.length === 0 ? (
                <p className="toc-empty ask-empty">
                  {isFree
                    ? target.documentText
                      ? '直接输入问题随手聊；需要通览整篇可点上方「总结全文」，想问具体段落请直接划词。'
                      : '直接输入问题随手聊；想问具体内容请划词或使用「问本页图」。'
                    : '点击上面的快捷指令或直接输入问题；回答会带入选区/图片与所在上下文章节。'}
                </p>
              ) : null}

              {error ? (
                <div className="ask-error" role="alert">
                  {error}
                </div>
              ) : null}

              {messages.map((message, index) => {
                if (message.role === 'user') {
                  return (
                    <div className="ask-msg ask-msg-user" key={index}>
                      <div className="ask-bubble-user">{message.content}</div>
                    </div>
                  );
                }
                const isStreamingMessage = streaming && index === messages.length - 1;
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
                        {!isFree ? (
                          <button
                            type="button"
                            className="btn-primary ask-action-btn"
                            disabled={savingExcerpt}
                            onClick={() => void saveToExcerpt()}
                          >
                            <Bookmark size={14} aria-hidden="true" />
                            {savingExcerpt ? '保存中…' : '存到摘录'}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {streaming ? (
                <div className="ask-stop-row">
                  <button type="button" className="btn-ghost ask-stop-btn" onClick={stopStreaming}>
                    <Square size={12} aria-hidden="true" />
                    停止生成
                  </button>
                </div>
              ) : null}
            </div>

            <form
              className="ask-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void sendPrompt(input);
              }}
            >
              <div className="ask-composer-row">
                <input
                  ref={inputRef}
                  type="text"
                  aria-label="继续追问"
                  placeholder={isFree ? '随便问点什么…' : target.targetType === 'text' ? '继续追问…' : '继续追问这张图…'}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                />
                <button type="submit" aria-label="发送" disabled={streaming || !input.trim()}>
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="ask-composer-meta">
                <span>
                  {isFree
                    ? '自由提问 · 不附带正文'
                    : `已带入${targetKindLabel(target)}与上下文 · 约 ${Math.max(1, Math.round((target.surroundingText.length + target.quote.length + (target.mermaidSource?.length ?? 0)) / 2))} 字`}
                </span>
                <span>自动保存历史</span>
              </div>
            </form>
          </>
        )}
      </aside>
    </>
  );
}
