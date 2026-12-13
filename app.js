'use strict';
/* PROJECT 90 — offline PWA. All data lives in IndexedDB on this device. */

// ============ Constants ============
const LAST_DAY = 90, HABITS = 8, MILESTONES = [30, 60, 90], WEEKS = 13;
const DEFAULT_HABITS = ['Workout 45 min', 'Hit protein target', 'Stay within calories', '10,000 steps',
  'Drink 3 L water', 'Read 10 pages', '2 hours deep work', '7+ hours sleep'];
const WORKOUT_TYPES = ['Strength', 'Cardio', 'HIIT', 'Mobility', 'Sport', 'Walk', 'Other'];
const ACTIVITY = [
  { label: 'Sedentary', mult: 1.2 },
  { label: 'Light · 1–3 workouts/wk', mult: 1.375 },
  { label: 'Moderate · 3–5 workouts/wk', mult: 1.55 },
  { label: 'Very active · 6–7/wk', mult: 1.725 },
  { label: 'Athlete · twice a day', mult: 1.9 },
];
const GOALS = { cut: { label: 'Lose fat', f: 0.8 }, maintain: { label: 'Maintain', f: 1 }, gain: { label: 'Build muscle', f: 1.1 } };

// ============ State ============
const S = { profile: null, days: {}, weeks: {}, assessments: {}, meta: { lastBackup: 0 }, view: 'today', sheet: null, chart: 'weight' };

function defaultProfile() {
  return { name: '', startDate: todayStr(), habitNames: [...DEFAULT_HABITS], sex: 'male', age: 30, height: 70,
    startWeight: 180, goalWeight: 170, activity: 2, goal: 'cut', usesMetric: false, streakThreshold: 6, onboarded: false };
}
function newEntry(day) {
  return { day, habits: Array(HABITS).fill(false), weight: null, waist: null, protein: null, calories: null,
    sleepHours: null, steps: null, screenTimeHours: null, workoutDone: false, workoutType: 'Strength',
    workoutMinutes: 0, workoutNotes: '', businessHours: 0, studyHours: 0, priority: '', priorityDone: false,
    journal: '', finalized: false, finalizedAt: null };
}
const getEntry = d => S.days[d] || (S.days[d] = newEntry(d));
const getWeek = n => S.weeks[n] || (S.weeks[n] = { week: n, rating: 7, wins: '', challenges: '', lessons: '', nextFocus: '', completed: false, completedAt: null });
const getAssess = m => S.assessments[m] || (S.assessments[m] = { milestone: m, energy: 5, discipline: 5, physique: 5, focus: 5, mindset: 5, biggestWin: '', whatChanged: '', nextPhase: '', completed: false, completedAt: null });

// ============ IndexedDB (auto-saving) ============
let db;
const STORES = ['kv', 'days', 'weeks', 'assessments'];
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('project90', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('kv');
      d.createObjectStore('days', { keyPath: 'day' });
      d.createObjectStore('weeks', { keyPath: 'week' });
      d.createObjectStore('assessments', { keyPath: 'milestone' });
    };
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
}
const req = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const txDone = tx => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

const pending = new Map();
let saveTimer = null;
function save(store, obj, key) {
  const id = key ?? obj.day ?? obj.week ?? obj.milestone;
  pending.set(store + '|' + id, { store, obj, key });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}
function flush() {
  clearTimeout(saveTimer);
  if (!pending.size || !db) return Promise.resolve();
  const items = [...pending.values()];
  pending.clear();
  const tx = db.transaction(STORES, 'readwrite');
  for (const { store, obj, key } of items) {
    key !== undefined ? tx.objectStore(store).put(obj, key) : tx.objectStore(store).put(obj);
  }
  return txDone(tx).catch(e => toast('Save failed: ' + e));
}
const saveProfile = () => save('kv', S.profile, 'profile');
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush();
  else if (S.profile) render();   // new day after midnight
});
window.addEventListener('pagehide', flush);

async function load() {
  await openDB();
  const tx = db.transaction(STORES);
  const [p, meta, days, weeks, as] = await Promise.all([
    req(tx.objectStore('kv').get('profile')), req(tx.objectStore('kv').get('meta')),
    req(tx.objectStore('days').getAll()), req(tx.objectStore('weeks').getAll()), req(tx.objectStore('assessments').getAll()),
  ]);
  S.profile = p || defaultProfile();
  S.meta = meta || { lastBackup: 0 };
  S.days = {}; S.weeks = {}; S.assessments = {};
  days.forEach(d => S.days[d.day] = d);
  weeks.forEach(w => S.weeks[w.week] = w);
  as.forEach(a => S.assessments[a.milestone] = a);
}

