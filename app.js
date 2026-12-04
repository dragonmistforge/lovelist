// Paste the OAuth client ID from Google Cloud Console here (see README.md).
const CLIENT_ID = '127056573787-e743quhdn725be37pslsbp8hji6trmqj.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const APP_KEY = 'theListApp';
const TAB_LIST = 'My Love List';
const TAB_DATA = 'App data';
const IMP = {
  flag: { flag: 'Red flag for me', skip: 'Doesn\'t bother me' },
  deal: { must: 'Dealbreaker', nice: 'Nice to have', skip: 'Doesn\'t matter' },
  pref: { must: 'Must have', nice: 'Nice to have', skip: 'Doesn\'t matter' },
};
const ICON = { flag: '⚑', must: '♥', nice: '♡', skip: '·' };
const RATE = { y: 'Yes', n: 'No', u: 'Not sure yet' };
// For a red flag, "y" means the good outcome (not seen) so scoring stays the same everywhere.
const FLAG_RATE = { y: 'Not seen', n: 'Seen it' };
const MUST_WARN = 15;

// ?demo runs without Google and saves only in this browser. Used for testing.
const demo = new URLSearchParams(location.search).has('demo');

let token = null, tokenClient = null, sheetId = null, sheetUrl = null, who = '';
let state = newState();
let view = 'build', personId = null;
const reviewGroups = new Map();
let saveTimer = null, saving = false, saveAgain = false, dirty = false;

const $app = document.getElementById('app');
const $status = document.getElementById('status');
const $account = document.getElementById('account');

function newState() { return { version: 1, pos: 0, answers: {}, custom: [], people: [] }; }

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function catName(id) { return CATEGORIES.find(c => c.id === id)?.name ?? id; }
function kindOf(cat) { return CATEGORIES.find(c => c.id === cat)?.kind ?? 'pref'; }

// Questions and custom traits in category order, with the person's answers merged in.
// Red flags count as chosen until the person turns them off.
function traits() {
  const out = [];
  for (const c of CATEGORIES) {
    for (const q of QUESTIONS) if (q.cat === c.id) {
      const a = state.answers[q.id] || {};
      out.push({ id: q.id, cat: c.id, kind: c.kind, text: a.text ?? q.t, imp: a.imp ?? (c.kind === 'flag' ? 'flag' : undefined), hint: q.h });
    }
    for (const t of state.custom) if (t.cat === c.id) out.push({ ...t, kind: c.kind, custom: true });
  }
  return out;
}
function chosen() { return traits().filter(t => t.imp === 'must' || t.imp === 'nice' || t.imp === 'flag'); }
function bucket(t) { return t.imp === 'flag' ? 'flag' : t.imp === 'nice' ? 'nice' : t.kind === 'deal' ? 'deal' : 'must'; }
function rating(p, t) { return p.ratings[t.id] || (t.kind === 'flag' ? 'y' : 'u'); }
function rateLabels(t) {
  if (t.kind === 'flag') return FLAG_RATE;
  return t.text.endsWith('(long-term)') ? { ...RATE, u: 'Too early to tell' } : RATE;
}

function setTrait(id, patch) {
  const custom = state.custom.find(t => t.id === id);
  if (custom) Object.assign(custom, patch);
  else state.answers[id] = { ...state.answers[id], ...patch };
}

function score(p) {
  const s = {};
  for (const b of ['flag', 'deal', 'must', 'nice']) s[b] = { y: 0, n: 0, u: 0, total: 0 };
  for (const t of chosen()) {
    const b = s[bucket(t)];
    b[rating(p, t)]++; b.total++;
  }
  return s;
}
function pct(part) { return part.total ? Math.round(100 * part.y / part.total) + '%' : '–'; }
function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }
function verdict(s) {
  if (s.flag.n) return { cls: 'bad', text: `⚑ ${plural(s.flag.n, 'red flag')} seen` };
  if (s.deal.n) return { cls: 'bad', text: `Fails ${plural(s.deal.n, 'dealbreaker')}` };
  if (s.must.n) return { cls: 'bad', text: `Missing ${plural(s.must.n, 'must-have')}` };
  if (s.deal.u || s.must.u) return { cls: 'wait', text: 'Keep getting to know them' };
  return { cls: 'good', text: '♥ Meets every must-have' };
}

/* ---------- Google sign-in and storage ---------- */

