// Paste the OAuth client ID from Google Cloud Console here (see README.md).
const CLIENT_ID = '127056573787-e743quhdn725be37pslsbp8hji6trmqj.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const APP_KEY = 'theListApp';
const TAB_LIST = 'My Love List';
const TAB_DATA = 'App data';
const IMPORTANCE = { must: 'Must have', nice: 'Nice to have', skip: 'Leave off my list' };
const IMP = {
  flag: { flag: 'Keep as a red flag', skip: IMPORTANCE.skip },
  deal: IMPORTANCE,
  pref: IMPORTANCE,
  style: { works: 'Works for me', conditional: 'Works for me if…', hard: 'Hard for me', skip: IMPORTANCE.skip },
};
const ICON = { works: '♡', conditional: '◇', hard: '·', flag: '⚑', must: '♥', nice: '♡', skip: '·' };
const RATE = { y: 'Yes', n: 'No', u: 'Not sure yet' };
// For a red flag, "y" means the good outcome (not seen) so scoring stays the same everywhere.
const FLAG_RATE = { y: 'Not seen', n: 'Seen it', u: 'Too early to tell' };
const STYLE_RATE = { y: 'Fits my needs', n: 'Hard for me', u: 'Too early to tell' };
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
const QUESTIONS_BY_CATEGORY = new Map(CATEGORIES.map(cat => [cat.id, QUESTIONS.filter(q => q.cat === cat.id)]));
const MIXED_QUESTIONS = mixQuestionGroups();

function mixQuestionGroups() {
  const groups = [...QUESTIONS_BY_CATEGORY.values()];
  // Keep the first red flag a few questions in, then take one from each group per round.
  groups.splice(3, 0, groups.shift());
  const rounds = Math.max(...groups.map(group => group.length));
  const mixed = [];
  for (let i = 0; i < rounds; i++) {
    for (const group of groups) {
      if (group[i]) mixed.push(group[i]);
    }
  }
  return mixed;
}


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
const $conditionDialog = document.getElementById('condition-dialog');

function newState() {
  return {
    version: 1, questionSet: 'quick', quickPos: 0, mixedQuestion: MIXED_QUESTIONS[0].id,
    categoryId: null, categoryQuestion: null, answers: {}, custom: [], people: [],
  };
}

function restoreList(list) {
  const { pos, ...saved } = list;
  const restored = { ...newState(), questionSet: 'full', ...saved };
  // The old full questionnaire saved an index in the category-by-category order.
  if (!Object.hasOwn(saved, 'mixedQuestion') && pos > 0) {
    restored.mixedQuestion = QUESTIONS[pos]?.id ?? null;
  }
  return restored;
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
      out.push({
        id: q.id, cat: c.id, kind: c.kind, hint: q.h, condition: a.condition, childChoice: a.childChoice,
        text: a.text ?? q.options?.[a.childChoice]?.trait ?? q.t,
        imp: a.imp ?? (c.kind === 'flag' ? 'flag' : undefined),
      });
    }
    for (const t of snapshot.custom) if (t.cat === c.id) out.push({ ...t, kind: c.kind, custom: true });
  }
  return out;
}
function chosen(snapshot = state) {
  return traits(snapshot).filter(t => t.imp && t.imp !== 'skip');
}

function bucket(t) {
  if (t.kind === 'style') return 'style';
  if (t.imp === 'flag' || t.imp === 'nice') return t.imp;
  return t.kind === 'deal' ? 'deal' : 'must';
}

function preferenceLabel(t) {
  const label = IMP[t.kind][t.imp];
  return t.imp === 'conditional' && t.condition ? `${label} ${t.condition}` : label;
}

function rating(p, t) { return p.ratings[t.id] ?? 'u'; }
function rateLabels(t) {
  if (t.kind === 'flag') return FLAG_RATE;
  if (t.kind === 'style') return STYLE_RATE;
  return t.text.endsWith('(long-term)') ? { ...RATE, u: 'Too early to tell' } : RATE;
}