// ============ Dates & formatting ============
const pad = n => String(n).padStart(2, '0');
const localStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => localStr(new Date());
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const dayIndex = s => Math.round((utc(s) - utc(S.profile.startDate)) / 864e5);
const dateFor = i => { const t = new Date(utc(S.profile.startDate) + i * 864e5); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const fmtDate = (s, o = { month: 'short', day: 'numeric' }) => new Date(utc(s)).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const one = v => v == null || isNaN(v) ? '—' : String(Math.round(v * 10) / 10);
const whole = v => v == null ? '—' : Math.round(v).toLocaleString('en-US');
const signed = (v, u) => v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} ${u}`;
const hrs = v => one(v) + 'h';
const numStr = v => v == null ? '' : String(Math.round(v * 100) / 100);
const wUnit = () => S.profile.usesMetric ? 'kg' : 'lb';
const lUnit = () => S.profile.usesMetric ? 'cm' : 'in';
const habitName = i => (S.profile.habitNames[i] || '').trim() || `Habit ${i + 1}`;

// ============ Calculations ============
const done = e => e.habits.slice(0, HABITS).filter(Boolean).length;
const score = e => Math.round(done(e) / HABITS * 100);
const hasData = e => done(e) > 0 || ['weight', 'waist', 'protein', 'calories', 'sleepHours', 'steps', 'screenTimeHours'].some(k => e[k] != null)
  || e.workoutDone || e.businessHours > 0 || e.studyHours > 0 || e.priority || e.journal || e.finalized;
const sortedDays = () => Object.values(S.days).sort((a, b) => a.day < b.day ? -1 : 1);

function latestWeight(upTo) {
  let w = null;
  for (const e of sortedDays()) { if (upTo && e.day > upTo) break; if (e.weight != null) w = e.weight; }
  return w;
}

/** Mifflin–St Jeor × activity, adjusted for goal. Protein 2 g/kg goal weight, fat 25% kcal, carbs the rest. */
function targets(currentWeight) {
  const p = S.profile, w = currentWeight ?? p.startWeight;
  const kg = p.usesMetric ? w : w * 0.453592;
  const goalKg = p.usesMetric ? p.goalWeight : p.goalWeight * 0.453592;
  const cm = p.usesMetric ? p.height : p.height * 2.54;
  const bmr = 10 * kg + 6.25 * cm - 5 * p.age + (p.sex === 'male' ? 5 : -161);
  const tdee = bmr * (ACTIVITY[p.activity] || ACTIVITY[2]).mult;
  const cal = Math.max(p.sex === 'male' ? 1500 : 1200, tdee * (GOALS[p.goal] || GOALS.maintain).f);
  const protein = Math.round((goalKg > 0 ? goalKg : kg) * 2);
  const fat = Math.round(cal * 0.25 / 9);
  const carbs = Math.max(0, Math.round((cal - protein * 4 - fat * 9) / 4));
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), calories: Math.round(cal / 10) * 10, protein, fat, carbs };
}

function streaks() {
  const th = Math.max(1, Math.min(HABITS, S.profile.streakThreshold));
  const q = new Set();
  for (const e of Object.values(S.days)) if (done(e) >= th) q.add(dayIndex(e.day));
  const t = Math.min(dayIndex(todayStr()), LAST_DAY);
  if (t < 0) return { current: 0, best: 0 };
  let best = 0, run = 0;
  for (let i = 0; i <= t; i++) { if (q.has(i)) { run++; best = Math.max(best, run); } else run = 0; }
  let c = q.has(t) ? t : t - 1, current = 0;   // today doesn't break the streak until it's over
  while (c >= 0 && q.has(c)) { current++; c--; }
  return { current, best };
}

function stats(lo, hi) {
  const up = Math.min(hi, dayIndex(todayStr()));
  const r = { elapsed: 0, finalized: 0, perfect: 0, avgScore: 0, workouts: 0, workoutMin: 0, biz: 0, study: 0, prio: 0,
    sleep: null, steps: null, protein: null, calories: null, screen: null, lastW: null, wChange: null, waistChange: null };
  if (up < lo) return r;
  r.elapsed = up - lo + 1;
  const list = sortedDays().filter(e => { const i = dayIndex(e.day); return i >= lo && i <= up; });
  const sum = a => a.reduce((x, y) => x + y, 0);
  const avg = a => a.length ? sum(a) / a.length : null;
  const vals = f => list.map(e => e[f]).filter(v => v != null);
  r.finalized = list.filter(e => e.finalized).length;
  r.perfect = list.filter(e => done(e) === HABITS).length;
  r.avgScore = sum(list.map(score)) / r.elapsed;
  const wo = list.filter(e => e.workoutDone);
  r.workouts = wo.length;
  r.workoutMin = sum(wo.map(e => e.workoutMinutes || 0));
  r.biz = sum(list.map(e => e.businessHours || 0));
  r.study = sum(list.map(e => e.studyHours || 0));
  r.prio = list.filter(e => e.priorityDone).length;
  r.sleep = avg(vals('sleepHours')); r.steps = avg(vals('steps')); r.protein = avg(vals('protein'));
  r.calories = avg(vals('calories')); r.screen = avg(vals('screenTimeHours'));
  const w = vals('weight'), wa = vals('waist');
  if (w.length) { r.lastW = w[w.length - 1]; r.wChange = r.lastW - w[0]; }
  if (wa.length) r.waistChange = wa[wa.length - 1] - wa[0];
  return r;
}
const weekRange = n => [(n - 1) * 7, Math.min((n - 1) * 7 + 6, LAST_DAY)];
const avgRating = a => (a.energy + a.discipline + a.physique + a.focus + a.mindset) / 5;

// ============ UI building blocks ============
const ICONS = {
  check: '<polyline points="20 6 9 17 4 12"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  award: '<circle cx="12" cy="8" r="6"/><polyline points="8.2 13.2 7 22 12 19 17 22 15.8 13.2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  seal: '<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><polyline points="22 4 12 14 9 11"/>',
  pulse: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  dumbbell: '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>',
  timer: '<circle cx="12" cy="13" r="8"/><polyline points="12 9 12 13 15 15"/><path d="M10 2h4"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  chart: '<polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/>',
  bars: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3"/>',
  quote: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  up: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  down: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  chev: '<polyline points="9 18 15 12 9 6"/>',
  brief: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  dial: '<circle cx="12" cy="12" r="9"/><path d="M12 12l4-4"/>',
  drive: '<path d="M22 12H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/><path d="M6 16h.01M10 16h.01"/>',
};
const icon = (n, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24">${ICONS[n]}</svg>`;
const label = (t, i) => `<div class="label">${i ? icon(i) : ''}<span>${t}</span></div>`;
const card = (t, i, body) => `<section class="card">${t ? label(t, i) : ''}${body}</section>`;
const bar = (v, t) => `<div class="bar"><i style="width:${t > 0 ? Math.min(100, Math.max(0, v / t * 100)) : 0}%"></i></div>`;
const tile = (t, v, s) => `<div class="tile"><div class="t">${t}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
const attrs = (s, k, f, t) => `data-s="${s}" data-k="${esc(k)}" data-f="${f}" data-t="${t}"`;

function ring(sc, size = 132) {
  const r = size / 2 - 8, c = 2 * Math.PI * r, h = size / 2;
  return `<div class="ring" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}">
    <circle cx="${h}" cy="${h}" r="${r}" class="track"/>
    <circle cx="${h}" cy="${h}" r="${r}" class="prog" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - sc / 100)}" transform="rotate(-90 ${h} ${h})" ${sc ? '' : 'stroke-opacity="0"'}/>
  </svg><div class="ring-c"><b>${sc}</b><span>SCORE</span></div></div>`;
}
function numField(lbl, unit, s, k, f, val, t = 'num', reqd = false) {
  return `<label class="nf"><span class="nf-l">${lbl}</span><span class="nf-r"><input type="text" inputmode="${t === 'int' ? 'numeric' : 'decimal'}" placeholder="—" autocomplete="off" value="${numStr(val)}" ${attrs(s, k, f, t)} ${reqd ? 'data-req="1"' : ''}><em>${unit}</em></span></label>`;
}
const area = (s, k, f, val, ph, cls = '') => `<textarea class="${cls}" rows="2" placeholder="${esc(ph)}" ${attrs(s, k, f, 'text')}>${esc(val)}</textarea>`;
function stepper(lbl, ic, s, k, f, val, by, min, max, suffix) {
  const b = (d, ch) => `<button class="rb" data-act="step" data-s="${s}" data-k="${esc(k)}" data-f="${f}" data-by="${d}" data-min="${min}" data-max="${max}">${ch}</button>`;
  return `<div class="stepper"><div class="lbl">${ic ? icon(ic) : ''}${lbl}</div>${b(-by, '−')}<span class="val">${one(val)}${suffix}</span>${b(by, '+')}</div>`;
}
const seg = (opts, cur, s, k, f, act = 'seg') => `<div class="seg">${opts.map(([v, l]) =>
  `<button class="${String(v) === String(cur) ? 'on' : ''}" data-act="${act}" data-s="${s}" data-k="${esc(k)}" data-f="${f}" data-v="${v}">${l}</button>`).join('')}</div>`;
function rating(lbl, s, k, f, val) {
  let dots = '';
  for (let n = 1; n <= 10; n++) dots += `<button class="${n <= val ? 'on' : ''}" data-act="rate" data-s="${s}" data-k="${k}" data-f="${f}" data-v="${n}" aria-label="${n}"></button>`;
  return `<div class="rating"><div class="row between"><span style="font-weight:500">${lbl}</span><span class="num accent">${val}/10</span></div><div class="dots">${dots}</div></div>`;
}
const prompt = (title, ph, s, k, f, val) => `<div class="stack" style="gap:6px"><span class="sm muted" style="font-weight:600">${title}</span>${area(s, k, f, val, ph)}</div>`;

// ============ Day editor (Today + any past day) ============
function targetBars(date) {
  const e = getEntry(date), t = targets(e.weight ?? latestWeight(date));
  const row = (l, v, tg, u) => `<div class="stack" style="gap:6px"><div class="row between sm muted"><span>${l}</span><span class="num" style="font-weight:500">${(v || 0).toLocaleString('en-US')} / ${tg.toLocaleString('en-US')} ${u}</span></div>${bar(v || 0, tg)}</div>`;
  return row('Protein', e.protein, t.protein, 'g') + row('Calories', e.calories, t.calories, 'kcal');
}

function dayHTML(date, isToday) {
  const e = getEntry(date), i = dayIndex(date), st = streaks(), k = date;
  const title = i < 0 ? `Starts in ${-i}d` : i > LAST_DAY ? 'Complete' : `Day ${i}`;
  const statline = (ic, v, l) => `<div class="statline">${icon(ic)}<b>${v}</b>${l}</div>`;
  let banner = '';
  if (isToday && MILESTONES.includes(i)) banner = `<div class="banner">${icon('flag')}Day ${i} assessment is open in the Review tab.</div>`;
  else if (isToday && i >= 0 && i <= LAST_DAY && i % 7 === 6) banner = `<div class="banner">${icon('calendar')}Week ${Math.floor(i / 7) + 1} review is ready in the Review tab.</div>`;

  const habits = Array.from({ length: HABITS }, (_, h) =>
    `<button class="habit ${e.habits[h] ? 'on' : ''}" data-act="habit" data-k="${k}" data-i="${h}"><span class="box">${icon('check', '')}</span>${esc(habitName(h))}</button>`).join('');

  const workout = `<button class="toggle" data-act="flip" data-s="entry" data-k="${k}" data-f="workoutDone"><span>Workout completed</span><span class="switch ${e.workoutDone ? 'on' : ''}"></span></button>
    ${e.workoutDone ? `
      <div class="chips">${WORKOUT_TYPES.map(w => `<button class="chip ${e.workoutType === w ? 'on' : ''}" data-act="set" data-s="entry" data-k="${k}" data-f="workoutType" data-v="${w}">${w}</button>`).join('')}</div>
      ${stepper('Duration', '', 'entry', k, 'workoutMinutes', e.workoutMinutes, 5, 0, 300, ' min')}
      ${area('entry', k, 'workoutNotes', e.workoutNotes, 'Exercises, sets, PRs, how it felt…')}` : ''}`;

  const finalize = e.finalized
    ? `<div class="finalized"><div class="row" style="gap:12px">${icon('seal', 'seal')}<div><div style="font-weight:700;font-size:17px">Day ${Math.max(i, 0)} finalized</div>
        ${e.finalizedAt ? `<div class="sm muted">Locked ${new Date(e.finalizedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>` : ''}</div></div>
        <button class="secondary gray" data-act="unlock" data-k="${k}">Unlock to edit</button></div>`
    : `<button class="primary" data-act="finalize" data-k="${k}">${icon('lock')}Finalize Day ${Math.max(i, 0)}</button>`;

  return `<div class="stack">
    <header class="hdr">
      <div class="row between"><span class="eyebrow">PROJECT 90</span><span class="sm muted">${fmtDate(date, { weekday: 'long', month: 'short', day: 'numeric' })}</span></div>
      <div class="big">${title}${i >= 0 && i <= LAST_DAY ? `<span class="of">/ ${LAST_DAY}</span>` : ''}</div>
      ${bar(Math.max(0, Math.min(i, LAST_DAY)), LAST_DAY)}
    </header>
    ${card('', '', `<div class="row" style="gap:20px">${ring(score(e))}<div class="stack" style="gap:12px">
      ${statline('check', `${done(e)} of 8`, 'habits')}${statline('flame', st.current, 'day streak')}${statline('award', st.best, 'best streak')}
      ${e.finalized ? `<span class="pill">${icon('lock', '')}Finalized</span>` : ''}</div></div>`)}
    ${banner}
    <fieldset ${e.finalized ? 'disabled' : ''}>
      ${card('Daily priority', 'target', `<div class="prio ${e.priorityDone ? 'done' : ''}">
        <button class="circle ${e.priorityDone ? 'on' : ''}" data-act="prio" data-k="${k}" aria-label="Priority done">${icon('check', '')}</button>
        <input type="text" placeholder="The one thing that matters today" value="${esc(e.priority)}" ${attrs('entry', k, 'priority', 'text')}></div>`)}
      ${card('Daily habits', 'seal', `<div class="list">${habits}</div>`)}
      ${card('Body & nutrition', 'pulse', `
        <div class="grid2">${numField('Weight', wUnit(), 'entry', k, 'weight', e.weight)}${numField('Waist', lUnit(), 'entry', k, 'waist', e.waist)}</div>
        <div class="grid2">${numField('Protein', 'g', 'entry', k, 'protein', e.protein, 'int')}${numField('Calories', 'kcal', 'entry', k, 'calories', e.calories, 'int')}</div>
        <div class="grid3">${numField('Sleep', 'h', 'entry', k, 'sleepHours', e.sleepHours)}${numField('Steps', '', 'entry', k, 'steps', e.steps, 'int')}${numField('Screen', 'h', 'entry', k, 'screenTimeHours', e.screenTimeHours)}</div>
        <div class="stack" style="gap:10px;margin-top:4px" data-bars="${k}">${targetBars(k)}</div>`)}
      ${card('Workout', 'dumbbell', workout)}
      ${card('Focus hours', 'timer', stepper('Business', 'brief', 'entry', k, 'businessHours', e.businessHours, 0.5, 0, 24, 'h') + stepper('Study', 'book', 'entry', k, 'studyHours', e.studyHours, 0.5, 0, 24, 'h'))}
      ${card('Journal', 'pencil', area('entry', k, 'journal', e.journal, 'What went well? What will you do better tomorrow?', 'tall'))}
    </fieldset>
    ${finalize}
  </div>`;
}

// ============ Screens ============
const pageHead = (eyebrow, title, sub) => `<header class="hdr"><span class="eyebrow">${eyebrow}</span><div class="big" style="font-size:34px">${esc(title)}</div>${sub ? `<div class="sm muted" style="margin-top:-6px">${sub}</div>` : ''}</header>`;

function progressHTML() {
  const t = dayIndex(todayStr()), st = streaks(), s = stats(0, LAST_DAY);
  const byIdx = {};
  for (const e of Object.values(S.days)) byIdx[dayIndex(e.day)] = e;

  let grid = '';
  for (let r = 0; r < WEEKS; r++) {
    grid += `<div class="r"><span class="w">W${r + 1}</span>`;
    for (let c = 0; c < 7; c++) {
      const i = r * 7 + c, e = byIdx[i], sc = e ? score(e) : 0, fut = i > t;
      const op = sc === 100 ? 1 : sc >= 75 ? 0.72 : sc >= 50 ? 0.45 : sc > 0 ? 0.22 : 0;
      const cls = ['cell', fut ? 'future' : '', !fut && op >= 0.72 ? 'dark' : '', MILESTONES.includes(i) ? 'ms' : '', i === t ? 'today' : ''].join(' ');
      const bg = !fut && op ? `style="background:rgba(48,227,204,${op})"` : '';
      grid += fut ? `<button class="${cls}" disabled>${i}</button>`
        : `<button class="${cls}" ${bg} data-act="open" data-type="day" data-k="${dateFor(i)}">${i}${e && e.finalized ? '<span class="dot"></span>' : ''}</button>`;
    }
    grid += '</div>';
  }
  const lg = (o, l) => `<span><i style="background:rgba(48,227,204,${o})"></i>${l}</span>`;

  return `<div class="stack">
    ${pageHead('PROGRESS', t > LAST_DAY ? 'All 91 days' : `Day ${Math.max(0, t)} of ${LAST_DAY}`,
      `Started ${fmtDate(S.profile.startDate)} · ends ${fmtDate(dateFor(LAST_DAY))}`)}
    <div class="grid3">
      ${tile('Avg score', Math.round(s.avgScore))}${tile('Streak', st.current, `best ${st.best}`)}${tile('Perfect', s.perfect, '8 of 8 days')}
      ${tile('Workouts', s.workouts, `${s.workoutMin} min`)}${tile('Business', hrs(s.biz))}${tile('Study', hrs(s.study))}
    </div>
    ${card('91-day grid', 'grid', `<div class="g91">${grid}</div>
      <div class="legend">${lg(.22, '1–49')}${lg(.45, '50+')}${lg(.72, '75+')}${lg(1, '100')}<span style="margin-left:auto">● Finalized</span></div>
      <div class="xs faint">Tap any past day to view or edit it.</div>`)}
    ${chartCard(byIdx)}
    ${card('Daily averages', 'bars', `<div class="grid2">
      ${tile('Sleep', one(s.sleep), 'hours')}${tile('Steps', whole(s.steps))}${tile('Protein', whole(s.protein), 'grams')}
      ${tile('Calories', whole(s.calories), 'kcal')}${tile('Screen time', one(s.screen), 'hours')}${tile('Finalized', s.finalized, `of ${s.elapsed} days`)}</div>`)}
  </div>`;
}

function chartCard(byIdx) {
  const m = S.chart, p = S.profile;
  const pts = Object.keys(byIdx).map(Number).filter(d => d >= 0 && d <= LAST_DAY).sort((a, b) => a - b).map(d => {
    const e = byIdx[d];
    const v = m === 'weight' ? e.weight : m === 'waist' ? e.waist : (hasData(e) ? score(e) : null);
    return v == null ? null : { d, v };
  }).filter(Boolean);
  const unit = m === 'weight' ? wUnit() : m === 'waist' ? lUnit() : '';
  const tabs = seg([['weight', 'Weight'], ['waist', 'Waist'], ['score', 'Score']], m, '', '', '', 'chart');
  if (!pts.length) return card('Trend', 'chart', tabs + `<div class="center muted sm" style="padding:60px 0">Log your ${m} to see the trend.</div>`);

  const vals = pts.map(q => q.v).concat(m === 'weight' ? [p.goalWeight] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padv = Math.max((hi - lo) * 0.15, m === 'score' ? 5 : 1);
  if (m === 'score') { lo = 0; hi = 100; } else { lo -= padv; hi += padv; }
  const W = 330, H = 190, L = 34, R = 8, T = 12, B = 22;
  const x = d => L + d / LAST_DAY * (W - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let svg = '';
  [0, 30, 60, 90].forEach(d => svg += `<line class="gl" x1="${x(d)}" y1="${T}" x2="${x(d)}" y2="${H - B}"/><text x="${x(d)}" y="${H - 6}" text-anchor="middle">D${d}</text>`);
  [lo, (lo + hi) / 2, hi].forEach(v => svg += `<line class="gl" x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end">${Math.round(v)}</text>`);
  if (m === 'weight') svg += `<line x1="${L}" y1="${y(p.goalWeight)}" x2="${W - R}" y2="${y(p.goalWeight)}" stroke="rgba(255,255,255,.5)" stroke-dasharray="4 4" stroke-width="1"/><text x="${L + 4}" y="${y(p.goalWeight) - 5}">Goal ${one(p.goalWeight)} ${unit}</text>`;
  svg += `<polyline points="${pts.map(q => `${x(q.d)},${y(q.v)}`).join(' ')}" stroke="#30E3CC" stroke-width="2.5" style="filter:drop-shadow(0 0 4px rgba(48,227,204,.5))"/>`;
  svg += pts.map(q => `<circle cx="${x(q.d)}" cy="${y(q.v)}" r="2.8" fill="#30E3CC" stroke="none"/>`).join('');
  const change = m !== 'score' ? `<div class="sm muted" style="font-weight:500">Change since Day ${pts[0].d}: ${signed(pts[pts.length - 1].v - pts[0].v, unit)}</div>` : '';
  return card('Trend', 'chart', `${tabs}<svg class="chart" viewBox="0 0 ${W} ${H}">${svg}</svg>${change}`);
}

