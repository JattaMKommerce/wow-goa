import React from 'react';
import { BedDouble, Plane } from 'lucide-react';

// "Hold on, we're fetching … for you" box shown while live flights / hotels load.
export default function FetchingLoader({ kind = 'flights', note = '' }) {
  const Icon = kind === 'hotels' ? BedDouble : Plane;
  return (
    <div className="wg-fetching text-center py-5 my-2 border rounded-4 bg-white" role="status" aria-live="polite">
      <style>{`
        .wg-fetching-ic { display: inline-flex; width: 84px; height: 84px; border-radius: 50%; align-items: center; justify-content: center;
          background: #FFF3E0; color: #EA580C; animation: wgFloat 1.6s ease-in-out infinite; }
        @keyframes wgFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
        .wg-fetching-bar { width: 220px; height: 4px; border-radius: 4px; background: #f1f5f9; margin: 16px auto 0; overflow: hidden; position: relative; }
        .wg-fetching-bar::after { content: ''; position: absolute; left: -40%; width: 40%; height: 100%; border-radius: 4px;
          background: linear-gradient(90deg, #F5C518, #F97316); animation: wgSlide 1.2s ease-in-out infinite; }
        @keyframes wgSlide { 0% { left: -40%; } 100% { left: 100%; } }
        @media (prefers-reduced-motion: reduce) { .wg-fetching-ic, .wg-fetching-bar::after { animation: none; } }
      `}</style>
      <span className="wg-fetching-ic"><Icon size={38} /></span>
      <div className="fw-bold fs-5 text-dark mt-3">Hold on, we&apos;re fetching {kind} for you</div>
      {note && <div className="small text-muted mt-1">{note}</div>}
      <div className="wg-fetching-bar" />
    </div>
  );
}
