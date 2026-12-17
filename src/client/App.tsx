import { BookOpen, LogOut, Moon, Sun, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { isValidKey } from '../shared/path';
import { ApiRequestError, fetchFileText, fetchMe, login as apiLogin, logout as apiLogout } from './api';
import { LoginView } from './components/LoginView';
import { SidebarTree } from './components/SidebarTree';
import { TopBar, type FontSize } from './components/TopBar';
import { TocPanel } from './components/TocPanel';
import { estimateReadingMinutes } from './format';
import { buildReaderUrl, parseReaderLocation } from './url';
import { MdViewer } from './viewers/MdViewer';
import { PlainTextViewer } from './viewers/PlainTextViewer';
import { UnsupportedViewer } from './viewers/UnsupportedViewer';
import { renderMarkdown, type RenderedMarkdown } from './viewers/md-renderer';
import { viewerKindFor } from './viewers/registry';

const THEME_KEY = 'any-reader:theme';
const FONT_KEY = 'any-reader:font-size';

type AuthState = 'loading' | 'authenticated' | 'unauthenticated';
type Theme = 'light' | 'dark';
type DocState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; content: string | null };

function readInitialTheme(): Theme {
  return document.documentElement.getAttribute('data-appearance') === 'dark' ? 'dark' : 'light';
}

function readInitialFontSize(): FontSize {
  try {
    const stored = window.localStorage.getItem(FONT_KEY);
    if (stored === 'sm' || stored === 'md' || stored === 'lg') return stored;
  } catch {
    // ignore unavailable storage
  }
  return 'md';
}

function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-mark">
        <BookOpen size={24} aria-hidden="true" />
      </div>
      <h2>从左侧目录中选择一篇文档</h2>
      <p>支持 Markdown、纯文本与代码文件；相对图片和 .md 互链会自动保持可用。</p>
    </div>
  );
}