function reviewHTML() {
  const t = dayIndex(todayStr());
  const ms = MILESTONES.map(m => {
    const a = S.assessments[m], isDone = a && a.completed, open = t >= m;
    return `<button class="ms-tile ${isDone ? 'done' : open ? 'ready' : ''}" ${open ? `data-act="open" data-type="assess" data-k="${m}"` : 'disabled'}>
      ${icon(isDone ? 'seal' : open ? 'flag' : 'lock')}<b>Day ${m}</b><span>${isDone ? avgRating(a).toFixed(1) + '/10' : open ? 'Ready' : `in ${m - t}d`}</span></button>`;
  }).join('');
  let weeks = '';
  for (let n = 1; n <= WEEKS; n++) {
    const [a, b] = weekRange(n), started = t >= a, ready = t >= b, r = S.weeks[n], isDone = r && r.completed;
    const right = isDone ? `<span class="num accent">★ ${r.rating}</span>` : ready ? '<span class="tag">Review</span>'
      : started ? `<span class="num sm muted">Avg ${Math.round(stats(a, b).avgScore)}</span>` : `<span class="faint">${icon('lock')}</span>`;
    weeks += `<button class="week ${isDone ? 'done' : ''} ${started ? '' : 'locked'}" ${started ? `data-act="open" data-type="week" data-k="${n}"` : 'disabled'}>
      <span class="n">${n}</span><span class="grow"><div style="font-weight:600;font-size:15px">Week ${n}</div><div class="xs faint">Days ${a}–${b} · ${fmtDate(dateFor(a))}</div></span>${right}</button>`;
  }
  return `<div class="stack">${pageHead('REVIEW', 'Reflect & adjust')}
    ${card('Assessments', 'flag', `<div class="row">${ms}</div>`)}
    ${card('Weekly reviews', 'calendar', `<div class="list">${weeks}</div>`)}</div>`;
}

