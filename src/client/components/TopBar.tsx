import { BookOpen, ChevronRight, List, Menu, PanelLeft, Settings } from 'lucide-react';
import { bookCrumb } from '../bookshelf';

export type FontSize = 'sm' | 'md' | 'lg';

export interface TopBarProps {
  mode: 'shelf' | 'reader';
  docPath: string | null;
  fontSize: FontSize;
  tocOpen: boolean;
  onToggleSidebar: () => void;
  onChangeFontSize: (size: FontSize) => void;
  onToggleToc: () => void;
  onOpenDrawer: (mode: 'tree' | 'toc') => void;
  onOpenSettings: () => void;
  onOpenShelf: () => void;
  onOpenBook: (bookName: string) => void;
}

const FONT_SIZES: Array<{ value: FontSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
];

export function TopBar({
  mode,
  docPath,
  fontSize,
  tocOpen,
  onToggleSidebar,
  onChangeFontSize,
  onToggleToc,
  onOpenDrawer,
  onOpenSettings,
  onOpenShelf,
  onOpenBook,
}: TopBarProps) {
  const { bookName, fileName } = bookCrumb(docPath);

  if (mode === 'shelf') {
    return (
      <>
        <header className="topbar topbar-desktop">
          <div className="topbar-brand">
            <span className="brand-mark">
              <BookOpen size={14} aria-hidden="true" />
            </span>
            <span className="brand-name">Any Reader</span>
          </div>
          <div className="crumbs">
            <ChevronRight size={13} aria-hidden="true" />
            <span className="crumb-current">书架</span>
          </div>
          <div className="topbar-spacer" />
          <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
            <Settings size={17} aria-hidden="true" />
          </button>
        </header>

        <header className="topbar-mobile">
          <span className="m-spacer" aria-hidden="true" />
          <div className="m-title">书架</div>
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
          {bookName ? (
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
        <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
          <Settings size={17} aria-hidden="true" />
        </button>
      </header>

      <header className="topbar-mobile">
        <button className="icon-btn" type="button" aria-label="打开目录" onClick={() => onOpenDrawer('tree')}>
          <Menu size={20} aria-hidden="true" />
        </button>
        <div className="m-title">{fileName || 'Any Reader'}</div>
        <button className="icon-btn" type="button" aria-label="文章大纲" onClick={() => onOpenDrawer('toc')}>
          <List size={19} aria-hidden="true" />
        </button>
        <button className="icon-btn" type="button" aria-label="设置" title="设置" onClick={onOpenSettings}>
          <Settings size={19} aria-hidden="true" />
        </button>
      </header>
    </>
  );
}
