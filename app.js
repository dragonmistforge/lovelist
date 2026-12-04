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
const FLAG_RATE = { y: 'Not seen', n: 'Seen it', u: 'Too early to tell' };
const MUST_WARN = 15;
const REFLECTION_PROMPTS = {
  again: 'What would you want again?',
  sooner: 'What would you pay attention to sooner?',
};

// Keep using this key so lists made in the old browser-only mode still open.
const BROWSER_LIST_KEY = 'theList.demo';
const PROMPT_KEY = 'theList.signInPrompt';
const PROMPT_AFTER = 4;
const QUICK_IDS = ['listens', 'rel-goal', 'attracted-to', 'rf-boundaries', 'kids-want', 'discuss'];
const QUICK_QUESTIONS = QUICK_IDS.map(id => QUESTIONS.find(question => question.id === id));

let token = null, tokenClient = null, driveList = null, connecting = false;
let state = readBrowserData(BROWSER_LIST_KEY);
let started = Boolean(state) || new URLSearchParams(location.search).has('demo');
state = state ? restoreList(state) : newState();
const signInPrompt = readBrowserData(PROMPT_KEY) ?? { steps: [], dismissed: false };
let view = 'build', personId = null;
let openingLetter = false;
let lastQuickAnswerTap = null;
const reviewGroups = new Map();
const openObservations = new Set();
let saveTimer = null, saving = false, editVersion = 0, savedVersion = 0;
let browserSaveFailed = false;

const $app = document.getElementById('app');
const $status = document.getElementById('status');
const $account = document.getElementById('account');
const $fab = document.getElementById('fab');
const $story = document.getElementById('origin-story');
const $header = document.querySelector('header');
const $listDialog = document.getElementById('existing-list-dialog');

function newState() {
  return { version: 1, questionSet: 'quick', quickPos: 0, pos: 0, answers: {}, custom: [], people: [] };
}

function restoreList(list) {
  // Older lists were already working through the full questionnaire.
  return { ...newState(), questionSet: 'full', ...list };
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function catName(id) { return CATEGORIES.find(c => c.id === id)?.name ?? id; }
function kindOf(cat) { return CATEGORIES.find(c => c.id === cat)?.kind ?? 'pref'; }

// Questions and custom traits in category order, with the person's answers merged in.
// Red flags count as chosen until the person turns them off.
function traits(snapshot = state) {
  const out = [];
  for (const c of CATEGORIES) {
    for (const q of QUESTIONS) if (q.cat === c.id) {
      const a = snapshot.answers[q.id] || {};
      out.push({ id: q.id, cat: c.id, kind: c.kind, text: a.text ?? q.t, imp: a.imp ?? (c.kind === 'flag' ? 'flag' : undefined), hint: q.h });
    }
    for (const t of snapshot.custom) if (t.cat === c.id) out.push({ ...t, kind: c.kind, custom: true });
  }
  return out;
}
function chosen(snapshot = state) { return traits(snapshot).filter(t => t.imp === 'must' || t.imp === 'nice' || t.imp === 'flag'); }
function bucket(t) { return t.imp === 'flag' ? 'flag' : t.imp === 'nice' ? 'nice' : t.kind === 'deal' ? 'deal' : 'must'; }
function rating(p, t) { return p.ratings[t.id] ?? 'u'; }
function rateLabels(t) {
  if (t.kind === 'flag') return FLAG_RATE;
  return t.text.endsWith('(long-term)') ? { ...RATE, u: 'Too early to tell' } : RATE;
}

function setTrait(id, patch) {
  const custom = state.custom.find(t => t.id === id);
  if (custom) Object.assign(custom, patch);
  else state.answers[id] = { ...state.answers[id], ...patch };
}

function score(p, snapshot = state) {
  const s = {};
  for (const b of ['flag', 'deal', 'must', 'nice']) s[b] = { y: 0, n: 0, u: 0, total: 0 };
  for (const t of chosen(snapshot)) {
    const b = s[bucket(t)];
    b[rating(p, t)]++; b.total++;
  }
  return s;
}
function checked(part) { return part.y + part.n; }

function pct(part) {
  const count = checked(part);
  return count ? Math.round(100 * part.y / count) + '%' : '–';
}
function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }
function verdict(s) {
  if (s.flag.n) return { cls: 'bad', text: `⚑ ${plural(s.flag.n, 'red flag')} seen` };
  if (s.deal.n) return { cls: 'bad', text: `Fails ${plural(s.deal.n, 'dealbreaker')}` };
  if (s.must.n) return { cls: 'bad', text: `Missing ${plural(s.must.n, 'must-have')}` };
  if (s.deal.u || s.must.u || (!s.deal.total && !s.must.total)) {
    return { cls: 'wait', text: 'Still getting to know them' };
  }
  return { cls: 'good', text: '♥ Meets your key requirements' };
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
  if (connecting || driveList || openingLetter) return;
  if (!initGoogle()) {
    setStatus('Google sign-in is unavailable right now. You can keep using this browser.', true);
    return;
  }

  connecting = true;
  $app.inert = $fab.inert = true;
  renderAccount();
  setStatus('Connecting to Google…');
  let connected = false;
  try {
    await getToken('select_account');
    const about = await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
    const { list, saved } = await findDriveList(about.user.emailAddress);
    const hasBrowserList = hasProgress(state);
    const hasSavedList = saved && hasProgress(saved);
    let next = hasSavedList ? saved : state;
    let importBrowser = hasBrowserList && !hasSavedList;
    if (hasSavedList && hasBrowserList) {
      const choice = await chooseList();
      if (choice === 'cancel') return;
      importBrowser = choice === 'combine';
      if (importBrowser) next = combineLists(saved, state);
    }

    if (!saved || importBrowser) await writeDriveList(list, next);
    driveList = list;
    state = next;
    if (personId && !state.people.some(p => p.id === personId)) personId = null;
    if (!started) $story.open = false;
    started = true;
    connected = true;
    if (importBrowser) clearBrowserList();
  } catch {
    setStatus('Could not connect to Google Drive. Your browser list is still available.', true);
  } finally {
    connecting = false;
    $app.inert = $fab.inert = false;
    if (connected) {
      setStatus('Saved in Google Drive');
      render();
      if (view === 'build') focusQuestion();
    } else {
      token = null;
      if (!$status.classList.contains('error')) showStorageStatus();
      renderAccount();
      $account.querySelector('[data-act="signin"]')?.focus({ preventScroll: true });
    }
  }
}