function weekHTML(n) {
  const r = getWeek(n), [a, b] = weekRange(n), s = stats(a, b);
  return `<div class="stack">
    ${card('This week in numbers', 'bars', `<div class="grid3">
      ${tile('Avg score', Math.round(s.avgScore))}${tile('Perfect', s.perfect, 'days')}${tile('Workouts', s.workouts)}
      ${tile('Business', hrs(s.biz))}${tile('Study', hrs(s.study))}${tile('Priorities', s.prio, 'done')}
      ${tile('Sleep', one(s.sleep), 'avg h')}${tile('Protein', whole(s.protein), 'avg g')}${tile('Weight', signed(s.wChange, wUnit()))}</div>`)}
    ${card('Rate your week', 'star', rating('Overall', 'week', n, 'rating', r.rating))}
    ${card('Reflection', 'quote',
      prompt('Wins', 'What went well this week?', 'week', n, 'wins', r.wins) +
      prompt('Challenges', 'Where did you slip, and why?', 'week', n, 'challenges', r.challenges) +
      prompt('Lessons', 'What did you learn?', 'week', n, 'lessons', r.lessons) +
      prompt('Next week', 'One focus for next week', 'week', n, 'nextFocus', r.nextFocus))}
    ${r.completed ? `<div class="row accent" style="justify-content:center;font-weight:600">${icon('seal')}Review completed</div>`
      : `<button class="primary" data-act="complete" data-s="week" data-k="${n}">Complete review</button>`}
  </div>`;
}

