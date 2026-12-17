import { LogOut } from 'lucide-react';
import { useEffect } from 'react';
import type { FontSize } from './TopBar';

export interface SettingsPanelProps {
  open: boolean;
  theme: 'light' | 'dark';
  fontSize: FontSize;
  username: string;
  onChangeTheme: (theme: 'light' | 'dark') => void;
  onChangeFontSize: (size: FontSize) => void;
  onLogout: () => void;
  onClose: () => void;
}

const FONT_SIZES: Array<{ value: FontSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
];

export function SettingsPanel({
  open,
  theme,
  fontSize,
  username,
  onChangeTheme,
  onChangeFontSize,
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
        <h2 className="settings-title">设置</h2>

        <p className="settings-label">外观</p>
        <div className="seg settings-seg" role="group" aria-label="外观主题">
          <button type="button" aria-pressed={theme === 'light'} onClick={() => onChangeTheme('light')}>
            暖纸
          </button>
          <button type="button" aria-pressed={theme === 'dark'} onClick={() => onChangeTheme('dark')}>
            墨夜
          </button>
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

        <div className="settings-divider" />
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
