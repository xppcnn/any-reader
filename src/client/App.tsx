import { Bookmark, BookOpen, Languages, ListTree, RotateCw, Settings, Sparkles, WifiOff, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isActiveTranslationJobStatus, type TranslationMode } from '../shared/translation';
import type { Annotation, AnnotationColor, AnnotationQAEntry } from '../shared/types';
import type { SelectionPayload } from './annotations/selection';
import { isValidKey } from '../shared/path';
import {
  ApiRequestError,
  createAnnotation as createAnnotationApi,
  createQaEntry,
  deleteAnnotation as deleteAnnotationApi,
  deleteFile as deleteFileApi,
  fetchAllProgress,
  fetchAnnotations,
  fetchFileText,
  fetchMe,
  fetchTree,
  login as apiLogin,
  logout as apiLogout,
  updateAnnotation as updateAnnotationApi,
} from './api';
import { resolveFirstDoc } from './bookshelf';
import { AnnotationBubble } from './components/AnnotationBubble';
import { ImageActions, type ImageAskInput, type ImageCollectInput } from './components/ImageActions';
import { SelectionActionBar } from './components/SelectionActionBar';
import { buildImageAskTarget, contextForFreeAsk, contextFromPdfPage, contextFromTextSelection, type AskTarget } from './ai/context';
import { Bookshelf } from './components/Bookshelf';
import { ChapterNav } from './components/ChapterNav';
import { ReadingProgressChrome } from './components/ReadingProgressChrome';
import { extractSharedUrls } from '../shared/clips';
import { findSiblingDocs, parentPrefixOf, type SiblingDoc, type SiblingNav } from './navigation';
import { LoginView } from './components/LoginView';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { MobileRadialMenu, type RadialMenuItem } from './components/MobileRadialMenu';
import { SidebarTree } from './components/SidebarTree';
import { TopBar, type FontSize } from './components/TopBar';
import type { ReadingWidth, ThemePreference } from './components/SettingsPanel';
import { TocPanel } from './components/TocPanel';
import {
  buildClipsViewUrl,
  buildReaderUrl,
  parseClipNavState,
  parseReaderLocation,
  type ReaderClipContext,
  type ShelfView,
} from './url';
import type { MdTranslationHandle } from './viewers/MdViewer';
import type { TranslationStats } from './translation/controller';
import {
  EMPTY_TRANSLATION_STATS,
  readPreferredTranslationMode,
  savePreferredTranslationMode,
} from './translation/prefs';
import { PdfNavPanel } from './components/PdfNavPanel';
import { UnsupportedViewer } from './viewers/UnsupportedViewer';
import type { TocItem } from './viewers/md-renderer';
import { selectResumeDoc } from './progress';
import { useReadingProgress } from './useReadingProgress';
import { viewerKindFor } from './viewers/registry';
import type { PdfController } from './viewers/PdfViewer';
import type { PdfOutlineItem } from './pdf/outline';

const PdfViewer = lazy(() => import('./viewers/PdfViewer'));
const MdViewer = lazy(() => import('./viewers/MdViewer').then((m) => ({ default: m.MdViewer })));
const PlainTextViewer = lazy(() => import('./viewers/PlainTextViewer').then((m) => ({ default: m.PlainTextViewer })));
const ImageViewer = lazy(() => import('./viewers/ImageViewer').then((m) => ({ default: m.ImageViewer })));
const AskPanel = lazy(() => import('./components/AskPanel').then((m) => ({ default: m.AskPanel })));
const ClipPanel = lazy(() => import('./components/ClipPanel').then((m) => ({ default: m.ClipPanel })));
const ClipsLibraryView = lazy(() => import('./components/ClipsLibraryView').then((m) => ({ default: m.ClipsLibraryView })));
const AnnotationsPanel = lazy(() => import('./components/AnnotationsPanel').then((m) => ({ default: m.AnnotationsPanel })));
const GlobalAnnotationsView = lazy(() =>
  import('./components/GlobalAnnotationsView').then((m) => ({ default: m.GlobalAnnotationsView })),
);
const SettingsPanel = lazy(() => import('./components/SettingsPanel').then((m) => ({ default: m.SettingsPanel })));
const ApiTokensDialog = lazy(() => import('./components/ApiTokensDialog').then((m) => ({ default: m.ApiTokensDialog })));
const TranslationBar = lazy(() => import('./components/TranslationBar').then((m) => ({ default: m.TranslationBar })));

const THEME_KEY = 'any-reader:theme';
const FONT_KEY = 'any-reader:font-size';
const WIDTH_KEY = 'any-reader:reading-width';

type AuthState = 'loading' | 'authenticated' | 'unauthenticated' | 'offline';
type Theme = 'light' | 'dark';

function escapeSelector(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/"/g, '\\"');
}
type DocState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; content: string | null };

function systemPrefersDark(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

function readInitialThemePref(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // ignore unavailable storage
  }
  return document.documentElement.getAttribute('data-appearance') === 'dark' ? 'dark' : 'light';
}

function readInitialFontSize(): FontSize {
  try {
    const stored = window.localStorage.getItem(FONT_KEY);
    if (stored === 'sm' || stored === 'md' || stored === 'lg' || stored === 'xl') return stored;
  } catch {
    // ignore unavailable storage
  }
  return 'md';
}

function readInitialReadingWidth(): ReadingWidth {
  try {
    const stored = window.localStorage.getItem(WIDTH_KEY);
    if (stored === 'narrow' || stored === 'standard' || stored === 'wide') return stored;
  } catch {
    // ignore unavailable storage
  }
  return 'standard';
}

