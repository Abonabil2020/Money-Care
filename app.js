import { firebaseConfig, ADMIN_USER, USER_DOMAIN } from './firebase-config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fm = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US');
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const DAYS = ['السبت', 'الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة'];
const TL = { expense: 'مصروف', income: 'دخل', saving: 'تحويش', withdraw: 'سحب من التحويش', transfer: 'تحويل' };

const qs = new URLSearchParams(location.search);
const DEMO = qs.has('demo') || !firebaseConfig.apiKey;
const DOMAIN = USER_DOMAIN || 'money-care.app';
const toEmail = u => { u = String(u || '').trim().toLowerCase(); return u.includes('@') ? u : u + '@' + DOMAIN; };
const uname = e => String(e || '').replace('@' + DOMAIN, '');
const ADMIN = DEMO ? 'admin@demo' : (ADMIN_USER ? toEmail(ADMIN_USER) : '');

/* ================= backends ================= */
async function firebaseBackend() {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const A = await import(FB + 'firebase-auth.js');
  const F = await import(FB + 'firebase-firestore.js');
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
  catch (e) { db = F.getFirestore(app); }
  const map = s => Object.fromEntries(s.docs.map(d => [d.id, d.data()]));
  return {
    onAuth: cb => A.onAuthStateChanged(auth, u => cb(u && { uid: u.uid, email: (u.email || '').toLowerCase(), name: u.displayName || '' })),
    signIn: (u, pw) => A.signInWithEmailAndPassword(auth, toEmail(u), pw),
    signOut: () => A.signOut(auth),
    watchAccounts: (admin, email, cb, err) => {
      const c = F.collection(db, 'accounts');
      return F.onSnapshot(admin ? c : F.query(c, F.where('members', 'array-contains', email)), s => cb(map(s)), err);
    },
    watchSub: (acc, sub, cb, err) => F.onSnapshot(F.collection(db, 'accounts', acc, sub), s => cb(map(s)), err),
    get: async p => { const d = await F.getDoc(F.doc(db, p)); return d.exists() ? d.data() : null; },
    set: (p, d) => F.setDoc(F.doc(db, p), d),
    del: p => F.deleteDoc(F.doc(db, p)),
    batch: async ops => { const b = F.writeBatch(db); for (const o of ops) o.op === 'del' ? b.delete(F.doc(db, o.path)) : b.set(F.doc(db, o.path), o.data); await b.commit(); },
    newId: () => F.doc(F.collection(db, 'x')).id
  };
}

function demoBackend() {
  const KEY = 'hesabat-demo';
  let D = {};
  try { D = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
  const L = new Set();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {} setTimeout(() => L.forEach(f => f()), 0); };
  const watch = f => { L.add(f); setTimeout(f, 0); return () => L.delete(f); };
  const email = (qs.get('demo') || 'admin@demo').toLowerCase();
  const copy = d => JSON.parse(JSON.stringify(d));
  return {
    onAuth: cb => setTimeout(() => cb({ uid: 'u-' + email, email, name: email.split('@')[0] }), 0),
    signIn: async () => {},
    signOut: async () => { location.search = ''; },
    watchAccounts: (admin, em, cb) => watch(() => {
      const o = {};
      for (const p in D) { const m = p.match(/^accounts\/([^/]+)$/); if (m && (admin || (D[p].members || []).includes(em))) o[m[1]] = D[p]; }
      cb(o);
    }),
    watchSub: (acc, sub, cb) => watch(() => {
      const pre = `accounts/${acc}/${sub}/`, o = {};
      for (const p in D) if (p.startsWith(pre) && !p.slice(pre.length).includes('/')) o[p.slice(pre.length)] = D[p];
      cb(o);
    }),
    get: async p => D[p] ? copy(D[p]) : null,
    set: async (p, d) => { D[p] = copy(d); save(); },
    del: async p => { delete D[p]; save(); },
    batch: async ops => { for (const o of ops) { if (o.op === 'del') delete D[o.path]; else D[o.path] = copy(o.data); } save(); },
    newId: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  };
}

/* ================= state ================= */
const S = { user: null, admin: false, accounts: {}, tx: {}, rules: {}, loaded: {}, sel: '', month: today().slice(0, 7), ready: false };
const subs = {};
let B, unsubAcc = null;
const P = (acc, sub, id) => `accounts/${acc}/${sub}/${id}`;
const accList = () => Object.entries(S.accounts).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
const aname = id => (S.accounts[id] && S.accounts[id].name) || '';
const cats = id => (S.accounts[id] && S.accounts[id].cats) || [];
const srcs = id => (S.accounts[id] && S.accounts[id].srcs) || [];
const members = a => (a && (a.members || (a.email ? [a.email] : []))) || [];
// accounts from older versions kept one 'email'; move it into 'members', and let an account under someone's account inherit their access
let migrated = false;
function migrate() {
  if (!S.admin || migrated) return; migrated = true;
  const ops = [];
  for (const [id, a] of Object.entries(S.accounts)) {
    if (a.members && !('email' in a)) continue;
    const m = new Set(members(a));
    if (!a.members && a.parent && S.accounts[a.parent]) members(S.accounts[a.parent]).forEach(x => m.add(x));
    const d = { ...a, members: [...m] }; delete d.email;
    ops.push({ op: 'set', path: 'accounts/' + id, data: d });
  }
  if (ops.length) B.batch(ops).catch(fail);
}

function show(v) { for (const id of ['v-wait', 'v-login', 'v-nolink', 'v-app']) $('#' + id).hidden = id !== v; }
function showLoginError(e) {
  const c = (e && e.code) || '';
  $('#lerr').textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(c) ? 'اسم المستخدم أو الباسورد غلط' : /too-many/.test(c) ? 'محاولات كتير، استنى شوية وجرب تاني' : 'ما قدرتش أدخلك (' + c + ')';
}
async function save(fn, ok) {
  try { await fn(); if (ok) toast(ok); }
  catch (e) { toast('ما اتحفظش: ' + (e.code || e.message || '')); }
}
function fail(e) {
  const n = $('#nt'); n.hidden = false;
  n.textContent = e && e.code === 'permission-denied' ? 'مفيش صلاحية. اتأكد إن قواعد Firestore متحطة وإن الإيميل صح.' : 'حصلت مشكلة في الاتصال: ' + ((e && (e.code || e.message)) || '');
}

function stopAll() {
  if (unsubAcc) unsubAcc(); unsubAcc = null;
  for (const k in subs) { subs[k].forEach(f => f()); delete subs[k]; }
  Object.assign(S, { accounts: {}, tx: {}, rules: {}, loaded: {}, ready: false });
}
function syncSubs() {
  for (const id in S.accounts) if (!subs[id]) {
    S.tx[id] = {}; S.rules[id] = {};
    subs[id] = [
      B.watchSub(id, 'tx', m => { S.tx[id] = m; S.loaded[id] |= 1; render(); runRules(id); }, fail),
      B.watchSub(id, 'rules', m => { S.rules[id] = m; S.loaded[id] |= 2; render(); runRules(id); }, fail)
    ];
  }
  for (const id in subs) if (!S.accounts[id]) { subs[id].forEach(f => f()); delete subs[id]; }
}

