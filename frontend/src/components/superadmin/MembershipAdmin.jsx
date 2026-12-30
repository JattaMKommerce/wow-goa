import React, { useCallback, useEffect, useState } from 'react';
import { Crown, EyeOff, Eye, Loader2, Pin, RefreshCw, Save, ShieldOff, UserCheck } from 'lucide-react';
import * as api from '../../services/api';
import '../../pages/membership/membership.css';

/**
 * Super Admin > Membership & Community.
 *   Members: every membership (paid, free, cancelled), totals; Super Admin can give a free one or cancel.
 *   Plans + Settings (Super Admin only): prices, GST, length, Jenny questions a day, who can read / post.
 *   Community: reports, recent posts, hide / show, pin, block.
 * Refunds are never automatic: cancel here, refund by hand in Razorpay.
 */
const money = (cur, v) => (cur === 'USD' ? '$' : '₹') + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const day = (s) => String(s || '').slice(0, 10);

export default function MembershipAdmin({ defaultTab = 'members' }) {
  const [tab, setTab] = useState(defaultTab);
  return (
    <div className="wgm wgma" style={{ background: 'transparent', minHeight: 0, padding: 0 }}>
      <div className="wgm-tabs" role="tablist">
        {[['members', 'Members'], ['plans', 'Plans'], ['settings', 'Settings'], ['community', 'Community']].map(([id, label]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'community' ? <CommunityAdmin /> : <MemberAdmin tab={tab} />}
    </div>
  );
}

function MemberAdmin({ tab }) {
  const [res, setRes] = useState(null);
  const [q, setQ] = useState('');
  const load = useCallback((search = '') => api.memberAdminList(search).then(setRes), []);
  useEffect(() => { load(); }, [load]);
  if (!res) return <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading…</div>;
  if (!res.success) return <div className="wgm-msg">{res.error || 'Could not load.'}</div>;
  if (tab === 'plans') return <PlansAdmin plans={res.plans} canEdit={res.super} onSaved={() => load(q)} />;
  if (tab === 'settings') return <SettingsAdmin settings={res.settings} canEdit={res.super} onSaved={() => load(q)} />;
  const running = res.members.filter((m) => m.running).length;
  return (
    <>
      <div className="grid" style={{ marginBottom: 14 }}>
        <div className="wgm-card"><div className="wgm-muted">Running memberships</div><b style={{ fontSize: 26 }}>{running}</b></div>
        {(res.totals || []).map((t) => <div key={t.currency} className="wgm-card"><div className="wgm-muted">Paid ({t.currency})</div><b style={{ fontSize: 26 }}>{money(t.currency, t.s)}</b><div className="wgm-muted">{t.n} payments</div></div>)}
      </div>
      {res.super && <GrantBox plans={res.plans} onDone={() => load(q)} />}
      <div className="wgm-card" style={{ marginTop: 14 }}>
        <form style={{ display: 'flex', gap: 8, marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); load(q.trim()); }}>
          <input className="wgm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, email or MEM- number" />
          <button type="submit" className="wgm-btn sm">Search</button>
          <button type="button" className="wgm-btn sm" onClick={() => load(q.trim())} aria-label="Refresh"><RefreshCw size={14} /></button>
        </form>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>Member</th><th>Plan</th><th>Valid</th><th>Paid</th><th>Status</th><th /></tr></thead>
            <tbody>
              {res.members.map((m) => (
                <tr key={m.id}>
                  <td><b>{m.name}</b><div className="wgm-muted">{m.phone}{m.email ? ` · ${m.email}` : ''}</div><div className="wgm-muted" style={{ fontSize: 11 }}>{m.id}</div></td>
                  <td>{m.vip && <Crown size={13} color="#C9962B" style={{ verticalAlign: -2, marginRight: 3 }} />}{m.plan_name}<div className="wgm-muted">{m.hannah_daily} Jenny/day</div></td>
                  <td>{day(m.starts_at)} → {day(m.ends_at)}</td>
                  <td>{money(m.currency, m.amount)}{m.gst_amount > 0 && <div className="wgm-muted">GST {money(m.currency, m.gst_amount)}</div>}<div className="wgm-muted" style={{ fontSize: 11 }}>{m.payment_id}</div></td>
                  <td>{m.status === 'cancelled' ? <span className="wgm-chip" style={{ background: '#FEE2E2', color: '#B91C1C' }}>Cancelled</span>
                    : m.running ? <span className="wgm-chip" style={{ background: '#DCFCE7', color: '#15803D' }}>Running</span>
                      : new Date(m.starts_at.replace(' ', 'T') + 'Z') > new Date() ? <span className="wgm-chip">Starts later</span> : <span className="wgm-chip">Ended</span>}
                    {m.note && <div className="wgm-muted" style={{ fontSize: 11, maxWidth: 220 }}>{m.note}</div>}</td>
                  <td>{res.super && m.status === 'active' && (
                    <button type="button" className="wgm-btn sm" onClick={async () => {
                      const note = window.prompt('Why is this membership cancelled? (Any refund is done by hand in Razorpay. Unused Member credit is taken back.)');
                      if (!note) return;
                      const r = await api.memberAdminCancel(m.id, note);
                      if (!r.success) window.alert(r.error || 'Could not cancel.');
                      else { if (r.credit_removed_inr > 0) window.alert(`Cancelled. ₹${r.credit_removed_inr} unused Member credit was taken back from their wallet.`); load(q); }
                    }}>Cancel</button>)}</td>
                </tr>
              ))}
              {!res.members.length && <tr><td colSpan={6} className="wgm-muted">No memberships yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function GrantBox({ plans, onDone }) {
  const [f, setF] = useState({ email: '', phone: '', name: '', plan_id: plans[0]?.id || '', note: '' });
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <details className="wgm-card">
      <summary style={{ fontWeight: 800, cursor: 'pointer' }}><UserCheck size={15} style={{ verticalAlign: -3, marginRight: 5 }} />Give a free membership (staff, partners, giveaways)</summary>
      <div className="grid" style={{ marginTop: 10 }}>
        <input className="wgm-input" type="email" placeholder="Email they sign in with" value={f.email} onChange={set('email')} />
        <input className="wgm-input" placeholder="Mobile (optional)" value={f.phone} onChange={set('phone')} />
        <input className="wgm-input" placeholder="Name" value={f.name} onChange={set('name')} />
        <select className="wgm-select" value={f.plan_id} onChange={set('plan_id')}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.audience === 'IN' ? 'India' : 'Intl'})</option>)}</select>
        <input className="wgm-input" placeholder="Why (for the records)" value={f.note} onChange={set('note')} />
      </div>
      {msg && <div className="wgm-msg info" style={{ marginTop: 8 }}>{msg}</div>}
      <button type="button" className="wgm-btn go sm" style={{ marginTop: 10 }} onClick={async () => {
        const r = await api.memberAdminGrant(f);
        if (!r.success) { setMsg(r.error || 'Could not save.'); return; }
        setMsg(`Done: ${r.id}. They get it when they sign in with ${f.email}.`);
        setF((x) => ({ ...x, email: '', phone: '', name: '', note: '' }));
        onDone();
      }}>Give membership</button>
    </details>
  );
}

