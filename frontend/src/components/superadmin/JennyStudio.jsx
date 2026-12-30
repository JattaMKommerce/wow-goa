import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, KeyRound, Loader2, Pencil, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import * as api from '../../services/api';
import '../../pages/membership/membership.css';

/**
 * Super Admin > Jenny Studio (backend/jenny.php).
 *   Library:       every answer Jenny can give, per language. The team checks each text; only checked
 *                  text gets a video clip, and a changed text needs checking and a new clip again.
 *   New questions: what visitors asked that Jenny had no answer for. Add it as a new answer, or ignore.
 *   Clips & tokens: the job list for the Kaggle notebook, upload finished clips by hand, and the
 *                  notebook's upload tokens (shown once, revoke any time).
 *   Languages:     which languages Jenny speaks and the voice used for each.
 */
const STATE = {
  to_check: ['Team to check', 'mem'],
  waiting: ['Waiting for clip', 'team'],
  ready: ['Clip ready', 'ok'],
  missing: ['No text', ''],
};
const chip = (state) => {
  const [label, cls] = STATE[state] || STATE.missing;
  return <span className={`wgm-chip ${cls}`} style={cls === 'ok' ? { background: '#ECFDF3', color: '#027A48' } : undefined}>{label}</span>;
};
const when = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const saveFile = (name, text, type) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

