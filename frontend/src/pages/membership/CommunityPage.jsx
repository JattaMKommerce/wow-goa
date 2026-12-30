import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BadgeCheck, Crown, Flag, Heart, Loader2, Lock, MessageCircle, Pin, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import * as api from '../../services/api';
import './membership.css';
import CustomerSignIn from './CustomerSignIn';

/**
 * /community and /community/{post id} — the WOW GOA Community. Everyone can read (Super Admin can make it
 * members only); members post, reply and like. Names only: phone numbers, emails and links are hidden by the server.
 */
const ago = (s) => {
  // the server stores UTC times ("2026-12-29 08:20:00"): read them as UTC, not local time
  const raw = String(s || '').trim().replace(' ', 'T');
  const t = new Date(raw && !/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw + 'Z' : raw).getTime();
  if (Number.isNaN(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const postIdFromPath = () => { const m = /^\/community\/([a-z0-9-]+)/i.exec(window.location.pathname); return m ? m[1] : ''; };

function Who({ name, vip, team }) {
  return (
    <span className="wgc-meta" style={{ gap: 5 }}>
      <span className="who">{name}</span>
      {team ? <span className="wgm-chip team"><ShieldCheck size={11} />WOW GOA</span> : vip ? <span className="wgm-chip vip"><Crown size={11} />VIP</span> : <span className="wgm-chip mem"><BadgeCheck size={11} />Member</span>}
    </span>
  );
}

export default function CommunityPage({ onOpenLogin, onNavigate }) {
  const [postId, setPostId] = useState(postIdFromPath);
  const [me, setMe] = useState(null);
  const [topics, setTopics] = useState([]);
  const [askName, setAskName] = useState(false);
  const [writing, setWriting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const back = () => setPostId(postIdFromPath());
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const refreshMe = useCallback(() => api.communityMe().then((r) => { if (r.success) { setMe(r.me); setTopics(r.topics || []); } }), []);
  useEffect(() => { refreshMe(); }, [refreshMe]);

  const open = (id) => {
    const url = id ? `/community/${id}` : '/community';
    window.history.pushState({}, '', url);
    setPostId(id);
    window.scrollTo(0, 0);
  };
  const signIn = () => setSigningIn(true);   // customer sign-in (mobile + email code), not the staff login
  const goMember = () => (onNavigate ? onNavigate('/membership') : (window.location.href = '/membership'));
  // posting needs a name others can see; ask once
  const needPost = (then) => {
    if (!me?.can_post) return;
    if (me.needs_name) { setAskName(() => then); return; }
    then();
  };

  return (
    <div className="wgm">
      <div className="wgm-hero">
        <div className="in">
          <h1>WOW GOA Community</h1>
          <p>Ask questions, share tips and meet other travellers heading to Goa. Our team joins in too.</p>
        </div>
      </div>
      <div className="wgm-wrap">
        {me && !me.can_post && (
          <div className="wgc-banner">
            <div>
              {me.why === 'signin' && <>Want to join the conversation? <b>Sign in</b>{me.post_mode === 'members' ? ' and become a member' : ''} to post and reply.</>}
              {me.why === 'members' && <>Only <b>members</b> can post and reply. Join from ₹499 a month.</>}
              {me.why === 'blocked' && <>Your account cannot post in the Community. Please contact WOW GOA if you think this is a mistake.</>}
              {me.why === 'customer_only' && <>Please sign in with your customer account (mobile number) to post.</>}
            </div>
            {me.why === 'signin' && <button type="button" className="wgm-btn go sm" onClick={signIn}>Sign in</button>}
            {me.why === 'members' && <button type="button" className="wgm-btn go sm" onClick={goMember}><Crown size={14} />Become a member</button>}
          </div>
        )}
        {postId
          ? <PostView key={reloadKey} id={postId} me={me} onBack={() => open('')} needPost={needPost} signIn={signIn} />
          : <PostList key={reloadKey} me={me} topics={topics} onOpen={open} onWrite={() => needPost(() => setWriting(true))} goMember={goMember} />}
      </div>
      {askName && <NameBox suggest={me?.suggest_name || ''} onClose={() => setAskName(false)} onSaved={(m) => { setMe(m); const then = askName; setAskName(false); if (typeof then === 'function') then(); }} />}
      {signingIn && <CustomerSignIn onClose={() => setSigningIn(false)} onSignedIn={() => { setSigningIn(false); refreshMe(); setReloadKey((n) => n + 1); }} />}
      {writing && <Composer topics={topics} onClose={() => setWriting(false)} onPosted={(id) => { setWriting(false); open(id); }} />}
    </div>
  );
}

function PostList({ me, topics, onOpen, onWrite, goMember }) {
  const [topic, setTopic] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState(false);
  const [res, setRes] = useState(null);
  const [page, setPage] = useState(1);
  const [posts, setPosts] = useState([]);

  useEffect(() => {
    let on = true;
    setRes(null);
    if (page === 1) setPosts([]);   // a new filter: don't leave the old list on screen
    api.communityList({ topic, q: query, page, mine: mine ? 1 : '' }).then((r) => {
      if (!on) return;
      setRes(r);
      if (r.success) setPosts((old) => (page === 1 ? r.posts : [...old, ...r.posts]));
    });
    return () => { on = false; };
  }, [topic, query, page, mine]);
  useEffect(() => { setPage(1); }, [topic, query, mine]);

  const like = async (e, p) => {
    e.stopPropagation();
    const r = await api.communityLike(p.id);
    if (r.success) setPosts((list) => list.map((x) => (x.id === p.id ? { ...x, liked: r.liked, likes: r.likes } : x)));
  };

  if (res?.locked) {
    return (
      <div className="wgm-card" style={{ textAlign: 'center', padding: 30 }}>
        <Lock size={30} color="#C9962B" />
        <h3 style={{ marginTop: 8 }}>The Community is for members</h3>
        <p className="wgm-muted">Become a member to read and join the conversation.</p>
        <button type="button" className="wgm-btn go" onClick={goMember}><Crown size={15} />See membership plans</button>
      </div>
    );
  }
  return (
    <>
      <div className="wgc-top">
        <form className="search" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Search size={16} />
          <input className="wgm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the Community" aria-label="Search the Community" maxLength={60} />
        </form>
        {me?.signed_in && <button type="button" className={'wgm-btn sm' + (mine ? ' dark' : '')} onClick={() => setMine((v) => !v)}>My posts</button>}
        {me?.can_post && <button type="button" className="wgm-btn go" onClick={onWrite}><Plus size={16} />New post</button>}
      </div>
      <div className="wgc-topics" role="tablist" aria-label="Topics">
        <button type="button" className={!topic ? 'on' : ''} onClick={() => setTopic('')}>All topics</button>
        {topics.map((t) => <button type="button" key={t.id} className={topic === t.id ? 'on' : ''} onClick={() => setTopic(t.id)}>{t.name}</button>)}
      </div>
      {!res && page === 1 && <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading…</div>}
      {res && !res.success && <div className="wgm-msg">{res.error || 'Could not load the Community.'}</div>}
      {res?.success && !posts.length && (
        <div className="wgm-card" style={{ textAlign: 'center', padding: 28 }}>
          <MessageCircle size={30} color="#C9962B" />
          <h3 style={{ marginTop: 8 }}>{query || topic || mine ? 'Nothing here yet' : 'Be the first to start a conversation'}</h3>
          <p className="wgm-muted">{me?.can_post ? 'Ask a question or share a Goa tip.' : 'Posts from members will show here.'}</p>
        </div>
      )}
      <div className="wgc-list">
        {posts.map((p) => (
          <button type="button" key={p.id} className="wgc-post" onClick={() => onOpen(p.id)}>
            <div className="wgc-meta">
              {p.pinned && <span className="wgm-chip"><Pin size={11} />Pinned</span>}
              <span className="wgm-chip">{p.topic_name}</span>
              <Who name={p.author} vip={p.vip} team={p.team} />
              <span>· {ago(p.created_at)}</span>
              {p.status !== 'visible' && <span className="wgm-chip" style={{ background: '#FEE2E2', color: '#B91C1C' }}>Hidden by our team</span>}
            </div>
            <div className="t">{p.title}</div>
            <div className="b">{p.body}</div>
            <div className="wgc-foot">
              <span><MessageCircle size={14} />{p.replies} {p.replies === 1 ? 'reply' : 'replies'}</span>
              <span role="button" tabIndex={0} className={'wgc-like' + (p.liked ? ' on' : '')} onClick={(e) => like(e, p)} onKeyDown={(e) => { if (e.key === 'Enter') like(e, p); }} aria-label="Like">
                <Heart size={14} fill={p.liked ? 'currentColor' : 'none'} />{p.likes}
              </span>
            </div>
          </button>
        ))}
      </div>
      {res?.more && <div style={{ textAlign: 'center', marginTop: 14 }}><button type="button" className="wgm-btn" onClick={() => setPage((n) => n + 1)}>Show more</button></div>}
      <div className="wgc-rules" style={{ marginTop: 16 }}>Be kind and helpful. Phone numbers, emails and links are hidden automatically. Report anything that breaks the rules: our team checks every report.</div>
    </>
  );
}

function PostView({ id, me, onBack, needPost, signIn }) {
  const [res, setRes] = useState(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reporting, setReporting] = useState(null);
  const [flash, setFlash] = useState('');

  const load = useCallback(() => api.communityGet(id).then(setRes), [id]);
  useEffect(() => { setRes(null); load(); }, [load]);

  const send = () => needPost(async () => {
    setErr('');
    if (reply.trim().length < 2) { setErr('Please write your reply.'); return; }
    setBusy(true);
    const r = await api.communityReply(id, reply.trim());
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not send your reply.'); return; }
    setReply('');
    load();
  });
  const like = async () => {
    if (!me?.signed_in) { signIn(); return; }
    const r = await api.communityLike(id);
    if (r.success) setRes((x) => ({ ...x, post: { ...x.post, liked: r.liked, likes: r.likes } }));
  };
  const remove = async (kind, target) => {
    if (!window.confirm(kind === 'post' ? 'Delete your post?' : 'Delete your reply?')) return;
    const r = await api.communityDeleteOwn(kind, target);
    if (!r.success) { setErr(r.error || 'Could not delete.'); return; }
    if (kind === 'post') onBack(); else load();
  };

  if (!res) return <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading…</div>;
  if (!res.success) {
    return (
      <>
        <button type="button" className="wgm-btn sm" onClick={onBack} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All posts</button>
        <div className="wgm-msg">{res.error || 'This post is not available.'}</div>
      </>
    );
  }
  const p = res.post;
  return (
    <>
      <button type="button" className="wgm-btn sm" onClick={onBack} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All posts</button>
      <div className="wgm-card wgc-full">
        <div className="wgc-meta">
          <span className="wgm-chip">{p.topic_name}</span>
          <Who name={p.author} vip={p.vip} team={p.team} />
          <span>· {ago(p.created_at)}</span>
        </div>
        <h2 style={{ fontSize: 22, marginTop: 8 }}>{p.title}</h2>
        <div className="body">{p.body}</div>
        <div className="wgc-foot" style={{ alignItems: 'center' }}>
          <button type="button" className={'wgc-like' + (p.liked ? ' on' : '')} onClick={like}><Heart size={15} fill={p.liked ? 'currentColor' : 'none'} />{p.likes} like{p.likes === 1 ? '' : 's'}</button>
          {me?.signed_in && !p.mine && <button type="button" className="wgc-mini" onClick={() => setReporting({ kind: 'post', id: p.id })}><Flag size={13} />Report</button>}
          {p.mine && <button type="button" className="wgc-mini" onClick={() => remove('post', p.id)}><Trash2 size={13} />Delete</button>}
        </div>
        {flash && <div className="wgm-msg ok" style={{ marginTop: 10 }}>{flash}</div>}
      </div>

      <div className="wgm-card" style={{ marginTop: 12 }}>
        <h4 style={{ fontSize: 16 }}>{res.replies.length} {res.replies.length === 1 ? 'reply' : 'replies'}</h4>
        {res.replies.map((r) => (
          <div key={r.id} className={'wgc-reply' + (r.status !== 'visible' ? ' hidden' : '')}>
            <div className="wgc-meta"><Who name={r.author} vip={r.vip} team={r.team} /><span>· {ago(r.created_at)}</span>
              {r.status !== 'visible' && <span className="wgm-chip">Hidden</span>}</div>
            <div className="b">{r.body}</div>
            <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
              {me?.signed_in && !r.mine && <button type="button" className="wgc-mini" onClick={() => setReporting({ kind: 'reply', id: r.id })}><Flag size={12} />Report</button>}
              {r.mine && <button type="button" className="wgc-mini" onClick={() => remove('reply', r.id)}><Trash2 size={12} />Delete</button>}
            </div>
          </div>
        ))}
        {me?.can_post ? (
          <div style={{ marginTop: 12 }}>
            <textarea className="wgm-text" style={{ minHeight: 80 }} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={2000}
              placeholder={me.needs_name ? 'Write a reply (you will choose your name first)' : `Reply as ${me.display_name}`} aria-label="Your reply" />
            {err && <div className="wgm-msg" style={{ marginTop: 8 }}>{err}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 10, flexWrap: 'wrap' }}>
              <span className="wgc-rules" style={{ margin: 0 }}>Phone numbers, emails and links are hidden.</span>
              <button type="button" className="wgm-btn go" disabled={busy} onClick={send}>{busy ? <Loader2 className="wgm-spin" size={15} /> : null}Reply</button>
            </div>
          </div>
        ) : <div className="wgc-rules" style={{ marginTop: 10 }}>{me?.why === 'signin' ? 'Sign in to reply.' : me?.why === 'members' ? 'Become a member to reply.' : ''}</div>}
      </div>
      {reporting && <ReportBox target={reporting} onClose={() => setReporting(null)} onSent={() => { setReporting(null); setFlash('Thank you. Our team will check it.'); }} />}
    </>
  );
}

function Composer({ topics, onClose, onPosted }) {
  const [topic, setTopic] = useState('general');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const post = async () => {
    setErr('');
    if (title.trim().length < 5) { setErr('Please write a short title (at least 5 letters).'); return; }
    if (body.trim().length < 10) { setErr('Please write a little more (at least 10 letters).'); return; }
    setBusy(true);
    const r = await api.communityPost({ topic, title: title.trim(), body: body.trim() });
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not post.'); return; }
    onPosted(r.id);
  };
  return (
    <div className="wgm-modal" role="dialog" aria-modal="true" aria-label="New post">
      <div className="box" style={{ maxWidth: 560 }}>
        <div className="hd"><h3>New post</h3><button type="button" className="wgm-btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <label className="wgm-label" htmlFor="wgc-topic">Topic</label>
        <select id="wgc-topic" className="wgm-select" value={topic} onChange={(e) => setTopic(e.target.value)}>
          {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <label className="wgm-label" htmlFor="wgc-title">Title</label>
        <input id="wgc-title" className="wgm-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. Best beach for a quiet sunset?" />
        <label className="wgm-label" htmlFor="wgc-body">Your question or tip</label>
        <textarea id="wgc-body" className="wgm-text" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} />
        <div className="wgc-rules">Phone numbers, emails and links are hidden automatically, for everyone's safety.</div>
        {err && <div className="wgm-msg" style={{ marginTop: 8 }}>{err}</div>}
        <button type="button" className="wgm-btn go" style={{ width: '100%', marginTop: 12 }} disabled={busy} onClick={post}>{busy ? <Loader2 className="wgm-spin" size={15} /> : null}Post</button>
      </div>
    </div>
  );
}

function NameBox({ suggest, onClose, onSaved }) {
  const [name, setName] = useState(suggest || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setErr(''); setBusy(true);
    const r = await api.communitySetName(name.trim());
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not save.'); return; }
    onSaved(r.me);
  };
  return (
    <div className="wgm-modal" role="dialog" aria-modal="true" aria-label="Your Community name">
      <div className="box">
        <div className="hd"><h3>Your Community name</h3><button type="button" className="wgm-btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <p className="wgm-muted" style={{ marginTop: 0 }}>This is the only thing others see about you. Your phone number and email stay private.</p>
        <input className="wgm-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="e.g. Priya" aria-label="Your Community name" />
        {err && <div className="wgm-msg" style={{ marginTop: 8 }}>{err}</div>}
        <button type="button" className="wgm-btn go" style={{ width: '100%', marginTop: 12 }} disabled={busy || name.trim().length < 2} onClick={save}>Save and continue</button>
      </div>
    </div>
  );
}

function ReportBox({ target, onClose, onSent }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const send = async () => {
    const r = await api.communityReport(target.kind, target.id, reason.trim());
    if (!r.success) { setErr(r.error || 'Could not send.'); return; }
    onSent();
  };
  return (
    <div className="wgm-modal" role="dialog" aria-modal="true" aria-label="Report">
      <div className="box">
        <div className="hd"><h3>Report this {target.kind}</h3><button type="button" className="wgm-btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {['Spam or advert', 'Rude or abusive', 'Fake or misleading', 'Asking for money'].map((x) => <button type="button" key={x} className="wgm-btn sm" onClick={() => setReason(x)}>{x}</button>)}
        </div>
        <textarea className="wgm-text" style={{ minHeight: 70 }} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="What is wrong?" aria-label="What is wrong?" />
        {err && <div className="wgm-msg" style={{ marginTop: 8 }}>{err}</div>}
        <button type="button" className="wgm-btn dark" style={{ width: '100%', marginTop: 12 }} disabled={reason.trim().length < 3} onClick={send}>Send report</button>
      </div>
    </div>
  );
}