function assessHTML(m) {
  const a = getAssess(m), s = stats(0, m), p = S.profile;
  const wChange = s.lastW != null ? s.lastW - p.startWeight : null;
  const prev = MILESTONES.filter(x => x < m && S.assessments[x] && S.assessments[x].completed).pop();
  return `<div class="stack">
    ${card('Since Day 0', 'chart', `<div class="grid2">
      ${tile('Weight', signed(wChange, wUnit()), s.lastW != null ? `now ${one(s.lastW)} ${wUnit()}` : '')}
      ${tile('Waist', signed(s.waistChange, lUnit()))}${tile('Avg score', Math.round(s.avgScore))}${tile('Perfect days', s.perfect)}
      ${tile('Workouts', s.workouts, `${s.workoutMin} min`)}${tile('Focus', hrs(s.biz + s.study), `${hrs(s.biz)} biz · ${hrs(s.study)} study`)}
      ${tile('Sleep', one(s.sleep), 'avg hours')}${tile('Screen time', one(s.screen), 'avg hours')}</div>`)}
    ${card('Rate yourself', 'dial',
      rating('Energy', 'assess', m, 'energy', a.energy) + rating('Discipline', 'assess', m, 'discipline', a.discipline) +
      rating('Physique', 'assess', m, 'physique', a.physique) + rating('Focus', 'assess', m, 'focus', a.focus) +
      rating('Mindset', 'assess', m, 'mindset', a.mindset) +
      `<div class="row between"><span class="sm muted" style="font-weight:600">Average</span><span>
        ${prev ? `<span class="num sm muted">Day ${prev}: ${avgRating(S.assessments[prev]).toFixed(1)} → </span>` : ''}
        <span class="num accent" style="font-size:18px">${avgRating(a).toFixed(1)}</span></span></div>`)}
    ${card('Reflection', 'quote',
      prompt('Biggest win', 'What are you proudest of?', 'assess', m, 'biggestWin', a.biggestWin) +
      prompt('What changed', 'Body, habits, mindset, work…', 'assess', m, 'whatChanged', a.whatChanged) +
      prompt(m === LAST_DAY ? 'What comes next' : 'Next 30 days', 'What will you focus on?', 'assess', m, 'nextPhase', a.nextPhase))}
    ${a.completed ? `<div class="row accent" style="justify-content:center;font-weight:600">${icon('seal')}Assessment completed</div>`
      : `<button class="primary" data-act="complete" data-s="assess" data-k="${m}">Complete Day ${m} assessment</button>`}
  </div>`;
}