function initGoogle() {
  if (!CLIENT_ID || !window.google?.accounts?.oauth2) return false;
  tokenClient ??= google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, callback: () => {} });
  return true;
}

function getToken(prompt) {
  return new Promise((resolve, reject) => {
    tokenClient.callback = r => r.error ? reject(new Error(r.error)) : (token = r.access_token, resolve());
    tokenClient.error_callback = e => reject(new Error(e.type || 'Sign-in was closed'));
    tokenClient.requestAccessToken({ prompt });
  });
}

async function api(url, opts = {}, retried = false) {
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
  if (r.status === 401 && !retried) { await getToken(''); return api(url, opts, true); }
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

async function signIn() {
  if (!initGoogle()) return;
  try {
    setStatus('Signing in…');
    await getToken(localStorage.getItem('theList.signedIn') ? '' : 'select_account');
    localStorage.setItem('theList.signedIn', '1');
    const about = await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
    who = about.user.emailAddress;
    await openSheet();
    setStatus('Saved');
    render();
  } catch (e) {
    setStatus('Sign-in failed: ' + e.message, true);
  }
}

async function openSheet() {
  const q = encodeURIComponent(`appProperties has { key='${APP_KEY}' and value='1' } and trashed=false`);
  const found = await api(`${DRIVE}?q=${q}&orderBy=modifiedTime desc&fields=files(id,webViewLink)`);
  if (found.files.length) {
    sheetId = found.files[0].id; sheetUrl = found.files[0].webViewLink;
    const v = await api(`${SHEETS}/${sheetId}/values/${encodeURIComponent(`'${TAB_DATA}'!A:A`)}`);
    const json = (v.values || []).map(r => r[0]).join('');
    state = json ? { ...newState(), ...JSON.parse(json) } : newState();
  } else {
    const s = await api(SHEETS, { method: 'POST', body: JSON.stringify({
      properties: { title: 'My Love List – what I want in a partner' },
      sheets: [
        { properties: { title: TAB_LIST, gridProperties: { frozenRowCount: 1, frozenColumnCount: 1 } } },
        { properties: { title: TAB_DATA, hidden: true } },
      ],
    }) });
    sheetId = s.spreadsheetId; sheetUrl = s.spreadsheetUrl;
    await api(`${DRIVE}/${sheetId}`, { method: 'PATCH', body: JSON.stringify({ appProperties: { [APP_KEY]: '1' } }) });
    state = newState();
    await saveNow();
  }
}

function signOut() {
  if (dirty && !confirm('Some changes are not saved yet. Sign out anyway?')) return;
  if (token) google.accounts.oauth2.revoke(token, () => {});
  localStorage.removeItem('theList.signedIn');
  token = sheetId = sheetUrl = null; who = ''; state = newState(); dirty = false;
  setStatus('');
  render();
}

// The readable tab mirrors the original hand-made list: traits down, people across.
function listRows() {
  const people = state.people;
  const rows = [['Trait', 'Category', 'Importance', ...people.map(p => p.name)]];
  for (const c of CATEGORIES) {
    const ts = chosen().filter(t => t.cat === c.id);
    if (!ts.length) continue;
    rows.push([c.name]);
    for (const t of ts) rows.push([t.text, c.name, IMP[t.kind][t.imp], ...people.map(p => {
      const v = rating(p, t);
      return v === 'u' ? '' : rateLabels(t)[v];
    })]);
  }
  const scores = people.map(score);
  rows.push([]);
  rows.push(['Red flags seen', '', '', ...scores.map(s => s.flag.n)]);
  rows.push(['Dealbreakers failed', '', '', ...scores.map(s => s.deal.n)]);
  rows.push(['Must-haves met', '', '', ...scores.map(s => pct(s.must))]);
  rows.push(['Nice-to-haves met', '', '', ...scores.map(s => pct(s.nice))]);
  rows.push(['Must-haves missing', '', '', ...scores.map(s => s.must.n)]);
  rows.push(['Notes', '', '', ...people.map(p => p.notes || '')]);
  rows.push([]);
  rows.push(['This tab is rewritten each time the app saves. Make changes in the app.']);
  return rows;
}

async function saveNow() {
  if (demo) { localStorage.setItem('theList.demo', JSON.stringify(state)); return; }
  const json = JSON.stringify(state);
  const chunks = [];
  for (let i = 0; i < json.length; i += 40000) chunks.push([json.slice(i, i + 40000)]);
  await api(`${SHEETS}/${sheetId}/values:batchClear`, { method: 'POST', body: JSON.stringify({ ranges: [`'${TAB_DATA}'!A:A`, `'${TAB_LIST}'`] }) });
  await api(`${SHEETS}/${sheetId}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({
    valueInputOption: 'RAW',
    data: [{ range: `'${TAB_DATA}'!A1`, values: chunks }, { range: `'${TAB_LIST}'!A1`, values: listRows() }],
  }) });
}

async function save() {
  if (saving) { saveAgain = true; return; }
  saving = true; setStatus('Saving…');
  try {
    await saveNow();
    dirty = false; setStatus('Saved');
  } catch (e) {
    setStatus('Save failed. Trying again soon.', true);
    setTimeout(save, 5000);
  } finally {
    saving = false;
    if (saveAgain) { saveAgain = false; save(); }
  }
}

function changed(rerender = true) {
  dirty = true; setStatus('Unsaved changes');
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200);
  if (rerender) render();
}

function setStatus(text, error = false) {
  $status.textContent = text;
  $status.classList.toggle('error', error);
}

window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

/* ---------- Views ---------- */

function render() {
  const signedIn = demo || sheetId;
  $account.innerHTML = signedIn
    ? `${sheetUrl ? `<a href="${esc(sheetUrl)}" target="_blank" rel="noopener">Open my spreadsheet</a>` : '<span>Demo mode (saved in this browser)</span>'}
       ${demo ? '' : `<span class="who">${esc(who)}</span><button class="link" data-act="signout">Sign out</button>`}`
    : '';
  document.getElementById('fab').hidden = !signedIn;
  if (!signedIn) { $app.innerHTML = introView(); return; }
  const tabs = [['build', 'Build my list'], ['review', 'Review my list'], ['people', 'Check a crush']];
  $app.innerHTML = `<nav class="tabs" aria-label="Love List sections">${tabs.map(([id, label]) =>
    `<button ${view === id ? 'aria-current="page"' : ''} data-act="view" data-v="${id}">${label}</button>`).join('')}</nav>
    <section>${view === 'build' ? buildView() : view === 'review' ? reviewView() : peopleView()}</section>`;
  sizeTraitFields();
}

function introView() {
  const ready = !!CLIENT_ID;
  return `<div class="intro">
    <div class="intro-hero">
      <div>
        <h1>Before the butterflies take over.</h1>
        <p class="lede">Make a private list of what you want in a partner. Come back to it when someone catches your eye.</p>
        ${ready
          ? '<p class="muted">The Love List uses your Google email to show which account you\'re using and saves your list in a spreadsheet in your Drive.</p><button class="primary" data-act="signin">Sign in with Google</button>'
          : '<a class="primary" href="?demo">Try the demo</a>'}
      </div>
      <div class="letter-art" aria-hidden="true">
        <div class="envelope"><div class="letter"><span>&#9825;</span></div></div>
      </div>
    </div>
    <ol class="steps">
      <li><strong>Build my list</strong> Start with suggested traits and add your own.</li>
      <li><strong>Review my list</strong> Look over your red flags, dealbreakers, and preferences.</li>
      <li><strong>Check a crush</strong> Use your list as you get to know someone.</li>
    </ol>
    <p class="privacy">${ready
      ? 'Your list is saved to a spreadsheet in your Google Drive.'
      : 'The demo saves in this browser. Google Drive saving requires setup.'}</p>
  </div>`;
}

function buildView() {
  const all = traits();
  const answered = all.filter(t => t.imp).length;
  const pos = Math.min(state.pos, QUESTIONS.length);
  const progress = `<p class="muted progress-copy">${answered} of ${all.length} traits answered</p>
    <progress class="progress" value="${answered}" max="${all.length}" aria-label="Traits answered"></progress>`;
  const jump = `<details class="categories"><summary>Jump to a category</summary>
    <div class="chips">${CATEGORIES.map(c => {
      const first = QUESTIONS.findIndex(q => q.cat === c.id);
      const current = pos < QUESTIONS.length && QUESTIONS[pos].cat === c.id;
      return `<button class="chip" ${current ? 'aria-current="true"' : ''} data-act="goto" data-i="${first}">${esc(c.name)}</button>`;
    }).join('')}</div></details>`;

  if (pos >= QUESTIONS.length) {
    const left = all.filter(t => !t.imp).length;
    return `${progress}<div class="card done" tabindex="-1">
      <h2>You've reached the end of the questionnaire</h2>
      <p>${left ? `${left} trait${left > 1 ? 's are' : ' is'} still unanswered. Use the categories below to go back to them.` : 'Next, review your list and add anything that\'s missing.'}</p>
      <button class="primary" data-act="view" data-v="review">Review my list</button>
    </div>${jump}`;
  }

  const q = QUESTIONS[pos];
  const t = all.find(x => x.id === q.id);
  const blank = t.text.includes('___');
  return `${progress}
    <div class="card question" tabindex="-1" aria-labelledby="question-category">
      <p class="cat" id="question-category">${esc(catName(q.cat))} · ${pos + 1} of ${QUESTIONS.length}</p>
      <label class="sr" for="trait">Trait wording</label>
      <textarea id="trait" class="trait" rows="1" aria-describedby="trait-hint" data-edit="${q.id}">${esc(t.text)}</textarea>
      <p class="hint" id="trait-hint">${blank ? 'Fill in the blank. ' : 'You can edit the wording. '}${esc(q.h || '')}</p>
      <p class="ask">${ASK[t.kind]}</p>
      <div class="choices">${Object.entries(IMP[t.kind]).map(([k, label], i) =>
        `<button class="choice ${k}${t.imp === k ? ' on' : ''}" data-act="choose" data-id="${q.id}" data-imp="${k}" aria-pressed="${t.imp === k}"><kbd aria-hidden="true">${i + 1}</kbd><span class="ic" aria-hidden="true">${ICON[k]}</span>${label}</button>`).join('')}</div>
      <div class="nav">
        <button class="link" data-act="goto" data-i="${pos - 1}" ${pos === 0 ? 'disabled' : ''}>← Back</button>
        <button class="link" data-act="goto" data-i="${pos + 1}">Skip for now →</button>
      </div>
    </div>${jump}`;
}

const ASK = {
  flag: 'Red flags are on by default. Is this one a red flag for you?',
  deal: 'Is this a dealbreaker for you?',
  pref: 'How important is this to you?',
};

function traitRow(t) {
  return `<li class="row">
    <textarea class="text" rows="1" data-edit="${t.id}" aria-label="Trait wording">${esc(t.text)}</textarea>
    <select data-act="imp" data-id="${t.id}" aria-label="Importance">${Object.entries(IMP[t.kind]).map(([k, l]) =>
      `<option value="${k}"${t.imp === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
    ${t.custom ? `<button class="link danger" data-act="del-trait" data-id="${t.id}" aria-label="Delete">Delete</button>` : ''}
  </li>`;
}

function reviewView() {
  const all = traits();
  const flags = all.filter(t => t.imp === 'flag'), deals = all.filter(t => t.imp === 'must' && t.kind === 'deal');
  const must = all.filter(t => t.imp === 'must' && t.kind === 'pref'), nice = all.filter(t => t.imp === 'nice'), skip = all.filter(t => t.imp === 'skip');
  const group = (list, title, open = true) => `<details class="review-group" data-group="${title}" ${(reviewGroups.get(title) ?? open) ? 'open' : ''}><summary><h2>${title} <span class="count">${list.length}</span></h2></summary>
    ${CATEGORIES.map(c => {
      const ts = list.filter(t => t.cat === c.id);
      return ts.length ? `<h3>${esc(c.name)}</h3><ul class="rows">${ts.map(traitRow).join('')}</ul>` : '';
    }).join('') || '<p class="muted">None yet.</p>'}</details>`;
  return `
    <h1 class="section-title">Review my list</h1>
    ${group(flags, '⚑ Red flags')}
    ${group(deals, 'Dealbreakers')}
    ${must.length > MUST_WARN ? `<p class="note">You have ${must.length} must-haves, not counting red flags and dealbreakers. That's a lot. Hinge's relationship scientist warns that a long list of must-haves can rule out great partners. Could some of these be nice-to-haves?</p>` : ''}
    ${group(must, 'Must have')}
    ${group(nice, 'Nice to have')}
    ${group(skip, 'Doesn\'t matter', false)}
    `;
}

function peopleView() {
  if (!chosen().length) return `<div class="card"><p>First, mark some traits as <i>must have</i> or <i>nice to have</i>.</p>
    <button class="primary" data-act="view" data-v="build">Build my list</button></div>`;
  const p = state.people.find(x => x.id === personId);
  if (p) return personView(p);
  return `
    <div class="card">
      <h2>Who's caught your eye?</h2>
      <form class="add" data-form="add-person">
        <label>Name or nickname<input name="name" required pattern=".*[^\\s].*" autocomplete="off"></label>
        <button class="primary">Add a crush</button>
      </form>
    </div>
    ${state.people.length ? `<ul class="people-list" aria-label="Crushes">${state.people.map(p => {
      const s = score(p), v = verdict(s);
      return `<li class="person-card">
        <button class="link" data-act="person" data-id="${p.id}">${esc(p.name)}</button>
        ${personMetrics(s)}
        <span class="badge ${v.cls}">${v.text}</span>
      </li>`;
    }).join('')}</ul>` : '<p class="muted">Add someone you&#8217;re getting to know to check them against your list.</p>'}`;
}

function personMetrics(s, detailed = false) {
  const flags = s.flag.n ? `${s.flag.n} seen` : 'None seen';
  const deals = detailed ? `${s.deal.y} pass, ${s.deal.n} fail, ${s.deal.u} unsure`
    : s.deal.n ? `${s.deal.n} failed` : `${s.deal.y} of ${s.deal.total} pass`;
  const must = detailed ? `${s.must.y} of ${s.must.total}, ${s.must.u} unsure`
    : `${s.must.y} of ${s.must.total} (${pct(s.must)})`;
  return `<dl class="metrics">
    <div><dt>Red flags</dt><dd>${flags}</dd></div>
    <div><dt>Dealbreakers</dt><dd>${deals}</dd></div>
    <div><dt>Must-haves met</dt><dd>${must}</dd></div>
    <div><dt>Nice-to-haves met</dt><dd>${pct(s.nice)}</dd></div>
  </dl>`;
}

function personView(p) {
  const s = score(p), v = verdict(s);
  const section = (b, title, sub = '') => {
    const ts = chosen().filter(t => bucket(t) === b);
    return ts.length ? `<h2>${title}</h2>${sub}<ul class="rows">${ts.map(t => `<li class="row rate">
      <span class="text" id="rating-${t.id}">${esc(t.text)}</span>
      <span class="seg" role="group" aria-labelledby="rating-${t.id}">${Object.entries(rateLabels(t)).map(([k, l]) =>
        `<button class="${k}${rating(p, t) === k ? ' on' : ''}" data-act="rate" data-id="${t.id}" data-r="${k}" aria-pressed="${rating(p, t) === k}">${l}</button>`).join('')}</span>
    </li>`).join('')}</ul>` : '';
  };
  return `
    <button class="link" data-act="person" data-id="">← All crushes</button>
    <div class="card person-summary" tabindex="-1" aria-label="Crush summary">
      <div class="person-head">
        <input class="name" value="${esc(p.name)}" data-pedit="name" aria-label="Name">
        <span class="badge ${v.cls}">${v.text}</span>
      </div>
      ${personMetrics(s, true)}
      <label class="notes">Notes<textarea rows="3" data-pedit="notes" placeholder="Anything you want to remember">${esc(p.notes || '')}</textarea></label>
    </div>
    ${section('flag', '⚑ Red flags', '<p class="muted">Have you seen any of these? One bad day isn\'t a pattern, but a pattern is a warning.</p>')}
    ${section('deal', 'Dealbreakers')}
    ${section('must', 'Must have')}
    ${section('nice', 'Nice to have')}
    <p><button class="link danger" data-act="del-person" data-id="${p.id}">Remove ${esc(p.name)}</button></p>`;
}

function autoSize(el) {
  if (!el.getClientRects().length) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

function sizeTraitFields(root = $app) {
  root.querySelectorAll('textarea[data-edit]').forEach(autoSize);
}

function focusQuestion() {
  const card = $app.querySelector('.question, .done');
  if (!card) return;
  card.focus({ preventScroll: true });
  const { top, bottom } = card.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) card.scrollIntoView({ block: 'start' });
}

window.addEventListener('resize', () => sizeTraitFields());
document.fonts?.ready.then(() => sizeTraitFields());
$app.addEventListener('toggle', e => {
  const group = e.target;
  if (!group.matches('.review-group')) return;
  reviewGroups.set(group.dataset.group, group.open);
  if (group.open) sizeTraitFields(group);
}, true);


/* ---------- Events ---------- */

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  const d = b.dataset;
  switch (d.act) {
    case 'signin': signIn(); break;
    case 'signout': signOut(); break;
    case 'view':
      view = d.v; personId = null; render();
      $app.querySelector('.tabs [aria-current]').focus({ preventScroll: true });
      scrollTo(0, 0);
      break;
    case 'goto':
      state.pos = Math.max(0, Math.min(+d.i, QUESTIONS.length));
      changed();
      focusQuestion();
      break;
    case 'choose':
      setTrait(d.id, { imp: d.imp });
      state.pos = QUESTIONS.findIndex(q => q.id === d.id) + 1;
      changed();
      focusQuestion();
      break;
    case 'add-open': openAdd(); break;
    case 'add-close': $dialog.close(); break;
    case 'del-trait':
      state.custom = state.custom.filter(t => t.id !== d.id);
      changed(); break;
    case 'person': personId = d.id || null; render(); scrollTo(0, 0); break;
    case 'rate':
      state.people.find(p => p.id === personId).ratings[d.id] = d.r;
      changed();
      document.getElementById(`rating-${d.id}`).nextElementSibling.querySelector(`[data-r="${d.r}"]`).focus({ preventScroll: true });
      break;
    case 'del-person':
      if (confirm('Remove this person and their answers?')) {
        state.people = state.people.filter(p => p.id !== d.id); personId = null; changed();
      }
      break;
  }
});

document.addEventListener('change', e => {
  if (e.target.dataset.act === 'imp') {
    const { id } = e.target.dataset;
    setTrait(id, { imp: e.target.value });
    changed();
    const select = $app.querySelector(`select[data-id="${CSS.escape(id)}"]`);
    const group = select?.closest('details');
    if (group?.open) select.focus();
    else group?.querySelector('summary').focus();
  }
});

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.edit) { setTrait(el.dataset.edit, { text: el.value }); if (el.tagName === 'TEXTAREA') autoSize(el); changed(false); }
  if (el.dataset.pedit) { state.people.find(p => p.id === personId)[el.dataset.pedit] = el.value; changed(false); }
});

