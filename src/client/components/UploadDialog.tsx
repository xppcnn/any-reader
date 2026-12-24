import { BookOpen, CheckCircle2, CircleAlert, FileUp, FolderUp, LoaderCircle, RotateCcw, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { ApiRequestError, fetchTree, uploadFile } from '../api';
import { formatFileSize } from '../format';
import {
  collectDroppedCandidates,
  planUploadTasks,
  sanitizeTargetPrefix,
  uploadErrorMessage,
  UPLOAD_CONCURRENCY,
  type UploadCandidate,
} from '../uploader';
import { viewerKindFor } from '../viewers/registry';

interface UploadTask {
  key: string;
  file: File;
  size: number;
  status: 'pending' | 'uploading' | 'done' | 'error' | 'cancelled';
  loaded: number;
  error?: string;
}

export interface UploadDialogProps {
  open: boolean;
  onClose: () => void;
  onUploaded: () => void;
  onUnauthorized: () => void;
  existingFolders?: string[];
  onOpenFile?: (path: string) => void;
}

type Phase = 'idle' | 'uploading' | 'done';

const CUSTOM_FOLDER_VALUE = '__custom__';

function statusLabel(task: UploadTask): string {
  if (task.status === 'pending') return '等待上传';
  if (task.status === 'uploading') return task.size > 0 ? `上传中 ${Math.min(100, Math.round((task.loaded / task.size) * 100))}%` : '上传中';
  if (task.status === 'done') return formatFileSize(task.size);
  if (task.status === 'cancelled') return '已取消';
  return task.error ?? '上传失败';
}

function parentPrefixOfKey(key: string): string {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? '' : key.slice(0, slash + 1);
}

export function UploadDialog({
  open,
  onClose,
  onUploaded,
  onUnauthorized,
  existingFolders = [],
  onOpenFile,
}: UploadDialogProps) {
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [targetChoice, setTargetChoice] = useState<string>('');
  const [customFolder, setCustomFolder] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [checkingConflict, setCheckingConflict] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{
    tasks: UploadTask[];
    conflictKeys: Set<string>;
  } | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const handleRequestCloseRef = useRef<() => void>(() => undefined);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const workingRef = useRef(false);
  const tasksRef = useRef<UploadTask[]>([]);
  tasksRef.current = tasks;

  useEffect(() => {
    if (!open) return;
    setTasks([]);
    setPhase('idle');
    setNotice(null);
    setDragOver(false);
    setConfirmClose(false);
    setCheckingConflict(false);
    setPendingConflict(null);
    workingRef.current = false;
    abortRef.current = null;
  }, [open]);

  useEffect(() => {
    if (open) return;
    abortRef.current?.abort();
    abortRef.current = null;
    workingRef.current = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleRequestCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const forceClose = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    workingRef.current = false;
    setConfirmClose(false);
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (workingRef.current) {
      setConfirmClose(true);
      return;
    }
    forceClose();
  }, [forceClose]);
  handleRequestCloseRef.current = requestClose;

  const startQueue = useCallback(
    (initial: UploadTask[], indices?: number[]) => {
      if (workingRef.current) return;
      if (initial.length === 0) return;
      workingRef.current = true;
      setConfirmClose(false);
      const controller = new AbortController();
      abortRef.current = controller;
      setPhase('uploading');
      const queue = indices ?? initial.map((_, index) => index);
      let next = 0;
      let completed = 0;

      const update = (index: number, patch: Partial<UploadTask>) => {
        setTasks((prev) => prev.map((task, i) => (i === index ? { ...task, ...patch } : task)));
      };

      const runOne = async (index: number) => {
        const task = initial[index];
        if (!task) return;
        if (controller.signal.aborted) {
          update(index, { status: 'cancelled' });
          return;
        }
        update(index, { status: 'uploading', loaded: 0, error: undefined });
        let lastError: unknown = null;
        for (let attempt = 0; attempt <= 2; attempt += 1) {
          try {
            await uploadFile(task.key, task.file, {
              signal: controller.signal,
              onProgress: (loaded) => update(index, { loaded }),
            });
            update(index, { status: 'done', loaded: task.size });
            completed += 1;
            return;
          } catch (error) {
            lastError = error;
            if (controller.signal.aborted) {
              update(index, { status: 'cancelled' });
              return;
            }
            if (error instanceof ApiRequestError && error.status === 401) {
              onUnauthorized();
              controller.abort();
              update(index, { status: 'error', error: '登录已过期' });
              return;
            }
            if (error instanceof ApiRequestError && error.status === 413) break;
            if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)));
          }
        }
        update(index, { status: 'error', error: uploadErrorMessage(lastError) });
      };

      const worker = async () => {
        while (next < queue.length) {
          const index = queue[next];
          next += 1;
          if (index === undefined) continue;
          await runOne(index);
        }
      };

      void Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker)).then(() => {
        workingRef.current = false;
        abortRef.current = null;
        setConfirmClose(false);
        setPhase('done');
        if (completed > 0) onUploaded();
      });
    },
    [onUnauthorized, onUploaded],
  );

  const resolveTargetPrefix = useCallback((): string | null => {
    const raw = targetChoice === CUSTOM_FOLDER_VALUE ? customFolder : targetChoice;
    return sanitizeTargetPrefix(raw);
  }, [customFolder, targetChoice]);

  const processCandidates = useCallback(
    async (candidates: Array<UploadCandidate<File>>) => {
      if (candidates.length === 0) return;
      if (workingRef.current || checkingConflict) {
        setNotice('正在上传中，请等待完成或先取消当前上传');
        return;
      }
      const prefix = resolveTargetPrefix();
      if (prefix === null) {
        setNotice('目标目录名称包含非法或隐藏字符（不能以 . 开头或包含 ..）');
        return;
      }

      const plan = planUploadTasks(candidates, prefix);
      const notices: string[] = [];
      if (plan.hiddenSkipped > 0) notices.push(`已跳过 ${plan.hiddenSkipped} 个隐藏文件`);
      if (plan.duplicateSkipped > 0) notices.push(`已忽略 ${plan.duplicateSkipped} 个重名文件`);
      if (plan.oversized.length > 0) {
        const names = plan.oversized
          .slice(0, 3)
          .map((item) => item.key)
          .join('、');
        notices.push(
          `${plan.oversized.length} 个文件超过 90MB 已跳过（${names}${plan.oversized.length > 3 ? ' 等' : ''}），请改用 rclone 或上传脚本`,
        );
      }
      if (plan.tasks.length === 0) {
        setNotice(notices.length > 0 ? `${notices.join('；')}。` : '没有可上传的文件');
        setTasks([]);
        setPhase('idle');
        return;
      }

      setNotice(notices.length > 0 ? notices.join('；') : null);
      const nextTasks: UploadTask[] = plan.tasks.map((task) => ({
        key: task.key,
        file: task.file,
        size: task.size,
        status: 'pending',
        loaded: 0,
      }));

      // Pre-upload collision check across up to 6 unique parent prefixes.
      const prefixes = Array.from(new Set(nextTasks.map((t) => parentPrefixOfKey(t.key)))).slice(0, 6);
      setCheckingConflict(true);
      const existingPaths = new Set<string>();
      try {
        const trees = await Promise.all(prefixes.map((p) => fetchTree(p).catch(() => null)));
        for (const tree of trees) {
          if (!tree) continue;
          for (const file of tree.files) existingPaths.add(file.path);
        }
      } finally {
        setCheckingConflict(false);
      }

      const conflictKeys = new Set(nextTasks.filter((t) => existingPaths.has(t.key)).map((t) => t.key));
      if (conflictKeys.size > 0) {
        setPendingConflict({ tasks: nextTasks, conflictKeys });
        return;
      }

      setTasks(nextTasks);
      tasksRef.current = nextTasks;
      startQueue(nextTasks);
    },
    [checkingConflict, resolveTargetPrefix, startQueue],
  );

  const handleFileList = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const candidates: Array<UploadCandidate<File>> = Array.from(fileList).map((file) => ({
        name: file.name,
        size: file.size,
        webkitRelativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath,
        file,
      }));
      void processCandidates(candidates);
    },
    [processCandidates],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setDragOver(false);
      if (phase === 'uploading' || checkingConflict) return;
      void collectDroppedCandidates(event.dataTransfer).then((candidates) => {
        void processCandidates(candidates);
      });
    },
    [checkingConflict, phase, processCandidates],
  );

  const resolveConflict = useCallback(
    (mode: 'overwrite' | 'skip' | 'cancel') => {
      if (!pendingConflict) return;
      const { tasks: queued, conflictKeys } = pendingConflict;
      setPendingConflict(null);
      if (mode === 'cancel') return;
      const filtered = mode === 'skip' ? queued.filter((t) => !conflictKeys.has(t.key)) : queued;
      if (filtered.length === 0) {
        setNotice('已跳过所有同名文件，无需上传');
        return;
      }
      if (mode === 'skip' && filtered.length < queued.length) {
        setNotice(`已跳过 ${queued.length - filtered.length} 个同名文件`);
      }
      setTasks(filtered);
      tasksRef.current = filtered;
      startQueue(filtered);
    },
    [pendingConflict, startQueue],
  );

  const retryTask = useCallback(
    (index: number) => {
      if (workingRef.current) return;
      const current = tasksRef.current;
      const next = current.map((task, i) => (i === index ? { ...task, status: 'pending' as const, loaded: 0, error: undefined } : task));
      setTasks(next);
      tasksRef.current = next;
      startQueue(next, [index]);
    },
    [startQueue],
  );

  const retryAllFailed = useCallback(() => {
    if (workingRef.current) return;
    const current = tasksRef.current;
    const indices: number[] = [];
    const next = current.map((task, i) => {
      if (task.status === 'error' || task.status === 'cancelled') {
        indices.push(i);
        return { ...task, status: 'pending' as const, loaded: 0, error: undefined };
      }
      return task;
    });
    if (indices.length === 0) return;
    setTasks(next);
    tasksRef.current = next;
    startQueue(next, indices);
  }, [startQueue]);

  const cancelUpload = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const attachFolderInput = useCallback((el: HTMLInputElement | null) => {
    folderInputRef.current = el;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  const summary = useMemo(() => {
    const total = tasks.reduce((sum, task) => sum + task.size, 0);
    const transferred = tasks.reduce((sum, task) => {
      if (task.status === 'done') return sum + task.size;
      if (task.status === 'uploading') return sum + Math.min(task.loaded, task.size);
      return sum;
    }, 0);
    const done = tasks.filter((task) => task.status === 'done').length;
    const failed = tasks.filter((task) => task.status === 'error').length;
    const retryable = tasks.filter((task) => task.status === 'error' || task.status === 'cancelled').length;
    const percent = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0;
    const firstReadable = tasks.find((task) => task.status === 'done' && viewerKindFor(task.key) !== 'unsupported');
    return { total, transferred, done, failed, retryable, percent, firstReadable };
  }, [tasks]);

  if (!open) return null;

  return (
    <>
      <div className="upload-backdrop" onClick={requestClose} />
      <div className="upload-dialog" role="dialog" aria-modal="true" aria-label="上传到书架">
        <div className="upload-head">
          <span className="upload-title">
            <Upload size={16} aria-hidden="true" />
            上传到书架
          </span>
          <button className="icon-btn" type="button" aria-label="关闭" onClick={requestClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="upload-hint">
          拖拽或选择文件/文件夹上传到书库（保留目录层级），单个文件上限 90MB。
        </p>

        <div className="upload-target">
          <label className="upload-target-label" htmlFor="upload-target-select">
            上传位置
          </label>
          <select
            id="upload-target-select"
            className="upload-target-select"
            value={targetChoice}
            disabled={phase === 'uploading' || checkingConflict}
            onChange={(e) => setTargetChoice(e.target.value)}
          >
            <option value="">根目录（书架）</option>
            {existingFolders.map((folder) => (
              <option key={folder} value={folder}>
                {folder}/
              </option>
            ))}
            <option value={CUSTOM_FOLDER_VALUE}>新建目录…</option>
          </select>
          {targetChoice === CUSTOM_FOLDER_VALUE ? (
            <input
              type="text"
              className="upload-target-input"
              placeholder="输入目录名，如：前端笔记"
              value={customFolder}
              disabled={phase === 'uploading' || checkingConflict}
              onChange={(e) => setCustomFolder(e.target.value)}
            />
          ) : null}
        </div>

        <div
          className={`upload-dropzone${dragOver ? ' is-dragover' : ''}`}
          onDragEnter={(e) => {
            e.preventDefault();
            if (phase !== 'uploading') setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (phase !== 'uploading' && !dragOver) setDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={handleDrop}
        >
          <div className="upload-pick">
            <button
              className="btn-ghost"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={phase === 'uploading' || checkingConflict}
            >
              <FileUp size={15} aria-hidden="true" />
              选择文件
            </button>
            <button
              className="btn-ghost upload-folder-btn"
              type="button"
              onClick={() => folderInputRef.current?.click()}
              disabled={phase === 'uploading' || checkingConflict}
            >
              <FolderUp size={15} aria-hidden="true" />
              选择文件夹
            </button>
            <input
              ref={fileInputRef}
              className="upload-input"
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                handleFileList(event.target.files);
                event.target.value = '';
              }}
            />
            <input
              ref={attachFolderInput}
              className="upload-input"
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                handleFileList(event.target.files);
                event.target.value = '';
              }}
            />
          </div>
          <span className="upload-drop-tip">
            {checkingConflict ? '正在检查同名文件…' : dragOver ? '松开鼠标开始上传' : '也可以直接将文件或文件夹拖到这里'}
          </span>
        </div>

        {pendingConflict ? (
          <div className="upload-conflict" role="alert">
            <p className="upload-conflict-text">
              发现 {pendingConflict.conflictKeys.size} 个同名文件（
              {Array.from(pendingConflict.conflictKeys).slice(0, 2).join('、')}
              {pendingConflict.conflictKeys.size > 2 ? ' 等' : ''}），如何处理？
            </p>
            <div className="upload-conflict-actions">
              <button type="button" className="btn-primary" onClick={() => resolveConflict('overwrite')}>
                覆盖同名
              </button>
              <button type="button" className="btn-ghost" onClick={() => resolveConflict('skip')}>
                跳过同名
              </button>
              <button type="button" className="btn-ghost" onClick={() => resolveConflict('cancel')}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {confirmClose ? (
          <div className="upload-conflict" role="alert">
            <p className="upload-conflict-text">仍有文件正在上传，确认中断并关闭吗？</p>
            <div className="upload-conflict-actions">
              <button type="button" className="btn-ghost" onClick={() => setConfirmClose(false)}>
                继续上传
              </button>
              <button type="button" className="btn-primary" onClick={forceClose}>
                中断并关闭
              </button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <p className="upload-notice" role="status">
            {notice}
          </p>
        ) : null}

        {tasks.length > 0 ? (
          <>
            <div className="upload-summary" aria-live="polite">
              <span>
                {summary.done} / {tasks.length} 个文件 · {summary.percent}%
                {summary.failed > 0 ? ` · ${summary.failed} 个失败` : ''}
              </span>
              <span>
                {formatFileSize(summary.transferred)} / {formatFileSize(summary.total)}
              </span>
            </div>
            <div
              className="upload-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={summary.percent}
            >
              <span style={{ width: `${summary.percent}%` }} />
            </div>
            <ul className="upload-task-list">
              {tasks.map((task, index) => (
                <li key={task.key} className={`upload-task is-${task.status}`}>
                  <span className="upload-task-icon" aria-hidden="true">
                    {task.status === 'done' ? (
                      <CheckCircle2 size={15} />
                    ) : task.status === 'error' ? (
                      <CircleAlert size={15} />
                    ) : task.status === 'uploading' ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <FileUp size={15} />
                    )}
                  </span>
                  <span className="upload-task-name" title={task.key}>
                    {task.key}
                  </span>
                  <span className="upload-task-status">{statusLabel(task)}</span>
                  {task.status === 'error' || task.status === 'cancelled' ? (
                    <button
                      className="icon-btn upload-retry"
                      type="button"
                      aria-label={`重试 ${task.key}`}
                      title="重试"
                      onClick={() => retryTask(index)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <div className="upload-actions">
          {phase === 'uploading' ? (
            <button className="btn-ghost" type="button" onClick={cancelUpload}>
              取消上传
            </button>
          ) : null}
          {phase === 'done' && summary.retryable > 0 ? (
            <button className="btn-ghost" type="button" onClick={retryAllFailed}>
              <RotateCcw size={14} aria-hidden="true" />
              重试全部失败/取消项
            </button>
          ) : null}
          {phase === 'done' && summary.firstReadable && onOpenFile ? (
            <button
              className="btn-primary"
              type="button"
              onClick={() => {
                const path = summary.firstReadable!.key;
                forceClose();
                onOpenFile(path);
              }}
            >
              <BookOpen size={14} aria-hidden="true" />
              打开阅读
            </button>
          ) : null}
          {phase === 'done' ? (
            <button
              className={summary.firstReadable && onOpenFile ? 'btn-ghost' : 'btn-primary'}
              type="button"
              onClick={forceClose}
            >
              完成
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