export default function App() {
  const initial = useMemo(() => parseReaderLocation(window.location.search, window.location.hash), []);
  const [auth, setAuth] = useState<AuthState>('loading');
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [fontSize, setFontSize] = useState<FontSize>(readInitialFontSize);
  const [docPath, setDocPath] = useState<string | null>(initial.file);
  const [docHash, setDocHash] = useState<string | null>(initial.hash);
  const [docState, setDocState] = useState<DocState>({ status: 'idle' });
  const [reloadToken, setReloadToken] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tocOpen, setTocOpen] = useState<boolean>(() => window.innerWidth >= 1280);
  const [drawer, setDrawer] = useState<'tree' | 'toc' | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-appearance', theme);
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore unavailable storage
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font-size', fontSize);
    try {
      window.localStorage.setItem(FONT_KEY, fontSize);
    } catch {
      // ignore unavailable storage
    }
  }, [fontSize]);

  useEffect(() => {
    let cancelled = false;
    fetchMe()
      .then((me) => {
        if (!cancelled) setAuth(me.authenticated ? 'authenticated' : 'unauthenticated');
      })
      .catch(() => {
        if (!cancelled) setAuth('unauthenticated');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = parseReaderLocation(window.location.search, window.location.hash);
      setDocPath(next.file);
      setDocHash(next.hash);
      setDrawer(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleUnauthorized = useCallback(() => {
    setAuth('unauthenticated');
    setDocPath(null);
    setDocHash(null);
    setDocState({ status: 'idle' });
    setDrawer(null);
  }, []);

  useEffect(() => {
    if (auth !== 'authenticated') return;
    if (!docPath) {
      setDocState({ status: 'idle' });
      return;
    }
    const kind = viewerKindFor(docPath);
    if (kind === 'unsupported') {
      setDocState({ status: 'ready', content: null });
      return;
    }
    let cancelled = false;
    setDocState({ status: 'loading' });
    fetchFileText(docPath)
      .then((text) => {
        if (!cancelled) setDocState({ status: 'ready', content: text });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          handleUnauthorized();
          return;
        }
        setDocState({
          status: 'error',
          message: error instanceof Error && error.message ? error.message : '文档加载失败',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [auth, docPath, reloadToken, handleUnauthorized]);

  const markdownInfo = useMemo((): { rendered: RenderedMarkdown; minutes: number } | null => {
    if (!docPath || docState.status !== 'ready' || typeof docState.content !== 'string') return null;
    if (viewerKindFor(docPath) !== 'markdown') return null;
    return {
      rendered: renderMarkdown(docState.content, { docPath }),
      minutes: estimateReadingMinutes(docState.content),
    };
  }, [docPath, docState]);

  const openDoc = useCallback((path: string, hash?: string) => {
    if (!isValidKey(path)) return;
    setDocPath(path);
    setDocHash(hash ?? null);
    window.history.pushState({}, '', buildReaderUrl(path, hash));
  }, []);

  const handleLogin = async (username: string, password: string) => {
    await apiLogin(username, password);
    const me = await fetchMe();
    if (!me.authenticated) {
      throw new Error('登录会话未能保存：请确认通过 HTTPS 或 localhost / 局域网地址访问');
    }
    const loc = parseReaderLocation(window.location.search, window.location.hash);
    setDocPath(loc.file);
    setDocHash(loc.hash);
    setAuth('authenticated');
  };

  const handleLogout = async () => {
    try {
      await apiLogout();
    } catch {
      // Clearing client state still logs the user out of this tab.
    }
    handleUnauthorized();
    setTocOpen(window.innerWidth >= 1280);
    window.history.replaceState({}, '', '/');
  };

  if (auth === 'loading') {
    return <div className="boot-screen">正在验证登录状态…</div>;
  }

  if (auth === 'unauthenticated') {
    return (
      <LoginView theme={theme} onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))} onLogin={handleLogin} />
    );
  }

  const kind = docPath ? viewerKindFor(docPath) : null;
  const toc = markdownInfo?.rendered.toc ?? [];

  let contentNode: ReactNode;
  if (!docPath) {
    contentNode = <EmptyState />;
  } else if (docState.status === 'loading') {
    contentNode = <div className="doc-state">正在加载文档…</div>;
  } else if (docState.status === 'error') {
    contentNode = (
      <div className="doc-state error-state">
        <p>{docState.message}</p>
        <button type="button" className="btn-ghost" onClick={() => setReloadToken((value) => value + 1)}>
          重试
        </button>
      </div>
    );
  } else if (docState.status === 'ready') {
    if (kind === 'markdown' && markdownInfo) {
      contentNode = (
        <MdViewer
          docPath={docPath}
          rendered={markdownInfo.rendered}
          minutes={markdownInfo.minutes}
          theme={theme}
          initialHash={docHash ?? undefined}
          onOpenDoc={openDoc}
        />
      );
    } else if (kind === 'text' && typeof docState.content === 'string') {
      contentNode = <PlainTextViewer docPath={docPath} content={docState.content} />;
    } else if (kind === 'unsupported') {
      contentNode = <UnsupportedViewer docPath={docPath} />;
    } else {
      contentNode = <div className="doc-state">正在加载文档…</div>;
    }
  } else {
    contentNode = <EmptyState />;
  }

  const showDesktopToc = Boolean(docPath && kind === 'markdown' && docState.status === 'ready' && tocOpen);

  const fontSeg = (
    <div className="seg" role="group" aria-label="正文字号">
      {(['sm', 'md', 'lg'] as FontSize[]).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={fontSize === value}
          onClick={() => setFontSize(value)}
        >
          {value === 'sm' ? '小' : value === 'md' ? '中' : '大'}
        </button>
      ))}
    </div>
  );

  return (
    <div className="app-shell" data-sidebar={sidebarOpen ? 'open' : 'closed'}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark">
            <BookOpen size={14} aria-hidden="true" />
          </span>
          <span className="brand-name">Any Reader</span>
          <span className="brand-spacer" />
        </div>
        <div className="sidebar-tree">
          <SidebarTree
            activePath={docPath}
            onSelectFile={(path) => openDoc(path)}
            onUnauthorized={handleUnauthorized}
          />
        </div>
        <div className="sidebar-note">
          <span className="dot" />
          R2 私有桶 · any-reader-files
        </div>
      </aside>

      <div className="main">
        <TopBar
          docPath={docPath}
          theme={theme}
          fontSize={fontSize}
          tocOpen={tocOpen}
          onToggleSidebar={() => setSidebarOpen((value) => !value)}
          onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          onChangeFontSize={setFontSize}
          onToggleToc={() => setTocOpen((value) => !value)}
          onOpenDrawer={(mode) => setDrawer(mode)}
          onLogout={handleLogout}
        />
        <div className="article-scroll">{contentNode}</div>
      </div>

      {showDesktopToc ? <TocPanel toc={toc} onClose={() => setTocOpen(false)} /> : null}

      {drawer ? (
        <>
          <div className="drawer-backdrop" onClick={() => setDrawer(null)} />
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={drawer === 'tree' ? '文档目录' : '文章大纲'}
          >
            <div className="drawer-head">
              {drawer === 'tree' ? (
                <>
                  <span className="brand-mark">
                    <BookOpen size={14} aria-hidden="true" />
                  </span>
                  <span className="brand-name">Any Reader</span>
                  <span className="brand-spacer" />
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label="切换主题"
                    onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                  >
                    {theme === 'light' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
                  </button>
                </>
              ) : (
                <>
                  <span className="toc-label">本页大纲</span>
                  <span className="brand-spacer" />
                </>
              )}
              <button className="icon-btn" type="button" aria-label="关闭" onClick={() => setDrawer(null)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {drawer === 'tree' ? (
              <>
                <div className="drawer-tree">
                  <SidebarTree
                    activePath={docPath}
                    onSelectFile={(path) => {
                      openDoc(path);
                      setDrawer(null);
                    }}
                    onUnauthorized={handleUnauthorized}
                  />
                </div>
                <div className="drawer-appearance">
                  <span>正文字号</span>
                  {fontSeg}
                </div>
                <div className="drawer-foot">
                  <span className="drawer-user">
                    <span className="avatar">O</span>owner
                  </span>
                  <button className="btn-ghost" type="button" onClick={handleLogout}>
                    <LogOut size={15} aria-hidden="true" />
                    退出
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="drawer-toc">
                  <TocPanel toc={toc} showHeader={false} onSelect={() => setDrawer(null)} />
                </div>
                <div className="drawer-appearance">
                  <span>正文字号</span>
                  {fontSeg}
                </div>
              </>
            )}
          </aside>
        </>
      ) : null}
    </div>
  );
}