function setTrait(id, patch) {
  const custom = state.custom.find(t => t.id === id);
  if (custom) Object.assign(custom, patch);
  else state.answers[id] = { ...state.answers[id], ...patch };
}

function score(p, snapshot = state) {
  const s = {};
  for (const b of ['flag', 'deal', 'must', 'nice', 'style']) s[b] = { y: 0, n: 0, u: 0, total: 0 };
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
  if (s.deal.n) return { cls: 'bad', text: `Missing ${plural(s.deal.n, 'practical must-have')}` };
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
  return list.quickPos > 0 || list.mixedQuestion !== MIXED_QUESTIONS[0].id
    || list.questionSet === 'category' || Object.keys(list.answers).length > 0 || list.custom.length > 0 || list.people.length > 0;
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
    mixedQuestion: positionOf(MIXED_QUESTIONS, browser.mixedQuestion) > positionOf(MIXED_QUESTIONS, saved.mixedQuestion)
      ? browser.mixedQuestion : saved.mixedQuestion,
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
    for (const t of ts) rows.push([t.text, c.name, preferenceLabel(t), ...people.map(p => {
      const v = rating(p, t);
      return v === 'u' ? '' : rateLabels(t)[v];
    })]);
  }
  const scores = people.map(person => score(person, snapshot));
  rows.push([]);
  rows.push(['Red flags seen', '', '', ...scores.map(s => s.flag.n)]);
  rows.push(['Red flags checked', '', '', ...scores.map(s => `${checked(s.flag)} of ${s.flag.total}`)]);
  rows.push(['Practical must-haves missing', '', '', ...scores.map(s => s.deal.n)]);
  rows.push(['Other must-haves met (of those checked)', '', '', ...scores.map(s => pct(s.must))]);
  rows.push(['Other must-haves checked', '', '', ...scores.map(s => `${checked(s.must)} of ${s.must.total}`)]);
  rows.push(['Nice-to-haves met (of those checked)', '', '', ...scores.map(s => pct(s.nice))]);
  rows.push(['Other must-haves missing', '', '', ...scores.map(s => s.must.n)]);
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
      <li><strong>Review my list</strong> Look over your red flags, must-haves, and preferences.</li>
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
  if (state.questionSet === 'quick') return QUICK_QUESTIONS;
  if (state.questionSet === 'category') return QUESTIONS_BY_CATEGORY.get(state.categoryId);
  return MIXED_QUESTIONS;
}

function positionOf(questions, id) {
  if (id === null) return questions.length;
  return Math.max(0, questions.findIndex(q => q.id === id));
}

function questionPosition() {
  if (state.questionSet === 'quick') return state.quickPos;
  if (state.questionSet === 'category') return positionOf(questionList(), state.categoryQuestion);
  return positionOf(MIXED_QUESTIONS, state.mixedQuestion);
}

function setQuestionPosition(position) {
  const questions = questionList();
  const bounded = Math.max(0, Math.min(position, questions.length));
  if (state.questionSet === 'quick') state.quickPos = bounded;
  else if (state.questionSet === 'category') state.categoryQuestion = questions[bounded]?.id ?? null;
  else state.mixedQuestion = questions[bounded]?.id ?? null;
}

