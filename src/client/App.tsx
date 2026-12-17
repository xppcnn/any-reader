import { BookOpen, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isValidKey } from '../shared/path';
import { ApiRequestError, fetchAllProgress, fetchFileText, fetchMe, fetchTree, login as apiLogin, logout as apiLogout } from './api';
import { resolveFirstDoc } from './bookshelf';
import { Bookshelf } from './components/Bookshelf';
import { LoginView } from './components/LoginView';
import { SettingsPanel } from './components/SettingsPanel';
import { SidebarTree } from './components/SidebarTree';
import { TopBar, type FontSize } from './components/TopBar';
import { TocPanel } from './components/TocPanel';
import { estimateReadingMinutes } from './format';
import { buildReaderUrl, parseReaderLocation } from './url';
import { MdViewer } from './viewers/MdViewer';
import { PdfNavPanel } from './components/PdfNavPanel';
import { PlainTextViewer } from './viewers/PlainTextViewer';
import { UnsupportedViewer } from './viewers/UnsupportedViewer';
import { renderMarkdown, type RenderedMarkdown } from './viewers/md-renderer';
import { selectResumeDoc } from './progress';
import { useReadingProgress } from './useReadingProgress';
import { viewerKindFor } from './viewers/registry';
import type { PdfController } from './viewers/PdfViewer';

const PdfViewer = lazy(() => import('./viewers/PdfViewer'));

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

