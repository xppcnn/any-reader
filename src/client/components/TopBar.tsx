import { Bookmark, BookOpen, ChevronLeft, ChevronRight, Languages, List, PanelLeft, Scissors, Settings, Sparkles } from 'lucide-react';
import { bookCrumb } from '../bookshelf';
import type { ShelfView } from '../url';

export type FontSize = 'sm' | 'md' | 'lg' | 'xl';

export interface TopBarProps {
  mode: 'shelf' | 'reader';
  docPath: string | null;
  fontSize: FontSize;
  tocOpen: boolean;
  showTocButton?: boolean;
  onToggleSidebar: () => void;
  onChangeFontSize: (size: FontSize) => void;
  onToggleToc: () => void;
  onOpenSettings: () => void;
  annotationsOpen?: boolean;
  annotationsCount?: number;
  onToggleAnnotations?: () => void;
  shelfView?: ShelfView;
  onChangeShelfView?: (view: ShelfView) => void;
  shelfAnnotations?: boolean;
  onToggleShelfAnnotations?: () => void;
  onOpenShelf: () => void;
  onOpenBook: (bookName: string) => void;
  onOpenClipsLibrary?: (tag?: string | null) => void;
  activeClipTag?: string | null;
  onOpenClips?: () => void;
  askOpen?: boolean;
  onOpenAsk?: () => void;
  translateOpen?: boolean;
  translateActive?: boolean;
  onToggleTranslate?: () => void;
}

const FONT_SIZES: Array<{ value: FontSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
  { value: 'xl', label: '特大' },
];