document.addEventListener('submit', e => {
  const formType = e.target.dataset.form;
  if (formType !== 'add-trait' && formType !== 'add-person') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const id = Date.now().toString(36);
  if (formType === 'add-trait') {
    state.custom.push({ id: 'c-' + id, cat: f.get('cat'), text: f.get('text').trim(), imp: f.get('imp') });
    $dialog.close();
    toast(`Added to ${catName(f.get('cat'))}`);
  } else {
    state.people.push({ id: 'p-' + id, name: f.get('name').trim(), notes: '', ratings: {} });
    personId = 'p-' + id;
  }
  changed();
  if (formType === 'add-trait') document.getElementById('fab').focus({ preventScroll: true });
  else $app.querySelector('.person-summary').focus({ preventScroll: true });
});

// Opens from anywhere, defaulting to the category of whatever the person is looking at.
const $dialog = document.getElementById('add-dialog');
const $addForm = $dialog.querySelector('form');
$addForm.cat.innerHTML = CATEGORIES.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
$addForm.cat.addEventListener('change', fillImp);
function fillImp() {
  const kind = kindOf($addForm.cat.value);
  $addForm.imp.innerHTML = Object.entries(IMP[kind]).filter(([k]) => k !== 'skip')
    .map(([k, l]) => `<option value="${k}"${k === (kind === 'flag' ? 'flag' : 'nice') ? ' selected' : ''}>${ICON[k]} ${l}</option>`).join('');
}
function openAdd() {
  const f = $addForm;
  f.reset();
  const q = view === 'build' && QUESTIONS[state.pos];
  f.cat.value = q ? q.cat : 'attraction';
  fillImp();
  $dialog.showModal();
  f.text.focus();
}

function toast(text) {
  const el = Object.assign(document.createElement('div'), { className: 'toast', role: 'status', textContent: text });
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

document.addEventListener('keydown', e => {
  if (!(demo || sheetId) || $dialog.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === '+') { e.preventDefault(); openAdd(); return; }
  if (view !== 'build') return;
  if (/^[1-3]$/.test(e.key)) document.querySelectorAll('[data-act="choose"]')[+e.key - 1]?.click();
});

/* ---------- Start ---------- */

if (demo) {
  try { state = { ...newState(), ...JSON.parse(localStorage.getItem('theList.demo') || '{}') }; } catch { state = newState(); }
}
render();