async function findDriveList(email) {
  const q = encodeURIComponent(`appProperties has { key='${APP_KEY}' and value='1' } and trashed=false`);
  const found = await api(`${DRIVE}?q=${q}&orderBy=modifiedTime desc&fields=files(id,webViewLink)`);
  const file = found.files[0];
  if (file) {
    const meta = await api(`${SHEETS}/${file.id}?fields=spreadsheetId,spreadsheetUrl,sheets(properties(sheetId,title,gridProperties))`);
    const values = await api(`${SHEETS}/${file.id}/values/${encodeURIComponent(`'${TAB_DATA}'!A:A`)}`);
    const json = (values.values || []).map(row => row[0]).join('');
    return { list: driveListFrom(meta, email), saved: json ? restoreList(JSON.parse(json)) : null };
  }

  const meta = await api(SHEETS, { method: 'POST', body: JSON.stringify({
    properties: { title: 'My Love List – what I want in a partner' },
    sheets: [
      { properties: { title: TAB_LIST, gridProperties: { frozenRowCount: 1, frozenColumnCount: 1 } } },
      { properties: { title: TAB_DATA, hidden: true } },
    ],
  }) });
  await api(`${DRIVE}/${meta.spreadsheetId}`, { method: 'PATCH', body: JSON.stringify({ appProperties: { [APP_KEY]: '1' } }) });
  return { list: driveListFrom(meta, email), saved: null };
}

function driveListFrom(meta, email) {
  const sheets = Object.fromEntries(meta.sheets.map(({ properties }) => [properties.title, properties]));
  sheets[TAB_LIST] ??= sheets['My List'];
  if (!sheets[TAB_DATA] || !sheets[TAB_LIST]) throw new Error('Missing spreadsheet tabs');
  return { id: meta.spreadsheetId, url: meta.spreadsheetUrl, email, sheets };
}

function hasProgress(list) {
  return list.pos > 0 || list.quickPos > 0 || Object.keys(list.answers).length > 0 || list.custom.length > 0 || list.people.length > 0;
}

function chooseList() {
  return new Promise(resolve => {
    $listDialog.returnValue = 'cancel';
    $listDialog.addEventListener('close', () => resolve($listDialog.returnValue), { once: true });
    $listDialog.showModal();
  });
}