export default function JennyStudio() {
  const [tab, setTab] = useState('library');
  const [res, setRes] = useState(null);
  const load = useCallback(() => api.jennyAdminList().then(setRes), []);
  useEffect(() => { load(); }, [load]);

  const newCount = res?.success ? res.questions.filter((q) => q.status === 'new').length : 0;
  return (
    <div className="wgm wgma" style={{ background: 'transparent', minHeight: 0, padding: 0 }}>
      <div className="wgm-tabs" role="tablist">
        {[['library', 'Library'], ['questions', `New questions${newCount ? ` (${newCount})` : ''}`], ['clips', 'Clips & tokens'], ['langs', 'Languages']].map(([id, label]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {!res && <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading…</div>}
      {res && !res.success && <div className="wgm-msg">{res.error || 'Could not load Jenny Studio.'}</div>}
      {res?.success && tab === 'library' && <Library data={res} reload={load} />}
      {res?.success && tab === 'questions' && <Questions data={res} reload={load} />}
      {res?.success && tab === 'clips' && <Clips data={res} reload={load} />}
      {res?.success && tab === 'langs' && <Languages data={res} reload={load} />}
    </div>
  );
}

function Counts({ data }) {
  return (
    <div className="grid" style={{ marginBottom: 14 }}>
      {data.langs.map((l) => {
        const c = data.counts[l.code] || {};
        return (
          <div key={l.code} className="wgm-card">
            <div className="wgm-muted">{l.name}</div>
            <b style={{ fontSize: 24 }}>{c.ready || 0}</b> <span className="wgm-muted">clips ready</span>
            <div className="wgm-muted" style={{ fontSize: 12 }}>{c.to_check || 0} to check · {c.waiting || 0} waiting · {c.missing || 0} no text</div>
          </div>
        );
      })}
    </div>
  );
}

function Library({ data, reload }) {
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState('');
  const [lang, setLang] = useState(data.langs[0]?.code || 'en');
  const [state, setState] = useState('');
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const fileRef = useRef(null);

  const topics = useMemo(() => [...new Set(data.lines.map((l) => l.topic).filter(Boolean))], [data.lines]);
  const shown = data.lines.filter((l) => {
    if (topic && l.topic !== topic) return false;
    const t = l.texts[lang];
    if (state && (t ? t.state : 'missing') !== state) return false;
    if (!q) return true;
    const hay = `${l.id} ${l.ask} ${Object.values(l.texts).map((x) => x.body).join(' ')}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  const importCsv = async (file) => {
    if (!file) return;
    setMsg({ info: 'Importing…' });
    const r = await api.jennyAdminImportCsv(await file.text());
    setMsg(r.success ? { ok: `Imported: ${r.added} new, ${r.updated} updated, ${r.skipped} skipped.` } : { err: r.error });
    if (fileRef.current) fileRef.current.value = '';
    reload();
  };
  const exportCsv = async () => {
    const r = await api.jennyAdminExportCsv();
    if (r.success) saveFile('jenny_library.csv', r.csv, 'text/csv;charset=utf-8');
    else setMsg({ err: r.error });
  };
  const check = async (l, lg, on) => { await api.jennyAdminCheck(l.id, lg, on); reload(); };

  return (
    <>
      <Counts data={data} />
      <div className="wgm-card" style={{ marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <button type="button" className="wgm-btn sm dark" onClick={() => setEdit({ id: '', topic: topic || '', ask: '', note: '', texts: {} })}><Plus size={14} /> New answer</button>
        <button type="button" className="wgm-btn sm" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import CSV</button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => importCsv(e.target.files?.[0])} />
        <button type="button" className="wgm-btn sm" onClick={exportCsv}><Download size={14} /> Download CSV for the team</button>
        <button type="button" className="wgm-btn sm ghost" onClick={reload} aria-label="Refresh"><RefreshCw size={14} /></button>
        <span className="wgm-muted" style={{ fontSize: 12 }}>CSV columns: id, topic, what customers ask, answer_en, answer_hi…, team_checked (yes/no), team note</span>
      </div>
      {msg && <div className={`wgm-msg ${msg.ok ? 'ok' : msg.info ? 'info' : ''}`} style={{ marginBottom: 12 }}>{msg.ok || msg.info || msg.err}</div>}
      {edit && <LineEditor data={data} line={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}

      <div className="wgm-card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <input className="wgm-input" style={{ flex: '1 1 220px' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search id, question or answer" />
          <select className="wgm-select" style={{ width: 'auto' }} value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">All topics</option>
            {topics.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="wgm-select" style={{ width: 'auto' }} value={lang} onChange={(e) => setLang(e.target.value)}>
            {data.langs.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
          <select className="wgm-select" style={{ width: 'auto' }} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Every state</option>
            {Object.entries(STATE).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        <div className="wgm-muted" style={{ fontSize: 12, marginBottom: 6 }}>{shown.length} of {data.lines.length} answers</div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th style={{ width: 160 }}>Answer</th><th>Customers ask</th>{data.langs.map((l) => <th key={l.code}>{l.name}</th>)}<th /></tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id}>
                  <td><b>{l.id}</b><div className="wgm-muted">{l.topic}</div>{l.note && <div className="wgm-muted" style={{ fontSize: 11 }}>Note: {l.note}</div>}</td>
                  <td style={{ maxWidth: 220 }}>{l.ask}</td>
                  {data.langs.map((lg) => {
                    const t = l.texts[lg.code];
                    return (
                      <td key={lg.code} style={{ minWidth: 220 }}>
                        {t ? <div style={{ marginBottom: 6 }}>{t.body}</div> : <div className="wgm-muted">—</div>}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          {chip(t ? t.state : 'missing')}
                          {t && !t.checked && <button type="button" className="wgm-btn sm" onClick={() => check(l, lg.code, true)}><Check size={13} /> Mark checked</button>}
                          {t && t.checked && t.state !== 'ready' && <button type="button" className="wgm-btn sm ghost" onClick={() => check(l, lg.code, false)}>Uncheck</button>}
                          {t && t.state === 'ready' && <ClipPreview line={l} lang={lg.code} text={t} reload={reload} />}
                        </div>
                      </td>
                    );
                  })}
                  <td><button type="button" className="wgm-btn sm" onClick={() => setEdit({ ...l, texts: Object.fromEntries(Object.entries(l.texts).map(([k, v]) => [k, v.body])), checkedInit: Object.fromEntries(Object.entries(l.texts).map(([k, v]) => [k, v.checked])) })} aria-label={`Edit ${l.id}`}><Pencil size={13} /></button></td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={3 + data.langs.length} className="wgm-muted">No answers here. Import the library CSV to start.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function ClipPreview({ line, lang, text, reload }) {
  const [open, setOpen] = useState(false);
  const redo = async () => {
    if (!window.confirm(`Remove the clip for ${line.id} (${lang}) so the notebook makes it again?`)) return;
    await api.jennyAdminClipReset(line.id, lang);
    reload();
  };
  return (
    <>
      <button type="button" className="wgm-btn sm" onClick={() => setOpen(!open)}>{open ? 'Hide clip' : 'Play clip'}</button>
      <button type="button" className="wgm-btn sm ghost" onClick={redo}>Make again</button>
      {open && <video src={api.jennyClipUrl(text.clip)} controls autoPlay playsInline style={{ width: 200, borderRadius: 12, display: 'block', marginTop: 6 }} />}
    </>
  );
}

function LineEditor({ data, line, onClose, onSaved }) {
  const [f, setF] = useState({ ...line, texts: { ...line.texts } });
  const [checked, setChecked] = useState({ ...(line.checkedInit || {}) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const isNew = !line.id || line.fromQuestion;
  const save = async () => {
    setBusy(true); setErr('');
    const r = await api.jennyAdminLineSave({ id: f.id, topic: f.topic, ask: f.ask, note: f.note, texts: f.texts, checked, is_new: isNew ? 1 : 0, from_question: line.fromQuestion || '' });
    setBusy(false);
    if (r.success) onSaved(); else setErr(r.error || 'Could not save.');
  };
  const hide = async () => {
    if (!window.confirm(`Remove answer ${line.id} from Jenny? (It is hidden, not wiped; importing the CSV again brings it back.)`)) return;
    await api.jennyAdminLineHide(line.id);
    onSaved();
  };
  return (
    <div className="wgm-card" style={{ marginBottom: 14, borderColor: '#F7B733' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
        <b>{isNew ? 'New answer' : `Edit ${line.id}`}</b>
        <button type="button" className="wgm-btn sm ghost" onClick={onClose} aria-label="Close"><X size={14} /></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
        <label>Answer id (small letters, numbers, _)<input className="wgm-input" value={f.id} disabled={!!line.id && !line.fromQuestion} onChange={(e) => setF({ ...f, id: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} placeholder="ho_20" /></label>
        <label>Topic<input className="wgm-input" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="Hotels" /></label>
      </div>
      <label style={{ display: 'block', marginTop: 10 }}>What customers ask (examples, separated by ;)<input className="wgm-input" value={f.ask} onChange={(e) => setF({ ...f, ask: e.target.value })} /></label>
      {data.langs.map((l) => (
        <label key={l.code} style={{ display: 'block', marginTop: 10 }}>
          Jenny says ({l.name}) — no prices, names or dates: the site shows those on cards
          <textarea className="wgm-text" rows={2} value={f.texts[l.code] || ''} onChange={(e) => setF({ ...f, texts: { ...f.texts, [l.code]: e.target.value } })} />
          <span style={{ fontSize: 12 }}><input type="checkbox" checked={!!checked[l.code]} onChange={(e) => setChecked({ ...checked, [l.code]: e.target.checked })} /> Team has checked this text</span>
        </label>
      ))}
      <label style={{ display: 'block', marginTop: 10 }}>Team note<input className="wgm-input" value={f.note || ''} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <div className="wgm-muted" style={{ fontSize: 12, marginTop: 8 }}>Changing a text makes it need checking again, and its old clip stops playing until a new one is made.</div>
      {err && <div className="wgm-msg" style={{ marginTop: 10 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button type="button" className="wgm-btn go" disabled={busy || !f.id} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {!isNew && <button type="button" className="wgm-btn ghost" onClick={hide}><Trash2 size={14} /> Remove</button>}
      </div>
    </div>
  );
}

function Questions({ data, reload }) {
  const [show, setShow] = useState('new');
  const [edit, setEdit] = useState(null);
  const list = data.questions.filter((q) => (show === 'all' ? true : q.status === show));
  const set = async (q, status) => { await api.jennyAdminQuestionSet(q.id, status, q.line_id || ''); reload(); };
  const nextId = () => {
    const nums = data.lines.filter((l) => l.id.startsWith('nq_')).map((l) => parseInt(l.id.slice(3), 10) || 0);
    return `nq_${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0')}`;
  };
  return (
    <>
      {edit && <LineEditor data={data} line={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      <div className="wgm-card">
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
          <select className="wgm-select" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="new">New</option><option value="added">Added as answer</option><option value="ignored">Ignored</option><option value="all">All</option>
          </select>
          <span className="wgm-muted" style={{ fontSize: 12 }}>Questions Jenny had no answer for. Phone numbers and emails are hidden.</span>
        </div>
        <table>
          <thead><tr><th>Question</th><th>Language</th><th>Asked</th><th>Last</th><th /></tr></thead>
          <tbody>
            {list.map((q) => (
              <tr key={q.id}>
                <td><b>{q.question}</b>{q.page && <div className="wgm-muted" style={{ fontSize: 11 }}>on {q.page}</div>}{q.line_id && <div className="wgm-muted" style={{ fontSize: 11 }}>→ {q.line_id}</div>}</td>
                <td>{q.lang}</td>
                <td>{q.times}×</td>
                <td>{when(q.updated_at)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {q.status === 'new' && <>
                    <button type="button" className="wgm-btn sm dark" onClick={() => setEdit({ id: nextId(), topic: '', ask: q.question, note: '', texts: {}, fromQuestion: q.id })}><Plus size={13} /> Add answer</button>{' '}
                    <button type="button" className="wgm-btn sm ghost" onClick={() => set(q, 'ignored')}>Ignore</button>
                  </>}
                  {q.status !== 'new' && <button type="button" className="wgm-btn sm ghost" onClick={() => set(q, 'new')}>Back to new</button>}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="wgm-muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

const CLIP_NAME = /^([a-z0-9_]{1,40})__([a-z]{2,3})__v(\d+)\.mp4$/i;

function Clips({ data, reload }) {
  const [lang, setLang] = useState('');
  const [msg, setMsg] = useState(null);
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newTok, setNewTok] = useState(null);
  const [tokName, setTokName] = useState('Kaggle notebook');
  const filesRef = useRef(null);

  const jobs = async () => {
    const r = await api.jennyAdminJobs(lang);
    if (!r.success) { setMsg({ err: r.error }); return; }
    if (!r.jobs.length) { setMsg({ info: 'No clips to make: every checked text already has its clip.' }); return; }
    saveFile(`jenny_jobs${lang ? `_${lang}` : ''}.json`, JSON.stringify(r.jobs, null, 1), 'application/json');
    setMsg({ ok: `${r.jobs.length} clips to make. The file name of each finished clip must stay as given (line__lang__vN.mp4).` });
  };
  const upload = async (files) => {
    const list = [...(files || [])];
    if (!list.length) return;
    setBusy(true); setLog([]);
    const out = [];
    for (const f of list) {
      const m = f.name.match(CLIP_NAME);
      if (!m) { out.push(`✗ ${f.name}: name must be like gr_01__en__v1.mp4`); setLog([...out]); continue; }
      const r = await api.jennyAdminClipUpload(m[1].toLowerCase(), m[2].toLowerCase(), m[3], f);
      out.push(r.success ? `✓ ${f.name}` : `✗ ${f.name}: ${r.error}`);
      setLog([...out]);
    }
    setBusy(false);
    if (filesRef.current) filesRef.current.value = '';
    reload();
  };
  const makeToken = async () => {
    const r = await api.jennyAdminTokenCreate(tokName);
    if (r.success) { setNewTok(r.token); reload(); } else setMsg({ err: r.error });
  };
  const revoke = async (t) => {
    if (!window.confirm(`Revoke the token "${t.name}"? The notebook using it stops uploading at once.`)) return;
    await api.jennyAdminTokenRevoke(t.id);
    reload();
  };
  const copy = async () => { try { await navigator.clipboard.writeText(newTok); setMsg({ ok: 'Token copied. Paste it into Kaggle > Add-ons > Secrets as JENNY_TOKEN.' }); } catch (e) { setMsg({ err: 'Copy failed: select the token and copy it by hand.' }); } };

  return (
    <>
      <Counts data={data} />
      {msg && <div className={`wgm-msg ${msg.ok ? 'ok' : msg.info ? 'info' : ''}`} style={{ marginBottom: 12 }}>{msg.ok || msg.info || msg.err}</div>}
      <div className="wgm-card" style={{ marginBottom: 14 }}>
        <b>Make clips by hand</b>
        <div className="wgm-muted" style={{ fontSize: 13, margin: '4px 0 10px' }}>1. Download the job list. 2. Run it in the Kaggle notebook. 3. Upload the finished MP4 files here (several at once is fine).</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <select className="wgm-select" style={{ width: 'auto' }} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">Every language</option>
            {data.langs.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
          <button type="button" className="wgm-btn sm" onClick={jobs}><Download size={14} /> Download job list</button>
          <button type="button" className="wgm-btn sm dark" disabled={busy} onClick={() => filesRef.current?.click()}>{busy ? <Loader2 className="wgm-spin" size={14} /> : <Upload size={14} />} Upload finished clips</button>
          <input ref={filesRef} type="file" accept="video/mp4,.mp4" multiple hidden onChange={(e) => upload(e.target.files)} />
        </div>
        {!!log.length && <pre style={{ fontSize: 12, marginTop: 10, maxHeight: 220, overflow: 'auto', background: '#FAF7F0', padding: 10, borderRadius: 10 }}>{log.join('\n')}</pre>}
      </div>

      <div className="wgm-card">
        <b><KeyRound size={15} style={{ verticalAlign: -2 }} /> Upload tokens for the Kaggle notebook</b>
        <div className="wgm-muted" style={{ fontSize: 13, margin: '4px 0 10px' }}>A token can only read the job list and upload clips. Put it in Kaggle Secrets, never in the notebook text. It is shown once.</div>
        {newTok && (
          <div className="wgm-msg info" style={{ marginBottom: 10 }}>
            <div style={{ marginBottom: 6 }}>New token (shown only now):</div>
            <code style={{ wordBreak: 'break-all', userSelect: 'all' }}>{newTok}</code>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" className="wgm-btn sm" onClick={copy}><Copy size={13} /> Copy</button>
              <button type="button" className="wgm-btn sm ghost" onClick={() => setNewTok(null)}>I saved it, hide</button>
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input className="wgm-input" style={{ maxWidth: 260 }} value={tokName} onChange={(e) => setTokName(e.target.value)} placeholder="Token name" />
          <button type="button" className="wgm-btn sm dark" onClick={makeToken}><Plus size={14} /> Make token</button>
        </div>
        <table>
          <thead><tr><th>Name</th><th>Starts with</th><th>Made</th><th>Last used</th><th /></tr></thead>
          <tbody>
            {data.tokens.map((t) => (
              <tr key={t.id} style={t.revoked_at ? { opacity: 0.5 } : undefined}>
                <td>{t.name}</td><td><code>{t.hint}…</code></td><td>{when(t.created_at)}</td><td>{when(t.last_used_at)}</td>
                <td>{t.revoked_at ? `Revoked ${when(t.revoked_at)}` : <button type="button" className="wgm-btn sm ghost" onClick={() => revoke(t)}>Revoke</button>}</td>
              </tr>
            ))}
            {!data.tokens.length && <tr><td colSpan={5} className="wgm-muted">No tokens yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Languages({ data, reload }) {
  const [rows, setRows] = useState(data.langs.map((l) => ({ ...l })));
  const [msg, setMsg] = useState(null);
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    const r = await api.jennyAdminLangsSave(rows.filter((x) => x.code));
    setMsg(r.success ? { ok: 'Saved.' } : { err: r.error });
    if (r.success) reload();
  };
  return (
    <div className="wgm-card">
      <div className="wgm-muted" style={{ fontSize: 13, marginBottom: 10 }}>The first language is used when a visitor's language has no clips yet. Voice is the name the notebook uses (for example af_heart for English, hf_alpha for Hindi).</div>
      <table>
        <thead><tr><th>Code</th><th>Name</th><th>Voice</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><input className="wgm-input" style={{ width: 80 }} value={r.code} onChange={(e) => set(i, 'code', e.target.value.toLowerCase().replace(/[^a-z]/g, '').slice(0, 3))} placeholder="ru" /></td>
              <td><input className="wgm-input" value={r.name} onChange={(e) => set(i, 'name', e.target.value)} placeholder="Russian" /></td>
              <td><input className="wgm-input" value={r.voice} onChange={(e) => set(i, 'voice', e.target.value)} /></td>
              <td><button type="button" className="wgm-btn sm ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove language"><X size={13} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" className="wgm-btn sm" onClick={() => setRows([...rows, { code: '', name: '', voice: '' }])}><Plus size={14} /> Add language</button>
        <button type="button" className="wgm-btn sm go" onClick={save}>Save languages</button>
      </div>
      {msg && <div className={`wgm-msg ${msg.ok ? 'ok' : ''}`} style={{ marginTop: 10 }}>{msg.ok || msg.err}</div>}
    </div>
  );
}