export function TopBar({
  mode,
  docPath,
  fontSize,
  tocOpen,
  showTocButton = true,
  onToggleSidebar,
  onChangeFontSize,
  onToggleToc,
  onOpenSettings,
  onOpenShelf,
  onOpenBook,
  annotationsOpen = false,
  annotationsCount = 0,
  onToggleAnnotations,
  shelfView,
  onChangeShelfView,
  shelfAnnotations = false,
  onToggleShelfAnnotations,
  onOpenClipsLibrary,
  activeClipTag = null,
  onOpenClips,
  askOpen = false,
  onOpenAsk,
  translateOpen = false,
  translateActive = false,
  onToggleTranslate,
}: TopBarProps) {
  const { bookName, fileName } = bookCrumb(docPath);
  const activeShelfView: ShelfView = shelfView ?? (shelfAnnotations ? 'annotations' : 'books');

  if (mode === 'shelf') {
    const mobileTitle = activeShelfView === 'clips' ? '剪藏库' : activeShelfView === 'annotations' ? '摘录' : '书架';
    return (
      <>
        <header className="topbar topbar-desktop">
          <div className="topbar-brand">
            <span className="brand-mark">
              <BookOpen size={14} aria-hidden="true" />
            </span>
            <span className="brand-name">Any Reader</span>
          </div>
          {onChangeShelfView ? (
            <div className="seg topbar-shelf-tabs" role="tablist" aria-label="主视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={activeShelfView === 'books'}
                aria-pressed={activeShelfView === 'books'}
                onClick={() => onChangeShelfView('books')}
              >
                书架
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeShelfView === 'clips'}
                aria-pressed={activeShelfView === 'clips'}
                onClick={() => onChangeShelfView('clips')}
              >
                剪藏
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeShelfView === 'annotations'}
                aria-pressed={activeShelfView === 'annotations'}
                onClick={() => onChangeShelfView('annotations')}
              >
                摘录
              </button>
            </div>
          ) : (
            <div className="crumbs">
              <ChevronRight size={13} aria-hidden="true" />
              <span className="crumb-current">书架</span>
            </div>
          )}
          <div className="topbar-spacer" />
          {!onChangeShelfView && onOpenClips ? (
            <button className="icon-btn" type="button" aria-label="稍后阅读" title="稍后阅读" onClick={onOpenClips}>
              <Scissors size={17} aria-hidden="true" />
            </button>
          ) : null}
          {!onChangeShelfView && onToggleShelfAnnotations ? (
            <button
              className="icon-btn"
              type="button"
              aria-label="摘录"
              aria-pressed={shelfAnnotations}
              title="摘录"
              onClick={onToggleShelfAnnotations}
            >
              <Bookmark size={17} aria-hidden="true" />
            </button>
          ) : null}
          <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
            <Settings size={17} aria-hidden="true" />
          </button>
        </header>

        <header className="topbar-mobile">
          <span className="m-spacer" aria-hidden="true" />
          <div className="m-title">{mobileTitle}</div>
          {onChangeShelfView ? (
            <>
              <button
                className="icon-btn"
                type="button"
                aria-label="书架"
                aria-pressed={activeShelfView === 'books'}
                title="书架"
                onClick={() => onChangeShelfView('books')}
              >
                <BookOpen size={18} aria-hidden="true" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="剪藏库"
                aria-pressed={activeShelfView === 'clips'}
                title="剪藏库"
                onClick={() => onChangeShelfView('clips')}
              >
                <Scissors size={18} aria-hidden="true" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="摘录"
                aria-pressed={activeShelfView === 'annotations'}
                title="摘录"
                onClick={() => onChangeShelfView('annotations')}
              >
                <Bookmark size={18} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {onOpenClips ? (
                <button className="icon-btn" type="button" aria-label="稍后阅读" title="稍后阅读" onClick={onOpenClips}>
                  <Scissors size={19} aria-hidden="true" />
                </button>
              ) : null}
              {onToggleShelfAnnotations ? (
                <button
                  className="icon-btn"
                  type="button"
                  aria-label="摘录"
                  aria-pressed={shelfAnnotations}
                  title="摘录"
                  onClick={onToggleShelfAnnotations}
                >
                  <Bookmark size={19} aria-hidden="true" />
                </button>
              ) : null}
            </>
          )}
          <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
            <Settings size={19} aria-hidden="true" />
          </button>
        </header>
      </>
    );
  }

  return (
    <>
      <header className="topbar topbar-desktop">
        <button className="icon-btn" type="button" aria-label="折叠或展开目录" title="目录" onClick={onToggleSidebar}>
          <PanelLeft size={17} aria-hidden="true" />
        </button>
        <div className="crumbs">
          <button type="button" className="crumb-link" onClick={onOpenShelf}>
            书架
          </button>
          <ChevronRight size={13} aria-hidden="true" />
          {bookName === '剪藏' && onOpenClipsLibrary ? (
            <>
              <button type="button" className="crumb-link" onClick={() => onOpenClipsLibrary(null)}>
                剪藏库
              </button>
              <ChevronRight size={13} aria-hidden="true" />
              {activeClipTag ? (
                <>
                  <button type="button" className="crumb-link" onClick={() => onOpenClipsLibrary(activeClipTag)}>
                    #{activeClipTag}
                  </button>
                  <ChevronRight size={13} aria-hidden="true" />
                </>
              ) : null}
            </>
          ) : bookName ? (
            <>
              <button type="button" className="crumb-link" onClick={() => onOpenBook(bookName)}>
                {bookName}
              </button>
              <ChevronRight size={13} aria-hidden="true" />
            </>
          ) : null}
          <span className="crumb-current">{fileName}</span>
        </div>
        <div className="topbar-spacer" />
        <div className="seg" role="group" aria-label="正文字号">
          {FONT_SIZES.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={fontSize === item.value}
              onClick={() => onChangeFontSize(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {onToggleTranslate ? (
          <button
            className={`icon-btn${translateActive ? ' is-tr-active' : ''}`}
            type="button"
            aria-label="中英对照翻译"
            aria-pressed={translateOpen}
            title={translateActive ? '中英对照翻译（已开启）' : '中英对照翻译'}
            onClick={onToggleTranslate}
          >
            <Languages size={17} aria-hidden="true" />
          </button>
        ) : null}
        {onOpenAsk ? (
          <button
            className="icon-btn"
            type="button"
            aria-label="AI 伴读"
            aria-pressed={askOpen}
            title="AI 伴读（⌘J）"
            onClick={onOpenAsk}
          >
            <Sparkles size={17} aria-hidden="true" />
          </button>
        ) : null}
        {onOpenClips ? (
          <button
            className="icon-btn"
            type="button"
            aria-label="稍后阅读"
            title="稍后阅读"
            onClick={onOpenClips}
          >
            <Scissors size={17} aria-hidden="true" />
          </button>
        ) : null}
        {showTocButton ? (
          <button
            className="icon-btn"
            type="button"
            aria-label="切换大纲"
            aria-pressed={tocOpen}
            title="文章大纲"
            onClick={onToggleToc}
          >
            <List size={17} aria-hidden="true" />
          </button>
        ) : null}
        {onToggleAnnotations ? (
          <button
            className="icon-btn"
            type="button"
            aria-label={annotationsCount > 0 ? `摘录（${annotationsCount}）` : '摘录'}
            aria-pressed={annotationsOpen}
            title="摘录"
            onClick={onToggleAnnotations}
          >
            <Bookmark size={17} aria-hidden="true" />
          </button>
        ) : null}
        <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
          <Settings size={17} aria-hidden="true" />
        </button>
      </header>

      <header className="topbar-mobile topbar-mobile-minimal">
        <button className="icon-btn" type="button" aria-label="返回书架" title="返回书架" onClick={onOpenShelf}>
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="m-title">{fileName || 'Any Reader'}</div>
        <span className="m-spacer" aria-hidden="true" />
      </header>
    </>
  );
}