export default function App() {
  const initial = useMemo(() => parseReaderLocation(window.location.search, window.location.hash), []);
  const initialClipNav = useMemo(() => parseClipNavState(window.location.search), []);
  const [auth, setAuth] = useState<AuthState>('loading');
  const [themePref, setThemePref] = useState<ThemePreference>(readInitialThemePref);
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);
  const theme: Theme = themePref === 'system' ? (systemDark ? 'dark' : 'light') : themePref;
  const [fontSize, setFontSize] = useState<FontSize>(readInitialFontSize);
  const [readingWidth, setReadingWidth] = useState<ReadingWidth>(readInitialReadingWidth);
  const [username, setUsername] = useState('owner');
  const [docPath, setDocPath] = useState<string | null>(initial.file);
  const [docHash, setDocHash] = useState<string | null>(initial.hash);
  const [suppressRestore, setSuppressRestore] = useState(false);
  const [docState, setDocState] = useState<DocState>({ status: 'idle' });
  const [reloadToken, setReloadToken] = useState(0);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tocOpen, setTocOpen] = useState<boolean>(() => window.innerWidth >= 1280);
  const [drawer, setDrawer] = useState<'nav' | 'annotations' | null>(null);
  const [navTab, setNavTab] = useState<'toc' | 'tree'>('toc');
  const [selectionActive, setSelectionActive] = useState(false);
  const [imageOverlayActive, setImageOverlayActive] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [unresolvedIds, setUnresolvedIds] = useState<Set<string>>(() => new Set());
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [askTarget, setAskTarget] = useState<AskTarget | null>(null);
  const [askSession, setAskSession] = useState(0);
  const [sharedClipUrls, setSharedClipUrls] = useState<string[]>(() =>
    extractSharedUrls(new URLSearchParams(window.location.search)),
  );
  const [shelfView, setShelfView] = useState<ShelfView>(() =>
    !initial.file && sharedClipUrls.length > 0 ? 'clips' : initialClipNav.shelfView,
  );
  const [clipLibTags, setClipLibTags] = useState<string[]>(initialClipNav.libraryTags);
  const [clipLibUntagged, setClipLibUntagged] = useState<boolean>(initialClipNav.libraryUntagged);
  const [readerClipContext, setReaderClipContext] = useState<ReaderClipContext>(() => ({
    tag: initialClipNav.readerClipTag,
    untagged: initialClipNav.readerClipUntagged || undefined,
    archived: initialClipNav.readerClipArchived || undefined,
  }));
  const [clipSiblings, setClipSiblings] = useState<SiblingDoc[] | null>(null);
  const [clipsOpen, setClipsOpen] = useState(() => Boolean(initial.file && sharedClipUrls.length > 0));
  const [reauthOpen, setReauthOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [bubble, setBubble] = useState<{ annotation: Annotation; top: number; anchorTop: number; left: number } | null>(null);
  const pendingJumpRef = useRef<Annotation | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const [pdfInfo, setPdfInfo] = useState<{ total: number; current: number }>({ total: 0, current: 1 });
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineItem[]>([]);
  const [viewerReady, setViewerReady] = useState(false);
  const [mdToc, setMdToc] = useState<TocItem[]>([]);
  const pdfControllerRef = useRef<PdfController | null>(null);
  const [trBarOpen, setTrBarOpen] = useState(false);
  const [trMode, setTrMode] = useState<TranslationMode>('original');
  const [trStats, setTrStats] = useState<TranslationStats>(EMPTY_TRANSLATION_STATS);
  const trHandleRef = useRef<MdTranslationHandle | null>(null);
  const [siblings, setSiblings] = useState<SiblingNav>({ prev: null, next: null });
  const siblingTreeCacheRef = useRef<Map<string, SiblingDoc[]>>(new Map());

  useEffect(() => {
    setViewerReady(false);
    setMdToc([]);
    setPdfInfo({ total: 0, current: 1 });
    setPdfOutline([]);
    pdfControllerRef.current = null;
    if (!docPath || viewerKindFor(docPath) !== 'markdown') {
      setTrBarOpen(false);
      setTrMode('original');
    }
    setTrStats(EMPTY_TRANSLATION_STATS);
    trHandleRef.current = null;
  }, [docPath, reloadToken]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-appearance', theme);
    try {
      window.localStorage.setItem(THEME_KEY, themePref);
    } catch {
      // ignore unavailable storage
    }
  }, [theme, themePref]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font-size', fontSize);
    try {
      window.localStorage.setItem(FONT_KEY, fontSize);
    } catch {
      // ignore unavailable storage
    }
  }, [fontSize]);

  useEffect(() => {
    document.documentElement.setAttribute('data-reading-width', readingWidth);
    try {
      window.localStorage.setItem(WIDTH_KEY, readingWidth);
    } catch {
      // ignore unavailable storage
    }
  }, [readingWidth]);

  useEffect(() => {
    if (!drawer) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer]);

  useEffect(() => {
    if (auth !== 'authenticated' || sharedClipUrls.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    if (!['clip', 'url', 'text', 'title'].some((key) => params.has(key))) return;
    for (const key of ['clip', 'url', 'text', 'title']) params.delete(key);
    const query = params.toString();
    window.history.replaceState({}, '', (query ? `/?${query}` : '/') + window.location.hash);
  }, [auth, sharedClipUrls]);

  const checkAuth = useCallback(() => {
    setAuth((prev) => (prev === 'authenticated' ? prev : 'loading'));
    fetchMe()
      .then((me) => {
        if (me.authenticated) {
          setUsername(me.username ?? 'owner');
          setAiEnabled(Boolean(me.features?.ai));
          setAuth('authenticated');
        } else {
          setAiEnabled(false);
          setAuth('unauthenticated');
        }
      })
      .catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 0) {
          setAuth('offline');
          return;
        }
        setAuth('unauthenticated');
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchMe()
      .then((me) => {
        if (cancelled) return;
        if (me.authenticated) {
          setUsername(me.username ?? 'owner');
          setAiEnabled(Boolean(me.features?.ai));
          setAuth('authenticated');
        } else {
          setAiEnabled(false);
          setAuth('unauthenticated');
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 0) {
          setAuth('offline');
          return;
        }
        setAuth('unauthenticated');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth !== 'offline') return;
    const onOnline = () => checkAuth();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [auth, checkAuth]);

  useEffect(() => {
    const onPopState = () => {
      const next = parseReaderLocation(window.location.search, window.location.hash);
      const nextClip = parseClipNavState(window.location.search);
      setDocPath(next.file);
      setDocHash(next.hash);
      setSuppressRestore(false);
      setDocState(next.file ? { status: 'loading' } : { status: 'idle' });
      setShelfView(nextClip.shelfView);
      setClipLibTags(nextClip.libraryTags);
      setClipLibUntagged(nextClip.libraryUntagged);
      setReaderClipContext({
        tag: nextClip.readerClipTag,
        untagged: nextClip.readerClipUntagged || undefined,
        archived: nextClip.readerClipArchived || undefined,
      });
      setTrBarOpen(false);
      setTrMode('original');
      setTrStats(EMPTY_TRANSLATION_STATS);
      trHandleRef.current = null;
      setDrawer(null);
      setSettingsOpen(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleUnauthorized = useCallback(() => {
    setAuth((current) => {
      if (current === 'authenticated') {
        setReauthOpen(true);
        return current;
      }
      return 'unauthenticated';
    });
  }, []);

  const handleReauthLogin = async (loginUsername: string, password: string) => {
    await apiLogin(loginUsername, password);
    const me = await fetchMe();
    if (!me.authenticated) {
      throw new Error('登录会话未能保存：请确认通过 HTTPS 或 localhost / 局域网地址访问');
    }
    setUsername(me.username ?? loginUsername);
    setAiEnabled(Boolean(me.features?.ai));
    setReauthOpen(false);
    setToast('已重新登录');
  };

  useEffect(() => {
    if (auth !== 'authenticated') return;
    if (!docPath) {
      setDocState({ status: 'idle' });
      return;
    }
    const kind = viewerKindFor(docPath);
    if (kind === 'unsupported' || kind === 'pdf' || kind === 'image') {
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

  const openDoc = useCallback(
    (path: string, hash?: string, options?: { suppressRestore?: boolean; clipContext?: ReaderClipContext }) => {
      if (!isValidKey(path)) return;
      const isClip = path.startsWith('剪藏/');
      const nextClipCtx = isClip ? options?.clipContext ?? readerClipContext : {};
      setDocPath(path);
      setDocHash(hash ?? null);
      setSuppressRestore(Boolean(options?.suppressRestore));
      setDocState({ status: 'loading' });
      if (isClip) {
        setReaderClipContext(nextClipCtx);
      } else {
        setReaderClipContext({});
        setClipSiblings(null);
      }
      if (viewerKindFor(path) !== 'markdown') {
        setTrBarOpen(false);
        setTrMode('original');
      }
      setTrStats(EMPTY_TRANSLATION_STATS);
      trHandleRef.current = null;
      setDrawer(null);
      setSettingsOpen(false);
      window.history.pushState({}, '', buildReaderUrl(path, hash, isClip ? nextClipCtx : undefined));
    },
    [readerClipContext],
  );

  const openShelfView = useCallback(
    (view: ShelfView, options?: { tags?: string[]; untagged?: boolean }) => {
      setDocPath(null);
      setDocHash(null);
      setSuppressRestore(false);
      setDocState({ status: 'idle' });
      setReaderClipContext({});
      setClipSiblings(null);
      setShelfView(view);
      if (view === 'clips' && options) {
        setClipLibTags(options.tags ?? []);
        setClipLibUntagged(Boolean(options.untagged));
      }
      if (view !== 'clips') setSharedClipUrls([]);
      setTrBarOpen(false);
      setTrMode('original');
      setTrStats(EMPTY_TRANSLATION_STATS);
      trHandleRef.current = null;
      setDrawer(null);
      setSettingsOpen(false);
      setClipsOpen(false);
      const nextUrl =
        view === 'clips'
          ? buildClipsViewUrl(options ?? { tags: clipLibTags, untagged: clipLibUntagged })
          : view === 'annotations'
            ? '/?view=annotations'
            : '/';
      window.history.pushState({}, '', nextUrl);
    },
    [clipLibTags, clipLibUntagged],
  );

  const openShelf = useCallback(() => openShelfView('books'), [openShelfView]);

  const openClipsLibrary = useCallback(
    (tag?: string | null) => {
      openShelfView('clips', tag ? { tags: [tag], untagged: false } : { tags: [], untagged: false });
    },
    [openShelfView],
  );

  const openClipsLibraryRoot = useCallback(() => openClipsLibrary(null), [openClipsLibrary]);

  const openFileFromShelf = useCallback(
    (path: string) => openDoc(path, undefined, { clipContext: {} }),
    [openDoc],
  );

  const handleChangeReaderClipContext = useCallback(
    (next: ReaderClipContext) => {
      setReaderClipContext(next);
      if (docPath && docPath.startsWith('剪藏/')) {
        window.history.replaceState({}, '', buildReaderUrl(docPath, docHash ?? undefined, next));
      }
    },
    [docHash, docPath],
  );

  const handleClipLibFilterChange = useCallback(
    (next: { tags: string[]; untagged: boolean }) => {
      setClipLibTags(next.tags);
      setClipLibUntagged(next.untagged);
      if (!docPath && shelfView === 'clips') {
        const nextUrl = buildClipsViewUrl(next);
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.replaceState({}, '', nextUrl);
        }
      }
    },
    [docPath, shelfView],
  );

  const notify = useCallback((message: string) => setToast(message), []);

  const bumpLibraryVersion = useCallback(() => {
    siblingTreeCacheRef.current.clear();
    setLibraryVersion((v) => v + 1);
  }, []);

  const handleDeleteSidebarFile = useCallback(
    async (path: string) => {
      try {
        await deleteFileApi(path);
        bumpLibraryVersion();
        if (path === docPath) {
          openShelf();
        } else {
          notify('已删除文件');
        }
      } catch (error: unknown) {
        if (error instanceof ApiRequestError && error.status === 401) {
          handleUnauthorized();
          return;
        }
        notify(error instanceof Error && error.message ? error.message : '删除失败');
      }
    },
    [bumpLibraryVersion, docPath, handleUnauthorized, notify, openShelf],
  );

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
    setAiEnabled(Boolean(me.features?.ai));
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
    setReauthOpen(false);
    setAuth('unauthenticated');
    setDocPath(null);
    setDocHash(null);
    setDocState({ status: 'idle' });
    setReaderClipContext({});
    setClipSiblings(null);
    setDrawer(null);
    setSettingsOpen(false);
    setTocOpen(window.innerWidth >= 1280);
    setShelfView('books');
    window.history.replaceState({}, '', '/');
  };

  const handleViewerReady = useCallback(() => setViewerReady(true), []);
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
      (docKind === 'unsupported' || viewerReady),
    hasHash: Boolean(docHash),
    suppressRestore,
    onUnauthorized: handleUnauthorized,
  });

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setAnnotationsOpen(false);
    setBubble(null);
    setUnresolvedIds(new Set());
    setAskTarget(null);
  }, [docPath]);

  useEffect(() => {
    if (auth !== 'authenticated' || !docPath) {
      setAnnotations([]);
      return;
    }
    let cancelled = false;
    fetchAnnotations({ path: docPath })
      .then((list) => {
        if (!cancelled) setAnnotations(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) handleUnauthorized();
      });
    return () => {
      cancelled = true;
    };
  }, [auth, docPath, handleUnauthorized]);

  const handleCreateSelection = useCallback(
    async (payload: SelectionPayload, color?: AnnotationColor) => {
      if (!docPath || !docKind || docKind === 'unsupported' || docKind === 'image') return;
      const created = await createAnnotationApi({ docPath, docKind, ...payload, ...(color ? { color } : {}) });
      setAnnotations((prev) => [created, ...prev]);
    },
    [docPath, docKind],
  );

  const handleCollectImage = useCallback(
    async (input: ImageCollectInput) => {
      if (!docPath || !docKind || docKind === 'unsupported' || docKind === 'image') return;
      const created = await createAnnotationApi({
        docPath,
        docKind,
        targetType: input.targetType,
        blockAnchor: input.blockAnchor,
        assetKey: input.assetKey,
        quote: input.quote,
      });
      setAnnotations((prev) => [created, ...prev]);
    },
    [docPath, docKind],
  );

  const handleUpdateNote = useCallback(
    async (id: string, note: string) => {
      const updated = await updateAnnotationApi(id, { note });
      setAnnotations((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setBubble((prev) => (prev && prev.annotation.id === id ? { ...prev, annotation: updated } : prev));
      notify('笔记已保存');
    },
    [notify],
  );

  const handleUpdateColor = useCallback(async (id: string, color: AnnotationColor) => {
    const updated = await updateAnnotationApi(id, { color });
    setAnnotations((prev) => prev.map((item) => (item.id === id ? updated : item)));
    setBubble((prev) => (prev && prev.annotation.id === id ? { ...prev, annotation: updated } : prev));
  }, []);

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      await deleteAnnotationApi(id);
      setAnnotations((prev) => prev.filter((item) => item.id !== id));
      setBubble(null);
      notify('已删除摘录');
    },
    [notify],
  );

  const handleAnnotationClick = useCallback((annotation: Annotation, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    setBubble({ annotation, top: rect.bottom + 8, anchorTop: rect.top, left: rect.left + rect.width / 2 });
  }, []);

  const handleUnresolved = useCallback((ids: Set<string>) => {
    setUnresolvedIds((prev) => {
      if (prev.size === ids.size && Array.from(ids).every((id) => prev.has(id))) return prev;
      return ids;
    });
  }, []);

  const handleToggleTranslate = useCallback(() => {
    setTrBarOpen((open) => {
      if (open) return false;
      setTrMode((current) => (current === 'original' ? readPreferredTranslationMode() : current));
      return true;
    });
  }, []);

  const handleChangeTrMode = useCallback((next: TranslationMode) => {
    setTrMode(next);
    if (next === 'bilingual' || next === 'translated') {
      savePreferredTranslationMode(next);
    }
  }, []);

  const handleCloseTrBar = useCallback(() => {
    setTrBarOpen(false);
  }, []);

  const handleRetranslate = useCallback(() => {
    if (!trHandleRef.current) return;
    if (trMode === 'original') setTrMode(readPreferredTranslationMode());
    notify('正在重新翻译…');
    void trHandleRef.current.retranslate();
  }, [trMode, notify]);

  const handleRetryFailedTranslation = useCallback(() => {
    if (!trHandleRef.current) return;
    if (trMode === 'original') setTrMode(readPreferredTranslationMode());
    trHandleRef.current.retryFailed();
  }, [trMode]);

  const handleStartBackgroundTranslation = useCallback(() => {
    if (!trHandleRef.current) return;
    void trHandleRef.current.startBackground();
  }, []);

  const handleCancelBackgroundTranslation = useCallback(() => {
    if (!trHandleRef.current) return;
    void trHandleRef.current.cancelBackground();
  }, []);

  const handleTranslationHandle = useCallback((handle: MdTranslationHandle | null) => {
    trHandleRef.current = handle;
  }, []);

  const jumpToAnnotation = useCallback(
    (annotation: Annotation) => {
      if (unresolvedIds.has(annotation.id)) {
        notify('原文已变更，无法定位');
        setBubble(null);
        setDrawer(null);
        return;
      }
      if (annotation.targetType === 'text') {
        setTrMode((current) => (current === 'translated' ? 'bilingual' : current));
      }
      const flash = (element: Element) => {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        element.classList.add('is-flash');
        window.setTimeout(() => element.classList.remove('is-flash'), 1600);
      };
      const pageMatch = /^page-(\d+)$/.exec(annotation.blockAnchor);
      if (pageMatch && pdfControllerRef.current) pdfControllerRef.current.gotoPage(Number(pageMatch[1]));
      if (annotation.targetType === 'pdf_page' && pageMatch) {
        const pageSelector = `[data-pdf-page="${pageMatch[1]}"]`;
        let attempts = 0;
        const locatePage = () => {
          const pageEl = document.querySelector<HTMLElement>(pageSelector);
          if (pageEl && pageEl.getClientRects().length > 0) {
            flash(pageEl);
            return;
          }
          attempts += 1;
          if (attempts < 40) window.setTimeout(locatePage, 100);
        };
        window.setTimeout(locatePage, 40);
        setBubble(null);
        setDrawer(null);
        return;
      }
      const selector = `[data-annotation-id="${escapeSelector(annotation.id)}"]`;
      const blockSelector = `[data-block-id="${escapeSelector(annotation.blockAnchor)}"]`;
      let attempts = 0;
      const locate = () => {
        const mark = document.querySelector<HTMLElement>(selector);
        if (mark && mark.getClientRects().length > 0) {
          flash(mark);
          return;
        }
        if (attempts === 2 || attempts === 12) {
          const block = document.querySelector<HTMLElement>(blockSelector);
          if (block && block.getClientRects().length > 0) block.scrollIntoView({ block: 'start' });
        }
        attempts += 1;
        if (attempts < 50) window.setTimeout(locate, 100);
      };
      window.setTimeout(locate, 30);
      setBubble(null);
      setDrawer(null);
    },
    [notify, unresolvedIds],
  );

  const handleOpenGlobalAnnotation = useCallback(
    (annotation: Annotation) => {
      pendingJumpRef.current = annotation;
      setShelfView('books');
      openDoc(annotation.docPath, undefined, { suppressRestore: true, clipContext: {} });
    },
    [openDoc],
  );

  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending || !docPath || pending.docPath !== docPath) return;
    if (docState.status !== 'ready') return;
    if (!annotations.some((item) => item.id === pending.id)) return;
    if (docKind !== 'unsupported' && !viewerReady) return;
    pendingJumpRef.current = null;
    const timer = window.setTimeout(() => jumpToAnnotation(pending), 140);
    return () => window.clearTimeout(timer);
  }, [annotations, docPath, docKind, docState.status, viewerReady, jumpToAnnotation]);

  const toggleTocPanel = useCallback(() => {
    setTocOpen((prev) => {
      const next = !prev;
      if (next) setAnnotationsOpen(false);
      return next;
    });
  }, []);

  const toggleAnnotationsPanel = useCallback(() => {
    setAnnotationsOpen((prev) => {
      const next = !prev;
      if (next) setTocOpen(false);
      return next;
    });
    setBubble(null);
  }, []);

  const openAsk = useCallback((target: AskTarget) => {
    setAskTarget(target);
    setAskSession((value) => value + 1);
    setAnnotationsOpen(false);
    setTocOpen(false);
    setDrawer(null);
    setBubble(null);
  }, []);

  const closeAsk = useCallback(() => setAskTarget(null), []);

  const handleAskSelection = useCallback(
    (payload: SelectionPayload) => {
      if (!docPath || !docKind || docKind === 'unsupported' || docKind === 'image') return;
      openAsk(contextFromTextSelection(payload, docPath, docKind));
    },
    [docKind, docPath, openAsk],
  );

  const handleAskImage = useCallback(
    (input: ImageAskInput) => {
      void buildImageAskTarget(input)
        .then((target) => openAsk(target))
        .catch((error: unknown) => notify(error instanceof Error && error.message ? error.message : '无法读取这张图片'));
    },
    [notify, openAsk],
  );

  const handleAskPdfPage = useCallback(
    (input: { page: number; imageDataUrl: string; pageText: string }) => {
      openAsk(contextFromPdfPage(input.page, input.imageDataUrl, input.pageText));
    },
    [openAsk],
  );

  const handleOpenFreeAsk = useCallback(() => {
    if (!docPath) return;
    const fullContent = docState.status === 'ready' ? docState.content : null;
    openAsk(contextForFreeAsk(docPath, fullContent));
  }, [docPath, docState, openAsk]);

  const handleToggleDesktopAsk = useCallback(() => {
    if (askTarget) closeAsk();
    else handleOpenFreeAsk();
  }, [askTarget, closeAsk, handleOpenFreeAsk]);

  useEffect(() => {
    if (auth !== 'authenticated' || !docPath) {
      setSiblings({ prev: null, next: null });
      return;
    }
    if (docPath.startsWith('剪藏/')) {
      setSiblings(clipSiblings ? findSiblingDocs(docPath, clipSiblings) : { prev: null, next: null });
      return;
    }
    const prefix = parentPrefixOf(docPath);
    if (!prefix) {
      setSiblings({ prev: null, next: null });
      return;
    }
    const cached = siblingTreeCacheRef.current.get(prefix);
    if (cached) {
      setSiblings(findSiblingDocs(docPath, cached));
      return;
    }
    let cancelled = false;
    fetchTree(prefix)
      .then((tree) => {
        if (cancelled) return;
        const files = tree.files.map((file) => ({ name: file.name, path: file.path }));
        siblingTreeCacheRef.current.set(prefix, files);
        setSiblings(findSiblingDocs(docPath, files));
      })
      .catch(() => {
        if (!cancelled) setSiblings({ prev: null, next: null });
      });
    return () => {
      cancelled = true;
    };
  }, [auth, clipSiblings, docPath]);

  useEffect(() => {
    if (auth !== 'authenticated' || !docPath) return;
    if (!siblings.prev && !siblings.next) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (event.key === 'ArrowLeft' && siblings.prev) {
        event.preventDefault();
        openDoc(siblings.prev.path);
      } else if (event.key === 'ArrowRight' && siblings.next) {
        event.preventDefault();
        openDoc(siblings.next.path);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [auth, docPath, openDoc, siblings]);

  useEffect(() => {
    if (auth !== 'authenticated' || !docPath || !aiEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        handleToggleDesktopAsk();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aiEnabled, auth, docPath, handleToggleDesktopAsk]);

  const handleAutoSaveQa = useCallback(
    async ({ target, question, answer }: { target: AskTarget; question: string; answer: string }) => {
      if (!docPath) return;
      const savedTargetType =
        target.targetType === 'free' || target.targetType === 'document' ? 'text' : target.targetType;
      await createQaEntry({
        docPath,
        targetType: savedTargetType,
        blockAnchor: target.blockAnchor,
        startOffset: target.startOffset,
        endOffset: target.endOffset,
        quote: target.quote,
        assetKey: target.assetKey,
        question,
        answer,
      });
    },
    [docPath],
  );

  const handleSaveQaToExcerpt = useCallback(
    async (turns: AnnotationQAEntry[], target: AskTarget) => {
      if (!docPath || !docKind || docKind === 'unsupported' || docKind === 'image') return;
      if (target.targetType === 'free') return;
      const isDocumentSummary = target.targetType === 'document';
      const annotationTargetType = target.targetType === 'document' ? 'text' : target.targetType;
      const blockAnchor = isDocumentSummary ? 'doc-summary' : target.blockAnchor;
      const quote = isDocumentSummary ? target.quote || '全文总结' : target.quote;
      const existing = annotations.find((item) =>
        isDocumentSummary
          ? item.targetType === 'text' && item.blockAnchor === 'doc-summary'
          : annotationTargetType === 'text'
            ? item.targetType === 'text' &&
              item.blockAnchor === target.blockAnchor &&
              item.startOffset === target.startOffset &&
              item.endOffset === target.endOffset
            : item.assetKey === target.assetKey && item.targetType === annotationTargetType,
      );
      if (existing) {
        const seen = new Set(existing.qa.map((t) => `${t.question}\u0000${t.answer}`));
        const freshTurns = turns.filter((t) => !seen.has(`${t.question}\u0000${t.answer}`));
        if (freshTurns.length === 0) return;
        const updated = await updateAnnotationApi(existing.id, { qa: [...existing.qa, ...freshTurns] });
        setAnnotations((prev) => prev.map((item) => (item.id === existing.id ? updated : item)));
        return;
      }
      const created = await createAnnotationApi({
        docPath,
        docKind,
        targetType: annotationTargetType,
        blockAnchor,
        startOffset: isDocumentSummary ? 0 : target.startOffset,
        endOffset: isDocumentSummary ? 0 : target.endOffset,
        quote,
        prefix: isDocumentSummary ? '' : target.prefix,
        suffix: isDocumentSummary ? '' : target.suffix,
        assetKey: target.assetKey,
        qa: turns,
      });
      setAnnotations((prev) => [created, ...prev]);
    },
    [annotations, docKind, docPath],
  );

  const closeClips = useCallback(() => {
    setClipsOpen(false);
    setSharedClipUrls([]);
  }, []);

  if (auth === 'loading') {
    return <div className="boot-screen">正在验证登录状态…</div>;
  }

  if (auth === 'offline') {
    return (
      <div className="boot-screen offline-screen" role="status">
        <div className="offline-card">
          <span className="offline-icon" aria-hidden="true">
            <WifiOff size={26} />
          </span>
          <h1 className="offline-title">当前处于离线状态</h1>
          <p className="offline-desc">暂时无法连接服务器，恢复联网后将自动重连，也可以手动重试。</p>
          <button type="button" className="btn-primary offline-retry-btn" onClick={checkAuth}>
            <RotateCw size={14} aria-hidden="true" />
            重新连接
          </button>
        </div>
      </div>
    );
  }

  if (auth === 'unauthenticated') {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={() => setThemePref(theme === 'light' ? 'dark' : 'light')}
        onLogin={handleLogin}
      />
    );
  }

  const settingsPanel = (
    <>
      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsPanel
            open={settingsOpen}
            theme={themePref}
            fontSize={fontSize}
            readingWidth={readingWidth}
            username={username}
            onChangeTheme={setThemePref}
            onChangeFontSize={setFontSize}
            onChangeReadingWidth={setReadingWidth}
            onOpenApiTokens={() => {
              setSettingsOpen(false);
              setTokensOpen(true);
            }}
            onLogout={() => void handleLogout()}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      ) : null}
      {tokensOpen ? (
        <Suspense fallback={null}>
          <ApiTokensDialog
            open={tokensOpen}
            onClose={() => setTokensOpen(false)}
            onUnauthorized={handleUnauthorized}
          />
        </Suspense>
      ) : null}
    </>
  );

  const reauthOverlay = reauthOpen ? (
    <LoginView
      modal
      notice="登录会话已过期，重新登录后可继续当前阅读"
      theme={theme}
      onToggleTheme={() => setThemePref(theme === 'light' ? 'dark' : 'light')}
      onLogin={handleReauthLogin}
    />
  ) : null;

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
              onToggleToc={toggleTocPanel}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenShelf={openShelf}
              onOpenBook={openBookDefault}
              shelfView={shelfView}
              onChangeShelfView={(view) => openShelfView(view)}
            />
            <div className="shelf-scroll">
              {shelfView === 'annotations' ? (
                <ChunkErrorBoundary>
                  <Suspense fallback={<div className="doc-state">正在加载摘录…</div>}>
                    <GlobalAnnotationsView onOpenAnnotation={handleOpenGlobalAnnotation} onUnauthorized={handleUnauthorized} />
                  </Suspense>
                </ChunkErrorBoundary>
              ) : shelfView === 'clips' ? (
                <ChunkErrorBoundary>
                  <Suspense fallback={<div className="doc-state">正在加载剪藏库…</div>}>
                    <ClipsLibraryView
                      urls={sharedClipUrls}
                      aiEnabled={aiEnabled}
                      initialTags={clipLibTags}
                      initialUntagged={clipLibUntagged}
                      onFilterChange={handleClipLibFilterChange}
                      onOpenFile={(path, clipContext) => {
                        setSharedClipUrls([]);
                        openDoc(path, undefined, { clipContext });
                      }}
                      onLibraryChange={bumpLibraryVersion}
                      onUnauthorized={handleUnauthorized}
                    />
                  </Suspense>
                </ChunkErrorBoundary>
              ) : (
                <Bookshelf
                  onOpenFile={openFileFromShelf}
                  onOpenClipsLibrary={openClipsLibraryRoot}
                  onUnauthorized={handleUnauthorized}
                  refreshToken={libraryVersion}
                />
              )}
            </div>
          </div>
        </div>
        {clipsOpen ? (
          <ChunkErrorBoundary>
            <Suspense fallback={null}>
              <ClipPanel
                urls={sharedClipUrls}
                aiEnabled={aiEnabled}
                onOpenFile={(path) => {
                  closeClips();
                  openDoc(path);
                }}
                onLibraryChange={bumpLibraryVersion}
                onClose={closeClips}
                onUnauthorized={handleUnauthorized}
              />
            </Suspense>
          </ChunkErrorBoundary>
        ) : null}
        {settingsPanel}
        {reauthOverlay}
      </>
    );
  }

  const kind = docKind;
  const toc = kind === 'markdown' ? mdToc : [];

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
  } else if (kind === 'markdown' && typeof docState.content === 'string') {
    contentNode = (
      <Suspense fallback={<div className="doc-state">正在加载文档…</div>}>
        <MdViewer
          docPath={docPath}
          content={docState.content}
          theme={theme}
          initialHash={docHash ?? undefined}
          onOpenDoc={openDoc}
          onTocChange={setMdToc}
          onReady={handleViewerReady}
          annotations={annotations}
          onAnnotationClick={handleAnnotationClick}
          onUnresolved={handleUnresolved}
          translationMode={trMode}
          translationEnabled={aiEnabled}
          translationBarOpen={trBarOpen}
          onTranslationStats={setTrStats}
          onTranslationHandle={handleTranslationHandle}
          onUnauthorized={handleUnauthorized}
        />
      </Suspense>
    );
  } else if (kind === 'pdf') {
    contentNode = (
      <Suspense fallback={<div className="doc-state">正在加载 PDF 阅读器…</div>}>
        <PdfViewer
          docPath={docPath}
          annotations={annotations}
          onAnnotationClick={handleAnnotationClick}
          aiEnabled={aiEnabled}
          onAskPage={handleAskPdfPage}
          onReady={handleViewerReady}
          onInfo={setPdfInfo}
          onOutline={setPdfOutline}
          onController={handlePdfController}
        />
      </Suspense>
    );
  } else if (kind === 'text' && typeof docState.content === 'string') {
    contentNode = (
      <Suspense fallback={<div className="doc-state">正在加载文档…</div>}>
        <PlainTextViewer
          docPath={docPath}
          content={docState.content}
          onReady={handleViewerReady}
          annotations={annotations}
          onAnnotationClick={handleAnnotationClick}
          onUnresolved={handleUnresolved}
        />
      </Suspense>
    );
  } else if (kind === 'image') {
    contentNode = (
      <Suspense fallback={<div className="doc-state">正在加载图片…</div>}>
        <ImageViewer docPath={docPath} aiEnabled={aiEnabled} onAskImage={handleAskImage} onReady={handleViewerReady} />
      </Suspense>
    );
  } else if (kind === 'unsupported') {
    contentNode = <UnsupportedViewer docPath={docPath} />;
  } else {
    contentNode = <div className="doc-state">正在加载文档…</div>;
  }

  const showDesktopAnnotations = Boolean(docState.status === 'ready' && annotationsOpen);
  const showDesktopToc = Boolean(docState.status === 'ready' && tocOpen && !annotationsOpen && (kind === 'markdown' || kind === 'pdf'));
  const hasOutline = kind === 'pdf' || (kind === 'markdown' && toc.length > 0);
  const activeNavTab: 'toc' | 'tree' = hasOutline ? navTab : 'tree';

  const radialItems: RadialMenuItem[] = [
    {
      id: 'shelf',
      label: '书架',
      icon: <BookOpen size={19} aria-hidden="true" />,
      accent: true,
      onSelect: openShelf,
    },
    {
      id: 'nav',
      label: '目录',
      icon: <ListTree size={19} aria-hidden="true" />,
      onSelect: () => {
        if (!hasOutline) setNavTab('tree');
        setDrawer('nav');
      },
    },
    {
      id: 'annotations',
      label: '摘录',
      icon: <Bookmark size={19} aria-hidden="true" />,
      badge: annotations.length,
      onSelect: () => setDrawer('annotations'),
    },
    ...(aiEnabled && kind === 'markdown'
      ? [
          {
            id: 'translate',
            label: '翻译',
            icon: <Languages size={19} aria-hidden="true" />,
            accent: trBarOpen,
            onSelect: handleToggleTranslate,
          },
        ]
      : []),
    ...(aiEnabled
      ? [
          {
            id: 'ai',
            label: 'AI 问答',
            icon: <Sparkles size={19} aria-hidden="true" />,
            accent: true,
            onSelect: handleOpenFreeAsk,
          },
        ]
      : []),
    {
      id: 'settings',
      label: '设置',
      icon: <Settings size={19} aria-hidden="true" />,
      onSelect: () => setSettingsOpen(true),
    },
  ];

  const radialHidden = Boolean(
    drawer || askTarget || settingsOpen || tokensOpen || bubble || selectionActive || imageOverlayActive || clipsOpen,
  );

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
              onDeleteFile={handleDeleteSidebarFile}
              onUnauthorized={handleUnauthorized}
              refreshToken={libraryVersion}
              clipContext={readerClipContext}
              onChangeClipContext={handleChangeReaderClipContext}
              onClipSiblingsChange={setClipSiblings}
            />
          </div>
          <div className="sidebar-note">
            <span className="dot" />
            R2 私有书库
          </div>
        </aside>

        <div className="main">
          <TopBar
            mode="reader"
            docPath={docPath}
            fontSize={fontSize}
            tocOpen={tocOpen}
            showTocButton={kind === 'markdown' || kind === 'pdf'}
            onToggleSidebar={() => setSidebarOpen((value) => !value)}
            onChangeFontSize={setFontSize}
            onToggleToc={toggleTocPanel}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenShelf={openShelf}
            onOpenBook={openBookDefault}
            onOpenClipsLibrary={openClipsLibrary}
            activeClipTag={readerClipContext.tag ?? null}
            onOpenClips={() => setClipsOpen(true)}
            askOpen={Boolean(askTarget)}
            onOpenAsk={aiEnabled ? handleToggleDesktopAsk : undefined}
            annotationsOpen={annotationsOpen}
            annotationsCount={annotations.length}
            onToggleAnnotations={toggleAnnotationsPanel}
            translateOpen={trBarOpen}
            translateActive={
              kind === 'markdown' &&
              (trMode !== 'original' || Boolean(trStats.backgroundJob && isActiveTranslationJobStatus(trStats.backgroundJob.status)))
            }
            onToggleTranslate={kind === 'markdown' && aiEnabled ? handleToggleTranslate : undefined}
          />
          <ReadingProgressChrome docKey={docPath} active={docState.status === 'ready' && kind !== 'unsupported' && kind !== 'image'} />
          {kind === 'markdown' && aiEnabled && trBarOpen && docState.status === 'ready' ? (
            <Suspense fallback={null}>
              <TranslationBar
                mode={trMode}
                stats={trStats}
                onChangeMode={handleChangeTrMode}
                onRetranslate={handleRetranslate}
                onRetryFailed={handleRetryFailedTranslation}
                onStartBackground={handleStartBackgroundTranslation}
                onCancelBackground={handleCancelBackgroundTranslation}
                onClose={handleCloseTrBar}
              />
            </Suspense>
          ) : null}
          {toast && !restoredNotice ? (
            <div
              className={`restore-toast reader-toast${kind === 'markdown' && aiEnabled && trBarOpen && docState.status === 'ready' ? ' below-tr-bar' : ''}`}
              role="status"
            >
              {toast}
            </div>
          ) : null}
          {restoredNotice ? (
            <div
              className={`restore-toast${kind === 'markdown' && aiEnabled && trBarOpen && docState.status === 'ready' ? ' below-tr-bar' : ''}`}
              role="status"
            >
              <span>已恢复到上次阅读位置</span>
              <button type="button" className="restore-toast-action" onClick={resetToTop}>
                回到顶部
              </button>
              <button type="button" className="icon-btn restore-toast-close" aria-label="关闭提示" onClick={dismissNotice}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          <div className="article-scroll">
            <ChunkErrorBoundary>{contentNode}</ChunkErrorBoundary>
            {docState.status === 'ready' ? (
              <ChapterNav prev={siblings.prev} next={siblings.next} onSelect={(path) => openDoc(path)} />
            ) : null}
          </div>
          {docKind && docKind !== 'unsupported' && docKind !== 'image' && docState.status === 'ready' ? (
            <SelectionActionBar
              docKind={docKind}
              onCreate={handleCreateSelection}
              askEnabled={aiEnabled}
              onAsk={handleAskSelection}
              onToast={notify}
              onError={notify}
              onActiveChange={setSelectionActive}
            />
          ) : null}
          {kind === 'markdown' && docState.status === 'ready' ? (
            <ImageActions
              annotations={annotations}
              onCollect={handleCollectImage}
              aiEnabled={aiEnabled}
              onAsk={handleAskImage}
              onToast={notify}
              onError={notify}
              onActiveChange={setImageOverlayActive}
            />
          ) : null}
          {bubble ? (
            <AnnotationBubble
              key={bubble.annotation.id}
              annotation={bubble.annotation}
              top={bubble.top}
              anchorTop={bubble.anchorTop}
              left={bubble.left}
              onSaveNote={(note) => handleUpdateNote(bubble.annotation.id, note)}
              onChangeColor={(color) => handleUpdateColor(bubble.annotation.id, color)}
              onDelete={() => handleDeleteAnnotation(bubble.annotation.id)}
              onClose={() => setBubble(null)}
            />
          ) : null}
        </div>

        {showDesktopAnnotations ? (
          <Suspense fallback={null}>
            <AnnotationsPanel
              annotations={annotations}
              unresolvedIds={unresolvedIds}
              onJump={jumpToAnnotation}
              onUpdateNote={handleUpdateNote}
              onDelete={handleDeleteAnnotation}
              onClose={() => setAnnotationsOpen(false)}
            />
          </Suspense>
        ) : showDesktopToc ? (
          kind === 'pdf' ? (
            <PdfNavPanel
              total={pdfInfo.total}
              current={pdfInfo.current}
              outline={pdfOutline}
              onSelect={(page) => pdfControllerRef.current?.gotoPage(page)}
              onClose={() => setTocOpen(false)}
            />
          ) : (
            <TocPanel toc={toc} onClose={() => setTocOpen(false)} />
          )
        ) : null}

        {askTarget ? (
          <Suspense fallback={null}>
            <AskPanel
              key={askSession}
              target={askTarget}
              docPath={docPath}
              onClose={closeAsk}
              onToast={notify}
              onAutoSave={handleAutoSaveQa}
              onSaveToExcerpt={handleSaveQaToExcerpt}
              onUnauthorized={handleUnauthorized}
            />
          </Suspense>
        ) : null}

        {drawer ? (
          <>
            <div className="drawer-backdrop" onClick={() => setDrawer(null)} />
            <aside
              className="drawer"
              role="dialog"
              aria-modal="true"
              aria-label={drawer === 'annotations' ? '摘录' : activeNavTab === 'tree' ? '本书目录' : kind === 'pdf' ? '页导航' : '本页大纲'}
            >
              <div className="drawer-head">
                {drawer === 'nav' ? (
                  hasOutline ? (
                    <div className="seg drawer-tabs" role="tablist" aria-label="目录与大纲切换">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeNavTab === 'toc'}
                        aria-pressed={activeNavTab === 'toc'}
                        onClick={() => setNavTab('toc')}
                      >
                        {kind === 'pdf' ? '页导航' : '本页大纲'}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeNavTab === 'tree'}
                        aria-pressed={activeNavTab === 'tree'}
                        onClick={() => setNavTab('tree')}
                      >
                        本书目录
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="brand-mark">
                        <BookOpen size={14} aria-hidden="true" />
                      </span>
                      <span className="brand-name">本书目录</span>
                      <span className="brand-spacer" />
                    </>
                  )
                ) : (
                  <>
                    <span className="toc-label">摘录（{annotations.length}）</span>
                    <span className="brand-spacer" />
                  </>
                )}
                <button className="icon-btn" type="button" aria-label="关闭" onClick={() => setDrawer(null)}>
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              {drawer === 'annotations' ? (
                <div className="drawer-toc">
                  <Suspense fallback={<div className="doc-state">正在加载摘录…</div>}>
                    <AnnotationsPanel
                      annotations={annotations}
                      unresolvedIds={unresolvedIds}
                      onJump={jumpToAnnotation}
                      onUpdateNote={handleUpdateNote}
                      onDelete={handleDeleteAnnotation}
                      showHeader={false}
                    />
                  </Suspense>
                </div>
              ) : activeNavTab === 'tree' ? (
                <div className="drawer-tree">
                  <SidebarTree
                    activePath={docPath}
                    onSelectFile={(path) => {
                      openDoc(path);
                      setDrawer(null);
                    }}
                    onDeleteFile={handleDeleteSidebarFile}
                    onUnauthorized={handleUnauthorized}
                    refreshToken={libraryVersion}
                    clipContext={readerClipContext}
                    onChangeClipContext={handleChangeReaderClipContext}
                    onClipSiblingsChange={setClipSiblings}
                  />
                </div>
              ) : (
                <div className="drawer-toc">
                  {kind === 'pdf' ? (
                    <PdfNavPanel
                      total={pdfInfo.total}
                      current={pdfInfo.current}
                      outline={pdfOutline}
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
      <MobileRadialMenu items={radialItems} hidden={radialHidden} />
      {clipsOpen ? (
        <ChunkErrorBoundary>
          <Suspense fallback={null}>
            <ClipPanel
              urls={sharedClipUrls}
              aiEnabled={aiEnabled}
              onOpenFile={(path, clipContext) => {
                closeClips();
                openDoc(path, undefined, { clipContext });
              }}
              onOpenLibrary={() => {
                closeClips();
                openClipsLibrary(null);
              }}
              onDeletedFile={(path) => {
                bumpLibraryVersion();
                if (path && path === docPath) openShelf();
              }}
              onLibraryChange={bumpLibraryVersion}
              onClose={closeClips}
              onUnauthorized={handleUnauthorized}
            />
          </Suspense>
        </ChunkErrorBoundary>
      ) : null}
      {settingsPanel}
      {reauthOverlay}
    </>
  );
}