export default function App() {
  const initial = useMemo(() => parseReaderLocation(window.location.search, window.location.hash), []);
  const [auth, setAuth] = useState<AuthState>('loading');
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [fontSize, setFontSize] = useState<FontSize>(readInitialFontSize);
  const [username, setUsername] = useState('owner');
  const [docPath, setDocPath] = useState<string | null>(initial.file);
  const [docHash, setDocHash] = useState<string | null>(initial.hash);
  const [docState, setDocState] = useState<DocState>({ status: 'idle' });
  const [reloadToken, setReloadToken] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tocOpen, setTocOpen] = useState<boolean>(() => window.innerWidth >= 1280);
  const [drawer, setDrawer] = useState<'tree' | 'toc' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pdfInfo, setPdfInfo] = useState<{ total: number; current: number }>({ total: 0, current: 1 });
  const [pdfReady, setPdfReady] = useState(false);
  const pdfControllerRef = useRef<PdfController | null>(null);

  useEffect(() => {
    setPdfReady(false);
    setPdfInfo({ total: 0, current: 1 });
    pdfControllerRef.current = null;
  }, [docPath]);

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
        if (cancelled) return;
        if (me.authenticated) {
          setUsername(me.username ?? 'owner');
          setAuth('authenticated');
        } else {
          setAuth('unauthenticated');
        }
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
      setSettingsOpen(false);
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
    setSettingsOpen(false);
  }, []);

  useEffect(() => {
    if (auth !== 'authenticated') return;
    if (!docPath) {
      setDocState({ status: 'idle' });
      return;
    }
    const kind = viewerKindFor(docPath);
    if (kind === 'unsupported' || kind === 'pdf') {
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
    setDrawer(null);
    setSettingsOpen(false);
    window.history.pushState({}, '', buildReaderUrl(path, hash));
  }, []);

  const openShelf = useCallback(() => {
    setDocPath(null);
    setDocHash(null);
    setDocState({ status: 'idle' });
    setDrawer(null);
    setSettingsOpen(false);
    window.history.pushState({}, '', '/');
  }, []);

  const openBookDefault = useCallback(
    (bookName: string) => {
      const prefix = `${bookName}/`;
      fetchAllProgress()
        .then(async ({ entries }) => {
          const resumePath = selectResumeDoc(entries, prefix);
          if (resumePath) {
            openDoc(resumePath);
            return;
          }
          const path = await resolveFirstDoc(prefix, fetchTree);
          if (path) openDoc(path);
        })
        .catch((error: unknown) => {
          if (error instanceof ApiRequestError && error.status === 401) handleUnauthorized();
        });
    },
    [handleUnauthorized, openDoc],
  );

  const handleLogin = async (loginUsername: string, password: string) => {
    await apiLogin(loginUsername, password);
    const me = await fetchMe();
    if (!me.authenticated) {
      throw new Error('登录会话未能保存：请确认通过 HTTPS 或 localhost / 局域网地址访问');
    }
    setUsername(me.username ?? loginUsername);
    const loc = parseReaderLocation(window.location.search, window.location.hash);
    setDocPath(loc.file);
    setDocHash(loc.hash);
    setSettingsOpen(false);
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

  const handlePdfReady = useCallback(() => setPdfReady(true), []);
  const handlePdfController = useCallback((controller: PdfController | null) => {
    pdfControllerRef.current = controller;
  }, []);

  const docKind = docPath ? viewerKindFor(docPath) : null;
  const { restoredNotice, dismissNotice, resetToTop } = useReadingProgress({
    docPath: auth === 'authenticated' ? docPath : null,
    kind: docKind,
    ready:
      auth === 'authenticated' &&
      docState.status === 'ready' &&
      (docKind !== 'pdf' || pdfReady),
    hasHash: Boolean(docHash),
    onUnauthorized: handleUnauthorized,
  });

  if (auth === 'loading') {
    return <div className="boot-screen">正在验证登录状态…</div>;
  }

  if (auth === 'unauthenticated') {
    return (
      <LoginView theme={theme} onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))} onLogin={handleLogin} />
    );
  }

  const settingsPanel = (
    <SettingsPanel
      open={settingsOpen}
      theme={theme}
      fontSize={fontSize}
      username={username}
      onChangeTheme={setTheme}
      onChangeFontSize={setFontSize}
      onLogout={() => void handleLogout()}
      onClose={() => setSettingsOpen(false)}
    />
  );

  if (!docPath) {
    return (
      <>
        <div className="app-shell shelf-shell">
          <div className="main">
            <TopBar
              mode="shelf"
              docPath={null}
              fontSize={fontSize}
              tocOpen={tocOpen}
              onToggleSidebar={() => setSidebarOpen((value) => !value)}
              onChangeFontSize={setFontSize}
              onToggleToc={() => setTocOpen((value) => !value)}
              onOpenDrawer={(mode) => setDrawer(mode)}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenShelf={openShelf}
              onOpenBook={openBookDefault}
            />
            <div className="shelf-scroll">
              <Bookshelf onOpenFile={openDoc} onUnauthorized={handleUnauthorized} />
            </div>
          </div>
        </div>
        {settingsPanel}
      </>
    );
  }

  const kind = docKind;
  const toc = markdownInfo?.rendered.toc ?? [];

  let contentNode: ReactNode;
  if (docState.status === 'loading' || docState.status === 'idle') {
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
  } else if (kind === 'markdown' && markdownInfo) {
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
  } else if (kind === 'pdf') {
    contentNode = (
      <Suspense fallback={<div className="doc-state">正在加载 PDF 阅读器…</div>}>
        <PdfViewer
          docPath={docPath}
          onReady={handlePdfReady}
          onInfo={setPdfInfo}
          onController={handlePdfController}
        />
      </Suspense>
    );
  } else if (kind === 'text' && typeof docState.content === 'string') {
    contentNode = <PlainTextViewer docPath={docPath} content={docState.content} />;
  } else if (kind === 'unsupported') {
    contentNode = <UnsupportedViewer docPath={docPath} />;
  } else {
    contentNode = <div className="doc-state">正在加载文档…</div>;
  }

  const showDesktopToc = Boolean(docState.status === 'ready' && tocOpen && (kind === 'markdown' || kind === 'pdf'));

  return (
    <>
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
            mode="reader"
            docPath={docPath}
            fontSize={fontSize}
            tocOpen={tocOpen}
            onToggleSidebar={() => setSidebarOpen((value) => !value)}
            onChangeFontSize={setFontSize}
            onToggleToc={() => setTocOpen((value) => !value)}
            onOpenDrawer={(mode) => setDrawer(mode)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenShelf={openShelf}
            onOpenBook={openBookDefault}
          />
          {restoredNotice ? (
            <div className="restore-toast" role="status">
              <span>已恢复到上次阅读位置</span>
              <button type="button" className="restore-toast-action" onClick={resetToTop}>
                回到顶部
              </button>
              <button type="button" className="icon-btn restore-toast-close" aria-label="关闭提示" onClick={dismissNotice}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          <div className="article-scroll">{contentNode}</div>
        </div>

        {showDesktopToc ? (
          kind === 'pdf' ? (
            <PdfNavPanel
              total={pdfInfo.total}
              current={pdfInfo.current}
              onSelect={(page) => pdfControllerRef.current?.gotoPage(page)}
              onClose={() => setTocOpen(false)}
            />
          ) : (
            <TocPanel toc={toc} onClose={() => setTocOpen(false)} />
          )
        ) : null}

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
                    <span className="brand-name">目录</span>
                    <span className="brand-spacer" />
                  </>
                ) : (
                  <>
                    <span className="toc-label">{kind === 'pdf' ? '页导航' : '本页大纲'}</span>
                    <span className="brand-spacer" />
                  </>
                )}
                <button className="icon-btn" type="button" aria-label="关闭" onClick={() => setDrawer(null)}>
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              {drawer === 'tree' ? (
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
              ) : (
                <div className="drawer-toc">
                  {kind === 'pdf' ? (
                    <PdfNavPanel
                      total={pdfInfo.total}
                      current={pdfInfo.current}
                      showHeader={false}
                      onSelect={(page) => {
                        pdfControllerRef.current?.gotoPage(page);
                        setDrawer(null);
                      }}
                    />
                  ) : (
                    <TocPanel toc={toc} showHeader={false} onSelect={() => setDrawer(null)} />
                  )}
                </div>
              )}
            </aside>
          </>
        ) : null}
      </div>
      {settingsPanel}
    </>
  );
}