function profileFields() {
  const p = S.profile;
  return `${seg([['0', 'lb · in'], ['1', 'kg · cm']], p.usesMetric ? '1' : '0', 'profile', '', 'usesMetric', 'units')}
    ${seg([['male', 'Male'], ['female', 'Female']], p.sex, 'profile', '', 'sex')}
    ${stepper('Age', '', 'profile', '', 'age', p.age, 1, 14, 90, '')}
    <div class="grid3">${numField('Height', lUnit(), 'profile', '', 'height', p.height, 'num', true)}
      ${numField('Weight now', wUnit(), 'profile', '', 'startWeight', p.startWeight, 'num', true)}
      ${numField('Goal weight', wUnit(), 'profile', '', 'goalWeight', p.goalWeight, 'num', true)}</div>
    ${p.usesMetric ? '' : '<div class="xs faint" style="margin-top:-6px">Height in inches: 5′10″ = 70 in, 6′0″ = 72 in.</div>'}
    <select class="select" data-s="profile" data-k="" data-f="activity" data-t="select">
      ${ACTIVITY.map((a, i) => `<option value="${i}" ${i === p.activity ? 'selected' : ''}>Activity: ${a.label}</option>`).join('')}</select>
    ${seg(Object.entries(GOALS).map(([v, g]) => [v, g.label]), p.goal, 'profile', '', 'goal')}`;
}
function habitEditor() {
  return `<div class="list">${Array.from({ length: HABITS }, (_, i) => `<label class="habit" style="padding:6px 12px">
    <span class="box" style="background:var(--accent);border:0;color:#000;font-weight:700;font-size:13px;font-family:var(--round)">${i + 1}</span>
    <input type="text" class="grow" style="background:none;border:0;outline:none;font-size:16px;font-weight:500;padding:8px 0" placeholder="Habit ${i + 1}" value="${esc(S.profile.habitNames[i] || '')}" data-s="profile" data-k="" data-f="habitNames" data-t="habit" data-i="${i}"></label>`).join('')}</div>`;
}
const nameField = () => `<input class="field" type="text" placeholder="Your name" value="${esc(S.profile.name)}" ${attrs('profile', '', 'name', 'text')}>`;

function onboardingHTML() {
  return `<div class="stack">
    <div class="hero">${ring(72, 104).replace('<b>72</b><span>SCORE</span>', '<b style="font-size:38px">90</b>')}
      <h1>PROJECT 90</h1><div class="muted">91 days. Eight habits. One honest score every day.</div></div>
    ${card('You', 'user', `${nameField()}<div class="row between"><span style="font-weight:500">Day 0 (start date)</span>
      <input type="date" value="${S.profile.startDate}" data-s="profile" data-k="" data-f="startDate" data-t="date"></div>`)}
    ${card('Body & nutrition targets', 'flame', profileFields())}
    ${card('Your eight daily habits', 'seal', habitEditor())}
    <button class="primary" data-act="begin">Start PROJECT 90</button>
    <div class="xs faint center" style="padding-bottom:30px">Everything stays on this iPhone. No account, works offline.</div>
  </div>`;
}

function settingsHTML() {
  const p = S.profile, t = targets(latestWeight());
  const link = (txt, ic, type) => `<button class="link" data-act="open" data-type="${type}">${icon(ic)}${txt}${icon('chev', 'chev')}</button>`;
  return `<div class="stack">
    ${pageHead('SETTINGS', p.name || 'Your plan')}
    ${card('Daily targets', 'flame', `
      <div class="row" style="align-items:baseline;gap:6px"><span class="num accent" style="font-size:40px;font-weight:800">${t.calories.toLocaleString('en-US')}</span><span class="sm muted">kcal / day</span></div>
      <div class="grid3">${tile('Protein', t.protein + 'g')}${tile('Carbs', t.carbs + 'g')}${tile('Fat', t.fat + 'g')}</div>
      <div class="xs faint">BMR ${t.bmr.toLocaleString('en-US')} · Maintenance ${t.tdee.toLocaleString('en-US')} kcal · ${GOALS[p.goal].label}. Updates as you log your weight.</div>
      ${link('Edit profile & goal', 'sliders', 'profile')}`)}
    ${card('Challenge', 'target', `
      ${link('Edit eight habits', 'list', 'habits')}
      <div class="row between"><span style="font-weight:500">Day 0</span><input type="date" value="${p.startDate}" data-s="profile" data-k="" data-f="startDate" data-t="date"></div>
      ${stepper(`Streak rule<div class="xs muted" style="font-weight:400">A day counts with ${p.streakThreshold} of 8 habits</div>`, '', 'profile', '', 'streakThreshold', p.streakThreshold, 1, 1, HABITS, '')
        .replace('<div class="lbl">', '<div class="lbl" style="flex-direction:column;align-items:flex-start;gap:0">')}`)}
    ${card('Backup & restore', 'drive', `
      <div class="sm ${S.meta.lastBackup ? 'muted' : 'accent'}">${S.meta.lastBackup
        ? 'Last backup: ' + new Date(S.meta.lastBackup).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : 'No backup yet. Export one weekly and save it to Files or iCloud Drive.'}</div>
      <button class="secondary" data-act="exportBackup">${icon('up')}Export backup</button>
      <button class="secondary gray" data-act="importBackup">${icon('down')}Restore from backup</button>`)}
    ${card('Danger zone', 'alert', `<button class="secondary red" data-act="erase">Erase all data</button>`)}
    <div class="xs faint center" style="padding:8px 0 4px">PROJECT 90 · v1.0<br>Works offline. Your data never leaves this iPhone unless you export it.</div>
  </div>`;
}

