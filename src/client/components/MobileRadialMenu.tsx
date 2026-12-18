import { LayoutGrid, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  clampDockRatio,
  computeSemicircleLayout,
  DEFAULT_DOCK_RATIO,
  dockXForSide,
  dockYFromRatio,
  resolveDockSide,
  type DockSide,
} from './mobile-radial-layout';

const DOCK_RATIO_KEY = 'any-reader:radial-dock-ratio';
const DOCK_SIDE_KEY = 'any-reader:radial-dock-side';
const DRAG_THRESHOLD_PX = 7;
const IDLE_PEEK_MS = 2500;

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

function readInitialDockSide(): DockSide {
  try {
    const raw = window.localStorage.getItem(DOCK_SIDE_KEY);
    if (raw === 'left' || raw === 'right') return raw;
  } catch {
    // ignore unavailable storage
  }
  return 'right';
}

function saveDockPosition(side: DockSide, ratio: number): void {
  try {
    window.localStorage.setItem(DOCK_SIDE_KEY, side);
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
 * Mobile-only (<1024px) full-circle floating orb with free 2D drag, magnetic
 * left/right edge docking, calm edge-peek when idle, and a mirrored GPU-animated
 * semicircle radial menu.
 */
export function MobileRadialMenu({ items, hidden = false }: MobileRadialMenuProps) {
  const [open, setOpen] = useState(false);
  const [viewport, setViewport] = useState(readViewport);
  const [dockSide, setDockSide] = useState<DockSide>(readInitialDockSide);
  const [dockRatio, setDockRatio] = useState<number>(readInitialDockRatio);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [peeking, setPeeking] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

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

  // Gently tuck ~36% into the docked edge after 2.5s of inactivity so reading stays clear.
  useEffect(() => {
    if (open || hidden || dragPos !== null) {
      setPeeking(false);
      return;
    }
    const timer = window.setTimeout(() => setPeeking(true), IDLE_PEEK_MS);
    return () => window.clearTimeout(timer);
  }, [open, hidden, dragPos, dockSide, dockRatio]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const dockedX = useMemo(() => dockXForSide(dockSide, viewport.width), [dockSide, viewport.width]);
  const dockedY = useMemo(() => dockYFromRatio(dockRatio, viewport.height), [dockRatio, viewport.height]);
  const currentX = dragPos?.x ?? dockedX;
  const currentY = dragPos?.y ?? dockedY;

  const layout = useMemo(
    () =>
      computeSemicircleLayout({
        count: items.length,
        anchorY: currentY,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        side: dockSide,
      }),
    [items.length, currentY, viewport.width, viewport.height, dockSide],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (open || event.button !== 0) return;
      setPeeking(false);
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: dockedX,
        originY: dockedY,
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [dockedX, dockedY, open],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      const minX = 24;
      const maxX = Math.max(minX, viewport.width - 24);
      const minY = 76;
      const maxY = Math.max(minY, viewport.height - 68);
      setDragPos({
        x: Math.min(maxX, Math.max(minX, drag.originX + dx)),
        y: Math.min(maxY, Math.max(minY, drag.originY + dy)),
      });
    },
    [viewport.height, viewport.width],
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
        suppressClickUntilRef.current = Date.now() + 250;
        const finalX = drag.originX + (event.clientX - drag.startX);
        const finalY = drag.originY + (event.clientY - drag.startY);
        const nextSide = resolveDockSide(finalX, viewport.width);
        const nextRatio = clampDockRatio(finalY / Math.max(240, viewport.height));
        setDockSide(nextSide);
        setDockRatio(nextRatio);
        saveDockPosition(nextSide, nextRatio);
        setDragPos(null);
      }
    },
    [viewport.height, viewport.width],
  );

  const handleHubClick = useCallback(() => {
    if (Date.now() < suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0;
      return;
    }
    setPeeking(false);
    setOpen((prev) => !prev);
  }, []);

  const handleItemClick = useCallback((item: RadialMenuItem) => {
    setOpen(false);
    item.onSelect();
  }, []);

  const isDragging = dragPos !== null;
  const hubStyle: CSSProperties = {
    left: `${open ? layout.hubX : currentX}px`,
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
      className={`radial-root${open ? ' is-open' : ''}${hidden ? ' is-hidden' : ''}${isDragging ? ' is-dragging' : ''}${peeking ? ' is-peeking' : ''}`}
      data-side={dockSide}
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
        <span className="radial-hub-glyph radial-hub-glyph-closed" aria-hidden="true">
          <LayoutGrid size={18} strokeWidth={2} />
        </span>
        <span className="radial-hub-glyph radial-hub-glyph-open" aria-hidden="true">
          <X size={21} strokeWidth={2.2} />
        </span>
      </button>
    </div>
  );
}