/* ================= math ================= */
function stats(acc) {
  const r = { bal: 0, sav: 0, in: 0, out: 0, tout: 0, cats: {} };
  for (const t of Object.values(S.tx[acc] || {})) {
    const mk = (t.date || '').slice(0, 7), a = +t.amount || 0, m = mk === S.month;
    if (mk > S.month) continue; // الرصيد لحد آخر الشهر المختار
    switch (t.type) {
      case 'income': case 'tin': r.bal += a; if (m) r.in += a; break;
      case 'expense': r.bal -= a; if (m) { r.out += a; const c = t.cat || 'بدون بند'; r.cats[c] = (r.cats[c] || 0) + a; } break;
      case 'saving': r.bal -= a; r.sav += a; break;
      case 'withdraw': r.bal += a; r.sav -= a; break;
      case 'tout': r.bal -= a; if (m) r.tout += a; break;
    }
  }
  return r;
}
/* ---------- analytics ---------- */
const addM = (mk, k) => { let [y, m] = mk.split('-').map(Number); m += k; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + pad(m); };
const mlabel = mk => MON[+mk.slice(5) - 1];
function mstats(acc, mk) {
  const r = { m: mk, in: 0, out: 0, tout: 0, cats: {} };
  for (const t of Object.values(S.tx[acc] || {})) {
    if ((t.date || '').slice(0, 7) !== mk) continue;
    const a = +t.amount || 0;
    if (t.type === 'income' || t.type === 'tin') r.in += a;
    else if (t.type === 'expense') { r.out += a; const c = t.cat || 'بدون بند'; r.cats[c] = (r.cats[c] || 0) + a; }
    else if (t.type === 'tout') r.tout += a;
  }
  r.net = r.in - r.out - r.tout;
  return r;
}
function renderAnalytics(acc) {
  const ms = [...Array(6)].map((_, i) => mstats(acc, addM(S.month, i - 5)));
  const cur = ms[5], prev = ms[4];
  if (!ms.some(x => x.in || x.out || x.tout)) { $('#an').innerHTML = '<div class="empty">لسه مفيش حركات كفاية للمقارنة.</div>'; return; }
  const pct = (a, b) => b ? Math.round((a - b) / b * 100) : null;
  const arrow = (v, goodWhenDown = true) => v === null ? '—' : v === 0 ? 'زي ما هو' : `<span class="${(v > 0) === goodWhenDown ? 'up' : 'down'}">${v > 0 ? '▲' : '▼'} ${Math.abs(v)}%</span>`;
  const tiles = [];
  tiles.push(`<div class="tile"><small>الصرف مقارنة بـ${esc(mlabel(prev.m))}</small><b>${arrow(pct(cur.out, prev.out))}</b><span>${fm(cur.out)} قصاد ${fm(prev.out)}</span></div>`);
  const back = ms.slice(2, 5).filter(x => x.in || x.out || x.tout);
  if (back.length) {
    const avg = back.reduce((s, x) => s + x.out, 0) / back.length, diff = cur.out - avg;
    tiles.push(`<div class="tile"><small>متوسط الصرف آخر ${back.length === 1 ? 'شهر' : back.length + ' شهور'}</small><b>${fm(avg)}</b><span>${diff > 0 ? 'الشهر ده أعلى بـ ' + fm(diff) : diff < 0 ? 'الشهر ده أقل بـ ' + fm(-diff) : 'الشهر ده زيه'}</span></div>`);
  }
  if (cur.in) tiles.push(`<div class="tile"><small>فضل من دخل الشهر</small><b class="${cur.net < 0 ? 'up' : 'down'}">${Math.round(cur.net / cur.in * 100)}%</b><span>${fm(cur.net)} من ${fm(cur.in)}</span></div>`);
  const now = new Date();
  if (S.month === today().slice(0, 7) && cur.out && now.getDate() >= 10) {
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), proj = cur.out / now.getDate() * days;
    tiles.push(`<div class="tile"><small>لو كملت بنفس المعدل</small><b>${fm(Math.round(proj))}</b><span>صرف متوقع لآخر ${esc(mlabel(cur.m))}</span></div>`);
  }
  const names = [...new Set([...Object.keys(cur.cats), ...Object.keys(prev.cats)])];
  const rise = names.map(k => [k, (cur.cats[k] || 0) - (prev.cats[k] || 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1])[0];
  if (rise) tiles.push(`<div class="tile"><small>أكتر بند زاد</small><b>${esc(rise[0])}</b><span>+${fm(rise[1])} عن ${esc(mlabel(prev.m))}</span></div>`);
  const mx = Math.max(1, ...ms.map(x => Math.max(x.in, x.out + x.tout)));
  const rows = ms.map(x => `<div class="mrow ${x === cur ? 'cur' : ''}"><span class="ml">${esc(mlabel(x.m))}</span><div class="bars"><i class="bi" style="width:${x.in / mx * 100}%" title="دخل ${fm(x.in)}"></i><i class="bo" style="width:${(x.out + x.tout) / mx * 100}%" title="صرف ${fm(x.out + x.tout)}"></i></div><span class="net ${x.net < 0 ? 'up' : ''}">${x.net > 0 ? '+' : x.net < 0 ? '−' : ''}${fm(Math.abs(x.net))}</span></div>`).join('');
  const cmp = names.sort((a, b) => (cur.cats[b] || 0) - (cur.cats[a] || 0)).map(k => {
    const c = cur.cats[k] || 0, p = prev.cats[k] || 0, d = c - p;
    return `<tr><td>${esc(k)}</td><td class="n">${fm(c)}</td><td class="n">${fm(p)}</td><td class="n ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''}${fm(Math.abs(d))}</td></tr>`;
  }).join('');
  $('#an').innerHTML = `<div class="tiles">${tiles.join('')}</div>
    <div class="legend"><span><i class="bi"></i>دخل</span><span><i class="bo"></i>صرف وتحويلات</span><span>والرقم: اللي فضل</span></div>${rows}
    ${cmp ? `<table class="cmp"><thead><tr><th>البند</th><th class="n">${esc(mlabel(cur.m))}</th><th class="n">${esc(mlabel(prev.m))}</th><th class="n">الفرق</th></tr></thead><tbody>${cmp}</tbody></table>` : ''}`;
}