function combineLists(saved, browser) {
  const answers = { ...saved.answers };
  for (const [id, answer] of Object.entries(browser.answers)) {
    answers[id] = { ...answer, ...saved.answers[id] };
  }
  const savedTraits = new Set(saved.custom.map(trait => trait.id));
  const savedPeople = new Set(saved.people.map(person => person.id));
  return {
    ...saved,
    pos: Math.max(saved.pos, browser.pos),
    quickPos: Math.max(saved.quickPos, browser.quickPos),
    answers,
    custom: [...saved.custom, ...browser.custom.filter(trait => !savedTraits.has(trait.id))],
    people: [...saved.people, ...browser.people.filter(person => !savedPeople.has(person.id))],
  };
}

function signOut() {
  if (saving) {
    setStatus('Saving to Google Drive. Try signing out in a moment.');
    return;
  }
  if (editVersion !== savedVersion && !confirm('Some changes are not saved yet. Sign out anyway?')) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  if (token) window.google?.accounts?.oauth2?.revoke(token, () => {});
  token = driveList = null;
  const browserList = readBrowserData(BROWSER_LIST_KEY);
  state = browserList ? restoreList(browserList) : newState();
  editVersion = savedVersion = 0;
  browserSaveFailed = false;
  view = 'build';
  personId = null;
  saveBrowserList();
  render();
}

// The readable tab mirrors the original hand-made list: traits down, people across.
function listRows(snapshot) {
  const people = snapshot.people;
  const selected = chosen(snapshot);
  const rows = [['Trait', 'Category', 'Importance', ...people.map(p => p.name)]];
  for (const c of CATEGORIES) {
    const ts = selected.filter(t => t.cat === c.id);
    if (!ts.length) continue;
    rows.push([c.name]);
    for (const t of ts) rows.push([t.text, c.name, IMP[t.kind][t.imp], ...people.map(p => {
      const v = rating(p, t);
      return v === 'u' ? '' : rateLabels(t)[v];
    })]);
  }
  const scores = people.map(person => score(person, snapshot));
  rows.push([]);
  rows.push(['Red flags seen', '', '', ...scores.map(s => s.flag.n)]);
  rows.push(['Red flags checked', '', '', ...scores.map(s => `${checked(s.flag)} of ${s.flag.total}`)]);
  rows.push(['Dealbreakers failed', '', '', ...scores.map(s => s.deal.n)]);
  rows.push(['Must-haves met (of those checked)', '', '', ...scores.map(s => pct(s.must))]);
  rows.push(['Must-haves checked', '', '', ...scores.map(s => `${checked(s.must)} of ${s.must.total}`)]);
  rows.push(['Nice-to-haves met (of those checked)', '', '', ...scores.map(s => pct(s.nice))]);
  rows.push(['Must-haves missing', '', '', ...scores.map(s => s.must.n)]);
  rows.push(['Notes', '', '', ...people.map(p => p.notes || '')]);
  const observed = traits(snapshot).filter(t => people.some(p => p.observations?.[t.id]?.trim()));
  if (observed.length) {
    rows.push([], ['Trait observations']);
    for (const t of observed) {
      rows.push([t.text, catName(t.cat), '', ...people.map(p => p.observations?.[t.id] ?? '')]);
    }
  }
  if (people.some(p => Object.values(p.reflection ?? {}).some(answer => answer.trim()))) {
    rows.push([], ['Relationship reflections']);
    for (const [key, prompt] of Object.entries(REFLECTION_PROMPTS)) {
      rows.push([prompt, '', '', ...people.map(p => p.reflection?.[key] ?? '')]);
    }
  }
  rows.push([]);
  rows.push(['This tab is rewritten each time the app saves. Make changes in the app.']);
  return rows;
}