function buildView() {
  const quick = state.questionSet === 'quick';
  const inCategory = state.questionSet === 'category';
  const questions = questionList();
  const all = traits();
  const customs = quick ? [] : state.custom.filter(t => !inCategory || t.cat === state.categoryId);
  const answered = questions.filter(q => state.answers[q.id]?.imp).length + customs.filter(t => t.imp).length;
  const total = questions.length + customs.length;
  const pos = Math.min(questionPosition(), questions.length);
  const viewLabel = quick ? 'Quick start' : inCategory ? catName(state.categoryId) : 'Full questionnaire';
  const progress = `${showSignInPrompt() ? signInPromptView() : ''}<p class="muted progress-copy">
    <span>${esc(viewLabel)}</span>
    <span>${answered} of ${total} traits answered</span></p>
    <progress class="progress" value="${answered}" max="${total}" aria-label="Traits answered"></progress>`;
  const jump = quick
    ? '<button class="link" data-act="question-set" data-set="full">Browse all categories</button>'
    : `<details class="categories"><summary>Jump to a category</summary>
        <div class="chips">${CATEGORIES.map(c => {
          const current = inCategory && state.categoryId === c.id;
          return `<button class="chip" ${current ? 'aria-current="true"' : ''} data-act="question-category" data-cat="${c.id}">${esc(c.name)}</button>`;
        }).join('')}</div></details>
        ${inCategory ? '<button class="link" data-act="question-set" data-set="full">Back to mixed questions</button>'
          : '<button class="link" data-act="question-set" data-set="quick">Go to quick start</button>'}`;

  if (pos >= questions.length) {
    if (quick) return `${progress}<section class="card done quick-finish" tabindex="-1" aria-labelledby="quick-finish-title">
      <h2 id="quick-finish-title">Quick start complete</h2>
      <p>Keep building with questions from different categories, or review what you’ve chosen so far.</p>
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
      <h2>${inCategory ? `You reached the end of ${esc(viewLabel)}` : 'You reached the end of the questionnaire'}</h2>
      <p>${summary}</p>
      <button class="primary" data-act="view" data-v="review">Review my list</button>
    </div>${jump}`;
  }

  const q = questions[pos];
  const t = all.find(x => x.id === q.id);
  const blank = t.text.includes('___');
  const childrenAnswered = t.childChoice || state.answers[q.id]?.text !== undefined || t.imp;
  return `${progress}
    <div class="card question" tabindex="-1" aria-labelledby="question-category">
      <p class="cat" id="question-category">${esc(catName(q.cat))} · ${pos + 1} of ${questions.length}</p>
      ${q.prompt ? childrenChoices(q, t) : ''}
      ${!q.prompt || childrenAnswered ? `<label class="${q.prompt ? 'trait-label' : 'sr'}" for="trait">${q.prompt ? 'How this will appear on your list' : 'Trait wording'}</label>
        <textarea id="trait" class="trait" rows="1" aria-describedby="trait-hint" data-edit="${q.id}">${esc(t.text)}</textarea>
        <p class="hint" id="trait-hint">${blank ? 'Fill in the blank. ' : 'You can edit the wording. '}${q.prompt ? '' : esc(q.h || '')}</p>
        <p class="ask">${ASK[t.kind]}</p>
        <div class="choices">${Object.entries(IMP[t.kind]).map(([k, label], i) =>
          `<button class="choice ${k}${t.imp === k ? ' on' : ''}" data-act="choose" data-id="${q.id}" data-imp="${k}" aria-pressed="${t.imp === k}"><kbd aria-hidden="true">${i + 1}</kbd><span class="ic" aria-hidden="true">${ICON[k]}</span>${label}</button>`).join('')}</div>
        ${t.imp === 'conditional' ? `<p class="style-condition">${esc(preferenceLabel(t))}</p>` : ''}` : ''}
      <div class="nav">
        <button class="link" data-act="goto" data-i="${pos - 1}" ${pos === 0 ? 'disabled' : ''}>← Back</button>
        <button class="link" data-act="goto" data-i="${pos + 1}" data-step="${q.id}">Skip for now →</button>
      </div>
    </div>${jump}`;
}

function childrenChoices(q, t) {
  return `<fieldset class="children-choices" aria-describedby="children-hint">
    <legend>${esc(q.prompt)}</legend>
    <p class="hint" id="children-hint">${esc(q.h)}</p>
    <div class="choices">${Object.entries(q.options).map(([value, option]) =>
      `<button class="choice${t.childChoice === value ? ' on' : ''}" data-act="children-choice" data-id="${q.id}" data-choice="${value}" aria-pressed="${t.childChoice === value}">${option.label}</button>`).join('')}</div>
  </fieldset>`;
}