const noteLines = n => String(n || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
function noteHtml(n) {
  const l = noteLines(n);
  if (!l.length) return '';
  if (l.length === 1) return `<small>${esc(l[0])}</small>`;
  return `<ul class="nl">${l.map(s => `<li>${esc(s)}</li>`).join('')}</ul>`;
}
const plus = t => t.type === 'income' || t.type === 'tin' || t.type === 'withdraw';
function monthIn(acc, mk) { let s = 0; for (const t of Object.values(S.tx[acc] || {})) if ((t.date || '').slice(0, 7) === mk && (t.type === 'income' || t.type === 'tin')) s += +t.amount || 0; return s; }
const ruleAmt = (acc, r, mk) => r.pct ? Math.round(monthIn(acc, mk) * (+r.amount || 0)) / 100 : (+r.amount || 0);
function pending(acc) { const mk = today().slice(0, 7); let s = 0; for (const r of Object.values(S.rules[acc] || {})) if (r.active && r.every === 'monthly' && r.last !== mk) s += ruleAmt(acc, r, mk); return s; }

/* ================= automatic fixed items ================= */
const running = {};
async function runRules(acc) {
  if (S.loaded[acc] !== 3 || running[acc]) return;
  running[acc] = true;
  try {
    const now = new Date(), mk = today().slice(0, 7);
    for (const [id, r] of Object.entries(S.rules[acc] || {})) {
      if (!r.active || r.every === 'manual') continue;
      let key;
      if (r.every === 'monthly') { if (now.getDate() < (+r.day || 1)) continue; key = mk; }
      else { const wd = (now.getDay() + 1) % 7; if (wd < (+r.day || 0)) continue; const d = new Date(now); d.setDate(d.getDate() - wd); key = 'w' + ymd(d); }
      if (r.last === key) continue;
      const tid = 'a-' + id + '-' + key, ops = [];
      if (!S.tx[acc][tid]) {
        const amt = ruleAmt(acc, r, mk);
        if (!(amt > 0)) continue;
        ops.push({ op: 'set', path: P(acc, 'tx', tid), data: { type: r.kind === 'saving' ? 'saving' : 'expense', amount: amt, cat: r.cat || '', note: (r.name || 'بند ثابت') + ' · تلقائي', date: today(), ts: Date.now(), auto: id } });
        toast('اتخصم تلقائي: ' + (r.name || '') + ' ' + fm(amt) + ' ج');
      }
      ops.push({ op: 'set', path: P(acc, 'rules', id), data: { ...r, last: key } });
      await B.batch(ops);
    }
  } catch (e) { fail(e); }
  running[acc] = false;
}

/* ================= render ================= */
function render() {
  if (!S.user) return;
  const list = accList();
  if (!list.length && !S.admin) { if (S.ready) { $('#nle').textContent = uname(S.user.email); show('v-nolink'); } return; }
  show('v-app');
  $('#who').textContent = uname(S.user.email) + (DEMO ? ' (تجربة)' : '');
  $('#adm').hidden = !S.admin;
  $('#setup').hidden = !!list.length; $('#body').hidden = !list.length;
  if (DEMO) { const n = $('#nt'); n.hidden = false; n.textContent = 'وضع التجربة: البيانات على الجهاز ده بس. حط إعدادات Firebase في firebase-config.js عشان تشتغل بجد.'; }
  if (!S.accounts[S.sel]) S.sel = (list[0] || [''])[0];
  const [y, m] = S.month.split('-'); $('#ml').textContent = MON[+m - 1] + ' ' + y;
  $('#accs').hidden = list.length < 2;
  $('#accs').innerHTML = list.map(([id, a]) => `<button data-acc="${esc(id)}" class="${id === S.sel ? 'on' : ''} ${a.parent ? 'sub' : ''}">${esc(a.name)}<small>${fm(stats(id).bal)} ج</small></button>`).join('');
  $('#acts').innerHTML = `<button data-t="expense"><i>−</i>مصروف</button><button data-t="income"><i>+</i>دخل</button>${S.admin && list.length > 1 ? '<button data-t="transfer"><i>⇄</i>تحويل</button>' : ''}<button data-t="saving"><i>◎</i>تحويش</button>`;
  if (!list.length) return;
  const sel = S.sel, c = stats(sel), past = S.month < today().slice(0, 7), pd = past ? 0 : pending(sel);
  $('#hl').textContent = (past ? 'الرصيد آخر ' + MON[+m - 1] : 'الصافي المتاح') + ' · ' + aname(sel) + (pd ? ' (بعد الثابت اللي لسه هيتخصم)' : '');
  $('#hb').innerHTML = esc(fm(c.bal - pd)) + '<span>ج.م</span>';
  $('#st').innerHTML = `<div class="s"><small>دخل الشهر</small><b>${fm(c.in)}</b></div><div class="p"><small>صرف الشهر</small><b>${fm(c.out)}</b></div><div><small>المحوّش</small><b>${fm(c.sav)}</b></div><div><small>${pd ? 'ثابت هيتخصم' : 'فضل من دخل الشهر'}</small><b>${fm(pd || c.in - c.out - c.tout)}</b></div>`;
  const ae = document.activeElement, typing = ae && ae.closest && ae.closest('#acf'), draft = typing ? ae.value : '';
  $('#qk').innerHTML = cats(sel).map(k => `<button class="qc" data-cat="${esc(k)}">${esc(k)}</button>`).join('') + `<form class="addc" id="acf"><input name="c" placeholder="+ بند جديد لـ${esc(aname(sel))}" aria-label="بند جديد"><button class="qc">إضافة</button></form>`;
  if (typing) { const i = $('#acf').c; i.value = draft; i.focus(); }
  const byc = Object.entries(c.cats).sort((a, b) => b[1] - a[1]), mx = byc.length ? byc[0][1] : 1;
  $('#bc').innerHTML = byc.length ? byc.map(([k, v]) => `<div class="bar"><div class="l"><span>${esc(k)}</span><b>${fm(v)} ج</b></div><div class="t"><i style="width:${Math.max(3, v / mx * 100)}%"></i></div></div>`).join('') : '<div class="empty">مفيش صرف على الحساب ده الشهر ده.</div>';
  const txs = Object.entries(S.tx[sel] || {}).filter(([, t]) => (t.date || '').slice(0, 7) === S.month).sort((a, b) => (b[1].date || '').localeCompare(a[1].date || '') || (b[1].ts || 0) - (a[1].ts || 0));
  let h = '', ld = '';
  const fu = funds(sel);
  for (const [id, t] of txs) {
    if (t.date !== ld) { if (ld) h += '</ul>'; ld = t.date; const d = new Date(t.date + 'T12:00'); h += `<p class="day">${DAYS[(d.getDay() + 1) % 7]} ${d.getDate()} ${MON[d.getMonth()]}</p><ul class="tx">`; }
    const pl = plus(t), sv = t.type === 'saving' || t.type === 'withdraw';
    const nf = (t.files || []).length;
    const canDel = S.admin || t.type !== 'tin';
    h += `<li><span class="d ${sv ? 'sv' : pl ? 'in' : ''}"></span><button type="button" class="m" data-tx="${esc(id)}"><b>${esc(txTitle(t))}${nf ? ` <span class="clip">📎${nf > 1 ? nf : ''}</span>` : ''}</b>${isIn(t) && fu[id] && fu[id].used ? `<small class="fu">اتصرف منه ${fm(fu[id].used)} · فاضل ${fm(t.amount - fu[id].used)}</small>` : t.fund ? `<small class="fu">من: ${esc(fundOf(sel, t) || 'دخل اتمسح')}</small>` : ''}${noteHtml(t.note)}</button><span class="a ${pl ? 'in' : 'out'}">${pl ? '+' : '−'}${esc(fm(t.amount))}</span>${canDel ? `<button class="x" data-del="${esc(id)}" aria-label="مسح">×</button>` : ''}</li>`;
  }
  $('#tl').innerHTML = txs.length ? h + '</ul>' : '<div class="empty">مفيش حركات الشهر ده.</div>';
  const incs = txs.filter(([, t]) => isIn(t)).reverse();
  const loose = txs.filter(([, t]) => OUTS.includes(t.type) && !(t.fund && fu[t.fund])).reduce((s, [, t]) => s + (+t.amount || 0), 0);
  $('#inc').innerHTML = incs.length ? incs.map(([id, t]) => {
    const u = fu[id].used, left = t.amount - u;
    return `<button type="button" class="inc" data-tx="${esc(id)}"><span class="l"><b>${esc(incName(t))}</b><small>${esc(dlabel(t.date))}</small><b class="v">${fm(t.amount)}</b></span><span class="t"><i style="width:${Math.min(100, u / t.amount * 100)}%"></i></span><small>اتصرف منه ${fm(u)} · <b class="${left < 0 ? 'neg' : ''}">فاضل ${fm(left)}</b></small></button>`;
  }).join('') + (loose ? `<p class="loose">صرف مش متحدد من أنهي دخل: ${fm(loose)} ج</p>` : '') : '<div class="empty">مفيش دخل الشهر ده.</div>';
  renderAnalytics(sel);
  const rules = Object.entries(S.rules[sel] || {});
  $('#rl').innerHTML = rules.length ? rules.map(([id, r]) => {
    const when = r.every === 'monthly' ? 'شهري يوم ' + (r.day || 1) : r.every === 'weekly' ? 'أسبوعي يوم ' + DAYS[+r.day || 0] : 'يدوي';
    return `<div class="rule ${r.active ? '' : 'off'}"><div class="m"><b>${esc(r.name || 'بند')}</b><span class="k">${r.kind === 'saving' ? 'تحويش' : 'مصروف ثابت'}</span><small>${r.pct ? esc(r.amount) + '% من دخل الشهر' : esc(fm(r.amount)) + ' ج'} · ${esc(when)}${r.active ? '' : ' · متوقف'}</small></div><button data-run="${esc(id)}">اخصم دلوقتي</button><button data-edit="${esc(id)}">تعديل</button></div>`;
  }).join('') : '<div class="empty">مفيش بنود ثابتة على الحساب ده.</div>';
}

/* ================= sheets ================= */
const ov = $('#ovl'), sh = $('#sh');
const open = html => { sh.innerHTML = html; ov.classList.add('open'); };
const close = () => { ov.classList.remove('open'); sh.innerHTML = ''; };
ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
const radios = (name, items, val) => `<div class="chips">${items.map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${esc(v)}" ${v === val ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
const accItems = () => accList().map(([id, a]) => [id, a.name]);
const num = v => parseFloat(String(v || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,٬]/g, '').replace('٫', '.'));

/* ---------- which income an outflow comes out of (tx.fund = id of an income/tin in the same account) ---------- */
const isIn = t => t.type === 'income' || t.type === 'tin';
const OUTS = ['expense', 'saving', 'tout'];
const dlabel = ds => { const d = new Date((ds || today()) + 'T12:00'); return d.getDate() + ' ' + MON[d.getMonth()]; };
const incName = t => t.type === 'tin' ? 'من ' + (t.fromName || '') : (t.src || 'دخل');
function funds(acc) {
  const tx = S.tx[acc] || {}, o = {};
  for (const [id, t] of Object.entries(tx)) if (isIn(t)) o[id] = { t, used: 0 };
  for (const t of Object.values(tx)) if (t.fund && o[t.fund] && OUTS.includes(t.type)) o[t.fund].used += +t.amount || 0;
  return o;
}
const fundOf = (acc, t) => { const f = t.fund && S.tx[acc] && S.tx[acc][t.fund]; return f ? incName(f) + ' · ' + dlabel(f.date) : ''; };
const fundItems = (acc, cur, extra = 0) => Object.entries(funds(acc))
  .filter(([id, f]) => id === cur || (f.t.amount - f.used > 0 && (f.t.date || '').slice(0, 7) >= addM(today().slice(0, 7), -1)))
  .sort((a, b) => (b[1].t.date || '').localeCompare(a[1].t.date || '') || (b[1].t.ts || 0) - (a[1].t.ts || 0)).slice(0, 8)
  .map(([id, f]) => [id, `${incName(f.t)} · ${dlabel(f.t.date)} (فاضل ${fm(f.t.amount - f.used + (id === cur ? extra : 0))})`]);
const fundRadios = (acc, cur, extra) => radios('fund', [['', 'مش محدد'], ...fundItems(acc, cur, extra)], cur || '');

const txTitle = t => t.type === 'expense' ? (t.cat || 'مصروف') : t.type === 'tin' ? 'تحويل من ' + (t.fromName || '') : t.type === 'tout' ? 'تحويل لـ' + (t.toName || '') : t.type === 'income' ? 'دخل' + (t.src ? ' · من ' + t.src : '') : TL[t.type];

/* ---------- receipts: compressed and kept in accounts/{acc}/files/{id} (Firestore, no Storage plan needed) ---------- */
const MAXF = 950000;
const readURL = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
async function packFile(f) {
  if (!(f.type || '').startsWith('image/')) {
    const data = await readURL(f);
    if (data.length > MAXF) throw new Error('big');
    return { name: f.name, mime: f.type || 'application/octet-stream', data };
  }
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    let side = 1600, q = 0.75;
    for (let k = 0; k < 6; k++) {
      const sc = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', q);
      if (data.length <= MAXF) return { name: (f.name || 'صورة').replace(/\.\w+$/, '') + '.jpg', mime: 'image/jpeg', data };
      side *= 0.75; q = Math.max(0.5, q - 0.08);
    }
    throw new Error('big');
  } finally { URL.revokeObjectURL(url); }
}
const blobURL = d => { const [h, b] = d.split(','), bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type: h.slice(5).split(';')[0] })); };
const thumb = (f, i, x) => `<span class="th">${f.data ? `<a href="${f.url || ''}" target="_blank" rel="noopener">${f.mime.startsWith('image/') ? `<img src="${f.data}" alt="">` : `<i>📄</i><small>${esc(f.name)}</small>`}</a>` : '<i>…</i>'}${x ? `<button type="button" data-rm="${i}" aria-label="شيل">×</button>` : ''}</span>`;
// file input → packed files; calls back after each one is ready
function attacher(inp, onAdd) {
  inp.onchange = async () => {
    const fs = [...inp.files]; inp.value = '';
    for (const f of fs) {
      try { onAdd(await packFile(f)); }
      catch (e) { toast(e.message === 'big' ? 'الملف ' + f.name + ' كبير (أقصى حاجة حوالي 700 كيلو للـ PDF)' : 'ما قدرتش أقرا ' + f.name); }
    }
  };
}
const ATT = `<label class="att">📎 إرفاق صورة أو PDF<input type="file" multiple accept="image/*,application/pdf" hidden></label>`;
// the same id lives in both accounts for a transfer
const sides = (acc, id) => { const t = S.tx[acc] && S.tx[acc][id], o = t && (t.type === 'tout' ? t.to : t.type === 'tin' ? t.from : null); return o && S.tx[o] && S.tx[o][id] ? [acc, o] : [acc]; };

async function openDetail(acc, id) {
  const t = S.tx[acc] && S.tx[acc][id]; if (!t) return;
  const fids = t.files || [], pl = plus(t);
  const canEdit = S.admin || ['expense', 'income', 'saving', 'withdraw'].includes(t.type);
  const d = new Date(t.date + 'T12:00');
  open(`<h3>${esc(txTitle(t))}<button type="button" data-close aria-label="قفل">×</button></h3>
  <p class="dinfo"><b class="a ${pl ? 'in' : 'out'}">${pl ? '+' : '−'}${esc(fm(t.amount))}</b> ج · ${DAYS[(d.getDay() + 1) % 7]} ${d.getDate()} ${MON[d.getMonth()]} · ${esc(aname(acc))}</p>
  ${noteHtml(t.note)}
  ${isIn(t) ? (() => { const used = Object.entries(S.tx[acc] || {}).filter(([, x]) => x.fund === id && OUTS.includes(x.type)).sort((a, b) => (a[1].date || '').localeCompare(b[1].date || '')), u = used.reduce((s, [, x]) => s + (+x.amount || 0), 0);
    return `<div class="f" style="margin-top:14px"><span>اتصرف منه ${fm(u)} · فاضل ${fm(t.amount - u)}</span>${used.length ? `<ul class="tx">${used.map(([, x]) => `<li><div class="m"><b>${esc(txTitle(x))}</b><small>${esc(dlabel(x.date))}</small></div><span class="a out">−${esc(fm(x.amount))}</span></li>`).join('')}</ul>` : '<small style="color:var(--mut)">لسه مفيش مصروفات متربطة بالدخل ده</small>'}</div>`; })()
  : OUTS.includes(t.type) ? `<div class="f" style="margin-top:14px"><span>خارج من أنهي دخل؟</span>${canEdit ? `<div id="dfund">${fundRadios(acc, t.fund || '')}</div>` : `<b>${esc(fundOf(acc, t) || 'مش محدد')}</b>`}</div>` : ''}
  <div class="f" style="margin-top:14px"><span>الإيصالات</span><div class="thumbs" id="fv">${fids.length ? fids.map(() => thumb({}, 0)).join('') : '<small style="color:var(--mut)">مفيش إيصالات لسه</small>'}</div>
  ${canEdit ? `<div style="margin-top:10px">${ATT}</div>` : ''}</div>`);
  const df = $('#dfund');
  if (df) df.addEventListener('change', e => {
    const v = e.target.value, x = { ...S.tx[acc][id] }; if (v) x.fund = v; else delete x.fund;
    save(() => B.set(P(acc, 'tx', id), x), v ? 'اتربط بـ' + fundOf(acc, x) : 'اتشال الربط');
  });
  const files = await Promise.all(fids.map(f => B.get(P(acc, 'files', f)).catch(() => null)));
  const fv = $('#fv'); if (!fv) return;
  const shown = files.map((f, i) => f && { ...f, id: fids[i], url: blobURL(f.data) });
  if (fids.length) fv.innerHTML = shown.map((f, i) => f ? thumb(f, i, canEdit) : '<span class="th"><i>⚠️</i></span>').join('');
  fv.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'متأكد؟'; b.classList.add('sure'); return; }
    const fid = shown[+b.dataset.rm].id, ops = [];
    for (const a of sides(acc, id)) { const x = S.tx[a][id]; ops.push({ op: 'set', path: P(a, 'tx', id), data: { ...x, files: (x.files || []).filter(f => f !== fid) } }, { op: 'del', path: P(a, 'files', fid) }); }
    save(() => B.batch(ops), 'اتشال الإيصال').then(() => setTimeout(() => openDetail(acc, id), 60));
  });
  const inp = sh.querySelector('.att input');
  if (inp) attacher(inp, f => {
    const fid = B.newId(), sd = sides(acc, id);
    save(async () => {
      for (const a of sd) await B.set(P(a, 'files', fid), { ...f, tx: id, ts: Date.now() });
      await B.batch(sd.map(a => { const x = S.tx[a][id]; return { op: 'set', path: P(a, 'tx', id), data: { ...x, files: [...(x.files || []), fid] } }; }));
    }, 'اتحفظ الإيصال').then(() => setTimeout(() => openDetail(acc, id), 60));
  });
}

function editTx(acc, id) {
  const t = S.tx[acc] && S.tx[acc][id]; if (!t) return;
  if (!S.admin && t.type === 'tin') return openDetail(acc, id);
  const tr = t.type === 'tout' || t.type === 'tin', out = t.type === 'tout' ? t : tr && S.tx[t.from] ? S.tx[t.from][id] || {} : t;
  openTx({ edit: { acc, id }, type: tr ? 'transfer' : t.type, amount: String(t.amount), acc: t.type === 'tout' ? t.to : acc, from: t.type === 'tout' ? acc : t.type === 'tin' ? t.from : '', cat: t.cat || '', src: t.src || '', note: t.note || '', date: t.date, fund: out.fund || '' });
}

function openTx(p = {}) {
  const E = p.edit && S.tx[p.edit.acc] && S.tx[p.edit.acc][p.edit.id] ? p.edit : null;
  const ot = E ? S.tx[E.acc][E.id] : null, oldAccs = E ? sides(E.acc, E.id) : [];
  let t = p.type || 'expense';
  if (t === 'transfer' && !S.admin) t = 'expense';
  const to = S.accounts[p.acc] ? p.acc : S.sel;
  const from = p.from || (S.accounts[to] && S.accounts[to].parent) || '';
  const types = Object.entries(TL).filter(([k]) => k !== 'transfer' || (S.admin && accList().length > 1));
  const many = accList().length > 1 && !(ot && ot.auto);
  const withCur = (l, c) => (c && !l.includes(c) ? [c, ...l] : l).map(x => [x, x]);
  let spent = '';
  if (ot && isIn(ot)) {
    const used = Object.entries(S.tx[E.acc] || {}).filter(([, x]) => x.fund === E.id && OUTS.includes(x.type)).sort((a, b) => (a[1].date || '').localeCompare(b[1].date || '')), u = used.reduce((s, [, x]) => s + (+x.amount || 0), 0);
    spent = `<details class="spent"><summary>اتصرف منه ${fm(u)} · فاضل ${fm(ot.amount - u)}</summary>${used.length ? `<ul class="tx">${used.map(([, x]) => `<li><div class="m"><b>${esc(txTitle(x))}</b><small>${esc(dlabel(x.date))}</small></div><span class="a out">−${esc(fm(x.amount))}</span></li>`).join('')}</ul>` : '<small style="color:var(--mut)">لسه مفيش مصروفات متربطة بالدخل ده</small>'}</details>`;
  }
  open(`<form id="txf" data-t="${t}"><h3>${E ? 'تعديل حركة' : 'تسجيل حركة'}<button type="button" data-close aria-label="قفل">×</button></h3>
  ${spent}
  <div class="f">${radios('type', types, t)}</div>
  <div class="f"><input class="amt" name="amount" inputmode="decimal" placeholder="المبلغ" value="${p.amount ? esc(p.amount) : ''}" aria-label="المبلغ"></div>
  <div class="f g-from"><span>من حساب</span>${radios('from', accItems(), from)}</div>
  <div class="f" ${many ? '' : 'hidden'}><span id="accl">${t === 'transfer' ? 'إلى حساب' : 'الحساب'}</span>${radios('acc', accItems(), to)}</div>
  <div class="f g-fund"><span>خارج من أنهي دخل؟</span><div id="fl"></div></div>
  <div class="f g-cat"><span>البند</span><div id="cl">${radios('cat', withCur(cats(to), p.cat), p.cat || '')}</div><input name="newcat" placeholder="أو اكتب بند جديد يتحفظ للحساب ده" style="margin-top:8px"></div>
  <div class="f g-src"><span>جاي منين</span><div id="srl">${radios('src', withCur(srcs(to), p.src), p.src || '')}</div><input name="newsrc" placeholder="أو اكتب مصدر جديد يتحفظ للحساب ده" style="margin-top:8px"></div>
  <div class="f"><label for="nn">ملاحظات (كل سطر نقطة)</label><textarea id="nn" name="note" rows="3" placeholder="اكتب ملاحظة، وEnter لسطر جديد">${esc(p.note || '')}</textarea></div>
  <div class="f"><label for="dd">التاريخ</label><input id="dd" type="date" name="date" value="${esc(p.date || today())}"></div>
  <div class="f"><span>إيصالات أو صور</span><div class="thumbs" id="atl"></div>${ATT}</div>
  <div class="sv"><button class="btn">${E ? 'حفظ التعديل' : 'حفظ'}</button></div>
  ${E ? `<button type="button" class="btn red" style="width:100%;margin-top:14px;height:44px" id="deltx">مسح الحركة</button>` : ''}</form>`);
  const f = $('#txf'), pend = [];
  const drawFund = () => {
    const fd = new FormData(f), ty = fd.get('type'), a = ty === 'transfer' ? fd.get('from') : fd.get('acc');
    const keep = fd.get('fund'), items = a ? fundItems(a) : [];
    $('#fl').innerHTML = fundRadios(a, items.some(([x]) => x === keep) ? keep : (p.fund !== undefined ? p.fund : (items[0] || [''])[0]));
  };
  drawFund();
  let busy = 0;
  const kept = ot ? (ot.files || []).map(id => ({ id })) : [];
  const drawAtt = () => {
    $('#atl').innerHTML = kept.map((x, i) => thumb(x, 'k' + i, true)).join('') + pend.map((x, i) => thumb(x, 'p' + i, true)).join('') + (busy ? '<span class="th"><i>…</i></span>' : '');
    $('#atl').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const k = b.dataset.rm; (k[0] === 'k' ? kept : pend).splice(+k.slice(1), 1); drawAtt(); });
  };
  if (kept.length) {
    busy += kept.length; drawAtt();
    for (const k of kept) B.get(P(E.acc, 'files', k.id)).then(d => { if (d) Object.assign(k, d, { url: blobURL(d.data) }); }).catch(() => {}).finally(() => { busy--; if ($('#txf') === f) drawAtt(); });
  }
  const ain = f.querySelector('.att input');
  ain.addEventListener('change', () => { busy += ain.files.length; drawAtt(); }, true);
  attacher(ain, x => { busy = Math.max(0, busy - 1); pend.push(x); drawAtt(); });
  f.addEventListener('change', e => {
    if (e.target.name === 'type') { f.dataset.t = e.target.value; $('#accl').textContent = e.target.value === 'transfer' ? 'إلى حساب' : 'الحساب'; }
    if (e.target.name === 'acc') { const a = e.target.value; $('#cl').innerHTML = radios('cat', cats(a).map(c => [c, c]), ''); $('#srl').innerHTML = radios('src', srcs(a).map(s => [s, s]), ''); }
    if (['type', 'acc', 'from'].includes(e.target.name)) drawFund();
  });
  const dx = $('#deltx');
  if (dx) {
    if (!S.admin && ot.type === 'tin') dx.remove();
    else dx.onclick = () => { if (dx.dataset.sure !== '1') { dx.dataset.sure = '1'; dx.textContent = 'متأكد؟ دوس تاني للمسح'; return; } close(); delTx(E.acc, E.id); };
  }
  if (!p.amount) setTimeout(() => f.amount.focus(), 60);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(f), type = fd.get('type'), amount = num(fd.get('amount')), acc = fd.get('acc');
    if (!(amount > 0)) return toast('اكتب مبلغ صحيح');
    if (!acc) return toast('اختار الحساب');
    if (busy) return toast('استنى الصور تجهز');
    const id = E ? E.id : B.newId();
    const fids = pend.map(() => B.newId()), keptIds = kept.map(k => k.id), allF = [...keptIds, ...fids];
    const base = { amount, note: fd.get('note') || '', date: fd.get('date') || today(), ts: ot ? ot.ts || Date.now() : Date.now() };
    if (allF.length) base.files = allF;
    if (ot && ot.auto) base.auto = ot.auto;
    const fund = fd.get('fund') || '';
    const nc = String(fd.get('newcat') || '').trim(), ns = String(fd.get('newsrc') || '').trim();
    let docs, msg;
    if (type === 'transfer') {
      const fr = fd.get('from');
      if (!fr || fr === acc) return toast('اختار حسابين مختلفين للتحويل');
      docs = [[fr, { ...base, type: 'tout', to: acc, toName: aname(acc), ...(fund ? { fund } : {}) }], [acc, { ...base, type: 'tin', from: fr, fromName: aname(fr) }]];
      msg = 'اتحوّل ' + fm(amount) + ' ج من ' + aname(fr) + ' لـ' + aname(acc);
    } else {
      const t = { ...base, type };
      if (type === 'expense') t.cat = nc || fd.get('cat') || '';
      if ((type === 'expense' || type === 'saving') && fund) t.fund = fund;
      if (type === 'income') { const s = ns || fd.get('src'); if (s) t.src = s; }
      docs = [[acc, t]];
      msg = TL[type] + ' ' + fm(amount) + ' ج · ' + aname(acc);
    }
    const targets = docs.map(d => d[0]);
    const ops = docs.map(([a, d]) => ({ op: 'set', path: P(a, 'tx', id), data: d }));
    for (const oa of oldAccs) if (!targets.includes(oa)) ops.push({ op: 'del', path: P(oa, 'tx', id) });
    if (type !== 'transfer') {
      const a = S.accounts[acc], upd = { ...a };
      if (type === 'expense' && nc && !cats(acc).includes(nc)) upd.cats = [...cats(acc), nc];
      if (type === 'income' && ns && !srcs(acc).includes(ns)) upd.srcs = [...srcs(acc), ns];
      if (upd.cats !== a.cats || upd.srcs !== a.srcs) ops.push({ op: 'set', path: 'accounts/' + acc, data: upd });
    }
    const fileDels = [];
    for (const oa of oldAccs) for (const fid of ot.files || []) if (!targets.includes(oa) || !keptIds.includes(fid)) fileDels.push({ op: 'del', path: P(oa, 'files', fid) });
    save(async () => {
      for (const a of targets) {
        for (let i = 0; i < pend.length; i++) await B.set(P(a, 'files', fids[i]), { ...pend[i], tx: id, ts: Date.now() });
        if (!oldAccs.includes(a)) for (const k of kept) if (k.data) await B.set(P(a, 'files', k.id), { name: k.name, mime: k.mime, data: k.data, tx: id, ts: k.ts || Date.now() });
      }
      await B.batch(ops);
      if (fileDels.length) await B.batch(fileDels);
    }, E ? 'اتعدلت الحركة' : msg);
    close();
  });
}

function openRule(id) {
  const acc = S.sel;
  const r = id ? S.rules[acc][id] : { kind: 'expense', every: 'monthly', day: 1, active: true, amount: '' };
  open(`<form id="rf"><h3>${id ? 'تعديل بند ثابت' : 'بند ثابت جديد'} · ${esc(aname(acc))}<button type="button" data-close aria-label="قفل">×</button></h3>
  <div class="f">${radios('kind', [['expense', 'مصروف ثابت'], ['saving', 'تحويش']], r.kind)}</div>
  <div class="f"><label for="rn">الاسم</label><input id="rn" name="name" value="${esc(r.name || '')}"></div>
  <div class="row2"><div class="f"><label for="ra">المبلغ أو النسبة</label><input id="ra" name="amount" inputmode="decimal" value="${esc(r.amount)}"></div>
  <div class="f"><span>نوعه</span>${radios('pct', [['0', 'جنيه'], ['1', '% من الدخل']], r.pct ? '1' : '0')}</div></div>
  <div class="f"><span>البند (للمصروف)</span>${radios('cat', cats(acc).map(c => [c, c]), r.cat || '')}</div>
  <div class="f"><span>بيتخصم إمتى</span>${radios('every', [['monthly', 'كل شهر'], ['weekly', 'كل أسبوع'], ['manual', 'يدوي بس']], r.every)}</div>
  <div class="f"><label for="rd">اليوم (رقم اليوم في الشهر، أو للأسبوعي: 0=السبت … 6=الجمعة)</label><input id="rd" name="day" type="number" min="0" max="28" value="${esc(r.day ?? 1)}"></div>
  <div class="f"><span>الحالة</span>${radios('active', [['1', 'شغال'], ['0', 'متوقف']], r.active ? '1' : '0')}</div>
  <div class="sv"><button class="btn">حفظ</button>${id ? '<button type="button" class="btn red" id="rdel">مسح</button>' : ''}</div></form>`);
  const f = $('#rf');
  f.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(f), amount = num(fd.get('amount'));
    if (!(amount > 0)) return toast('اكتب مبلغ أو نسبة');
    const n = { ...r, name: fd.get('name') || 'بند ثابت', kind: fd.get('kind'), amount, pct: fd.get('pct') === '1', cat: fd.get('cat') || '', every: fd.get('every'), day: +fd.get('day') || 0, active: fd.get('active') === '1' };
    if (n.every === 'monthly' && !n.day) n.day = 1;
    save(() => B.set(P(acc, 'rules', id || B.newId()), n), 'اتحفظ البند');
    close();
  });
  const d = $('#rdel');
  if (d) d.onclick = () => { const old = S.rules[acc][id]; save(() => B.del(P(acc, 'rules', id))); close(); toast('اتمسح البند', () => save(() => B.set(P(acc, 'rules', id), old))); };
}

function openSettings() {
  if (!S.admin) return openAccount(S.sel, true);
  const rows = accList().map(([id, a]) => {
    const mem = members(a), who = mem.length ? 'بيدخله: ' + mem.map(uname).join('، ') : 'إنت بس اللي بتسجل فيه';
    const par = a.parent ? 'فلوسه من: ' + aname(a.parent) : 'حساب مستقل';
    return `<button type="button" class="arow" data-open="${esc(id)}"><span class="an">${a.parent ? '↳ ' : ''}${esc(a.name)}</span><small>${esc(who)} · ${esc(par)}</small><i>تعديل ‹</i></button>`;
  }).join('');
  open(`<h3>الإعدادات<button type="button" data-close aria-label="قفل">×</button></h3>
  <div class="alist">${rows || '<div class="empty">مفيش حسابات لسه</div>'}</div>
  <form id="af" class="sec"><b>إضافة حساب جديد</b><div class="smart" style="margin-top:8px"><input name="n" placeholder="اكتب اسم الحساب" aria-label="اسم الحساب الجديد"><button class="btn ghost">إضافة</button></div></form>
  <details class="danger"><summary>الحسابات متلخبطة؟ ابدأ من الأول</summary>
    <p class="hint">الزرار ده بيمسح كل الحسابات وكل الحركات، ويعمل الخمسة من جديد مظبوطين: عبدالرحمن، والدتي، والدي، وتحت والدي جمانة (jumana) وسمية (sumaya).</p>
    <button type="button" class="btn red" style="width:100%" id="rst">ابدأ من الأول بالخمس حسابات</button></details>`);
  sh.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openAccount(b.dataset.open));
  const rst = $('#rst');
  rst.onclick = () => { if (rst.dataset.sure !== '1') { rst.dataset.sure = '1'; rst.textContent = 'متأكد؟ كل الحركات هتتمسح. دوس تاني'; return; } resetAll(); };
  const af = $('#af');
  af.onsubmit = e => {
    e.preventDefault(); const n = af.n.value.trim(); if (!n) return;
    const id = B.newId();
    save(() => B.set('accounts/' + id, { name: n, order: accList().length }), 'اتعمل حساب ' + n).then(() => openAccount(id));
  };
}

function openAccount(id, solo) {
  const a = S.accounts[id];
  if (!a) return solo ? close() : openSettings();
  const draft = { cats: [...cats(id)], srcs: [...srcs(id)], mem: members(a).map(uname) };
  const others = accList().filter(([x, b]) => x !== id && b.parent !== id);
  const n = k => S.admin ? k + '. ' : '';
  const head = solo
    ? `<h3>إعدادات حسابي<button type="button" data-close aria-label="قفل">×</button></h3>`
    : `<h3><button type="button" class="back" id="back">› رجوع</button><span>${esc(a.name)}</span><button type="button" data-close aria-label="قفل">×</button></h3>`;
  open(`${head}<form id="accf">
  ${S.admin ? `
  <div class="sec"><b>١. اسم الحساب</b><input name="accname" value="${esc(a.name)}" aria-label="اسم الحساب"></div>
  <div class="sec"><b>٢. مين غيرك هيسجل في الحساب ده من موبايله؟</b><div class="chips" id="em"></div>
    <div class="smart" style="margin-top:8px"><input id="nu" dir="ltr" autocapitalize="none" spellcheck="false" placeholder="اسم المستخدم" aria-label="اسم المستخدم"><button type="button" class="btn ghost" id="nub">إضافة</button></div></div>
  <div class="sec"><b>٣. فلوس الحساب ده بتيجي من حساب تاني؟</b>${radios('parent', [['', 'لأ، حساب مستقل'], ...others.map(([x, b]) => [x, 'أيوه، من ' + b.name])], a.parent || '')}</div>` : `<p class="hint" style="margin-top:-6px">${esc(a.name)}</p>`}
  <div class="sec"><b>${n('٤')}بنود الصرف</b><div class="chips" id="ec"></div>
    <div class="smart" style="margin-top:8px"><input id="nc" placeholder="بند جديد، مثلاً: أكل" aria-label="بند جديد"><button type="button" class="btn ghost" id="ncb">إضافة</button></div></div>
  <div class="sec"><b>${n('٥')}مصادر الدخل</b><div class="chips" id="es"></div>
    <div class="smart" style="margin-top:8px"><input id="ns" placeholder="مصدر جديد" aria-label="مصدر دخل جديد"><button type="button" class="btn ghost" id="nsb">إضافة</button></div></div>
  <div class="sv"><button class="btn">حفظ</button></div>
  ${S.admin ? `<button type="button" class="btn red" style="width:100%;margin-top:18px;height:44px" id="delacc">مسح الحساب ده</button>` : ''}
  </form>`);
  const draw = () => {
    for (const [key, el] of [['cats', '#ec'], ['srcs', '#es'], ['mem', '#em']])
      if ($(el)) $(el).innerHTML = draft[key].map((c, i) => `<span class="chip"><span>${esc(c)}<button type="button" data-x="${key}|${i}" aria-label="مسح ${esc(c)}">×</button></span></span>`).join('') || '<small style="color:var(--mut)">لسه مفيش</small>';
    sh.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.x.split('|'); draft[k].splice(+i, 1); draw(); });
  };
  const adder = (inp, btn, key) => {
    const go = () => { const v = $(inp).value.trim(); if (v && !draft[key].includes(v)) draft[key].push(v); $(inp).value = ''; draw(); $(inp).focus(); };
    $(btn).onclick = go;
    $(inp).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  };
  adder('#nc', '#ncb', 'cats'); adder('#ns', '#nsb', 'srcs'); if ($('#nu')) adder('#nu', '#nub', 'mem'); draw();
  const back = $('#back'); if (back) back.onclick = openSettings;
  const f = $('#accf');
  f.onsubmit = e => {
    e.preventDefault();
    for (const [inp, key] of [['#nc', 'cats'], ['#ns', 'srcs'], ['#nu', 'mem']]) { if (!$(inp)) continue; const v = $(inp).value.trim(); if (v && !draft[key].includes(v)) draft[key].push(v); }
    const d = { ...a, cats: draft.cats, srcs: draft.srcs };
    if (S.admin) {
      const nm = f.accname.value.trim(); if (!nm) return toast('اكتب اسم الحساب');
      d.name = nm;
      const m = new Set(draft.mem.map(toEmail)); delete d.email;
      const pr = new FormData(f).get('parent');
      if (pr) { if (pr !== a.parent && S.accounts[pr]) members(S.accounts[pr]).forEach(x => m.add(x)); d.parent = pr; } else delete d.parent;
      d.members = [...m];
    }
    S.accounts[id] = d; render();
    save(() => B.set('accounts/' + id, d), 'اتحفظ');
    if (solo) close(); else openSettings();
  };
  const del = $('#delacc');
  if (del) del.onclick = () => {
    const nTx = Object.keys(S.tx[id] || {}).length, kids = accList().filter(([, x]) => x.parent === id);
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'متأكد؟ دوس تاني للمسح' + (nTx ? ` (هيتمسح معاه ${nTx} حركة)` : ''); return; }
    const ops = [{ op: 'del', path: 'accounts/' + id }];
    for (const [t, x] of Object.entries(S.tx[id] || {})) { ops.push({ op: 'del', path: P(id, 'tx', t) }); for (const f of x.files || []) ops.push({ op: 'del', path: P(id, 'files', f) }); }
    for (const r of Object.keys(S.rules[id] || {})) ops.push({ op: 'del', path: P(id, 'rules', r) });
    for (const [k, x] of kids) { const c = { ...x }; delete c.parent; ops.push({ op: 'set', path: 'accounts/' + k, data: c }); }
    save(() => B.batch(ops.slice(0, 450)), 'اتمسح حساب ' + a.name).then(openSettings);
  };
}

/* ================= text / voice parsing ================= */
const norm = s => String(s).replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').toLowerCase();
const NW = { 'واحد': 1, 'اتنين': 2, 'تلاته': 3, 'ثلاثه': 3, 'اربعه': 4, 'خمسه': 5, 'سته': 6, 'سبعه': 7, 'تمانيه': 8, 'ثمانيه': 8, 'تسعه': 9, 'عشره': 10, 'عشرين': 20, 'تلاتين': 30, 'ثلاثين': 30, 'اربعين': 40, 'خمسين': 50, 'ستين': 60, 'سبعين': 70, 'تمانين': 80, 'ثمانين': 80, 'تسعين': 90, 'ميه': 100, 'مايه': 100, 'ميتين': 200, 'تلتميه': 300, 'تلاتميه': 300, 'ربعميه': 400, 'خمسميه': 500, 'ستميه': 600, 'سبعميه': 700, 'تمنميه': 800, 'تسعميه': 900, 'الف': 1000, 'الفين': 2000 };
function amountOf(t) {
  const m = t.replace(/,/g, '').match(/\d+(\.\d+)?/);
  if (m) { let v = parseFloat(m[0]); if (v < 1000 && /^\s*(الاف|الف|ك)/.test(t.slice(m.index + m[0].length))) v *= 1000; return v; }
  let tot = 0, cur = 0;
  for (const w of t.split(/\s+/)) { const n = NW[w] ?? NW[w.replace(/^و/, '')]; if (n == null) continue; if (n === 1000 && cur) { tot += cur * 1000; cur = 0; } else if (n >= 1000) tot += n; else cur += n; }
  return tot + cur;
}
function parse(raw) {
  const t = norm(raw), p = { note: raw.trim() };
  p.amount = amountOf(t) || '';
  const hits = accList().filter(([, a]) => t.includes(norm(a.name)));
  if (/(قبضت|مرتب|ايداع|استلمت|جالي|جاتلي|دخل)/.test(t)) p.type = 'income';
  else if (/من التحويش/.test(t)) p.type = 'withdraw';
  else if (/(حوش|تحويش|ادخار)/.test(t)) p.type = 'saving';
  else if (S.admin && /(حولت|حول|اديت|ادي|بعت)/.test(t) && hits.some(([, a]) => a.parent)) p.type = 'transfer';
  else p.type = 'expense';
  if (p.type === 'transfer') { const ch = hits.find(([, a]) => a.parent); p.acc = ch[0]; p.from = ch[1].parent; }
  else if (hits.length) p.acc = hits[0][0];
  const ac = p.acc || S.sel;
  if (p.type === 'expense') for (const c of cats(ac)) { if (norm(c).split(/\s+/).some(w => w.length > 1 && t.includes(w))) { p.cat = c; break; } }
  if (p.type === 'income') for (const s of srcs(ac)) { if (norm(s).split(/\s+/).some(w => w.length > 1 && t.includes(w))) { p.src = s; break; } }
  return p;
}
$('#sf').addEventListener('submit', e => { e.preventDefault(); const v = $('#si').value.trim(); if (!v) return openTx({ acc: S.sel }); openTx(parse(v)); $('#si').value = ''; });

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
const mic = $('#mic');
mic.addEventListener('click', () => {
  if (!SR) { $('#si').focus(); toast('المتصفح ده مش بيدعم الصوت. دوس على مايك الكيبورد واتكلم، وبعدين "سجّل"'); return; }
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = 'ar-EG'; rec.interimResults = true; rec.continuous = false;
  let fin = '';
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) fin += r[0].transcript + ' '; else interim += r[0].transcript; }
    $('#si').value = (fin + interim).trim();
  };
  rec.onerror = e => toast(e.error === 'not-allowed' ? 'اسمح للمتصفح يستخدم الميكروفون' : 'ما سمعتش كويس، جرب تاني');
  rec.onend = () => { mic.classList.remove('on'); rec = null; const v = $('#si').value.trim(); if (fin.trim() && v) { $('#si').value = ''; openTx(parse(v)); } };
  try { rec.start(); mic.classList.add('on'); toast('اتكلم… ودوس تاني لما تخلص'); } catch (e) { rec = null; }
});

/* ================= events ================= */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || sh.contains(b)) return;
  if (b.dataset.acc) { S.sel = b.dataset.acc; render(); }
  else if (b.dataset.t) openTx({ type: b.dataset.t, acc: S.sel });
  else if (b.dataset.cat) openTx({ type: 'expense', acc: S.sel, cat: b.dataset.cat });
  else if (b.dataset.del) delTx(S.sel, b.dataset.del);
  else if (b.dataset.tx) editTx(S.sel, b.dataset.tx);
  else if (b.dataset.edit) openRule(b.dataset.edit);
  else if (b.dataset.run) {
    const r = S.rules[S.sel][b.dataset.run], a = ruleAmt(S.sel, r, today().slice(0, 7));
    if (!(a > 0)) return toast('المبلغ صفر (مفيش دخل الشهر ده للنسبة)');
    save(() => B.set(P(S.sel, 'tx', B.newId()), { type: r.kind === 'saving' ? 'saving' : 'expense', amount: a, cat: r.cat || '', note: (r.name || '') + ' · يدوي', date: today(), ts: Date.now() }), 'اتخصم ' + fm(a) + ' ج');
  }
});
document.addEventListener('submit', e => { if (e.target.id === 'acf') { e.preventDefault(); const v = e.target.c.value.trim(), a = S.accounts[S.sel]; if (!v || !a || cats(S.sel).includes(v)) return; e.target.c.value = ''; save(() => B.set('accounts/' + S.sel, { ...a, cats: [...cats(S.sel), v] })); } });

function delTx(acc, id) {
  const t = S.tx[acc][id]; if (!t) return;
  const ops = [{ op: 'del', path: P(acc, 'tx', id) }], undo = [{ op: 'set', path: P(acc, 'tx', id), data: t }];
  const other = t.type === 'tout' ? t.to : t.type === 'tin' ? t.from : null;
  if (other && S.tx[other] && S.tx[other][id]) { ops.push({ op: 'del', path: P(other, 'tx', id) }); undo.push({ op: 'set', path: P(other, 'tx', id), data: S.tx[other][id] }); }
  const fdel = [];
  for (const o of undo) { const [, a] = o.path.split('/'); for (const f of o.data.files || []) fdel.push({ op: 'del', path: P(a, 'files', f) }); }
  save(() => B.batch(ops));
  const ft = fdel.length ? setTimeout(() => B.batch(fdel).catch(() => {}), 6000) : 0;
  toast('اتمسحت الحركة', () => { clearTimeout(ft); save(() => B.batch(undo)); });
}

$('#ar').onclick = () => openRule();
$('#op').onclick = openSettings;
$('#lf').onsubmit = e => { e.preventDefault(); const f = e.target; $('#lerr').textContent = ''; if (!f.u.value.trim() || !f.p.value) return; B.signIn(f.u.value, f.p.value).catch(showLoginError); };
$('#so').onclick = $('#so2').onclick = () => B.signOut();
const FIVE = () => [
  { op: 'set', path: 'accounts/me', data: { name: 'عبدالرحمن', order: 0 } },
  { op: 'set', path: 'accounts/mom', data: { name: 'والدتي', order: 1 } },
  { op: 'set', path: 'accounts/dad', data: { name: 'والدي', order: 2 } },
  { op: 'set', path: 'accounts/jumana', data: { name: 'جمانة', order: 3, parent: 'dad', members: [DEMO ? 'jumana@demo' : toEmail('jumana')] } },
  { op: 'set', path: 'accounts/sumaya', data: { name: 'سمية', order: 4, parent: 'dad', members: [DEMO ? 'sumaya@demo' : toEmail('sumaya')] } }
];
$('#mk5').onclick = () => save(() => B.batch(FIVE()), 'اتعملت الحسابات');
function resetAll() {
  const ops = [];
  for (const id in S.accounts) {
    ops.push({ op: 'del', path: 'accounts/' + id });
    for (const [t, x] of Object.entries(S.tx[id] || {})) { ops.push({ op: 'del', path: P(id, 'tx', t) }); for (const f of x.files || []) ops.push({ op: 'del', path: P(id, 'files', f) }); }
    for (const r of Object.keys(S.rules[id] || {})) ops.push({ op: 'del', path: P(id, 'rules', r) });
  }
  const chunks = [];
  for (let i = 0; i < ops.length; i += 400) chunks.push(ops.slice(i, i + 400));
  close();
  save(async () => { for (const c of chunks) await B.batch(c); await B.batch(FIVE()); }, 'اتظبطت الحسابات الخمسة');
}
const shift = k => { let [y, m] = S.month.split('-').map(Number); m += k; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } S.month = y + '-' + pad(m); render(); };
$('#pm').onclick = () => shift(-1); $('#nm').onclick = () => shift(1);
$('#ex').onclick = async () => {
  const rows = Object.values(S.tx[S.sel] || {}).filter(t => (t.date || '').slice(0, 7) === S.month).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const txt = ['كشف ' + aname(S.sel) + ' — ' + $('#ml').textContent, ...rows.map(t => [t.date, TL[t.type] || (t.type === 'tin' ? 'تحويل وارد' : 'تحويل صادر'), t.cat || t.src || '', (plus(t) ? '' : '-') + t.amount, noteLines(t.note).join(' • ')].join('\t'))].join('\n');
  try { await navigator.clipboard.writeText(txt); toast('اتنسخ الكشف'); } catch (e) { toast('ما قدرتش أنسخ'); }
};
let tmr;
function toast(msg, undo) {
  const t = $('#toast'), u = $('#tu');
  $('#tt').textContent = msg; u.hidden = !undo;
  u.onclick = () => { undo(); t.classList.remove('show'); };
  t.classList.add('show'); clearTimeout(tmr); tmr = setTimeout(() => t.classList.remove('show'), undo ? 5000 : 2600);
}

/* ================= start ================= */
try {
  B = DEMO ? demoBackend() : await firebaseBackend();
  B.onAuth(u => {
    stopAll(); S.user = u; S.admin = !!u && !!ADMIN && u.email === ADMIN;
    if (!u) return show('v-login');
    show('v-wait');
    let first = true;
    unsubAcc = B.watchAccounts(S.admin, u.email, acc => {
      S.accounts = acc; if (first) { first = false; S.ready = true; migrate(); }
      syncSubs(); render();
    }, e => { S.ready = true; if (!S.admin) { $('#nle').textContent = uname(u.email); show('v-nolink'); } else { show('v-app'); fail(e); } });
  });
} catch (e) {
  $('#waitmsg').textContent = 'ما قدرتش أشغّل التطبيق: ' + (e.message || e);
}