async function writeDriveList(list, snapshot) {
  const json = JSON.stringify(snapshot);
  const chunks = [];
  for (let i = 0; i < json.length; i += 40000) chunks.push([json.slice(i, i + 40000)]);
  const tabs = [
    tabUpdate(list.sheets[TAB_DATA], chunks, true),
    tabUpdate(list.sheets[TAB_LIST], listRows(snapshot)),
  ];
  const requests = tabs.flatMap(tab => tab.requests);
  // Update both tabs together so an interrupted save can't clear the old list.
  await api(`${SHEETS}/${list.id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) });
  for (const { tab, rowCount, columnCount } of tabs) {
    Object.assign(tab.gridProperties, { rowCount, columnCount });
  }
}

function tabUpdate(tab, rows, onlyColumnA = false) {
  const { sheetId, gridProperties } = tab;
  const rowCount = Math.max(gridProperties.rowCount, rows.length);
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), gridProperties.columnCount);
  const requests = [];
  if (rowCount > gridProperties.rowCount) {
    requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: rowCount - gridProperties.rowCount } });
  }
  if (columnCount > gridProperties.columnCount) {
    requests.push({ appendDimension: { sheetId, dimension: 'COLUMNS', length: columnCount - gridProperties.columnCount } });
  }
  requests.push({ updateCells: {
    range: onlyColumnA ? { sheetId, startColumnIndex: 0, endColumnIndex: 1 } : { sheetId },
    rows: rows.map(row => ({ values: row.map(value => value === '' ? {} : {
      userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value) },
    }) })),
    fields: 'userEnteredValue',
  } });
  return { tab, requests, rowCount, columnCount };
}

function readBrowserData(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function writeBrowserData(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function clearBrowserList() {
  try { localStorage.removeItem(BROWSER_LIST_KEY); } catch { /* Drive already has the copy. */ }
}

function saveBrowserList(announce = true) {
  browserSaveFailed = !writeBrowserData(BROWSER_LIST_KEY, state);
  if (announce) showStorageStatus();
}

function showStorageStatus() {
  if (!started) setStatus('');
  else if (browserSaveFailed) setStatus('This browser could not save your list.', true);
  else setStatus('Saved in this browser');
}

function scheduleDriveSave(delay = 1200) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveDrive();
  }, delay);
}

async function saveDrive() {
  if (!driveList || saving || editVersion === savedVersion) return;
  const version = editVersion;
  saving = true;
  setStatus('Saving to Google Drive…');
  try {
    await writeDriveList(driveList, state);
    savedVersion = version;
    if (editVersion === savedVersion) setStatus('Saved in Google Drive');
  } catch {
    setStatus('Couldn’t save to Google Drive. Trying again soon.', true);
    scheduleDriveSave(5000);
  } finally {
    saving = false;
    if (editVersion !== savedVersion && !saveTimer) scheduleDriveSave();
  }
}

function changed(rerender = true) {
  if (driveList) {
    editVersion++;
    setStatus('Waiting to save to Google Drive…');
    scheduleDriveSave();
  } else {
    saveBrowserList();
  }
  if (rerender) render();
}

function setStatus(text, error = false) {
  $status.textContent = text;
  $status.classList.toggle('error', error);
}

window.addEventListener('beforeunload', e => {
  if (connecting || (driveList ? editVersion !== savedVersion : browserSaveFailed)) e.preventDefault();
});

/* ---------- Views ---------- */

function renderAccount() {
  $account.innerHTML = driveList
    ? `<a href="${esc(driveList.url)}" target="_blank" rel="noopener">Open my spreadsheet</a>
       <span class="who">${esc(driveList.email)}</span><button class="link" data-act="signout">Sign out</button>`
    : CLIENT_ID ? `<button class="link" data-act="signin" ${connecting || openingLetter ? 'disabled' : ''}>Sign in with Google</button>` : '';
}

function render() {
  renderAccount();
  $fab.hidden = !started;
  if (!started) { $app.innerHTML = introView(); return; }
  const tabs = [['build', 'Build my list'], ['review', 'Review my list'], ['people', 'Check a crush']];
  $app.innerHTML = `<nav class="tabs" aria-label="Love List sections">${tabs.map(([id, label]) =>
    `<button ${view === id ? 'aria-current="page"' : ''} data-act="view" data-v="${id}">${label}</button>`).join('')}</nav>
    <section>${view === 'build' ? buildView() : view === 'review' ? reviewView() : peopleView()}</section>`;
  sizeTraitFields();
}

function introView() {
  return `<div class="intro">
    <div class="intro-hero">
      <div>
        <h1>Before the butterflies take over.</h1>
        <p class="lede">Start with six questions about what you want in a partner. Come back to your list when someone catches your eye.</p>
        <button class="primary" data-act="start">Start my list</button>
      </div>
      <div class="letter-art" aria-hidden="true">
        <div class="envelope">
          <div class="letter"><span>&#9825;</span></div>
          <div class="envelope-flap"></div>
          <span class="envelope-seal">&#9825;</span>
        </div>
      </div>
    </div>
    <ol class="steps">
      <li><strong>Build my list</strong> Start with suggested traits and add your own.</li>
      <li><strong>Review my list</strong> Look over your red flags, dealbreakers, and preferences.</li>
      <li><strong>Check a crush</strong> Use your list as you get to know someone.</li>
    </ol>

  </div>`;
}

function showSignInPrompt() {
  return CLIENT_ID && !driveList && !signInPrompt.dismissed && signInPrompt.steps.length >= PROMPT_AFTER;
}

function signInPromptView() {
  const storage = browserSaveFailed ? 'This browser couldn’t save your changes.' : 'Your progress is saved in this browser.';
  return `<aside class="sync-prompt" aria-labelledby="sync-title">
    <h2 id="sync-title" tabindex="-1">Want to pick this up on another device?</h2>
    <p>${storage} Signing in is optional. Connect Google to save your list to a spreadsheet in your Drive and open it on other devices.</p>
    <div class="sync-actions">
      <button class="primary" data-act="signin" aria-label="Save to Google Drive with Google sign-in">Save to Google Drive</button>
      <button class="link" data-act="dismiss-signin">Keep going in this browser</button>
    </div>
  </aside>`;
}

function recordStep(id) {
  if (!id || driveList || !CLIENT_ID || signInPrompt.dismissed || signInPrompt.steps.length >= PROMPT_AFTER) return false;
  if (!signInPrompt.steps.includes(id)) {
    signInPrompt.steps.push(id);
    writeBrowserData(PROMPT_KEY, signInPrompt);
  }
  return showSignInPrompt();
}

function focusNextQuestion(promptJustShown) {
  if (!promptJustShown) { focusQuestion(); return; }
  const title = document.getElementById('sync-title');
  title.focus({ preventScroll: true });
  title.scrollIntoView({ block: 'start' });
}

function questionList() {
  return state.questionSet === 'quick' ? QUICK_QUESTIONS : QUESTIONS;
}

function questionPosition() {
  return state.questionSet === 'quick' ? state.quickPos : state.pos;
}

function setQuestionPosition(position) {
  const bounded = Math.max(0, Math.min(position, questionList().length));
  if (state.questionSet === 'quick') state.quickPos = bounded;
  else state.pos = bounded;
}

function buildView() {
  const quick = state.questionSet === 'quick';
  const questions = questionList();
  const all = traits();
  const answered = questions.filter(q => state.answers[q.id]?.imp).length
    + (quick ? 0 : state.custom.filter(t => t.imp).length);
  const total = questions.length + (quick ? 0 : state.custom.length);
  const pos = Math.min(questionPosition(), questions.length);
  const progress = `${showSignInPrompt() ? signInPromptView() : ''}<p class="muted progress-copy">
    <span>${quick ? 'Quick start' : 'Full questionnaire'}</span>
    <span>${answered} of ${total} traits answered</span></p>
    <progress class="progress" value="${answered}" max="${total}" aria-label="Traits answered"></progress>`;
  const jump = quick
    ? '<button class="link" data-act="question-set" data-set="full">Browse all categories</button>'
    : `<details class="categories"><summary>Jump to a category</summary>
        <div class="chips">${CATEGORIES.map(c => {
          const first = QUESTIONS.findIndex(q => q.cat === c.id);
          const current = QUESTIONS[pos]?.cat === c.id;
          return `<button class="chip" ${current ? 'aria-current="true"' : ''} data-act="goto" data-i="${first}">${esc(c.name)}</button>`;
        }).join('')}</div></details>
        <button class="link" data-act="question-set" data-set="quick">Go to quick start</button>`;

  if (pos >= questions.length) {
    if (quick) return `${progress}<section class="card done quick-finish" tabindex="-1" aria-labelledby="quick-finish-title">
      <h2 id="quick-finish-title">Quick start complete</h2>
      <p>You can keep building your list by category or review what you’ve chosen so far.</p>
      <div class="finish-actions">
        <button class="primary" data-act="question-set" data-set="full">Keep building my list</button>
        <button class="link" data-act="view" data-v="review">Review my answers</button>
      </div>
      <button class="link" data-act="goto" data-i="${questions.length - 1}">Back to last question</button>
    </section>`;

    const left = total - answered;
    const summary = left
      ? `${left} trait${left === 1 ? ' is' : 's are'} still unanswered. You can revisit them by category.`
      : 'Review your list and add anything that’s missing.';
    return `${progress}<div class="card done" tabindex="-1">
      <h2>You reached the end of the questionnaire</h2>
      <p>${summary}</p>
      <button class="primary" data-act="view" data-v="review">Review my list</button>
    </div>${jump}`;
  }

  const q = questions[pos];
  const t = all.find(x => x.id === q.id);
  const blank = t.text.includes('___');
  return `${progress}
    <div class="card question" tabindex="-1" aria-labelledby="question-category">
      <p class="cat" id="question-category">${esc(catName(q.cat))} · ${pos + 1} of ${questions.length}</p>
      <label class="sr" for="trait">Trait wording</label>
      <textarea id="trait" class="trait" rows="1" aria-describedby="trait-hint" data-edit="${q.id}">${esc(t.text)}</textarea>
      <p class="hint" id="trait-hint">${blank ? 'Fill in the blank. ' : 'You can edit the wording. '}${esc(q.h || '')}</p>
      <p class="ask">${ASK[t.kind]}</p>
      <div class="choices">${Object.entries(IMP[t.kind]).map(([k, label], i) =>
        `<button class="choice ${k}${t.imp === k ? ' on' : ''}" data-act="choose" data-id="${q.id}" data-imp="${k}" aria-pressed="${t.imp === k}"><kbd aria-hidden="true">${i + 1}</kbd><span class="ic" aria-hidden="true">${ICON[k]}</span>${label}</button>`).join('')}</div>
      <div class="nav">
        <button class="link" data-act="goto" data-i="${pos - 1}" ${pos === 0 ? 'disabled' : ''}>← Back</button>
        <button class="link" data-act="goto" data-i="${pos + 1}" data-step="${q.id}">Skip for now →</button>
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
    <h1 class="section-title">A love note to your future self</h1>
    ${group(flags, '⚑ Red flags')}
    ${group(deals, 'Dealbreakers')}
    ${must.length > MUST_WARN ? `<p class="note">You have ${must.length} must-haves, not counting red flags and dealbreakers. That's a lot. Hinge's relationship scientist warns that a long list of must-haves can rule out great partners. Could some of these be nice-to-haves?</p>` : ''}
    ${group(must, 'Must have')}
    ${group(nice, 'Nice to have')}
    ${group(skip, 'Doesn\'t matter', false)}
    `;
}

function personTypeOptions(kind) {
  return `<option value="crush" ${kind !== 'ex' ? 'selected' : ''}>New crush</option>
    <option value="ex" ${kind === 'ex' ? 'selected' : ''}>Old flame</option>`;
}

function peopleView() {
  const p = state.people.find(x => x.id === personId);
  if (p) return personView(p);
  return `
    <div class="card">
      <h2>Who keeps crossing your mind?</h2>
      <form class="add" data-form="add-person">
        <label>Name or nickname<input name="name" required pattern=".*[^\\s].*" autocomplete="off"></label>
        <label>I’m thinking of<select name="kind">${personTypeOptions()}</select></label>
        <button class="primary">Add person</button>
      </form>
    </div>
    ${state.people.length ? `<ul class="people-list" aria-label="Crushes">${state.people.map(p => {
      const s = score(p), v = verdict(s);
      return `<li class="person-card">
        <button class="link" data-act="person" data-id="${p.id}">${esc(p.name)}</button>
        ${p.kind === 'ex' ? '<p class="muted person-type">Old flame</p>' : ''}
        ${personMetrics(s)}
        <span class="badge ${v.cls}">${v.text}</span>
      </li>`;
    }).join('')}</ul>` : '<p class="muted">See how a new crush or an old flame stacks up against your list.</p>'}`;
}

function checkedSummary(part, label) {
  if (!part.total) return '—';
  const count = checked(part);
  if (!count) return `${part.u} unchecked`;
  return `${part.y} of ${count} checked ${label}${part.u ? `, ${part.u} unchecked` : ''}`;
}

function personMetrics(s) {
  let flags = '—';
  if (s.flag.total) {
    flags = checked(s.flag) ? `${s.flag.n} seen` : '—';
    if (s.flag.u) flags = checked(s.flag) ? `${flags}, ${s.flag.u} unchecked` : `${s.flag.u} unchecked`;
  }
  return `<dl class="metrics">
    <div><dt>Red flags</dt><dd>${flags}</dd></div>
    <div><dt>Dealbreakers</dt><dd>${checkedSummary(s.deal, 'pass')}</dd></div>
    <div><dt>Must-haves</dt><dd>${checkedSummary(s.must, 'met')}</dd></div>
    <div><dt>Nice-to-haves</dt><dd>${checkedSummary(s.nice, 'met')}</dd></div>
  </dl>`;
}

function observationView(p, t) {
  const key = `${p.id}/${t.id}`;
  const text = p.observations?.[t.id] ?? '';
  return `<details class="observation" data-observation-key="${esc(key)}" ${openObservations.has(key) ? 'open' : ''}>
      <summary aria-label="Observation for ${esc(t.text)}"><span>${text.trim() ? 'View observation' : 'Add an observation'}</span></summary>
      <textarea rows="2" data-observation="${esc(t.id)}" aria-label="Observation about ${esc(t.text)}" placeholder="What did you see or hear?">${esc(text)}</textarea>
    </details>`;
}

function reflectionView(p) {
  return `<section id="old-flame-reflection" class="card reflection" aria-labelledby="reflection-title">
    <h2 id="reflection-title">What did this relationship teach you?</h2>
    <p class="muted">Keep what you learned for the next relationship.</p>
    ${Object.entries(REFLECTION_PROMPTS).map(([key, prompt]) => {
      const answer = p.reflection?.[key] ?? '';
      return `<div class="reflection-entry">
        <label class="notes">${prompt}<textarea rows="2" data-reflection="${key}">${esc(answer)}</textarea></label>
        <button class="link" data-act="reflection-trait" data-key="${key}" ${answer.trim() ? '' : 'disabled'}>Turn into a trait</button>
      </div>`;
    }).join('')}
  </section>`;
}

function personView(p) {
  const s = score(p), v = verdict(s);
  const section = (b, title, sub = '') => {
    const ts = chosen().filter(t => bucket(t) === b);
    return ts.length ? `<h2>${title}</h2>${sub}<ul class="rows">${ts.map(t => `<li class="row rate">
      <span class="text" id="rating-${t.id}">${esc(t.text)}</span>
      <span class="seg" role="group" aria-labelledby="rating-${t.id}">${Object.entries(rateLabels(t)).map(([k, l]) =>
        `<button class="${k}${rating(p, t) === k ? ' on' : ''}" data-act="rate" data-id="${t.id}" data-r="${k}" aria-pressed="${rating(p, t) === k}">${l}</button>`).join('')}</span>
      ${observationView(p, t)}
    </li>`).join('')}</ul>` : '';
  };
  return `
    <button class="link" data-act="person" data-id="">← All crushes</button>
    <div class="card person-summary" tabindex="-1" aria-label="Crush summary">
      <div class="person-head">
        <input class="name" value="${esc(p.name)}" data-pedit="name" aria-label="Name">
        <span class="badge ${v.cls}">${v.text}</span>
      </div>
      <label class="person-kind">Person type <select data-act="person-kind">${personTypeOptions(p.kind)}</select></label>
      ${p.kind === 'ex' ? '<a class="reflection-jump" href="#old-flame-reflection">Reflect on this relationship</a>' : ''}
      ${personMetrics(s)}
      <label class="notes">Notes<textarea rows="3" data-pedit="notes" placeholder="Anything you want to remember">${esc(p.notes || '')}</textarea></label>
    </div>
    ${chosen().length ? '' : '<p class="muted">Choose traits in Build my list to rate this person here.</p>'}
    ${section('flag', '⚑ Red flags', '<p class="muted">Have you seen any of these? One bad day isn\'t a pattern, but a pattern is a warning.</p>')}
    ${section('deal', 'Dealbreakers')}
    ${section('must', 'Must have')}
    ${section('nice', 'Nice to have')}
    ${p.kind === 'ex' ? reflectionView(p) : ''}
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
  if (top < $header.getBoundingClientRect().bottom || bottom > window.innerHeight) card.scrollIntoView({ block: 'start' });
}

window.addEventListener('resize', () => sizeTraitFields());
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--header-height', `${$header.offsetHeight}px`);
}).observe($header);
document.fonts?.ready.then(() => sizeTraitFields());
$app.addEventListener('toggle', e => {
  const group = e.target;
  if (group.matches('.observation')) {
    const key = group.dataset.observationKey;
    if (group.open) openObservations.add(key);
    else openObservations.delete(key);
  } else if (group.matches('.review-group')) {
    reviewGroups.set(group.dataset.group, group.open);
    if (group.open) sizeTraitFields(group);
  }
}, true);


