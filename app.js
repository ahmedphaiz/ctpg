'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const asDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (s, o) => asDate(s).toLocaleDateString('en-GB', o);
const longDate = s => fmt(s, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = s => fmt(s, { weekday: 'short', day: 'numeric', month: 'short' });
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const span = n => { const h = Math.floor(n / 60), m = n % 60; return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`; };
const last = t => t.points[t.points.length - 1];
const tripMinutes = t => mins(last(t).time) - mins(t.points[0].time);
const duration = t => span(tripMinutes(t));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// People recorded on each trip. New trips keep the latest driver and LP officer; the requester starts blank.
const PEOPLE = [['requester', 'Requested by'], ['driver', 'Driver'], ['officer', 'LP officer']];

/* ---------- data ---------- */
// Trips, places and shared reports live in the online database, so everyone with a login sees the same log.
const S = { places: [], placeDocs: [], trips: [], shared: {} };
let status = 'loading', who = '';
let pending = {}, pendingId = '', flushTimer, writing = Promise.resolve();   // typing not yet saved
const tripBody = t => ({ date: t.date, done: t.done, details: t.details || '', points: t.points.map(p => ({ place: p.place, time: p.time })), ...Object.fromEntries(PEOPLE.map(([k]) => [k, t[k] || ''])) });
const isTrip = t => t && /^\d{4}-\d\d-\d\d$/.test(t.date) && Array.isArray(t.points) && t.points.length > (t.done ? 1 : 0) && t.points.every(p => p && typeof p.place === 'string' && /^\d\d:\d\d$/.test(p.time));
function why(e) {
  if (e?.slow) return 'No answer yet. Check the connection, then try again.';
  if (e?.code === '23505') return 'Not saved. Another trip is already open. Close this to see it.';
  if (e?.code === 'gone') return 'Not saved. Someone else has deleted this trip.';
  if (e?.code === '42501') return 'Not saved. Your access has been removed.';
  return 'Not saved. Check the connection and try again.';
}
const inTime = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ slow: true }), 12000))]);
async function write(fn) {         // true when stored
  try { await inTime(fn()); return true; } catch (e) { console.error(e); toast(why(e), 6000); return false; }
}
function flush() {                 // saves what was typed on the open trip, one write at a time
  clearTimeout(flushTimer);
  writing = writing.then(async () => {
    const id = pendingId, data = { ...pending }; if (!id || !Object.keys(data).length) return;
    if (await write(() => Backend.merge('trips', id, data)) && pendingId === id) for (const k in data) if (pending[k] === data[k]) delete pending[k];
  });
  return writing;                  // typing stays in `pending` until it is stored, so nothing reads an older copy
}
const openTrip = () => { const t = S.trips.find(t => !t.done); return t && t.id === pendingId ? { ...t, ...pending } : t; };
const tripsOn = d => S.trips.filter(t => t.date === d).sort((a, b) => a.points[0].time.localeCompare(b.points[0].time));
const daysWithTrips = () => [...new Set(S.trips.map(t => t.date))].sort().reverse();
const sign = d => {                // short fingerprint of a day, to tell when it changed after sharing
  let h = 5381; for (const c of JSON.stringify(tripsOn(d).map(t => [t.points.map(p => [p.place, p.time]), t.details, ...PEOPLE.map(([k]) => t[k] || '')]))) h = (h * 33 ^ c.codePointAt(0)) >>> 0;
  return h.toString(36);
};
const shareState = d => !S.shared[d] ? 'no' : S.shared[d] === sign(d) ? 'yes' : 'changed';
function places() {               // most used first, then the saved order
  const use = {}; for (const t of S.trips) for (const p of t.points) use[p.place] = (use[p.place] || 0) + 1;
  return S.places.map((n, i) => [n, use[n] || 0, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(x => x[0]);
}
function spelling(name) {         // the saved spelling of a place, if it is in the list
  name = name.trim().replace(/\s+/g, ' ');
  const same = S.places.find(p => p.toLowerCase() === name.toLowerCase());
  return same || name;
}
const latestTrip = () => S.trips.reduce((a, t) => !a || t.date + t.points[0].time >= a.date + a.points[0].time ? t : a, null);
const lastPeople = () => { const t = latestTrip() || {}; return Object.fromEntries(PEOPLE.map(([k]) => [k, k === 'requester' ? '' : t[k] || ''])); };
function peopleFields(t, id) {     // three name boxes that suggest names used before
  return `<div class="people">${PEOPLE.map(([k, label]) => `<div><label for="${id}${k}">${label}</label><input id="${id}${k}" data-person="${k}" list="${id}${k}s" value="${esc(t[k])}" maxlength="60" autocomplete="off" autocapitalize="words" enterkeyhint="done"><datalist id="${id}${k}s">${[...new Set(S.trips.map(x => x[k]).filter(Boolean))].map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>`).join('')}</div>`;
}
const peopleLine = t => PEOPLE.filter(([k]) => t[k]).map(([k, l]) => `${l}: ${esc(t[k])}`).join(', ');
function check(t) {               // returns a message, or '' when the trip is fine
  const p = t.points;
  if (!t.date) return 'Choose the date of the trip.';
  if (t.date > today()) return 'The date can\u2019t be in the future.';
  for (const [i, x] of p.entries()) {
    const what = i === 0 ? 'the start' : t.done && i === p.length - 1 ? 'the end' : `stop ${i}`;
    if (!x.place) return `Choose a place for ${what}.`;
    if (!/^\d\d:\d\d$/.test(x.time)) return `Enter the time for ${what}.`;
    if (i && x.time < p[i - 1].time) return `${x.time} at ${x.place} is earlier than ${p[i - 1].time} at ${p[i - 1].place}. Correct one of the times.`;
    if (t.date === today() && x.time > now()) return `${x.time} hasn\u2019t happened yet. Correct the time for ${what}.`;
  }
  if (t.done && p.length < 2) return 'A trip needs a start and an end.';
  const a = p[0].time, z = last(t).time;
  const day = tripsOn(t.date).filter(o => o.id !== t.id);
  for (const o of day) {
    const oa = o.points[0].time, oz = last(o).time;
    if ((a < oz && z > oa) || (a === z && a > oa && a < oz) || (oa === oz && oa > a && oa < z) || (!t.done && oa >= a && z > oa) || (!o.done && z > oa))
      return `This overlaps the trip from ${oa} to ${o.done ? oz : 'now'} on the same day. Correct the times.`;
  }
  return '';
}

const newPlace = name => Backend.set('places', uid(), { name, n: Date.now() });

/* ---------- screens ---------- */
let tab = 'today', viewDay = null, shownDate = today();

const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isAndroid = /Android/.test(navigator.userAgent), isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
let installer = null;              // Android's own install prompt, when Chrome offers it
const installNote = () => standalone ? '' : isIOS ? '<div class="notice"><span><b>Add CTPG to the Home Screen</b>In Safari, tap Share, then Add to Home Screen. Then sign in from the new icon.</span></div>'
  : isAndroid ? (installer ? '<button class="notice" data-act="install"><span><b>Install CTPG on this phone</b>It gets its own icon and opens like any other app.</span><u>Install</u></button>'
    : '<div class="notice"><span><b>Install CTPG on this phone</b>In Chrome, open the menu (three dots), then tap Add to Home screen or Install app.</span></div>') : '';
function tripItem(t, n) {
  const route = t.points.map(p => `<b>${esc(p.place)}</b> ${p.time}`).join(' \u203a ');
  return `<li><button class="item" data-act="edit" data-id="${esc(t.id)}" aria-label="Edit trip ${n}">
    <span class="n">${n}</span><span><time>${t.points[0].time} to ${last(t).time}</time> <span class="soft">${duration(t)}</span></span>
    <span class="r">${route}</span>${peopleLine(t) ? `<span class="d">${peopleLine(t)}</span>` : ''}${t.details ? `<span class="d">${esc(t.details)}</span>` : ''}</button></li>`;
}
function dayBlock(d) {
  const all = tripsOn(d), done = all.filter(t => t.done), open = all.length > done.length, st = shareState(d);
  return `<section><div class="row"><h2>${done.length ? plural(done.length, 'finished trip') : 'No finished trips'}</h2>
    <button class="link" data-act="addPast" data-date="${d}">Add missed trip</button></div>
    ${done.length ? `<ul class="list">${all.map((t, i) => t.done ? tripItem(t, i + 1) : '').join('')}</ul>` : `<p class="soft">Finished trips are listed here. Tap one to correct it.</p>`}</section>
    <section class="stack"><button class="btn ${open || !done.length ? '' : d === today() && openTrip() ? 'quiet' : ''}" data-act="share" data-date="${d}" ${open || !done.length ? 'disabled' : ''}>${st === 'yes' ? 'Share report again' : 'Share report'}</button>${open || !done.length ? '' : `<button class="btn quiet" data-act="copy" data-date="${d}">Copy report as text</button>`}
    <p class="soft">${open ? 'End the open trip to share this report.' : !done.length ? 'The report needs at least one finished trip.' : st === 'changed' ? 'Trips have changed since this report was shared.' : st === 'yes' ? 'This report has been shared.' : 'Makes the PDF, then opens the share menu so you can choose WhatsApp.'}</p></section>`;
}
function todayScreen() {
  const d = today(), t = openTrip();
  const late = daysWithTrips().filter(x => x < d && shareState(x) !== 'yes' && !tripsOn(x).some(y => !y.done));
  let h = installNote();
  if (late.length) h += `<button class="notice" data-act="day" data-date="${late[0]}"><span><b>${shortDate(late[0])} report ${shareState(late[0]) === 'changed' ? 'changed since shared' : 'not shared'}</b>${late.length > 1 ? `${plural(late.length - 1, 'earlier report')} also waiting in History.` : shareState(late[0]) === 'changed' ? 'Share it again to send the update.' : 'It is ready to send.'}</span><u>Open</u></button>`;
  if (t) {
    const old = t.date !== d;
    h += `<section aria-label="Open trip"><div class="row"><h2>${old ? `Trip still open from ${shortDate(t.date)}` : 'Trip in progress'}</h2><button class="link" data-act="edit" data-id="${esc(t.id)}">Edit</button></div>
      <p class="soft" id="elapsed">${elapsed(t)}</p>
      <ol class="route live">${t.points.map((p, i) => `<li class="${i ? '' : 'first'}"><b>${esc(p.place)}</b><time>${p.time}</time></li>`).join('')}
      <li class="next"><button class="plus" data-act="stop"><i><svg viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></svg></i>Add stop</button></li></ol></section>
      <section class="stack" style="margin-top:22px">${peopleFields(t, 't-')}<div><label for="details">Details (optional)</label><textarea id="details" maxlength="600" placeholder="Passenger or purpose">${esc(t.details)}</textarea></div>
      <button class="btn end" data-act="end" ${t.points.length < 2 ? 'disabled' : ''}>End trip</button>
      ${t.points.length < 2 ? '<p class="soft">Add the place you arrive at. Then you can end the trip.</p>' : `<p class="soft">Ends at the last stop: ${esc(last(t).place)}, ${last(t).time}.</p>`}</section>`;
  } else h += `<section><button class="btn big" data-act="start">Start trip</button></section>`;
  return h + dayBlock(d);
}
const elapsed = t => t.date !== today() ? 'Add any missing stops, then end it.' : `Started ${t.points[0].time}, ${span(Math.max(0, mins(now()) - mins(t.points[0].time)))} so far`;
function historyScreen() {
  const days = daysWithTrips(); let month = '', h = '';
  if (!days.length) h = '<h2>No trips yet</h2><p class="soft">Each day with a trip is listed here, and its report can be shared again at any time.</p>';
  for (const d of days) {
    const m = fmt(d, { month: 'long', year: 'numeric' });
    if (m !== month) { h += `${month ? '</ul></section>' : ''}<section><h2>${m}</h2><ul class="list">`; month = m; }
    const st = shareState(d), n = tripsOn(d).length;
    h += `<li><button class="day" data-act="day" data-date="${d}"><span><b>${shortDate(d)}</b><span class="soft">${plural(n, 'trip')}</span></span><span class="tag ${st === 'yes' ? '' : 'no'}">${{ yes: 'Shared', no: 'Not shared', changed: 'Changed since shared' }[st]}</span></button></li>`;
  }
  if (month) h += '</ul></section>';
  return `${h}<section class="stack"><h2>Account</h2><p class="soft">Signed in as ${esc(who)}.</p><button class="btn quiet" data-act="signout">Sign out</button></section>`;
}
function placesScreen() {
  return `<form id="addPlace" class="stack"><div><label for="newPlace">New place</label><input id="newPlace" maxlength="60" autocomplete="off" enterkeyhint="done"></div><button class="btn">Add place</button></form>
    <section><h2>${plural(S.places.length, 'saved place')}</h2><ul class="list">${S.places.map((p, i) => `<li class="row"><span style="flex:1;padding:12px 0;overflow-wrap:anywhere">${esc(p)}</span><button class="link" data-act="rename" data-i="${i}" aria-label="Edit ${esc(p)}">Edit</button></li>`).join('')}</ul></section>`;
}
function loginScreen(note = '') {
  status = 'out'; closeSheet(); $('nav').hidden = true;
  $('#top').innerHTML = '<div><p class="app">CTPG</p><h1>Sign in</h1><p>Use the email and password you were given</p></div>';
  $('#main').innerHTML = `${installNote()}<form id="login" class="stack"><p class="err" role="alert">${esc(note)}</p>
    <div><label for="email">Email</label><input id="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
    <div><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div>
    <button class="btn">Sign in</button></form>`;
}
function render() {
  if (status === 'out') return; $('nav').hidden = false;
  shownDate = today();
  const inDay = tab === 'history' && viewDay;
  const head = tab === 'today' ? [fmt(shownDate, { weekday: 'long' }), fmt(shownDate, { day: 'numeric', month: 'long', year: 'numeric' })]
    : inDay ? [shortDate(viewDay), fmt(viewDay, { year: 'numeric' })] : tab === 'history' ? ['History', 'Past days and their reports'] : ['Places', 'The list shown when adding a stop'];
  $('#top').innerHTML = `<div>${inDay ? '<button class="back" data-act="back">\u2039 All days</button>' : '<p class="app">CTPG</p>'}<h1>${head[0]}</h1><p>${head[1]}</p></div>`;
  $('#main').innerHTML = status === 'loading' ? '<p>Loading trips\u2026</p>' : status === 'slow' ? '<div class="stack"><p>Trips can\u2019t be reached. Check the connection.</p><button class="btn quiet" data-act="retry">Try again</button></div>'
    : tab === 'today' ? todayScreen() : inDay ? dayBlock(viewDay) : tab === 'history' ? historyScreen() : placesScreen();
  for (const b of document.querySelectorAll('nav button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}
let toastTimer;
function toast(m, ms = 2600) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms); }

/* ---------- sheets ---------- */
const sheet = $('#sheet');
let sheetActs = {};
function openSheet(html, acts = {}) { sheetActs = acts; sheet.innerHTML = `<div class="sh">${html}</div>`; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; $('#sheetTitle')?.focus(); }
const closeSheet = () => sheet.open && sheet.close();
const titleRow = t => `<div class="row"><h2 id="sheetTitle" tabindex="-1">${t}</h2><button class="link" data-do="close">Cancel</button></div>`;
const fail = m => { const e = sheet.querySelector('.err'); e.textContent = m; e.scrollIntoView({ block: 'nearest' }); };

// A date or time box: shows the choice in the app's own style, with the phone's picker opening on tap anywhere.
const shown = (type, v) => !v ? (type === 'date' ? 'Choose date' : 'Set time') : type === 'date' ? fmt(v, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : v;
const whenBox = (type, value, attrs) => `<span class="when${value ? '' : ' empty'}"><span class="face" aria-hidden="true">${shown(type, value)}</span><svg viewBox="0 0 24 24" aria-hidden="true">${type === 'date' ? '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>' : '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>'}</svg><input type="${type}" value="${esc(value)}" ${attrs}></span>`;
for (const ev of ['input', 'change', 'focusout']) document.addEventListener(ev, e => {
  const w = e.target.closest?.('.when'); if (!w) return;
  w.classList.toggle('empty', !e.target.value); w.querySelector('.face').textContent = shown(e.target.type, e.target.value);
});

function pick({ title, date, extra = '', onPick, acts = {} }) {
  const live = date === today(); let edited = !live;
  openSheet(`${titleRow(title)}<div><label for="pTime">Time</label>${whenBox('time', live ? now() : '', 'id="pTime"')}</div>
    <p class="err" role="alert"></p>${extra}
    <div><label for="pFind">Find or add a place</label><input id="pFind" maxlength="60" autocomplete="off" enterkeyhint="done"></div><div class="grid" id="pGrid"></div>`,
  { ...acts, place: async b => { const err = await onPick(b.dataset.place, $('#pTime').value && !edited ? now() : $('#pTime').value); if (err) fail(err); } });
  const draw = () => {
    const q = $('#pFind').value.trim().replace(/\s+/g, ' '), ql = q.toLowerCase();
    const hit = places().filter(p => p.toLowerCase().includes(ql));
    $('#pGrid').innerHTML = (q && !S.places.some(p => p.toLowerCase() === ql) ? `<button class="wide" data-do="place" data-place="${esc(q)}">Add \u201c${esc(q)}\u201d and use it</button>` : '') + hit.map(p => `<button data-do="place" data-place="${esc(p)}">${esc(p)}</button>`).join('');
  };
  $('#pFind').oninput = draw; $('#pTime').oninput = () => { edited = true; }; draw();
}
let busy = false;
async function commit(next, msg) {   // validates, stores a trip, returns an error message or ''
  if (busy) return ''; const err = check(next); if (err) return err;
  busy = true; sheet.classList.add('busy');
  try {
    await flush();
    const added = [];
    next.points.forEach(p => { p.place = spelling(p.place); if (!S.places.includes(p.place) && !added.includes(p.place)) added.push(p.place); });
    await inTime(Backend.set('trips', next.id, tripBody(next)));
    for (const n of added) await write(() => newPlace(n));
    closeSheet(); toast(msg); return '';
  } catch (e) { console.error(e); return why(e); }
  finally { busy = false; sheet.classList.remove('busy'); }
}
const copy = t => JSON.parse(JSON.stringify(t));
const latest = t => { const o = openTrip(); return copy(o && o.id === t.id ? o : t); };   // includes stops others added meanwhile
function startTrip() {
  if (openTrip()) return render();
  const id = uid();
  pick({ title: 'Where does the trip start?', date: today(), onPick: (place, time) => commit({ id, date: today(), done: false, details: '', ...lastPeople(), points: [{ place, time }] }, 'Trip started') });
}
function addStop() {
  const t = openTrip(); if (!t) return render();
  pick({ title: 'Which stop?', date: t.date, onPick: (place, time) => { const n = latest(t); n.points.push({ place, time }); return commit(n, 'Stop added'); } });
}
function endTrip() {               // ends at the last stop recorded, nothing to fill in
  const t = openTrip(); if (!t || t.points.length < 2) return render(); const z = last(t);
  ask('End this trip?', `It ends at the last stop: ${z.place}, ${z.time}.`, 'End trip', async () => {
    const n = latest(t); n.done = true; const e = await commit(n, 'Trip ended'); if (e) toast(e, 7000);
  });
}
function editor(orig, date) {
  const d = orig ? copy(orig) : { id: uid(), date, done: true, details: '', ...lastPeople(), points: [{ place: '', time: '' }, { place: '', time: '' }] };
  const read = () => {
    sheet.querySelectorAll('.pt').forEach((r, i) => { const s = r.querySelector('.pp'); d.points[i] = { place: s.value.trim(), time: r.querySelector('[type=time]').value, typed: s.tagName === 'INPUT' }; });
    d.details = $('#eDetails').value.trim(); sheet.querySelectorAll('[data-person]').forEach(i => { d[i.dataset.person] = i.value.trim(); }); if ($('#eDate')) d.date = $('#eDate').value;
  };
  const draw = () => {
    const keep = sheet.scrollTop, n = d.points.length;
    openSheet(`${titleRow(orig ? (d.done ? 'Edit trip' : 'Edit open trip') : 'Add missed trip')}
      ${d.done ? `<div><label for="eDate">Date</label>${whenBox('date', d.date, `id="eDate" max="${today()}"`)}</div>` : ''}
      <div>${d.points.map((p, i) => {
        const name = i === 0 ? 'Start' : d.done && i === n - 1 ? 'End' : `Stop ${i}`;
        const opts = places(); if (p.place && !opts.includes(p.place)) opts.unshift(p.place);
        return `<div class="pt"><span class="label">${name}</span>${p.typed ? `<input class="pp" value="${esc(p.place)}" maxlength="60" placeholder="New place" aria-label="${name} place">`
          : `<select class="pp" aria-label="${name} place"><option value="">Place</option>${opts.map(o => `<option ${o === p.place ? 'selected' : ''}>${esc(o)}</option>`).join('')}<option value="+">New place\u2026</option></select>`}
          ${whenBox('time', p.time, `aria-label="${name} time"`)}${i > 0 && !(d.done && i === n - 1) ? `<button data-do="drop" data-i="${i}" aria-label="Remove ${name}">\u00d7</button>` : '<span></span>'}</div>`;
      }).join('')}<button class="link" data-do="more">+ Add stop</button></div>
      ${peopleFields(d, 'e-')}
      <div><label for="eDetails">Details (optional)</label><textarea id="eDetails" maxlength="600">${esc(d.details)}</textarea></div>
      <p class="err" role="alert"></p><button class="btn" data-do="save">Save trip</button>${orig ? '<button class="btn danger" data-do="del">Delete trip</button>' : ''}`, {
      more: () => { read(); d.points.splice(d.done ? d.points.length - 1 : d.points.length, 0, { place: '', time: '' }); draw(); },
      drop: b => { read(); d.points.splice(+b.dataset.i, 1); draw(); },
      save: async () => { read(); const n = copy(d); n.points.forEach(p => delete p.typed); const e = await commit(n, 'Trip saved'); if (e) fail(e); },
      del: () => ask('Delete this trip?', `${orig.points[0].place} at ${orig.points[0].time} on ${shortDate(orig.date)}. This can\u2019t be undone.`, 'Delete trip', async () => { if (pendingId === orig.id) { clearTimeout(flushTimer); pending = {}; } await writing; if (await write(() => Backend.remove('trips', orig.id))) toast('Trip deleted'); })
    });
    sheet.scrollTop = keep;
    sheet.querySelectorAll('select.pp').forEach((s, i) => s.onchange = () => { if (s.value === '+') { read(); const at = [...sheet.querySelectorAll('.pp')].indexOf(s); d.points[at] = { place: '', time: d.points[at].time, typed: true }; draw(); sheet.querySelectorAll('.pp')[at].focus(); } });
  };
  draw();
}
function ask(title, text, yes, fn) { openSheet(`${titleRow(title)}<p>${esc(text)}</p><button class="btn end" data-do="yes">${yes}</button>`, { yes: () => { closeSheet(); fn(); } }); }
function rename(i) {
  const { id, name: old } = S.placeDocs[i];
  openSheet(`${titleRow('Edit place')}<div><label for="rn">Name</label><input id="rn" value="${esc(old)}" maxlength="60" autocomplete="off"></div><p class="soft">Trips already recorded keep the old name.</p><p class="err" role="alert"></p>
    <button class="btn" data-do="save">Save name</button><button class="btn danger" data-do="del">Remove place</button>`, {
    save: async () => {
      const v = $('#rn').value.trim().replace(/\s+/g, ' '); if (!v) return fail('Enter a name.');
      if (S.placeDocs.some(p => p.id !== id && p.name.toLowerCase() === v.toLowerCase())) return fail(`${v} is already in the list.`);
      if (await write(() => Backend.merge('places', id, { name: v }))) { closeSheet(); toast('Name saved'); }
    },
    del: () => ask('Remove this place?', `${old} will no longer be offered. Trips already recorded keep it.`, 'Remove place', async () => { if (await write(() => Backend.remove('places', id))) toast('Place removed'); })
  });
}

/* ---------- sharing ---------- */
const markShared = d => write(() => Backend.set('reports', d, { sign: sign(d) }));
async function send(blob, name) {  // 'shared' or 'saved', or '' when the person backed out
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError' || e.name === 'InvalidStateError') return ''; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); return 'saved';
}
async function shareDay(d) {
  let blob; try { blob = Report.build(d, tripsOn(d)); } catch (e) { console.error(e); return toast('The PDF could not be made. Close and reopen CTPG, then try again.', 6000); }
  const how = await send(blob, `CTPG Trip Report ${d}.pdf`); if (!how) return;
  if (await markShared(d)) toast(how === 'shared' ? 'Report shared' : 'Report saved as a PDF');
}
function asText(d) {
  const all = tripsOn(d), out = [`CTPG Daily Trip Report`, longDate(d)];
  all.forEach((t, i) => {
    out.push('', `Trip ${i + 1}: ${t.points[0].time} to ${last(t).time} (${duration(t)})`, ...t.points.map(p => `${p.time} ${p.place}`));
    for (const [k, l] of PEOPLE) if (t[k]) out.push(`${l}: ${t[k]}`);
    if (t.details) out.push(`Details: ${t.details}`);
  });
  out.push('', `Total trips: ${all.length}`, `Total trip time: ${span(all.reduce((n, t) => n + tripMinutes(t), 0))}`);
  return out.join('\n');
}
async function copyDay(d) {
  try { await navigator.clipboard.writeText(asText(d)); } catch (e) { return toast('The report could not be copied here.', 4000); }
  toast('Copied. Paste it into WhatsApp.', 4000); await markShared(d);
}

/* ---------- events ---------- */
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if (status === 'ready' && tab === 'today' && !typing()) render(); });
addEventListener('appinstalled', () => { installer = null; toast('CTPG installed. Open it from its icon.', 5000); });
const acts = {
  install: async () => { const p = installer; installer = null; if (p) { p.prompt(); await p.userChoice; } refresh(); },
  retry: () => enter(), signout: () => ask('Sign out?', 'You will need your password to sign in again.', 'Sign out', async () => { await flush(); await Backend.signOut(); }),
  tab: b => { tab = b.dataset.tab; viewDay = null; render(); scrollTo(0, 0); }, back: () => { viewDay = null; render(); },
  day: b => { tab = 'history'; viewDay = b.dataset.date; render(); scrollTo(0, 0); },
  start: startTrip, stop: addStop, end: endTrip, edit: b => editor(S.trips.find(t => t.id === b.dataset.id)), addPast: b => editor(null, b.dataset.date),
  share: b => shareDay(b.dataset.date), copy: b => copyDay(b.dataset.date), rename: b => rename(+b.dataset.i)
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act],[data-do]');
  if (!b) { if (e.target === sheet) closeSheet(); return; }
  if (b.dataset.act) acts[b.dataset.act](b); else if (b.dataset.do === 'close') closeSheet(); else sheetActs[b.dataset.do]?.(b);
});
document.addEventListener('input', e => {
  const k = e.target.id === 'details' ? 'details' : !sheet.open && e.target.dataset.person; if (!k) return;
  const t = openTrip(); if (!t) return;
  if (pendingId !== t.id) { pendingId = t.id; pending = {}; }
  pending[k] = e.target.value; clearTimeout(flushTimer); flushTimer = setTimeout(flush, 800);
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'login') {
    const f = e.target, b = f.querySelector('button'), note = f.querySelector('.err'); b.disabled = true; note.textContent = '';
    try { await Backend.signIn($('#email').value.trim(), $('#pw').value); await enter(); }
    catch (x) { console.error(x); b.disabled = false; note.textContent = x?.code === 'invalid_credentials' ? 'That email or password is not right.' : x?.code === 'user_banned' ? 'Your access has been removed.' : 'Could not sign in. Check the connection and try again.'; }
    return;
  } const box = $('#newPlace'), v = box.value.trim().replace(/\s+/g, ' '); if (!v) return toast('Enter a name for the place.');
  if (S.places.some(p => p.toLowerCase() === v.toLowerCase())) return toast(`${spelling(v)} is already in the list.`);
  if (await write(() => newPlace(v))) { box.value = ''; box.blur(); toast('Place added'); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pFind') { e.preventDefault(); e.target.blur(); } });
// Redraw when the data changes, but never under someone's typing.
let stale = false;
const typing = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && $('#main').contains(document.activeElement);
const refresh = () => { if (typing()) stale = true; else { stale = false; render(); } };
document.addEventListener('focusout', () => { flush(); setTimeout(() => { if (stale) refresh(); }, 500); });
const tick = () => { if (sheet.open || status !== 'ready') return; if (today() !== shownDate) { if (!typing()) render(); } else { const t = openTrip(), el = $('#elapsed'); if (t && el) el.textContent = elapsed(t); } };
setInterval(tick, 20000); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
Backend.listen('trips', rows => { S.trips = rows.filter(([, t]) => isTrip(t)).map(([id, t]) => ({ id, ...tripBody(t), done: !!t.done })); refresh(); });
Backend.listen('places', rows => { S.placeDocs = rows.filter(([, p]) => typeof p?.name === 'string').sort((a, b) => (a[1].n || 0) - (b[1].n || 0)).map(([id, p]) => ({ id, name: p.name })); S.places = S.placeDocs.map(p => p.name); refresh(); });
Backend.listen('reports', rows => { S.shared = Object.fromEntries(rows.map(([id, r]) => [id, r?.sign || ''])); refresh(); });
Backend.ended(note => { S.trips = []; S.placeDocs = []; S.places = []; S.shared = {}; pending = {}; pendingId = ''; tab = 'today'; viewDay = null; loginScreen(note); });
async function enter() {
  const session = await Backend.session(); if (!session) return loginScreen();
  who = session.user.email; status = 'loading'; render();
  try { await inTime(Backend.open()); if (status === 'out') return; status = 'ready'; } catch (e) { console.error(e); if (status === 'out') return; status = 'slow'; }
  render();
}
enter();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
