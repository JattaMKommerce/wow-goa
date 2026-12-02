import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Lock, MessageCircle, Send, ShieldCheck } from 'lucide-react';
import * as api from '../../services/api';
import { NAVY, ORANGE, fmtDT, fmtTime } from './GuideShared';

/**
 * Booking chat between the customer and the guide (WOW GOA support can join).
 * Phone numbers, e-mails, UPI IDs and links typed by the customer or guide are hidden by the server.
 * role: 'customer' | 'guide' | 'staff'.  asCustomer: send the customer's sign-in token.
 */
export default function GuideChat({ bookingId, role, asCustomer = false, height = 320, onRead }) {
  const [d, setD] = useState(null); const [err, setErr] = useState('');
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [note, setNote] = useState(null);
  const box = useRef(null); const lastCount = useRef(0);
  const load = useCallback(async () => {
    const r = await api.guideAction('guide_chat_list', { booking_id: bookingId }, asCustomer);
    if (r?.success) { setD(r); setErr(''); onRead?.(); } else setErr(r?.error || 'Could not load the chat.');
  }, [bookingId, asCustomer]); // eslint-disable-line
  useEffect(() => {
    let alive = true; let t = null;
    const tick = async () => { await load(); if (alive) t = setTimeout(tick, document.visibilityState === 'hidden' ? 30000 : 8000); };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [load]);
  // keep the newest message in view when new ones arrive
  useEffect(() => {
    const n = d?.messages?.length || 0;
    if (box.current && n !== lastCount.current) { box.current.scrollTop = box.current.scrollHeight; lastCount.current = n; }
  }, [d]);
  const send = async (e) => {
    e?.preventDefault?.();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setNote(null);
    const r = await api.guideAction('guide_chat_send', { booking_id: bookingId, body }, asCustomer);
    setBusy(false);
    if (r?.success) { setText(''); if (r.hidden > 0) setNote({ warn: true, text: r.message }); await load(); }
    else setNote({ warn: false, text: r?.error || 'Could not send.' });
  };
  const who = (from) => (from === role ? 'You' : d?.names?.[from] || from);
  const contact = d?.contact;
  return (
    <div className="border rounded-3 overflow-hidden" style={{ background: '#fff' }}>
      <div className="px-3 py-2 d-flex align-items-center gap-2" style={{ background: NAVY, color: '#fff' }}>
        <MessageCircle size={16} />
        <strong className="small">{role === 'customer' ? `Chat with ${d?.names?.guide || 'your guide'}` : role === 'guide' ? `Chat with ${d?.names?.customer || 'the customer'}` : 'Booking chat'}</strong>
        <span className="ms-auto small d-flex align-items-center gap-1" style={{ opacity: 0.85 }}><ShieldCheck size={13} />Protected by WOW GOA</span>
      </div>
      <div className="px-3 py-2 small" style={{ background: '#FFF7ED', color: '#9A3412', borderBottom: '1px solid #FED7AA' }}>
        {role === 'staff' ? 'Hidden contact details are shown to staff in grey under each message.'
          : <>For your safety, phone numbers, emails, UPI IDs and links are hidden in this chat. {role === 'customer' ? 'Pay only through WOW GOA.' : 'All payments go through WOW GOA.'}
            {contact && !contact.open && contact.opens_at && <> Phone numbers are shared from <strong>{fmtDT(contact.opens_at)}</strong>.</>}</>}
      </div>
      <div ref={box} style={{ height, overflowY: 'auto', background: '#F8FAFC' }} className="p-3" aria-live="polite">
        {!d && !err && <div className="text-center text-muted small py-4"><Loader2 size={16} className="spin" /></div>}
        {err && <div className="text-danger small">{err}</div>}
        {d && d.messages.length === 0 && <div className="text-center text-muted small py-4">No messages yet. {d.open ? 'Say hello and ask anything about the tour.' : ''}</div>}
        {d && d.messages.map((m) => {
          const mine = m.from === role; const staff = m.from === 'staff';
          return (
            <div key={m.id} className={`d-flex mb-2 ${mine ? 'justify-content-end' : 'justify-content-start'}`}>
              <div style={{ maxWidth: '82%' }}>
                <div className={`small mb-1 ${mine ? 'text-end' : ''}`} style={{ color: '#64748B', fontSize: 11 }}>{who(m.from)} · {fmtTime(m.at)}</div>
                <div className="px-3 py-2" style={{
                  borderRadius: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14,
                  background: staff ? NAVY : mine ? ORANGE : '#fff', color: staff || mine ? '#fff' : '#0F172A',
                  border: staff || mine ? 'none' : '1px solid #E2E8F0', borderBottomRightRadius: mine ? 4 : 14, borderBottomLeftRadius: mine ? 14 : 4,
                }}>{m.body}</div>
                {m.masked && <div className={`d-flex align-items-center gap-1 mt-1 ${mine ? 'justify-content-end' : ''}`} style={{ fontSize: 11, color: '#B45309' }}><Lock size={11} />Contact details hidden</div>}
                {m.original && <div className="mt-1 px-2 py-1 rounded" style={{ fontSize: 11, background: '#E2E8F0', color: '#334155', overflowWrap: 'anywhere' }}>Typed: {m.original}</div>}
              </div>
            </div>
          );
        })}
      </div>
      {note && <div className={`px-3 py-2 small ${note.warn ? 'text-warning-emphasis' : 'text-danger'}`} style={{ background: note.warn ? '#FFFBEB' : '#FEF2F2' }}>{note.text}</div>}
      {d && d.open ? (
        <form onSubmit={send} className="d-flex gap-2 p-2 border-top align-items-end">
          <textarea className="form-control form-control-sm" rows={1} maxLength={1000} value={text} placeholder={role === 'staff' ? 'Reply as WOW GOA support…' : 'Write a message…'}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            aria-label="Message" style={{ resize: 'none', minHeight: 38 }} />
          <button type="submit" className="btn btn-sm rounded-pill text-white px-3 d-flex align-items-center gap-1" style={{ background: ORANGE, height: 38 }} disabled={busy || !text.trim()} aria-label="Send">
            {busy ? <Loader2 size={14} className="spin" /> : <Send size={14} />}<span className="d-none d-sm-inline">Send</span>
          </button>
        </form>
      ) : d ? <div className="p-2 border-top small text-muted text-center">This chat is closed.</div> : null}
    </div>
  );
}

/** Button with an unread badge that opens the chat below it. */
export function ChatToggle({ booking, role, asCustomer = false, label }) {
  const [open, setOpen] = useState(false); const [unread, setUnread] = useState(booking?.chat?.unread || 0);
  useEffect(() => { setUnread(booking?.chat?.unread || 0); }, [booking?.chat?.unread]);
  if (!booking?.chat) return null;
  return (
    <div className="w-100">
      <button type="button" className="btn btn-sm rounded-pill d-inline-flex align-items-center gap-1" style={{ border: `1px solid ${NAVY}`, color: NAVY }} onClick={() => setOpen(!open)} aria-expanded={open}>
        <MessageCircle size={14} />{open ? 'Hide chat' : label || 'Chat'}
        {!open && unread > 0 && <span className="badge rounded-pill" style={{ background: ORANGE }}>{unread} new</span>}
      </button>
      {open && <div className="mt-2"><GuideChat bookingId={booking.id} role={role} asCustomer={asCustomer} onRead={() => setUnread(0)} /></div>}
    </div>
  );
}
