import React, { useEffect, useRef, useState } from 'react';

/**
 * A wide table with a sideways scroll bar on TOP as well as at the bottom, so staff can move left/right
 * without first scrolling down to the end of a long list. The top bar shows only when the table is wider
 * than its box, and the two bars always move together.
 * Use in place of <div className="table-responsive">…</div>.
 */
export default function TopScrollTable({ children, className = '' }) {
  const top = useRef(null);
  const body = useRef(null);
  const [width, setWidth] = useState(0);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    const b = body.current;
    if (!b) return undefined;
    const measure = () => { setWidth(b.scrollWidth); setWide(b.scrollWidth > b.clientWidth + 1); };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) { ro.observe(b); if (b.firstElementChild) ro.observe(b.firstElementChild); }
    window.addEventListener('resize', measure);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [children]);

  // Keep both bars in step (the echo scroll finds equal positions and stops there).
  const follow = (from, to) => () => {
    if (from.current && to.current && Math.abs(to.current.scrollLeft - from.current.scrollLeft) > 0.5) {
      to.current.scrollLeft = from.current.scrollLeft;
    }
  };

  return (
    <>
      <div ref={top} onScroll={follow(top, body)} aria-hidden="true"
        style={{ overflowX: 'auto', overflowY: 'hidden', height: 14, display: wide ? 'block' : 'none' }}>
        <div style={{ width, height: 1 }} />
      </div>
      <div ref={body} onScroll={follow(body, top)} className={`table-responsive ${className}`.trim()}>
        {children}
      </div>
    </>
  );
}