/* ---------- Events ---------- */

async function startList(button) {
  if (started || connecting) return;
  started = true;
  openingLetter = true;
  button.setAttribute('aria-disabled', 'true');
  saveBrowserList(false);
  renderAccount();

  const art = $app.querySelector('.letter-art');
  if (art?.getAnimations && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    if (art.getBoundingClientRect().bottom > window.innerHeight) art.scrollIntoView({ block: 'nearest' });
    art.classList.add('opening');
    const animations = art.getAnimations({ subtree: true });
    await Promise.allSettled(animations.map(animation => animation.finished));
  }

  openingLetter = false;
  $story.open = false;
  showStorageStatus();
  render();
  scrollTo(0, 0);
  $app.querySelector('.question, .done')?.focus({ preventScroll: true });
}


function moveThroughQuestions(position, step, event) {
  const finishingQuickStart = state.questionSet === 'quick'
    && questionPosition() < QUICK_QUESTIONS.length && position === QUICK_QUESTIONS.length;
  if (finishingQuickStart && event.detail) {
    lastQuickAnswerTap = { x: event.clientX, y: event.clientY, at: performance.now() };
  }
  setQuestionPosition(position);
  const showPrompt = recordStep(step);
  changed();
  focusNextQuestion(showPrompt && !finishingQuickStart);
}

