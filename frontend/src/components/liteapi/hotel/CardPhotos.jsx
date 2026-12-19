import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, Images } from 'lucide-react';
import * as api from '../../../services/api';
import Thumb from './Thumb';

const DOTS = 5; // dots under the photo (like a phone gallery)
const memo = new Map(); // hotel id -> { photos, count, liked } (this page visit)
const waiting = new Map(); // hotel id -> promise (one request per hotel)
const EMPTY = { photos: [], count: 0, liked: [] };

/** The card's extra facts (photos, photo count, what guests liked), loaded once per hotel. */
export function loadCardInfo(id) {
  if (memo.has(id)) return Promise.resolve(memo.get(id));
  if (waiting.has(id)) return waiting.get(id);
  const p = api.liteapiHotelCard(id).then((res) => {
    const info = res && res.success
      ? { photos: res.photos || [], count: Number(res.photo_count) || 0, liked: res.liked || [] }
      : EMPTY;
    memo.set(id, info);
    return info;
  }).catch(() => EMPTY).finally(() => waiting.delete(id));
  waiting.set(id, p);
  return p;
}

/**
 * Photo slider on a results card. The search list has one photo per stay; when the card comes into view
 * its other photos and the photo count are loaded from the hotel's stored data (no price call).
 * children = tags over the photo. extra = elements beside it (the heart). onInfo(id, info) = facts loaded.
 * onPhotos = open the hotel's photo page.
 */
export default function CardPhotos({ hotel, label, onOpen, onPhotos, onInfo, children, extra }) {
  const first = hotel.photo ? [hotel.photo] : [];
  const [info, setInfo] = useState(() => memo.get(hotel.id) || null);
  const [i, setI] = useState(0);
  const box = useRef(null);
  const touch = useRef(null);
  const swiped = useRef(false);
  const infoCb = useRef(onInfo);
  infoCb.current = onInfo;

  const listOf = (x) => [...new Set([...first, ...(x ? x.photos : [])])].slice(0, 10);
  const photos = listOf(info);
  const n = photos.length;

  // Load when the card is (nearly) on screen.
  useEffect(() => {
    let off = false;
    const got = (x) => { if (off) return; setInfo(x); if (infoCb.current) infoCb.current(hotel.id, x); };
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') { loadCardInfo(hotel.id).then(got); return () => { off = true; }; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); loadCardInfo(hotel.id).then(got); }
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => { off = true; io.disconnect(); };
  }, [hotel.id]);

  const go = (d) => {
    const run = (list) => { const m = list.length; if (m > 1) setI((x) => (x + d + m) % m); };
    if (info) run(photos); else loadCardInfo(hotel.id).then((x) => { setInfo(x); run(listOf(x)); });
  };
  const nav = (d) => (e) => { e.preventDefault(); e.stopPropagation(); go(d); };

  const onTouchStart = (e) => { touch.current = e.touches[0].clientX; swiped.current = false; };
  const onTouchEnd = (e) => {
    if (touch.current == null) return;
    const dx = e.changedTouches[0].clientX - touch.current;
    touch.current = null;
    if (Math.abs(dx) > 40) { swiped.current = true; go(dx < 0 ? 1 : -1); }
  };
  const open = () => { if (swiped.current) { swiped.current = false; return; } onOpen(); };

  const src = photos[i] || '';
  const count = info && info.count ? info.count : 0;
  // 5 dots; the current one moves along, the edge dots shrink when there are more photos beyond them
  const start = Math.max(0, Math.min(i - 2, n - DOTS));
  const dots = Array.from({ length: Math.min(DOTS, n) }, (_, k) => start + k);
  const dotClass = (k) => {
    if (k === i) return 'on';
    if ((k === start && start > 0) || (k === start + DOTS - 1 && k < n - 1)) return 'sm';
    return '';
  };
  return (
    <div className="wgh-card-ph" ref={box} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <button type="button" className="wgh-card-photo" onClick={open} aria-label={label}>
        {src ? (
          <Thumb key={src} src={src} w={640} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} />
        ) : (
          <span className="wgh-noimg"><ImageOff size={28} /></span>
        )}
        {children}
      </button>
      {n > 1 && (
        <>
          <button type="button" className="wgh-ph-nav l" onClick={nav(-1)} aria-label="Previous photo"><ChevronLeft size={18} /></button>
          <button type="button" className="wgh-ph-nav r" onClick={nav(1)} aria-label="Next photo"><ChevronRight size={18} /></button>
        </>
      )}
      <div className="wgh-ph-foot">
        {n > 1 ? (
          <span className="wgh-ph-dots" aria-label={`Photo ${i + 1} of ${n}`}>
            {dots.map((k) => <i key={k} className={dotClass(k)} />)}
          </span>
        ) : <span />}
        {onPhotos && count > 0 && (
          <button type="button" className="wgh-ph-all" onClick={(e) => { e.stopPropagation(); onPhotos(); }} aria-label={`See all ${count} photos of ${hotel.name}`}>
            <Images size={13} /> {count} Photos <ChevronRight size={14} />
          </button>
        )}
      </div>
      {extra}
    </div>
  );
}