const VIEWS = { today: () => dayHTML(todayStr(), true), progress: progressHTML, review: reviewHTML, settings: settingsHTML };
const SHEETS = {
  day: k => ({ title: fmtDate(k, { weekday: 'short', month: 'short', day: 'numeric' }), html: dayHTML(k, false) }),
  week: k => ({ title: `Week ${k} review`, html: weekHTML(+k) }),
  assess: k => ({ title: `Day ${k} assessment`, html: assessHTML(+k) }),
  profile: () => ({ title: 'Profile', html: `<div class="stack">${card('Body & goal', 'user', nameField() + profileFields())}
    <div class="xs faint">Calories use the Mifflin–St Jeor formula × your activity level, then −20% to lose fat or +10% to build muscle. Protein is 2 g per kg of goal weight, fat 25% of calories, carbs the rest. Starting points, not medical advice.</div></div>` }),
  habits: () => ({ title: 'Habits', html: `<div class="stack">${card('Your eight daily habits', 'seal', habitEditor())}<div class="xs faint">Renaming a habit keeps past check-offs in the same slot.</div></div>` }),
};

// ============ Rendering ============
const $ = s => document.querySelector(s);
function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }
function render() {
  const y = window.scrollY;
  document.body.classList.toggle('onboarding', !S.profile.onboarded);
  $('#main').innerHTML = S.profile.onboarded ? VIEWS[S.view]() : onboardingHTML();
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === S.view));
  renderSheet();
  document.querySelectorAll('#main textarea').forEach(grow);
  window.scrollTo(0, y);
}
function renderSheet() {
  const sh = $('#sheet'), body = sh.querySelector('.sheet-body');
  document.body.classList.toggle('sheet-open', !!S.sheet);
  if (!S.sheet) { sh.classList.remove('open'); return; }
  const y = body.scrollTop, { title, html } = SHEETS[S.sheet.type](S.sheet.k);
  sh.querySelector('.sheet-title').textContent = title;
  body.innerHTML = html;
  sh.classList.add('open');
  body.querySelectorAll('textarea').forEach(grow);
  body.scrollTop = y;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

// ============ Editing ============
function scopeObj(s, k) {
  return s === 'entry' ? getEntry(k) : s === 'profile' ? S.profile : s === 'week' ? getWeek(+k) : getAssess(+k);
}
function persist(s, obj) {
  if (s === 'entry') save('days', obj);
  else if (s === 'profile') saveProfile();
  else if (s === 'week') save('weeks', obj);
  else save('assessments', obj);
}

document.addEventListener('input', ev => {
  const el = ev.target, d = el.dataset;
  if (!d.s || d.t === 'date' || d.t === 'select') return;
  const obj = scopeObj(d.s, d.k);
  if (d.t === 'num' || d.t === 'int') {
    const raw = el.value.replace(',', '.').trim();
    let n = raw === '' ? null : parseFloat(raw);
    if (n != null && isNaN(n)) return;
    if (n == null && d.req) return;
    if (d.t === 'int' && n != null) n = Math.round(n);
    obj[d.f] = n;
  } else if (d.t === 'habit') {
    while (obj.habitNames.length < HABITS) obj.habitNames.push('');
    obj.habitNames[+d.i] = el.value;
  } else {
    obj[d.f] = el.value;
  }
  persist(d.s, obj);
  if (el.tagName === 'TEXTAREA') grow(el);
  if (d.s === 'entry') document.querySelectorAll(`[data-bars="${d.k}"]`).forEach(b => b.innerHTML = targetBars(d.k));
  if (d.s === 'entry' && d.f === 'priority') {   // priority check only works once there's text
    const box = el.closest('.prio');
    if (box && !el.value) { obj.priorityDone = false; box.classList.remove('done'); box.querySelector('.circle').classList.remove('on'); }
  }
});

document.addEventListener('change', ev => {
  const el = ev.target, d = el.dataset;
  if (d.t !== 'date' && d.t !== 'select') return;
  const obj = scopeObj(d.s, d.k);
  if (d.t === 'date') { if (!el.value) return; obj[d.f] = el.value; }
  else obj[d.f] = +el.value;
  persist(d.s, obj);
  render();
});

function setUnits(metric) {
  const p = S.profile;
  if (metric === p.usesMetric) return;
  const w = metric ? 0.453592 : 1 / 0.453592, l = metric ? 2.54 : 1 / 2.54, r1 = v => Math.round(v * 10) / 10;
  p.height = r1(p.height * l); p.startWeight = r1(p.startWeight * w); p.goalWeight = r1(p.goalWeight * w);
  for (const e of Object.values(S.days)) {
    let changed = false;
    if (e.weight != null) { e.weight = r1(e.weight * w); changed = true; }
    if (e.waist != null) { e.waist = r1(e.waist * l); changed = true; }
    if (changed) save('days', e);
  }
  p.usesMetric = metric;
  saveProfile();
}

const ACT = {
  tab: d => { S.view = d.view; render(); window.scrollTo(0, 0); },
  habit: d => { const e = getEntry(d.k); e.habits[+d.i] = !e.habits[+d.i]; save('days', e); render(); },
  prio: d => { const e = getEntry(d.k); if (!e.priority.trim()) return toast('Write your priority first'); e.priorityDone = !e.priorityDone; save('days', e); render(); },
  flip: d => { const o = scopeObj(d.s, d.k); o[d.f] = !o[d.f]; persist(d.s, o); render(); },
  set: d => { const o = scopeObj(d.s, d.k); o[d.f] = d.v; persist(d.s, o); render(); },
  seg: d => { const o = scopeObj(d.s, d.k); o[d.f] = d.v; persist(d.s, o); render(); },
  units: d => { setUnits(d.v === '1'); render(); },
  chart: d => { S.chart = d.v; render(); },
  step: d => {
    const o = scopeObj(d.s, d.k);
    o[d.f] = Math.min(+d.max, Math.max(+d.min, Math.round(((o[d.f] || 0) + +d.by) * 100) / 100));
    persist(d.s, o); render();
  },
  rate: d => { const o = scopeObj(d.s, d.k); o[d.f] = +d.v; persist(d.s, o); render(); },
  finalize: d => {
    const e = getEntry(d.k);
    if (!confirm(`Finalize Day ${Math.max(0, dayIndex(d.k))} with a score of ${score(e)} (${done(e)} of 8 habits)?\n\nThe day is locked so your record stays honest. You can unlock it later.`)) return;
    e.finalized = true; e.finalizedAt = new Date().toISOString(); save('days', e); flush(); render(); toast('Day finalized');
  },
  unlock: d => {
    if (!confirm('Unlock this day to edit it?')) return;
    const e = getEntry(d.k); e.finalized = false; e.finalizedAt = null; save('days', e); render();
  },
  complete: d => {
    const o = scopeObj(d.s, d.k); o.completed = true; o.completedAt = new Date().toISOString(); persist(d.s, o); flush();
    S.sheet = null; render(); toast(d.s === 'week' ? 'Review completed' : 'Assessment completed');
  },
  open: d => {
    if (document.activeElement) document.activeElement.blur();
    S.sheet = { type: d.type, k: d.k };
    $('#sheet .sheet-body').scrollTop = 0;
    renderSheet();
  },
  closeSheet: () => { if (document.activeElement) document.activeElement.blur(); S.sheet = null; flush(); render(); },
  begin: () => {
    const p = S.profile;
    while (p.habitNames.length < HABITS) p.habitNames.push(DEFAULT_HABITS[p.habitNames.length]);
    p.habitNames = p.habitNames.map((h, i) => h.trim() || DEFAULT_HABITS[i]);
    p.onboarded = true; saveProfile(); flush(); S.view = 'today'; render(); window.scrollTo(0, 0);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  },
  exportBackup: () => exportBackup(),
  importBackup: () => { const f = $('#file'); f.value = ''; f.click(); },
  erase: async () => {
    if (!confirm('Erase everything? All days, reviews, assessments and settings will be deleted. Export a backup first if you might want them back.')) return;
    await replaceAll(null);
    toast('All data erased');
  },
};

document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled || el.closest('fieldset:disabled')) return;
  ev.preventDefault();
  ACT[el.dataset.act](el.dataset, el);
});