function PlansAdmin({ plans, canEdit, onSaved }) {
  const blank = { id: '', name: '', audience: 'IN', currency: 'INR', price: '', gst_percent: 18, gst_included: true, months: 1, hannah_daily: 60, vip: false, perks: [], sort: 10, active: true };
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState('');
  const save = async () => {
    setMsg('');
    const r = await api.memberAdminPlanSave({ ...edit, perks: String(edit.perksText ?? (edit.perks || []).join('\n')).split('\n') });
    if (!r.success) { setMsg(r.error || 'Could not save.'); return; }
    setEdit(null); onSaved();
  };
  const set = (k, v) => setEdit((x) => ({ ...x, [k]: v }));
  return (
    <div className="wgm-card">
      {!canEdit && <div className="wgm-msg info" style={{ marginBottom: 10 }}>Only the Super Admin can change plans.</div>}
      <table>
        <thead><tr><th>Plan</th><th>Shown to</th><th>Price</th><th>GST</th><th>Length</th><th>Jenny/day</th><th>On sale</th><th /></tr></thead>
        <tbody>
          {plans.map((p) => (
            <tr key={p.id}>
              <td><b>{p.vip && <Crown size={13} color="#C9962B" style={{ verticalAlign: -2, marginRight: 3 }} />}{p.name}</b><div className="wgm-muted" style={{ fontSize: 11 }}>{p.id}</div></td>
              <td>{p.audience === 'IN' ? 'India (₹)' : 'International ($)'}</td>
              <td>{money(p.currency, p.price)}<div className="wgm-muted">customer pays {money(p.currency, p.total)}</div></td>
              <td>{p.gst_percent > 0 ? `${p.gst_percent}% ${p.gst_included ? 'included' : 'added'}` : '—'}</td>
              <td>{p.months} month{p.months > 1 ? 's' : ''}</td>
              <td>{p.hannah_daily}</td>
              <td>{p.active ? 'Yes' : 'No'}</td>
              <td>{canEdit && <button type="button" className="wgm-btn sm" onClick={() => setEdit({ ...p, perksText: (p.perks || []).join('\n') })}>Edit</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && !edit && <button type="button" className="wgm-btn sm" style={{ marginTop: 10 }} onClick={() => setEdit({ ...blank, perksText: '', isNew: true })}>+ New plan</button>}
      {edit && (
        <div style={{ marginTop: 14, borderTop: '1px solid #F1E9DA', paddingTop: 12 }}>
          <div className="grid">
            <label>Code<input className="wgm-input" value={edit.id} disabled={!edit.isNew} onChange={(e) => set('id', e.target.value)} placeholder="in_6m" /></label>
            <label>Name<input className="wgm-input" value={edit.name} onChange={(e) => set('name', e.target.value)} /></label>
            <label>Shown to<select className="wgm-select" value={edit.audience} onChange={(e) => set('audience', e.target.value)}><option value="IN">India</option><option value="INTL">International</option></select></label>
            <label>Currency<select className="wgm-select" value={edit.currency} onChange={(e) => set('currency', e.target.value)}><option>INR</option><option>USD</option></select></label>
            <label>Price<input className="wgm-input" type="number" min="1" value={edit.price} onChange={(e) => set('price', e.target.value)} /></label>
            <label>GST %<input className="wgm-input" type="number" min="0" max="28" value={edit.gst_percent} onChange={(e) => set('gst_percent', e.target.value)} /></label>
            <label>GST<select className="wgm-select" value={edit.gst_included ? '1' : '0'} onChange={(e) => set('gst_included', e.target.value === '1')}><option value="1">Included in price</option><option value="0">Added on top</option></select></label>
            <label>Months<input className="wgm-input" type="number" min="1" max="60" value={edit.months} onChange={(e) => set('months', e.target.value)} /></label>
            <label>Jenny questions / day<input className="wgm-input" type="number" min="1" value={edit.hannah_daily} onChange={(e) => set('hannah_daily', e.target.value)} /></label>
            <label>Order<input className="wgm-input" type="number" value={edit.sort} onChange={(e) => set('sort', e.target.value)} /></label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!edit.vip} onChange={(e) => set('vip', e.target.checked)} />VIP plan</label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!edit.active} onChange={(e) => set('active', e.target.checked)} />On sale</label>
          </div>
          <label className="wgm-label">What members get (one per line)</label>
          <textarea className="wgm-text" style={{ minHeight: 90 }} value={edit.perksText} onChange={(e) => set('perksText', e.target.value)} />
          {msg && <div className="wgm-msg" style={{ marginTop: 8 }}>{msg}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" className="wgm-btn go sm" onClick={save}><Save size={14} />Save plan</button>
            <button type="button" className="wgm-btn sm" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsAdmin({ settings, canEdit, onSaved }) {
  const [f, setF] = useState(settings);
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <div className="wgm-card">
      {!canEdit && <div className="wgm-msg info" style={{ marginBottom: 10 }}>Only the Super Admin can change these.</div>}
      <div className="grid">
        <label>Free Jenny questions a day (not members; 0 = members only)<input className="wgm-input" type="number" min="0" disabled={!canEdit} value={f.free_hannah_daily} onChange={set('free_hannah_daily')} /></label>
        <label>Who can read the Community<select className="wgm-select" disabled={!canEdit} value={f.community_read} onChange={set('community_read')}><option value="all">Everyone</option><option value="members">Members only</option></select></label>
        <label>Who can post and reply<select className="wgm-select" disabled={!canEdit} value={f.community_post} onChange={set('community_post')}><option value="members">Members only</option><option value="signed_in">Anyone signed in</option></select></label>
        <label>New posts a day, per person<input className="wgm-input" type="number" min="1" disabled={!canEdit} value={f.community_posts_daily} onChange={set('community_posts_daily')} /></label>
        <label>Replies a day, per person<input className="wgm-input" type="number" min="1" disabled={!canEdit} value={f.community_replies_daily} onChange={set('community_replies_daily')} /></label>
        <label>Member credit: % of the plan price put in the wallet when paid<input className="wgm-input" type="number" min="0" max="100" disabled={!canEdit} value={f.credit_percent ?? 50} onChange={set('credit_percent')} /></label>
        <label>Most Member credit one booking may use (% of the plan price)<input className="wgm-input" type="number" min="0" max="100" disabled={!canEdit} value={f.credit_booking_percent ?? 20} onChange={set('credit_booking_percent')} /></label>
      </div>
      <div className="wgm-muted" style={{ fontSize: 12, marginTop: 6 }}>Example with 50% and 20%: the ₹999 plan gives ₹499.50 credit, and each booking can use up to ₹199.80 of it. Changes apply to new memberships only.</div>
      {msg && <div className="wgm-msg info" style={{ marginTop: 8 }}>{msg}</div>}
      {canEdit && <button type="button" className="wgm-btn go sm" style={{ marginTop: 12 }} onClick={async () => {
        const r = await api.memberAdminSettingsSave(f);
        setMsg(r.success ? 'Saved.' : (r.error || 'Could not save.'));
        if (r.success) onSaved();
      }}><Save size={14} />Save settings</button>}
    </div>
  );
}

function CommunityAdmin() {
  const [status, setStatus] = useState('open');
  const [res, setRes] = useState(null);
  const load = useCallback(() => api.communityAdminReports(status).then(setRes), [status]);
  useEffect(() => { setRes(null); load(); }, [load]);
  const act = async (p) => { const r = await p; if (!r.success) window.alert(r.error || 'Could not do that.'); load(); };
  const block = (userId, name) => {
    const reason = window.prompt(`Block ${name} from posting? Write why (for the records):`);
    if (!reason) return;
    act(api.communityAdminBlock({ user_id: userId, blocked: true, reason, hide_all: window.confirm('Also hide everything they posted?') }));
  };
  if (!res) return <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading…</div>;
  if (!res.success) return <div className="wgm-msg">{res.error || 'Could not load.'}</div>;
  return (
    <>
      <div className="wgm-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <h4>Reports</h4>
          <div className="wgm-tabs" style={{ margin: 0 }}>
            <button type="button" className={status === 'open' ? 'on' : ''} onClick={() => setStatus('open')}>Open</button>
            <button type="button" className={status === 'closed' ? 'on' : ''} onClick={() => setStatus('closed')}>Closed</button>
          </div>
        </div>
        {!res.reports.length && <div className="wgm-muted">No {status} reports.</div>}
        {res.reports.map((r) => (
          <div key={r.id} className="wgc-reply">
            <div className="wgc-meta"><span className="wgm-chip">{r.kind}</span><b>{r.author}</b><span>· reported {day(r.created_at)}: “{r.reason}”</span><span className="wgm-chip">{r.target_status}</span></div>
            {r.title && <div style={{ fontWeight: 800, marginTop: 4 }}>{r.title}</div>}
            <div className="b">{r.body}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              {r.target_status === 'visible' && <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminSetStatus(r.kind, r.target_id, 'hidden'))}><EyeOff size={13} />Hide</button>}
              {r.target_status === 'hidden' && <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminSetStatus(r.kind, r.target_id, 'visible'))}><Eye size={13} />Show again</button>}
              {r.author_id && <button type="button" className="wgm-btn sm" onClick={() => block(r.author_id, r.author)}><ShieldOff size={13} />Block author</button>}
              {r.post_id && <a className="wgm-btn sm" href={`/community/${r.post_id}`} target="_blank" rel="noreferrer">Open</a>}
              {status === 'open' && <button type="button" className="wgm-btn sm dark" onClick={() => act(api.communityAdminReportClose(r.id))}>Close report</button>}
            </div>
          </div>
        ))}
      </div>
      <div className="wgm-card" style={{ marginTop: 14 }}>
        <h4 style={{ marginBottom: 6 }}>Recent posts</h4>
        {!res.recent.length && <div className="wgm-muted">No posts yet.</div>}
        {res.recent.map((p) => (
          <div key={p.id} className="wgc-reply">
            <div className="wgc-meta"><span className="wgm-chip">{p.topic_name}</span><b>{p.author}</b><span>· {day(p.created_at)} · {p.replies} replies · {p.likes} likes</span>
              {p.status !== 'visible' && <span className="wgm-chip">{p.status}</span>}{p.pinned && <span className="wgm-chip"><Pin size={11} />Pinned</span>}</div>
            <div style={{ fontWeight: 800, marginTop: 4 }}>{p.title}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              {p.status === 'visible' ? <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminSetStatus('post', p.id, 'hidden'))}><EyeOff size={13} />Hide</button>
                : p.status === 'hidden' ? <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminSetStatus('post', p.id, 'visible'))}><Eye size={13} />Show</button> : null}
              <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminPin(p.id, !p.pinned))}><Pin size={13} />{p.pinned ? 'Unpin' : 'Pin to top'}</button>
              {!p.team && <button type="button" className="wgm-btn sm" onClick={() => block(p.user_id, p.author)}><ShieldOff size={13} />Block author</button>}
              <a className="wgm-btn sm" href={`/community/${p.id}`} target="_blank" rel="noreferrer">Open</a>
            </div>
          </div>
        ))}
      </div>
      <div className="wgm-card" style={{ marginTop: 14 }}>
        <h4 style={{ marginBottom: 6 }}>Blocked people</h4>
        {!res.blocked.length && <div className="wgm-muted">Nobody is blocked.</div>}
        {res.blocked.map((b) => (
          <div key={b.user_id} className="wgc-reply" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
            <div><b>{b.display_name}</b><div className="wgm-muted">{b.block_reason}</div></div>
            <button type="button" className="wgm-btn sm" onClick={() => act(api.communityAdminBlock({ user_id: b.user_id, blocked: false }))}>Unblock</button>
          </div>
        ))}
      </div>
      <div className="wgm-muted" style={{ fontSize: 12, marginTop: 10 }}>To reply as the WOW GOA Team, open a post on the website while signed in as staff.</div>
    </>
  );
}
