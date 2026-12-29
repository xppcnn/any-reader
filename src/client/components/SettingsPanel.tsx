import { KeyRound, LogOut, X } from 'lucide-react';
import { useEffect } from 'react';
import type { FontSize } from './TopBar';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ReadingWidth = 'narrow' | 'standard' | 'wide';

export interface SettingsPanelProps {
  open: boolean;
  theme: ThemePreference;
  fontSize: FontSize;
  readingWidth?: ReadingWidth;
  username: string;
  onChangeTheme: (theme: ThemePreference) => void;
  onChangeFontSize: (size: FontSize) => void;
  onChangeReadingWidth?: (width: ReadingWidth) => void;
  onOpenApiTokens?: () => void;
  onLogout: () => void;
  onClose: () => void;
}

const THEMES: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '暖纸' },
  { value: 'dark', label: '墨夜' },
];

const FONT_SIZES: Array<{ value: FontSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
  { value: 'xl', label: '特大' },
];

const READING_WIDTHS: Array<{ value: ReadingWidth; label: string }> = [
  { value: 'narrow', label: '紧凑' },
  { value: 'standard', label: '标准' },
  { value: 'wide', label: '宽屏' },
];

export function SettingsPanel({
  open,
  theme,
  fontSize,
  readingWidth = 'standard',
  username,
  onChangeTheme,
  onChangeFontSize,
  onChangeReadingWidth,
  onOpenApiTokens,
  onLogout,
  onClose,
}: SettingsPanelProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const initial = username.trim().slice(0, 1).toUpperCase() || 'O';

  return (
    <>
      <div className="settings-backdrop" onClick={onClose} />
      <div className="settings-pop" role="dialog" aria-modal="true" aria-label="全局设置">
        <div className="settings-grabber" aria-hidden="true" />
        <div className="settings-head">
          <h2 className="settings-title">设置</h2>
          <button className="icon-btn" type="button" aria-label="关闭设置" title="关闭" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <p className="settings-label">外观</p>
        <div className="seg settings-seg" role="group" aria-label="外观主题">
          {THEMES.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={theme === item.value}
              onClick={() => onChangeTheme(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <p className="settings-label">正文字号（阅读页）</p>
        <div className="seg settings-seg" role="group" aria-label="正文字号">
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

        {onChangeReadingWidth ? (
          <>
            <p className="settings-label">阅读栏宽（桌面阅读页）</p>
            <div className="seg settings-seg" role="group" aria-label="阅读栏宽">
              {READING_WIDTHS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={readingWidth === item.value}
                  onClick={() => onChangeReadingWidth(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </>
        ) : null}

        <div className="settings-divider" />
        {onOpenApiTokens ? (
          <button className="settings-action" type="button" onClick={onOpenApiTokens}>
            <KeyRound size={15} aria-hidden="true" />
            API 令牌管理
          </button>
        ) : null}
        <div className="settings-account">
          <span className="avatar">{initial}</span>
          {username}
        </div>
        <button className="settings-logout" type="button" onClick={onLogout}>
          <LogOut size={15} aria-hidden="true" />
          退出登录
        </button>
      </div>
    </>
  );
}