// ============ Backup & restore ============
function backupData() {
  return { app: 'PROJECT 90', version: 1, exportedAt: new Date().toISOString(), profile: S.profile,
    days: sortedDays().filter(hasData), weeklyReviews: Object.values(S.weeks), assessments: Object.values(S.assessments) };
}
function markBackup() { S.meta.lastBackup = Date.now(); save('kv', S.meta, 'meta'); flush(); render(); toast('Backup saved'); }
async function exportBackup() {
  flush();
  const name = `Project90-Backup-${todayStr()}.json`;
  const blob = new Blob([JSON.stringify(backupData(), null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); markBackup(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  markBackup();
}

// Accepts this app's backups and the native Xcode version's backups.
function normDate(s) {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return isNaN(d) ? null : localStr(d);
}
function normalize(b) {
  if (!b || !b.profile || !Array.isArray(b.days)) throw new Error('Not a PROJECT 90 backup');
  const src = b.profile, p = { ...defaultProfile(), ...src };
  if (src.sexRaw) p.sex = src.sexRaw;
  if (src.activityRaw != null) p.activity = src.activityRaw;
  if (src.goalRaw) p.goal = src.goalRaw;
  delete p.sexRaw; delete p.activityRaw; delete p.goalRaw;
  p.startDate = normDate(p.startDate) || todayStr();
  p.habitNames = Array.from({ length: HABITS }, (_, i) => (src.habitNames || [])[i] || DEFAULT_HABITS[i]);
  const days = {};
  for (const d of b.days) {
    const day = normDate(d.day);
    if (!day || days[day]) continue;
    const e = { ...newEntry(day), ...d, day };
    e.habits = Array.from({ length: HABITS }, (_, i) => !!(d.habits || [])[i]);
    days[day] = e;
  }
  const weeks = {}, as = {};
  (b.weeklyReviews || []).forEach(w => { if (w.week) weeks[w.week] = { ...getWeekDefaults(w.week), ...w }; });
  (b.assessments || []).forEach(a => { if (a.milestone) as[a.milestone] = { ...getAssessDefaults(a.milestone), ...a }; });
  return { profile: p, days, weeks, as, exportedAt: b.exportedAt };
}
const getWeekDefaults = n => ({ week: n, rating: 7, wins: '', challenges: '', lessons: '', nextFocus: '', completed: false, completedAt: null });
const getAssessDefaults = m => ({ milestone: m, energy: 5, discipline: 5, physique: 5, focus: 5, mindset: 5, biggestWin: '', whatChanged: '', nextPhase: '', completed: false, completedAt: null });

async function replaceAll(data) {
  pending.clear(); clearTimeout(saveTimer);
  const meta = S.meta;
  const tx = db.transaction(STORES, 'readwrite');
  STORES.forEach(s => tx.objectStore(s).clear());
  if (data) {
    tx.objectStore('kv').put(data.profile, 'profile');
    tx.objectStore('kv').put(meta, 'meta');
    Object.values(data.days).forEach(d => tx.objectStore('days').put(d));
    Object.values(data.weeks).forEach(w => tx.objectStore('weeks').put(w));
    Object.values(data.as).forEach(a => tx.objectStore('assessments').put(a));
  }
  await txDone(tx);
  await load();
  S.sheet = null; S.view = 'today';
  render(); window.scrollTo(0, 0);
}

$('#file').addEventListener('change', async ev => {
  const f = ev.target.files[0];
  if (!f) return;
  let data;
  try { data = normalize(JSON.parse(await f.text())); }
  catch { return toast("That file isn't a valid PROJECT 90 backup"); }
  const when = data.exportedAt ? new Date(data.exportedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'unknown date';
  if (!confirm(`Restore backup from ${when} with ${Object.keys(data.days).length} logged days?\n\nEverything currently in the app will be replaced.`)) return;
  try { await replaceAll(data); toast('Backup restored'); }
  catch (e) { toast('Restore failed: ' + e.message); }
});

// ============ Start ============
(async () => {
  try { await load(); }
  catch (e) { document.body.innerHTML = `<p style="padding:40px;color:#fff">PROJECT 90 couldn't open its database (${esc(e.message || e)}). If you're in Private Browsing, open it normally.</p>`; return; }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
