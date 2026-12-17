import { ChevronRight, List, LogOut, Menu, Moon, PanelLeft, Sun } from 'lucide-react';

export type FontSize = 'sm' | 'md' | 'lg';

export interface TopBarProps {
  docPath: string | null;
  theme: 'light' | 'dark';
  fontSize: FontSize;
  tocOpen: boolean;
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
  onChangeFontSize: (size: FontSize) => void;
  onToggleToc: () => void;
  onOpenDrawer: (mode: 'tree' | 'toc') => void;
  onLogout: () => void;
}

const FONT_SIZES: Array<{ value: FontSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
];

export function TopBar({
  docPath,
  theme,
  fontSize,
  tocOpen,
  onToggleSidebar,
  onToggleTheme,
  onChangeFontSize,
  onToggleToc,
  onOpenDrawer,
  onLogout,
}: TopBarProps) {
  const parts = docPath ? docPath.split('/') : [];
  const folders = parts.slice(0, -1);
  const fileName = parts.at(-1) ?? '';

  return (
    <>
      <header className="topbar topbar-desktop">
        <button className="icon-btn" type="button" aria-label="折叠或展开目录" title="目录" onClick={onToggleSidebar}>
          <PanelLeft size={17} aria-hidden="true" />
        </button>
        <div className="crumbs">
          {folders.map((folder, index) => (
            <span key={`${folder}-${index}`} className="crumb-part">
              <span className="crumb-muted">{folder}</span>
              <ChevronRight size={13} aria-hidden="true" />
            </span>
          ))}
          <span className="crumb-current">{fileName || 'Any Reader'}</span>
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
          aria-label={theme === 'light' ? '切换深色主题' : '切换浅色主题'}
          title="切换主题"
          onClick={onToggleTheme}
        >
          {theme === 'light' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
        </button>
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
        <span className="topbar-divider" />
        <button className="btn-ghost" type="button" onClick={onLogout}>
          <LogOut size={15} aria-hidden="true" />
          退出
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
      </header>
    </>
  );
}
