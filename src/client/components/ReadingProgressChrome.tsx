import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface ReadingProgressChromeProps {
  docKey: string | null;
  active: boolean;
}

/** Subtle 2px scroll-progress bar and floating back-to-top button for long documents. */
export function ReadingProgressChrome({ docKey, active }: ReadingProgressChromeProps) {
  const [ratio, setRatio] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [showTop, setShowTop] = useState(false);

  useEffect(() => {
    setRatio(0);
    setScrollable(false);
    setShowTop(false);
    if (!active || !docKey) return;
    const scroller = document.querySelector<HTMLElement>('.article-scroll');
    if (!scroller) return;

    let frame: number | null = null;
    const update = () => {
      frame = null;
      const max = scroller.scrollHeight - scroller.clientHeight;
      if (max <= 100) {
        setScrollable(false);
        setRatio(0);
        setShowTop(false);
        return;
      }
      setScrollable(true);
      setRatio(Math.min(1, Math.max(0, scroller.scrollTop / max)));
      setShowTop(scroller.scrollTop > Math.max(480, scroller.clientHeight * 1.4));
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    const timer = window.setTimeout(update, 300);
    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [active, docKey]);

  const scrollToTop = () => {
    const scroller = document.querySelector<HTMLElement>('.article-scroll');
    scroller?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {scrollable ? (
        <div className="reading-progress-track" aria-hidden="true">
          <div className="reading-progress-bar" style={{ transform: `scaleX(${ratio})` }} />
        </div>
      ) : null}
      {showTop ? (
        <button
          type="button"
          className="back-to-top-btn"
          aria-label="回到顶部"
          title="回到顶部"
          onClick={scrollToTop}
        >
          <ArrowUp size={16} aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}