function repeatedQuickAnswerTap(button, event) {
  const tap = lastQuickAnswerTap;
  return tap && event.detail > 0 && button.closest('.quick-finish')
    && performance.now() - tap.at < 450
    && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) < 24;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT' || repeatedQuickAnswerTap(b, e)) return;
  const d = b.dataset;
  switch (d.act) {
    case 'start': startList(b); break;
    case 'dismiss-signin':
      signInPrompt.dismissed = true;
      writeBrowserData(PROMPT_KEY, signInPrompt);
      render();
      focusQuestion();
      break;
    case 'signin': signIn(); break;
    case 'signout': signOut(); break;
    case 'view':
      view = d.v; personId = null; render();
      $app.querySelector('.tabs [aria-current]').focus({ preventScroll: true });
      scrollTo(0, 0);
      break;
    case 'question-set':
      state.questionSet = d.set;
      changed();
      focusQuestion();
      break;
    case 'goto':
      moveThroughQuestions(+d.i, d.step, e);
      break;
    case 'choose':
      setTrait(d.id, { imp: d.imp });
      moveThroughQuestions(questionPosition() + 1, d.id, e);
      break;
    case 'add-open': openAdd(); break;
    case 'reflection-trait': {
      const text = state.people.find(p => p.id === personId)?.reflection?.[d.key];
      if (text?.trim()) openAdd(text.trim().replace(/\s+/g, ' '), d.key);
      break;
    }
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
  } else if (e.target.dataset.act === 'person-kind') {
    const p = state.people.find(person => person.id === personId);
    p.kind = e.target.value;
    changed();
    $app.querySelector('[data-act="person-kind"]').focus({ preventScroll: true });
  }
});

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.edit) { setTrait(el.dataset.edit, { text: el.value }); if (el.tagName === 'TEXTAREA') autoSize(el); changed(false); }
  if (el.dataset.pedit) {
    state.people.find(p => p.id === personId)[el.dataset.pedit] = el.value;
    changed(false);
  }
  if (el.dataset.observation) {
    const p = state.people.find(person => person.id === personId);
    p.observations ??= {};
    p.observations[el.dataset.observation] = el.value;
    el.closest('details').querySelector('summary span').textContent = el.value.trim()
      ? 'View observation' : 'Add an observation';
    changed(false);
  }
  if (el.dataset.reflection) {
    const p = state.people.find(person => person.id === personId);
    p.reflection ??= {};
    p.reflection[el.dataset.reflection] = el.value;
    el.closest('.reflection-entry').querySelector('button').disabled = !el.value.trim();
    changed(false);
  }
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
    state.people.push({ id: 'p-' + id, name: f.get('name').trim(), kind: f.get('kind'), notes: '', ratings: {} });
    personId = 'p-' + id;
  }
  changed();
  if (formType === 'add-trait') {
    const source = $dialog.dataset.reflectionSource;
    const trigger = source && $app.querySelector(`[data-act="reflection-trait"][data-key="${source}"]`);
    (trigger || $fab).focus({ preventScroll: true });
  } else {
    $app.querySelector('.person-summary').focus({ preventScroll: true });
  }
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
function openAdd(text = '', reflectionSource = '') {
  const f = $addForm;
  f.reset();
  $dialog.dataset.reflectionSource = reflectionSource;
  const q = view === 'build' && questionList()[questionPosition()];
  f.cat.value = reflectionSource ? 'character' : q ? q.cat : 'attraction';
  f.text.value = text;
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
  if (!started || connecting || openingLetter || $dialog.open || $listDialog.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === '+') { e.preventDefault(); openAdd(); return; }
  if (view !== 'build') return;
  if (/^[1-3]$/.test(e.key)) document.querySelectorAll('[data-act="choose"]')[+e.key - 1]?.click();
});

/* ---------- Start ---------- */

if (started) {
  $story.open = false;
  saveBrowserList();
}
render();
