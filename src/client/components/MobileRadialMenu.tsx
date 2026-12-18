import { ChevronLeft, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  clampDockRatio,
  computeSemicircleLayout,
  DEFAULT_DOCK_RATIO,
  dockYFromRatio,
} from './mobile-radial-layout';

const DOCK_RATIO_KEY = 'any-reader:radial-dock-ratio';
const DRAG_THRESHOLD_PX = 7;

export interface RadialMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  accent?: boolean;
  badge?: number;
  onSelect: () => void;
}

export interface MobileRadialMenuProps {
  items: RadialMenuItem[];
  hidden?: boolean;
}

function readInitialDockRatio(): number {
  try {
    const raw = window.localStorage.getItem(DOCK_RATIO_KEY);
    if (raw !== null) return clampDockRatio(Number(raw));
  } catch {
    // ignore unavailable storage
  }
  return DEFAULT_DOCK_RATIO;
}

function saveDockRatio(ratio: number): void {
  try {
    window.localStorage.setItem(DOCK_RATIO_KEY, String(Math.round(ratio * 1000) / 1000));
  } catch {
    // ignore unavailable storage
  }
}

function readViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 390, height: 844 };
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width ?? window.innerWidth),
    height: Math.round(vv?.height ?? window.innerHeight),
  };
}

/**
 * Mobile-only (<1024px) half-tucked draggable right-edge trigger that fans out
 * into a GPU-animated semicircle radial menu with staggered spring motion.
 */
export function MobileRadialMenu({ items, hidden = false }: MobileRadialMenuProps) {
  const [open, setOpen] = useState(false);
  const [viewport, setViewport] = useState(readViewport);
  const [dockRatio, setDockRatio] = useState<number>(readInitialDockRatio);
  const [dragY, setDragY] = useState<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const onResize = () => setViewport(readViewport());
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    if (hidden && open) setOpen(false);
  }, [hidden, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const idleY = useMemo(() => dockYFromRatio(dockRatio, viewport.height), [dockRatio, viewport.height]);
  const currentY = dragY ?? idleY;

  const layout = useMemo(
    () =>
      computeSemicircleLayout({
        count: items.length,
        anchorY: currentY,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
      }),
    [items.length, currentY, viewport.width, viewport.height],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (open || event.button !== 0) return;
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        originY: idleY,
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [idleY, open],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.abs(dy) >= DRAG_THRESHOLD_PX) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      const minY = 84;
      const maxY = Math.max(minY, viewport.height - 76);
      const nextY = Math.min(maxY, Math.max(minY, drag.originY + dy));
      setDragY(nextY);
    },
    [viewport.height],
  );

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // ignore if already released
      }
      if (drag.moved) {
        suppressClickRef.current = true;
        const dy = event.clientY - drag.startY;
        const nextRatio = clampDockRatio((drag.originY + dy) / Math.max(240, viewport.height));
        setDockRatio(nextRatio);
        saveDockRatio(nextRatio);
        setDragY(null);
      }
    },
    [viewport.height],
  );

  const handleHubClick = useCallback(() => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setOpen((prev) => !prev);
  }, []);

  const handleItemClick = useCallback((item: RadialMenuItem) => {
    setOpen(false);
    item.onSelect();
  }, []);

  const isDragging = dragY !== null;
  const hubStyle: CSSProperties = {
    top: `${open ? layout.hubY : currentY}px`,
  };
  const anchorStyle: CSSProperties = {
    left: `${layout.hubX}px`,
    top: `${layout.hubY}px`,
  };
  const ringStyle: CSSProperties = {
    width: `${layout.radius * 2}px`,
    height: `${layout.radius * 2}px`,
  };

  return (
    <div
      className={`radial-root${open ? ' is-open' : ''}${hidden ? ' is-hidden' : ''}${isDragging ? ' is-dragging' : ''}`}
      aria-hidden={hidden || undefined}
    >
      <div className="radial-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="radial-anchor" style={anchorStyle}>
        <div className="radial-ring-guide" style={ringStyle} aria-hidden="true" />
        <div className="radial-items" role="menu" aria-label="快捷阅读菜单">
          {items.map((item, index) => {
            const pt = layout.items[index];
            if (!pt) return null;
            const openDelay = index * 28;
            const closeDelay = (items.length - 1 - index) * 16;
            const itemStyle = {
              '--dx': `${pt.dx}px`,
              '--dy': `${pt.dy}px`,
              '--open-delay': `${openDelay}ms`,
              '--close-delay': `${closeDelay}ms`,
            } as CSSProperties;

            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                tabIndex={open ? 0 : -1}
                className={`radial-item${item.accent ? ' is-accent' : ''}`}
                style={itemStyle}
                aria-label={item.badge && item.badge > 0 ? `${item.label}（${item.badge}）` : item.label}
                onClick={() => handleItemClick(item)}
              >
                <span className="radial-circle">
                  {item.icon}
                  {item.badge && item.badge > 0 ? (
                    <span className="radial-badge">{item.badge > 99 ? '99+' : item.badge}</span>
                  ) : null}
                </span>
                <span className="radial-label">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        className="radial-hub"
        style={hubStyle}
        aria-label={open ? '收起快捷菜单' : '展开快捷菜单'}
        aria-expanded={open}
        aria-haspopup="menu"
        tabIndex={hidden ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleHubClick}
      >
        <span className="radial-hub-dot" aria-hidden="true" />
        <span className="radial-hub-glyph radial-hub-glyph-closed" aria-hidden="true">
          <ChevronLeft size={17} strokeWidth={2.2} />
        </span>
        <span className="radial-hub-glyph radial-hub-glyph-open" aria-hidden="true">
          <X size={21} strokeWidth={2.2} />
        </span>
      </button>
    </div>
  );
}