const ASK = {
  flag: 'Keep this behavior as a red flag?',
  style: 'How would this way of handling disagreements work for you?',

  deal: 'How important is this to you?',
  pref: 'How important is this to you?',
};

function traitRow(t) {
  return `<li class="row">
    <textarea class="text" rows="1" data-edit="${t.id}" aria-label="Trait wording">${esc(t.text)}</textarea>
    <select data-act="imp" data-id="${t.id}" aria-label="${t.kind === 'style' ? 'Conflict style preference' : 'Importance'}">${Object.entries(IMP[t.kind]).map(([k, l]) =>
      `<option value="${k}"${t.imp === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
    ${t.imp === 'conditional' ? `<span class="style-condition">${esc(t.condition)}</span>
      <button class="link" data-act="edit-condition" data-id="${t.id}">Edit condition</button>` : ''}
    ${t.custom ? `<button class="link danger" data-act="del-trait" data-id="${t.id}" aria-label="Delete">Delete</button>` : ''}
  </li>`;
}

function reviewView() {
  const all = traits();
  const flags = all.filter(t => t.imp === 'flag'), deals = all.filter(t => t.imp === 'must' && t.kind === 'deal');
  const must = all.filter(t => t.imp === 'must' && t.kind === 'pref'), nice = all.filter(t => t.imp === 'nice'), skip = all.filter(t => t.imp === 'skip');
  const styles = all.filter(t => t.kind === 'style' && t.imp && t.imp !== 'skip');
  const group = (list, title, open = true) => `<details class="review-group" data-group="${title}" ${(reviewGroups.get(title) ?? open) ? 'open' : ''}><summary><h2>${title} <span class="count">${list.length}</span></h2></summary>
    ${CATEGORIES.map(c => {
      const ts = list.filter(t => t.cat === c.id);
      return ts.length ? `<h3>${esc(c.name)}</h3><ul class="rows">${ts.map(traitRow).join('')}</ul>` : '';
    }).join('') || '<p class="muted">None yet.</p>'}</details>`;
  return `
    <h1 class="section-title">A love note to your future self</h1>
    ${group(flags, '⚑ Red flags')}
    ${group(deals, 'Practical must-haves')}
    ${styles.length ? group(styles, 'Conflict styles') : ''}
    ${must.length > MUST_WARN ? `<p class="note">You have ${must.length} other must-haves. If any are flexible, consider marking them Nice to have.</p>` : ''}
    ${group(must, 'Other must-haves')}
    ${group(nice, 'Nice to have')}
    ${group(skip, 'Left off my list', false)}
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
    <div><dt>Practical must-haves</dt><dd>${checkedSummary(s.deal, 'met')}</dd></div>
    <div><dt>Other must-haves</dt><dd>${checkedSummary(s.must, 'met')}</dd></div>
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
      <span class="text" id="rating-${t.id}">${esc(t.text)}
        ${t.kind === 'style' ? `<span class="style-condition">${esc(preferenceLabel(t))}</span>` : ''}
      </span>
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
    ${section('deal', 'Practical must-haves')}
    ${section('style', 'Conflict styles', '<p class="muted">Think about how this approach works for you when you disagree.</p>')}
    ${section('must', 'Other must-haves')}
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
  if (finishingQuickStart && event?.detail) {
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
    case 'question-category': {
      const questions = QUESTIONS_BY_CATEGORY.get(d.cat);
      if (!questions?.length) break;
      state.questionSet = 'category';
      state.categoryId = d.cat;
      state.categoryQuestion = questions[0].id;
      changed();
      focusQuestion();
      break;
    }
    case 'goto':
      moveThroughQuestions(+d.i, d.step, e);
      break;
    case 'children-choice': {
      const q = QUESTIONS.find(question => question.id === d.id);
      const answer = state.answers[d.id];
      if (answer?.childChoice !== d.choice) {
        setTrait(d.id, { childChoice: d.choice, text: q.options[d.choice].trait });
        changed();
        $app.querySelector(`[data-act="children-choice"][data-choice="${d.choice}"]`).focus({ preventScroll: true });
      }
      break;
    }
    case 'choose':
      if (d.imp === 'conditional') openCondition(d.id, true);
      else {
        setTrait(d.id, { imp: d.imp });
        moveThroughQuestions(questionPosition() + 1, d.id, e);
      }
      break;
    case 'edit-condition': openCondition(d.id); break;
    case 'condition-close': $conditionDialog.close(); break;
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
    const value = e.target.value;
    if (value === 'conditional') {
      e.target.value = traits().find(t => t.id === id).imp;
      openCondition(id);
    } else {
      setTrait(id, { imp: value });
      changed();
      focusPreference(id);
    }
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

function focusPreference(id) {
  const select = $app.querySelector(`select[data-id="${CSS.escape(id)}"]`);
  const group = select?.closest('details');
  if (group?.open) select.focus();
  else group?.querySelector('summary').focus();
}

function openCondition(id, advance = false) {
  const trait = traits().find(t => t.id === id);
  $conditionDialog.dataset.trait = id;
  $conditionDialog.dataset.advance = advance ? 'yes' : 'no';
  $conditionDialog.querySelector('.condition-trait').textContent = trait.text;
  $conditionDialog.querySelector('input').value = trait.condition ?? '';
  $conditionDialog.showModal();
}

function saveCondition(form) {
  const condition = new FormData(form).get('condition').trim();
  const { trait, advance } = $conditionDialog.dataset;
  if (!condition) return;
  setTrait(trait, { imp: 'conditional', condition });
  $conditionDialog.close();
  if (advance === 'yes') moveThroughQuestions(questionPosition() + 1, trait);
  else {
    changed();
    focusPreference(trait);
  }
}

document.addEventListener('submit', e => {
  const formType = e.target.dataset.form;
  if (formType === 'style-condition') {
    e.preventDefault();
    saveCondition(e.target);
    return;
  }
  if (formType !== 'add-trait' && formType !== 'add-person') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const id = Date.now().toString(36);
  if (formType === 'add-trait') {
    const trait = { id: 'c-' + id, cat: f.get('cat'), text: f.get('text').trim(), imp: f.get('imp') };
    if (trait.imp === 'conditional') trait.condition = f.get('condition').trim();
    state.custom.push(trait);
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
$addForm.imp.addEventListener('change', showAddCondition);

function showAddCondition() {
  const field = $addForm.querySelector('[name="condition"]');
  const needed = $addForm.imp.value === 'conditional';
  field.closest('label').hidden = !needed;
  field.disabled = !needed;
  field.required = needed;
}
function fillImp() {
  const kind = kindOf($addForm.cat.value);
  $addForm.imp.innerHTML = Object.entries(IMP[kind]).filter(([k]) => k !== 'skip')
    .map(([k, l]) => `<option value="${k}"${k === (kind === 'flag' ? 'flag' : kind === 'style' ? 'works' : 'nice') ? ' selected' : ''}>${ICON[k]} ${l}</option>`).join('');
  showAddCondition();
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
  if (!started || connecting || openingLetter || $dialog.open || $conditionDialog.open || $listDialog.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === '+') { e.preventDefault(); openAdd(); return; }
  if (view !== 'build') return;
  if (/^[1-4]$/.test(e.key)) document.querySelectorAll('[data-act="choose"]')[+e.key - 1]?.click();
});

/* ---------- Start ---------- */

if (started) {
  $story.open = false;
  saveBrowserList();
}
render();
