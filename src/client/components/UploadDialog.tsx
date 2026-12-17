import { CheckCircle2, CircleAlert, FileUp, FolderUp, LoaderCircle, RotateCcw, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, uploadFile } from '../api';
import { formatFileSize } from '../format';
import { planUploadTasks, uploadErrorMessage, UPLOAD_CONCURRENCY } from '../uploader';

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
}

type Phase = 'idle' | 'uploading' | 'done';

function statusLabel(task: UploadTask): string {
  if (task.status === 'pending') return '等待上传';
  if (task.status === 'uploading') return task.size > 0 ? `上传中 ${Math.min(100, Math.round((task.loaded / task.size) * 100))}%` : '上传中';
  if (task.status === 'done') return formatFileSize(task.size);
  if (task.status === 'cancelled') return '已取消';
  return task.error ?? '上传失败';
}

export function UploadDialog({ open, onClose, onUploaded, onUnauthorized }: UploadDialogProps) {
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const handleCloseRef = useRef<() => void>(() => undefined);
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
      if (event.key === 'Escape') handleCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const startQueue = useCallback(
    (initial: UploadTask[], indices?: number[]) => {
      if (workingRef.current) return;
      if (initial.length === 0) return;
      workingRef.current = true;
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
        setPhase('done');
        if (completed > 0) onUploaded();
      });
    },
    [onUnauthorized, onUploaded],
  );

  const handleFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      if (workingRef.current) {
        setNotice('正在上传中，请等待完成或先取消当前上传');
        return;
      }
      const files = Array.from(fileList);
      const plan = planUploadTasks(
        files.map((file) => ({
          name: file.name,
          size: file.size,
          webkitRelativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath,
          file,
        })),
      );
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
      setTasks(nextTasks);
      tasksRef.current = nextTasks;
      startQueue(nextTasks);
    },
    [startQueue],
  );

  const handleClose = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    workingRef.current = false;
    onClose();
  }, [onClose]);
  handleCloseRef.current = handleClose;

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
    const percent = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0;
    return { total, transferred, done, failed, percent };
  }, [tasks]);

  if (!open) return null;

  return (
    <>
      <div className="upload-backdrop" onClick={handleClose} />
      <div className="upload-dialog" role="dialog" aria-modal="true" aria-label="上传到书架">
        <div className="upload-head">
          <span className="upload-title">
            <Upload size={16} aria-hidden="true" />
            上传到书架
          </span>
          <button className="icon-btn" type="button" aria-label="关闭" onClick={handleClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="upload-hint">
          选择文件夹（保留目录层级）或文件上传到 R2；同名文件将被覆盖，单个文件上限 90MB。
        </p>

        <div className="upload-pick">
          <button
            className="btn-ghost"
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={phase === 'uploading'}
          >
            <FileUp size={15} aria-hidden="true" />
            选择文件
          </button>
          <button
            className="btn-ghost upload-folder-btn"
            type="button"
            onClick={() => folderInputRef.current?.click()}
            disabled={phase === 'uploading'}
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
              handleFiles(event.target.files);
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
              handleFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </div>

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
                  {task.status === 'error' ? (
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
          {phase === 'done' ? (
            <button className="btn-primary" type="button" onClick={handleClose}>
              完成
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
