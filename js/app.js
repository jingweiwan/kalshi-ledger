// 合买账本 · 页面
import { compute, stats, insights, BUCKETS, statement, estimateFee, needsConfirm, fillAmount, notional, avgFillPrice, toCSV, toUnits, SIDES, gameTitle, sideName, settlementLabel } from './ledger.js?v=mx2mh2q0';
import { createStore } from './store.js?v=mx2mh2q0';
import { PUBLIC_URL } from './config.js?v=mx2mh2q0';
import { esc, money, signed, price, pct, tone, dt, day, when, full, localInput, parseMoney, qty, parseQty } from './format.js?v=mx2mh2q0';
import { statementModel, statementText, drawStatement } from './statement-image.js?v=mx2mh2q0';

const $app = document.getElementById('app');
const $tabbar = document.getElementById('tabbar');
const $toast = document.getElementById('toast');
const $sheet = document.getElementById('sheet');
const $top = document.getElementById('totop');
const $loading = document.getElementById('load-status');
const $loadProgress = document.getElementById('load-progress');
const $loadRetry = document.getElementById('load-retry');
let loadingRun = 0;

function showLoading(label, completed = null, total = 1, { compact = false } = {}) {
  const wasModal = $app.inert;
  $loading.hidden = false;
  $loading.classList.toggle('compact', compact);
  $app.inert = $tabbar.inert = $sheet.inert = $top.inert = !compact;
  $loading.role = compact ? 'region' : 'dialog';
  $loading.ariaModal = compact ? null : 'true';
  document.getElementById('load-label').textContent = label;
  $loadRetry.hidden = true;
  $loadProgress.hidden = false;
  $loadProgress.max = total;
  if (completed == null) $loadProgress.removeAttribute('value'); else $loadProgress.value = completed;
  const detail = document.getElementById('load-detail');
  detail.hidden = completed == null;
  detail.textContent = completed == null ? '' : `已完成 ${completed} / ${total} 项`;
  if (!compact && !wasModal && document.activeElement) $loading.focus({ preventScroll: true });
}

function hideLoading() {
  $loading.hidden = true;
  $app.inert = $tabbar.inert = $sheet.inert = $top.inert = false;
}

// 写入成功后由后续读取接管进度；写入失败时立即把操作权交回原页面。
async function startWrite(label, write) {
  loadingRun++;
  showLoading(label);
  try { return await write(); }
  catch (err) { hideLoading(); throw err; }
}

const S = {
  store: null, user: null, ledger: null, role: null,
  data: { games: [], events: [], statements: [] }, r: null,
  gameById: new Map(), eventById: new Map(),
  params: { id: null, q: new URLSearchParams() },
  authMode: 'signin', authSubmitting: false, after: null, lastHash: null, savedWrite: null, kalshiWrite: null,
  cur: (() => { try { return localStorage.getItem('kl.cur') === 'CNY' ? 'CNY' : 'USD'; } catch { return 'USD'; } })(),
};

const REPO_URL = 'https://github.com/jingweiwan/kalshi-ledger';

const TEAMS = ['老鹰', '凯尔特人', '篮网', '黄蜂', '公牛', '骑士', '独行侠', '掘金', '活塞', '勇士', '火箭', '步行者', '快船', '湖人', '灰熊', '热火', '雄鹿', '森林狼', '鹈鹕', '尼克斯', '雷霆', '魔术', '76人', '太阳', '开拓者', '国王', '马刺', '猛龙', '爵士', '奇才'];

const ICON = {
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></svg>',
};

// ───────────── 小工具 ─────────────
const L = () => S.ledger;
const other = (h) => (h === 'owner' ? 'partner' : 'owner');
const fullName = (h) => (h === 'owner' ? L().owner_name : L().partner_name || '朋友');
const nameOf = (h) => (h === S.role ? '我' : fullName(h));
const initial = (h) => (h === S.role ? '我' : [...fullName(h)][0] || '?');
const av = (h, cls = '') => `<i class="av ${h === 'owner' ? 'me' : 'fr'} ${cls}">${esc(initial(h))}</i>`;
const isOwner = () => S.role === 'owner';

// ───────────── 汇率 ─────────────
// 约定汇率优先（两个人看到的一样），没有就用同步程序定时更新的自动汇率
function fxRate() {
  if (L()?.fx_rate != null) return { rate: Number(L().fx_rate), kind: 'agreed' };
  const fx = S.data.fx;
  return fx?.rate ? { rate: Number(fx.rate), kind: 'auto', at: fx.updated_at, source: fx.source } : null;
}
const showCny = () => S.cur === 'CNY' && Boolean(fxRate());
function yuan(cents) {
  const fen = Math.round(Math.abs(cents) * fxRate().rate);
  return (cents < 0 ? '−' : '') + '¥' + (fen / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const dMoney = (c) => (showCny() ? yuan(c) : money(c));
const dSigned = (c) => (showCny() ? (c > 0 ? '+' : c < 0 ? '−' : '') + yuan(Math.abs(c)) : signed(c));
function fxNote() {
  const fx = fxRate();
  if (!fx) return '';
  return `汇率 ${fx.rate.toFixed(4)}（${fx.kind === 'agreed' ? '约定' : `自动，${dt(fx.at)} 更新`}）`;
}

function balanceLabel(b) {
  if (b === 0) return '两清';
  const debtor = b > 0 ? 'owner' : 'partner';
  return `${nameOf(debtor)}欠${nameOf(other(debtor))}`;
}

function pendingEvents() {
  return S.data.events.filter((e) => needsConfirm(e) && !e.confirmed_at);
}

function toast(msg, bad = false) {
  $toast.textContent = msg;
  $toast.className = 'toast' + (bad ? ' bad' : '');
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.hidden = true; }, bad ? 4200 : 2200);
}

function ask({ title, body = '', ok = '确定', danger = false, input = null }) {
  return new Promise((resolve) => {
    $sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3>${body ? `<p class="sub">${body}</p>` : ''}
      ${input ? `<input class="in" id="sheet-input" placeholder="${esc(input)}" maxlength="200">` : ''}
      <div class="btns"><button class="cta ghost" data-r="0" type="button">取消</button><button class="cta ${danger ? 'danger' : ''}" data-r="1" type="button">${esc(ok)}</button></div>
    </div>`;
    $sheet.hidden = false;
    const done = (v) => { $sheet.hidden = true; $sheet.innerHTML = ''; $sheet.onclick = null; resolve(v); };
    $sheet.onclick = (e) => {
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1' ? (input ? $sheet.querySelector('#sheet-input').value.trim() : true) : null);
      else if (e.target === $sheet) done(null);
    };
    $sheet.querySelector(input ? '#sheet-input' : '[data-r="1"]')?.focus();
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('复制失败，请手动选择文字复制');
  }
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ───────────── 数据 ─────────────
async function reload({ requireKalshi = false, compact = false } = {}) {
  const run = ++loadingRun;
  const ledgerId = S.ledger.id, userId = S.user?.id;
  const isCurrent = () => run === loadingRun && S.ledger?.id === ledgerId && S.user?.id === userId;
  showLoading(S.r ? '正在更新账目' : '正在获取账目', 0, 6, { compact });
  try {
    const data = await S.store.load(ledgerId, ({ completed, total, pending }) => {
      if (isCurrent()) showLoading(pending.length ? `正在获取${pending[0]}` : '正在整理账目', completed, total, { compact });
    }, { requireKalshi });
    if (!isCurrent()) return false;
    S.data = data;
    S.r = compute(data.events, data.games);
    S.gameById = new Map(data.games.map((g) => [g.id, g]));
    S.eventById = new Map(data.events.map((e) => [e.id, e]));
    return true;
  } finally {
    if (run === loadingRun) {
      loadingRun++;
      hideLoading();
      if (S.kalshiWrite && !S.kalshiWrite.busy) showKalshiRetry(S.kalshiWrite);
    }
  }
}

async function enter() {
  S.savedWrite = null;
  S.kalshiWrite = null;
  S.ledger = null;
  if (!S.user) { hideLoading(); return render(); }
  showLoading('正在读取账本信息');
  try { S.ledger = await S.store.myLedger(); }
  catch (err) { hideLoading(); throw err; }
  if (S.ledger) {
    S.role = S.ledger.owner_id === S.user.id ? 'owner' : 'partner';
    await reload();
  }
  render();
  hideLoading();
}

// 写入一旦成功，后续失败只能重试读取，不能回到原表单重新写入。
async function finishWrite(message, { hash = null, ledger = false } = {}) {
  closeSheet();
  S.savedWrite = { message, hash, ledger, busy: false, error: null };
  return refreshSavedWrite();
}

async function refreshSavedWrite() {
  const saved = S.savedWrite;
  if (!saved || saved.busy) return false;
  saved.busy = true;
  try {
    if (saved.ledger) {
      showLoading('正在读取账本信息');
      const ledger = await S.store.myLedger();
      if (!ledger) throw new Error('未读取到账本，请重试');
      S.ledger = ledger;
      S.role = ledger.owner_id === S.user.id ? 'owner' : 'partner';
    }
    await reload();
    if (S.savedWrite !== saved) return false;
    S.savedWrite = null;
    if (saved.hash) location.hash = saved.hash;
    render();
    toast(saved.message);
    return true;
  } catch (err) {
    if (S.savedWrite === saved) {
      saved.busy = false;
      saved.error = err.message || String(err);
      hideLoading();
      render();
    }
    return false;
  }
}

function viewSavedWriteError() {
  const saved = S.savedWrite;
  return `<div class="load-status saved-write-error">
    <div class="load-card" role="dialog" aria-labelledby="saved-write-title">
      <h1 id="saved-write-title" class="h-t">${esc(saved.message)}</h1>
      <p class="sub">账目刷新未完成。操作已保存，无需再次提交。</p>
      <p class="err">${esc(saved.error)}</p>
      <button class="cta" type="button" data-act="refresh-saved">重新读取账目</button>
    </div>
  </div>`;
}

// ───────────── 路由 ─────────────
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, q] = h.split('?');
  const [name, id] = path.split('/');
  return { name: name || '', id: id ? decodeURIComponent(id) : null, q: new URLSearchParams(q || '') };
}

const ROUTES = {
  '': [viewHome, 'home'],
  games: [viewGames, 'games'],
  game: [viewGame, 'games'],
  stats: [viewStats, 'stats'],
  records: [viewRecords, 'records'],
  fill: [viewFill, null],
  transfer: [viewTransfer, null],
  statement: [viewStatement, null],
  settings: [viewSettings, null],
};

function render() {
  S.after = null;
  let html, tab = null;
  if (S.savedWrite?.error && S.user) html = viewSavedWriteError();
  else if (!S.user) html = viewLogin();
  else if (!S.ledger) html = viewSetup();
  else {
    const { name, id, q } = parseHash();
    const [view, t] = ROUTES[name] || ROUTES[''];
    if (name !== 'settings') S.kxToken = null;
    S.params = { id, q };
    html = view();
    tab = t;
  }
  $app.innerHTML = demoBanner() + html;
  $tabbar.hidden = !tab;
  for (const a of $tabbar.querySelectorAll('[data-tab]')) a.classList.toggle('on', a.dataset.tab === tab);
  if (location.hash !== S.lastHash) { window.scrollTo(0, 0); S.lastHash = location.hash; }
  S.after?.();
}

function demoBanner() {
  if (!S.store?.demo) return '';
  const text = S.store.notConfigured
    ? '还没连上数据库，现在看到的是示例数据。改动只在这个页面里，刷新就恢复。'
    : '示例账本 · 可自由试用，刷新后恢复';
  const exit = S.store.notConfigured ? '' : `<a class="pill small" href="${location.pathname}">‹ 返回登录</a>`;
  return `<div class="demo"><span>${text}</span>${exit}</div>`;
}

// ───────────── 登录 / 建账本 ─────────────
function viewLogin() {
  const signup = S.authMode === 'signup';
  return `<div class="auth">
    <div class="logo" aria-hidden="true"><i class="av me">合</i><i class="av fr">买</i></div>
    <h1 class="h-t">合买账本</h1>
    <p class="sub">Kalshi 合买记账与对账</p>
    <div class="tabs2" role="tablist">
      <button type="button" role="tab" class="${signup ? '' : 'on'}" data-act="auth-mode" data-mode="signin">登录</button>
      <button type="button" role="tab" class="${signup ? 'on' : ''}" data-act="auth-mode" data-mode="signup">注册</button>
    </div>
    <form data-form="auth" class="form" novalidate>
      <label class="field"><span>邮箱</span><input class="in" type="email" name="email" id="auth-email" autocomplete="email" inputmode="email" required></label>
      <label class="field"><span>密码${signup ? '（至少 6 位）' : ''}</span><input class="in" type="password" name="password" id="auth-password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="6" required></label>
      <p class="err" id="auth-err" hidden></p>
      <button class="cta" type="submit">${signup ? '注册' : '登录'}</button>
    </form>
    <a class="link" href="?demo">先看看示例</a>
  </div>`;
}

function viewSetup() {
  return `<div class="auth">
    <h1 class="h-t">你是哪一位？</h1>
    <p class="sub">${esc(S.user.email || '')}</p>
    <form data-form="create" class="card-form" novalidate>
      <b>我是 Kalshi 账户持有人</b>
      <span class="sub">创建账本后，邀请朋友加入</span>
      <input class="in" name="name" id="owner-name" placeholder="你的称呼，比如 小明" maxlength="20" required>
      <button class="cta" type="submit">创建账本</button>
    </form>
    <form data-form="join" class="card-form" novalidate>
      <b>我是跟单的朋友</b>
      <input class="in" name="code" id="invite-code" placeholder="邀请码" autocapitalize="characters" autocomplete="off" required>
      <input class="in" name="name" id="partner-name" placeholder="你的称呼" maxlength="20" required>
      <button class="cta ghost" type="submit">加入账本</button>
    </form>
    <p class="err" id="setup-err" hidden></p>
    <button class="link" type="button" data-act="signout">换个账号登录</button>
  </div>`;
}

// ───────────── 首页 ─────────────
function chartSVG() {
  const pts = [0];
  for (const t of S.r.timeline) if (t.realized !== pts[pts.length - 1]) pts.push(t.realized);
  if (pts.length < 2) return '';
  const W = 300, H = 100, pad = 12;
  let min = Math.min(0, ...pts), max = Math.max(0, ...pts);
  if (max === min) max = min + 1;
  const x = (i) => 4 + (i * (W - 64)) / (pts.length - 1);
  const y = (v) => pad + ((max - v) / (max - min)) * (H - pad * 2);
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const col = last >= 0 ? 'var(--up)' : 'var(--down)';
  const who = isOwner() ? fullName('partner') : '我';
  return `<div class="chart-meta"><span>累计已结算盈亏</span><span>按记录顺序</span></div>
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(who)}的已结算盈亏走势，现在 ${signed(last)}">
    ${[max, (min + max) / 2, min].map((v) => `<line x1="0" x2="${W - 52}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/><text x="${W}" y="${y(v) + 4}" text-anchor="end" class="chart-label">${esc(dMoney(v))}</text>`).join('')}
    <path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last).toFixed(1)}" r="3" fill="${col}"/>
  </svg>`;
}

function openGames() {
  return S.r.games
    .filter((g) => g.game && !g.settled)
    .sort((a, b) => (a.game.starts_at || a.game.created_at || '').localeCompare(b.game.starts_at || b.game.created_at || ''));
}
function settledGames() {
  return S.r.games.filter((g) => g.game && g.settled).sort((a, b) => b.settled.at.localeCompare(a.settled.at));
}

function holdingsText(g) {
  const parts = [];
  for (const side of SIDES) {
    const o = g.holders.owner.sides[side].contracts, p = g.holders.partner.sides[side].contracts;
    if (!o && !p) continue;
    const who = [o ? `${nameOf('owner')}${qty(o)}` : '', p ? `${nameOf('partner')}${qty(p)}` : ''].filter(Boolean).join(' ');
    parts.push(`${sideName(g.game, side)} ${who}`);
  }
  return parts.join('；');
}

function gameRow(g) {
  if (!g.settled) {
    const sub = [g.game.starts_at ? when(g.game.starts_at) : '进行中', holdingsText(g) || '还没有单'].join(' · ');
    return `<a class="li" href="#/game/${esc(g.id)}"><div class="li-main"><b>${esc(gameTitle(g.game))}</b><span class="sub">${esc(sub)}</span></div><span class="chev" aria-hidden="true">›</span></a>`;
  }
  const lines = ['owner', 'partner']
    .filter((h) => g.holders[h].bought)
    .map((h) => `<span class="${tone(g.holders[h].realized)}">${esc(nameOf(h))} ${signed(g.holders[h].realized)}</span>`)
    .join('');
  const won = g.holders.owner.realized > 0 || g.holders.partner.realized > 0;
  return `<a class="li" href="#/game/${esc(g.id)}"><span class="ic-c ${won ? 'ok' : 'no'}">${won ? '✓' : '✗'}</span><div class="li-main"><b>${esc(settlementLabel(g.game, g.settled))}</b><span class="sub">${esc(gameTitle(g.game))} · ${day(g.settled.at)}</span></div><span class="amt2 num">${lines}</span></a>`;
}

function describe(e) {
  const g = S.gameById.get(e.game_id);
  if (e.kind === 'transfer') {
    const from = e.direction === 'to_owner' ? 'partner' : 'owner';
    return { title: `转账 ${nameOf(from)} → ${nameOf(other(from))}`, sub: e.method || '' };
  }
  if (e.kind === 'fill') {
    return { title: `${nameOf(e.holder)}${e.action === 'buy' ? '买入' : '卖出'} ${sideName(g, e.side)} ${qty(e.contracts)}张`, sub: `@${price(avgFillPrice(e))} · ${gameTitle(g)}` };
  }
  if (e.kind === 'settle') return { title: `结算 ${settlementLabel(g, e)}`, sub: gameTitle(g) };
  const t = S.eventById.get(e.voids);
  return { title: `撤销 #${e.voids}`, sub: [t ? describe(t).title : '', e.note].filter(Boolean).join(' · ') };
}

function statusTag(e) {
  if (S.r.voidOf.has(e.id)) return '<span class="tag">已撤销</span>';
  if (!needsConfirm(e)) return '';
  if (!e.confirmed_at) return '<span class="tag wait">待确认</span>';
  return `<span class="tag ok">${e.confirmed_via === 'wechat' ? `微信确认${e.statement_no ? ' #' + e.statement_no : ''}` : '已确认'}</span>`;
}

function eventRow(e, { fx = false } = {}) {
  const fmt = fx ? dSigned : signed;
  const d = describe(e);
  const voided = S.r.voidOf.has(e.id);
  const eff = S.r.effects.get(e.id);
  let icon;
  if (e.kind === 'fill') icon = `<span class="ic-c ${e.holder === 'owner' ? 'me' : 'fr'}">${esc(initial(e.holder))}</span>`;
  else if (e.kind === 'transfer') icon = '<span class="ic-c">⇄</span>';
  else if (e.kind === 'settle') icon = '<span class="ic-c ok">✓</span>';
  else icon = '<span class="ic-c no">↺</span>';
  let amount = '';
  if (e.kind === 'fill' && e.holder === 'owner') {
    amount = `<span class="amt num muted">${fmt(e.action === 'buy' ? -fillAmount(e) : fillAmount(e))}</span>`;
  } else if (eff && eff.involvesPartner) {
    amount = `<span class="amt num ${tone(eff.partnerDelta)}">${fmt(eff.partnerDelta)}</span>`;
  }
  return `<button type="button" class="li" data-act="event" data-id="${e.id}">${icon}
    <div class="li-main"><b class="${voided ? 'strike' : ''}">${esc(d.title)}</b><span class="sub">#${e.id} · ${esc(dt(e.occurred_at))}${d.sub ? ' · ' + esc(d.sub) : ''}${e.kalshi_fill_id || (e.kind === 'settle' && e.note === 'Kalshi 自动结算') ? ' · Kalshi' : ''}</span></div>
    <div class="r">${amount}${statusTag(e)}</div></button>`;
}

// Kalshi 待分配：同一个订单、同一边、同一个方向的几笔成交合成一行
function kalshiGroups(status = 'pending') {
  const groups = new Map();
  for (const k of S.data.kalshi || []) {
    if (k.status !== status) continue;
    const key = `${k.event_ticker}|${k.order_id || k.id}|${k.side}|${k.action}`;
    if (!groups.has(key)) {
      groups.set(key, { key, ids: [], team_a: k.team_a, team_b: k.team_b, market_kind: k.market_kind, title: k.title, legs: k.legs, side: k.side, action: k.action, units: 0, notional: 0, fee: 0, at: k.occurred_at });
    }
    const g = groups.get(key);
    g.ids.push(k.id);
    g.units += toUnits(k.contracts);
    g.notional += k.notional_cents;
    g.fee += k.fee_cents;
    if (k.occurred_at < g.at) g.at = k.occurred_at;
  }
  return [...groups.values()].sort((a, b) => a.at.localeCompare(b.at));
}

function kalshiRow(g, { buttons = true, restore = false } = {}) {
  const c = g.units / 100;
  const amount = g.action === 'buy' ? -(g.notional + g.fee) : g.notional - g.fee;
  const ids = esc(g.ids.join(','));
  let btns = '';
  if (buttons && isOwner()) {
    const disabled = S.kalshiWrite ? ' disabled' : '';
    btns = restore
      ? `<div class="kx-btns"><button type="button" class="kx-b ghost" data-act="kx-ignore" data-ids="${ids}" data-ignore="0"${disabled}>恢复到待分配</button></div>`
      : `<div class="kx-btns">
          <button type="button" class="kx-b me" data-act="kx-assign" data-ids="${ids}" data-holder="owner"${disabled}>我的</button>
          <button type="button" class="kx-b fr" data-act="kx-assign" data-ids="${ids}" data-holder="partner"${disabled}>${esc(fullName('partner'))}的</button>
          <button type="button" class="kx-b ghost" data-act="kx-ignore" data-ids="${ids}" data-ignore="1"${disabled}>忽略</button></div>`;
  }
  return `<div class="kx">
    <div class="kx-h"><div class="li-main"><b>${g.action === 'buy' ? '买入' : '卖出'} ${esc(sideName(g, g.side))} ${qty(c)}张 @${price(g.notional / c)}</b>
      <span class="sub">${esc(gameTitle(g))} · ${dt(g.at)} · 手续费 ${money(g.fee)}${g.ids.length > 1 ? ` · ${g.ids.length} 笔成交` : ''}</span></div>
      <span class="amt num">${signed(amount)}</span></div>${btns}</div>`;
}

function kalshiSection() {
  const groups = kalshiGroups();
  if (!groups.length) return '';
  const ks = S.data.kalshiSync;
  return `<div class="sec-t row">待分配 <span class="more">来自 Kalshi${ks?.last_run_at ? ' · ' + dt(ks.last_run_at) + ' 同步' : ''}</span></div>
    <div class="kx-list">${groups.map((g) => kalshiRow(g)).join('')}</div>`;
}

function viewHome() {
  const r = S.r, b = r.balance, real = r.realized.partner;
  const pending = pendingEvents();
  const realLabel = isOwner() ? `${fullName('partner')}已结算盈亏` : '我的已结算盈亏';
  let banners = '';
  if (isOwner() && !L().partner_id) {
    banners += `<div class="banner"><div><b>邀请朋友加入账本</b></div>
      <button type="button" class="pill" data-act="copy" data-text="${esc(L().invite_code)}">${esc(L().invite_code)} · 复制</button></div>`;
  }
  if (!isOwner() && pending.length) {
    banners += `<div class="banner warn"><div><b>${pending.length} 条记录等你确认</b></div>
      <button type="button" class="pill" data-act="confirm-all">全部确认</button></div>`;
  }
  if (isOwner() && L().partner_id && pending.length) {
    banners += `<div class="banner"><div><b>${pending.length} 条等${esc(fullName('partner'))}确认</b></div>
      <a class="pill" href="#/statement">对账单</a></div>`;
  }
  if (r.problems.length) {
    banners += `<div class="banner bad"><div><b>有 ${r.problems.length} 条记录对不上</b><span class="sub">${r.problems.map((p) => `#${p.id} ${esc(p.message)}`).join('；')}。撤销它再重记。</span></div></div>`;
  }
  const open = openGames();
  const recent = [...S.data.events].sort((a, b2) => b2.id - a.id).slice(0, 5);
  return `
    <div class="hdr"><a class="hdr-set" href="#/settings"><span class="avs">${av('owner')}${av('partner')}</span><span class="brand-label">合买账本<small>账户与设置</small></span></a>
      <div class="hdr-r"><div class="cur-seg" role="group" aria-label="显示货币">
        <button type="button" data-act="cur" data-cur="USD" class="${S.cur === 'USD' ? 'on' : ''}" aria-pressed="${S.cur === 'USD'}">$</button>
        <button type="button" data-act="cur" data-cur="CNY" class="${S.cur === 'CNY' ? 'on' : ''}" aria-pressed="${S.cur === 'CNY'}">¥</button></div>
      <a class="chip-btn" href="#/statement">${ICON.share}对账单</a></div></div>
    <section class="overview-card" aria-label="往来余额"><div class="hero-n">
      <span class="lbl">${esc(balanceLabel(b))}</span>
      <span class="big num">${dMoney(Math.abs(b))}</span>
      <span class="chg"><span class="${tone(real)}">${real >= 0 ? '▲' : '▼'} ${dMoney(Math.abs(real))}</span> ${esc(realLabel)}${r.openBasis.partner ? ` · 持仓成本 ${dMoney(r.openBasis.partner)}` : ''}</span>
      ${S.cur === 'CNY' ? `<span class="fx-line num">${showCny() ? `≈ ${money(Math.abs(b))} · ${esc(fxNote())}` : '还没有汇率：在设置里填一个约定汇率，或者等 Kalshi 同步自动更新'}</span>` : ''}
    </div>
    ${chartSVG()}</section>
    ${banners}
    ${isOwner() ? '<div class="btns"><a class="cta" href="#/fill">记一笔成交</a><a class="cta ghost" href="#/transfer">记转账</a></div>' : ''}
    ${kalshiSection()}
    <div class="sec-t">进行中</div>
    ${open.length ? `<div class="list">${open.map(gameRow).join('')}</div>` : `<p class="empty">没有进行中的比赛。${isOwner() ? '点「记一笔成交」开始。' : ''}</p>`}
    <div class="sec-t row">最近记录 <a class="more" href="#/records">全部 ›</a></div>
    ${recent.length ? `<div class="list">${recent.map((e) => eventRow(e, { fx: true })).join('')}</div>` : '<p class="empty">还没有记录。</p>'}`;
}

// ───────────── 比赛 ─────────────
function viewGames() {
  const open = openGames(), done = settledGames();
  return `<div class="hdr"><span class="h-t">比赛</span>${isOwner() ? '<a class="chip-btn" href="#/fill">＋ 记一笔</a>' : ''}</div>
    <div class="sec-t">进行中</div>
    ${open.length ? `<div class="list">${open.map(gameRow).join('')}</div>` : '<p class="empty">没有进行中的比赛。</p>'}
    <div class="sec-t">已结算</div>
    ${done.length ? `<div class="list">${done.map(gameRow).join('')}</div>` : '<p class="empty">还没有结算过的比赛。</p>'}`;
}

function posCard(g, h) {
  const x = g.holders[h];
  const sides = SIDES.filter((s) => x.sides[s].boughtContracts)
    .map((s) => `${sideName(g.game, s)} ${qty(x.sides[s].boughtContracts)}张 · 均价 ${price(x.sides[s].avgPrice)}`).join('；');
  let grid;
  if (x.open === 0) {
    const back = x.closedCost + x.realized;
    grid = `<div><span class="sub">成本</span><b class="num">${money(x.closedCost)}</b></div>
      <div><span class="sub">回款</span><b class="num">${money(back)}</b></div>
      <div><span class="sub">盈亏</span><b class="num ${tone(x.realized)}">${signed(x.realized)}</b><span class="sub num ${tone(x.realized)}">${pct(x.closedCost ? x.realized / x.closedCost : null)}</span></div>`;
  } else {
    const heldSides = SIDES.filter((s) => x.sides[s].contracts);
    const ifWin = heldSides.length === 1 ? `${money(x.sides[heldSides[0]].units)}` : '—';
    grid = `<div><span class="sub">持有</span><b class="num">${qty(x.open)}张</b></div>
      <div><span class="sub">持仓成本</span><b class="num">${money(x.openBasis)}</b></div>
      <div><span class="sub">${x.realized ? '已卖出盈亏' : '赢了回款'}</span><b class="num ${x.realized ? tone(x.realized) : 'up'}">${x.realized ? signed(x.realized) : ifWin}</b></div>`;
  }
  return `<div class="pos"><div class="pos-h">${av(h, 'sm')}${esc(nameOf(h))}<span class="sub num">${esc(sides)}</span></div><div class="pos-g">${grid}</div></div>`;
}

function viewGame() {
  const g = S.r.games.find((x) => x.id === S.params.id);
  if (!g || !g.game) return `<div class="nav"><a class="x" href="#/games">‹</a><div class="nav-t"><b>找不到这场比赛</b></div><span></span></div>`;
  const G = g.game;
  const evs = S.data.events
    .filter((e) => e.game_id === g.id || (e.kind === 'void' && S.eventById.get(e.voids)?.game_id === g.id))
    .sort((a, b) => b.id - a.id);
  const partnerNet = g.events.reduce((s, e) => s + (S.r.effects.get(e.id)?.partnerDelta || 0), 0);
  const holders = ['owner', 'partner'].filter((h) => g.holders[h].bought);
  const openCount = g.holders.owner.open + g.holders.partner.open;
  return `
    <div class="nav"><a class="x" href="#/games" aria-label="返回">‹</a>
      <div class="nav-t"><b>${esc(gameTitle(G))}</b><span class="sub">${esc(G.league || 'NBA')}${G.starts_at ? ' · ' + esc(when(G.starts_at)) : ''}</span></div>
      <span class="done r">${g.settled ? '已结算' : '进行中'}</span></div>
    ${G.market_kind === 'combo' ? `<div class="sec-t">串关内容</div><div class="list">${(G.legs || []).map((l, i) => `<div class="li"><div class="li-main"><b>${i + 1}. ${esc(l.label)}</b><span class="sub">${esc(l.market_ticker)} · ${esc(l.side.toUpperCase())}</span></div></div>`).join('')}</div>` : ''}
    ${g.settled ? `<div class="outcome"><span class="ok-big">✓</span><div><div class="big2">${esc(settlementLabel(G, g.settled))}</div><div class="sub">${dt(g.settled.at)} 结算${g.settled.winner ? ' · 命中侧每张回 $1.00' : ''}</div></div></div>` : ''}
    <div class="sec-t">仓位</div>
    ${holders.length ? holders.map((h) => posCard(g, h)).join('') : '<p class="empty">这场还没有单。</p>'}
    ${g.holders.partner.bought ? `<div class="kv"><span class="sub">${esc(isOwner() ? fullName('partner') : '我')}这场的余额变化</span><span class="num ${tone(partnerNet)}">${signed(partnerNet)}</span></div>` : ''}
    ${isOwner() && !g.settled ? `
      ${G.market_kind === 'combo' ? '<p class="sub">串关按 Kalshi 官方实际赔付自动结算。</p>' : `<div class="sec-t">比赛结果</div>
      <div class="yn"><button type="button" class="yn-b yes" data-act="settle" data-game="${esc(g.id)}" data-side="a">${esc(sideName(G, 'a'))}</button>
        <button type="button" class="yn-b no" data-act="settle" data-game="${esc(g.id)}" data-side="b">${esc(sideName(G, 'b'))}</button></div>
      <span class="sub center">点结果，这场 ${qty(openCount)} 张单一起结算</span>`}
      <div class="btns"><a class="cta ghost" href="#/fill?game=${encodeURIComponent(g.id)}">再记一笔</a><a class="cta ghost" href="#/fill?game=${encodeURIComponent(g.id)}&action=sell">提前卖出</a></div>` : ''}
    <div class="sec-t">这场的记录</div>
    ${evs.length ? `<div class="list">${evs.map(eventRow).join('')}</div>` : '<p class="empty">没有记录。</p>'}`;
}

// ───────────── 记一笔成交 ─────────────
function viewFill() {
  if (!isOwner()) return '<p class="empty">只有账户持有人可以记账。</p>';
  const q = S.params.q;
  const open = openGames();
  let gameId = q.get('game') || (open[0]?.id ?? 'new');
  if (gameId !== 'new' && !open.some((g) => g.id === gameId)) gameId = open[0]?.id ?? 'new';
  const st = open.find((g) => g.id === gameId);
  // 默认值：持有人已经买过这场、朋友还没买 → 默认记朋友的、同一边
  let holder = q.get('holder') || 'owner';
  let side = q.get('side') || 'a';
  if (st && !q.get('holder')) {
    const ownerSide = SIDES.find((s) => st.holders.owner.sides[s].boughtContracts);
    if (ownerSide && !st.holders.partner.bought) { holder = 'partner'; side = ownerSide; }
    else if (ownerSide) side = ownerSide;
  }
  const action = q.get('action') === 'sell' ? 'sell' : 'buy';
  let mode = 'price';
  try { if (localStorage.getItem('kl.fillMode') === 'amount') mode = 'amount'; } catch { /* 无痕模式等读不到，用默认 */ }
  const radio = (name, value, checked, label, cls = '') =>
    `<label class="${cls}"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;
  S.after = () => updateFill(document.querySelector('form[data-form="fill"]'));
  return `
    <div class="nav"><button type="button" class="x" data-act="back" aria-label="关闭">✕</button>
      <div class="nav-t"><b>记一笔成交</b><span class="sub">照 Kalshi 成交记录填</span></div><span></span></div>
    <form data-form="fill" class="form" novalidate>
      <div class="tabs2 radios">${radio('action', 'buy', action === 'buy', '买入')}${radio('action', 'sell', action === 'sell', '卖出')}</div>
      <label class="field"><span>比赛</span>
        <select class="in" name="game" id="f-game">
          ${open.map((g) => `<option value="${esc(g.id)}" ${g.id === gameId ? 'selected' : ''}>${esc(gameTitle(g.game))}${g.game.starts_at ? ' · ' + esc(when(g.game.starts_at)) : ''}</option>`).join('')}
          <option value="new" ${gameId === 'new' ? 'selected' : ''}>＋ 新比赛</option>
        </select></label>
      <div class="newgame" id="f-newgame" ${gameId === 'new' ? '' : 'hidden'}>
        <div class="two"><input class="in" name="team_a" id="f-team-a" placeholder="球队，比如 掘金" list="teams" maxlength="20" autocomplete="off">
          <input class="in" name="team_b" id="f-team-b" placeholder="对手，比如 太阳" list="teams" maxlength="20" autocomplete="off"></div>
        <label class="field"><span>开赛时间（可不填）</span><input class="in" type="datetime-local" name="starts_at" id="f-starts"></label>
      </div>
      <span class="field-l">这笔是谁的</span>
      <div class="seg radios">${radio('holder', 'owner', holder === 'owner', `${av('owner', 'sm')}我`)}${radio('holder', 'partner', holder === 'partner', `${av('partner', 'sm')}${esc(fullName('partner'))}`)}</div>
      <span class="field-l" id="f-side-l">${action === 'sell' ? '卖哪边' : '买哪边'}</span>
      <div class="yn radios">${radio('side', 'a', side === 'a', '<span id="f-side-a">A赢</span>')}${radio('side', 'b', side === 'b', '<span id="f-side-b">B赢</span>')}</div>
      <span class="field-l">怎么填</span>
      <div class="seg radios small">${radio('mode', 'price', mode === 'price', '张数 + 单价')}${radio('mode', 'amount', mode === 'amount', '<span id="f-mode-amount">Cost / Fee / Max payout</span>')}</div>
      <div class="tk-rows">
        <label class="tk" id="row-contracts"><span>张数</span><input class="tk-in num" name="contracts" id="f-contracts" inputmode="numeric" placeholder="0" autocomplete="off"></label>
        <label class="tk" id="row-price"><span>成交价（¢）</span><input class="tk-in num" name="price" id="f-price" inputmode="numeric" placeholder="1–99" autocomplete="off"></label>
        <label class="tk" id="row-cost" hidden><span id="f-cost-l">Cost（$）</span><input class="tk-in num" name="cost" id="f-cost" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
        <label class="tk"><span>手续费 Fee（$）</span><input class="tk-in num" name="fee" id="f-fee" inputmode="decimal" placeholder="自动估算" autocomplete="off"></label>
        <label class="tk" id="row-max" hidden><span>Max payout（$）</span><input class="tk-in num" name="maxpayout" id="f-max" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
        <label class="tk check" id="row-hasfee" hidden><span id="f-hasfee-l">Cost 已经包含手续费</span><input type="checkbox" name="has_fee" id="f-hasfee"></label>
        <label class="tk"><span>成交时间</span><input class="tk-in small" type="datetime-local" name="at" id="f-at" value="${localInput()}"></label>
      </div>
      <div id="f-summary" class="summary"></div>
      <input class="in" name="note" id="f-note" placeholder="备注（可不填）" maxlength="200">
      <p class="err" id="f-err" hidden></p>
      <button class="cta" type="submit" id="f-submit">保存</button>
    </form>
    <datalist id="teams">${TEAMS.map((t) => `<option value="${t}">`).join('')}</datalist>`;
}

function readFill(f) {
  const v = Object.fromEntries(new FormData(f));
  const out = { action: v.action, holder: v.holder, side: v.side, game: v.game, note: (v.note || '').trim() || null };
  const st = v.game !== 'new' ? S.r.games.find((g) => g.id === v.game) : null;
  out.st = st;
  out.teamA = v.game === 'new' ? (v.team_a || '').trim() : st?.game.team_a;
  out.teamB = v.game === 'new' ? (v.team_b || '').trim() : st?.game.team_b;
  out.startsAt = v.starts_at ? new Date(v.starts_at).toISOString() : null;
  out.mode = v.mode === 'amount' ? 'amount' : 'price';
  out.hasFee = v.has_fee === 'on';
  const feeBlank = String(v.fee || '').trim() === '';
  let amount = NaN;
  if (out.mode === 'price') {
    out.contracts = parseQty(v.contracts);
    out.price = parseQty(v.price);
    if (!Number.isInteger(out.price)) out.price = NaN;
    out.notional = Math.round(out.contracts * out.price);
    out.feeEstimate = estimateFee(out.contracts, out.price);
    out.fee = feeBlank ? out.feeEstimate : parseMoney(v.fee);
    out.feeIsEstimate = feeBlank;
  } else {
    // 照 Kalshi 显示的金额记：买入填 Cost / Fee / Max payout（每张最多赔付 $1，所以 Max payout 就是张数）
    amount = parseMoney(v.cost);
    if (out.action === 'buy') {
      const mp = parseMoney(v.maxpayout);
      out.contracts = mp > 0 ? mp / 100 : NaN; // 每张赔付 $1，Max payout $34.91 就是 34.91 张
    } else {
      out.contracts = parseQty(v.contracts);
    }
    out.feeEstimate = 0;
    out.feeIsEstimate = false;
    out.fee = feeBlank ? NaN : parseMoney(v.fee);
    out.notional = Number.isNaN(amount) || Number.isNaN(out.fee) ? NaN
      : out.hasFee ? (out.action === 'buy' ? amount - out.fee : amount + out.fee) : amount;
    out.price = out.contracts > 0 ? out.notional / out.contracts : NaN;
  }
  out.at = v.at ? new Date(v.at) : null;
  out.held = st && out.holder && out.side ? st.holders[out.holder].sides[out.side].contracts : 0;
  out.heldUnits = st && out.holder && out.side ? st.holders[out.holder].sides[out.side].units : 0;
  const errs = [];
  if (v.game === 'new') {
    if (!out.teamA || !out.teamB) errs.push('填上两支球队');
    else if (out.teamA === out.teamB) errs.push('两支球队不能一样');
  }
  if (out.action === 'sell' && v.game === 'new') errs.push('卖出要选一场已有的比赛');
  if (out.mode === 'amount' && out.action === 'buy') {
    if (!(out.contracts > 0)) errs.push('填上 Max payout');
  } else if (!(out.contracts > 0)) errs.push('张数要是正数，最多两位小数，比如 30 或 34.91');
  if (out.contracts > 1000000) errs.push('张数太大了');
  if (out.mode === 'price') {
    if (!(out.price >= 1 && out.price <= 99)) errs.push('成交价是 1 到 99 之间的整数（单位：美分）');
    if (Number.isNaN(out.fee) || out.fee < 0) errs.push('手续费格式不对，比如 0.50');
  } else {
    if (Number.isNaN(amount)) errs.push(out.action === 'buy' ? '填上 Cost，比如 18.30' : '填上卖出金额，比如 21.00');
    if (feeBlank) errs.push('填上 Fee（Kalshi 上显示的手续费）');
    else if (Number.isNaN(out.fee) || out.fee < 0) errs.push('Fee 格式不对，比如 0.50');
    if (out.contracts > 0 && out.notional > 0 && !(out.price > 0 && out.price < 100)) {
      errs.push(`算出来均价是 ${price(out.price)}，不在 1¢–99¢ 之间，检查一下数字`);
    } else if (out.contracts > 0 && !Number.isNaN(out.notional) && out.notional <= 0) {
      errs.push('Cost 要大于 Fee');
    }
  }
  if (!out.at || Number.isNaN(out.at.getTime())) errs.push('填一下成交时间');
  if (out.action === 'sell' && toUnits(out.contracts) > out.heldUnits) errs.push(`${nameOf(out.holder)}在这边只持有 ${qty(out.held)} 张`);
  out.errors = errs;
  return out;
}

function updateFill(f) {
  if (!f) return;
  const v = readFill(f);
  f.querySelector('#f-newgame').hidden = v.game !== 'new';
  const game = v.st?.game || { team_a: v.teamA || 'A', team_b: v.teamB || 'B' };
  f.querySelector('#f-side-a').textContent = sideName(game, 'a');
  f.querySelector('#f-side-b').textContent = sideName(game, 'b');
  f.querySelector('#f-side-l').textContent = v.action === 'sell' ? '卖哪边' : '买哪边';
  const amountMode = v.mode === 'amount', buy = v.action === 'buy';
  f.querySelector('#row-contracts').hidden = amountMode && buy;
  f.querySelector('#row-price').hidden = amountMode;
  f.querySelector('#row-cost').hidden = !amountMode;
  f.querySelector('#row-max').hidden = !(amountMode && buy);
  f.querySelector('#row-hasfee').hidden = !amountMode;
  f.querySelector('#f-cost-l').textContent = buy ? 'Cost（$）' : '卖出金额（$）';
  f.querySelector('#f-hasfee-l').textContent = buy ? 'Cost 已经包含手续费' : '卖出金额已经扣掉手续费';
  f.querySelector('#f-mode-amount').textContent = buy ? 'Cost / Fee / Max payout' : '张数 + 金额';
  try { localStorage.setItem('kl.fillMode', v.mode); } catch { /* 存不了就算了 */ }
  f.querySelector('#f-fee').placeholder = amountMode ? 'Kalshi 上的 Fee' : v.feeEstimate ? `估算 $${(v.feeEstimate / 100).toFixed(2)}` : '自动估算';
  f.querySelector('#f-submit').textContent = v.holder === 'partner' ? `保存，等${fullName('partner')}确认` : '保存';
  const sum = f.querySelector('#f-summary');
  const c = v.contracts, p = v.price;
  if (!(c > 0) || !(p >= 1 && p <= 99) || Number.isNaN(v.fee) || Number.isNaN(v.notional)) {
    sum.innerHTML = v.action === 'sell' && v.st ? `<div class="kv"><span class="sub">${esc(nameOf(v.holder))}在这边持有</span><b class="num">${qty(v.held)}张</b></div>` : '';
    return;
  }
  const feeTxt = v.feeIsEstimate ? `（手续费按估算 ${money(v.fee)}）` : '';
  const derived = amountMode ? `<div class="kv"><span class="sub">折算</span><b class="num">${qty(c)}张 · 均价 ${price(p)}</b></div>` : '';
  if (v.action === 'buy') {
    const cost = v.notional + v.fee;
    const win = toUnits(c);
    let note = '';
    if (v.holder === 'partner' && v.st) {
      const o = v.st.holders.owner.sides[v.side];
      if (o.boughtContracts) {
        const diff = p - o.avgPrice;
        if (diff !== 0) {
          note = `<div class="note">${ICON.info}<span>比${esc(nameOf('owner'))}的均价 ${price(o.avgPrice)} ${diff > 0 ? '贵' : '便宜'} ${price(Math.abs(diff))}/张，${diff > 0 ? '多花' : '少花'} ${money(Math.round(Math.abs(diff) * c))}</span></div>`;
        }
      }
    }
    sum.innerHTML = `${derived}<div class="tk sum"><span class="sub">成本 ${esc(feeTxt)}</span><b class="num">${money(cost)}</b></div>
      <div class="tk sum"><span class="sub">${esc(sideName(game, v.side))}的话回款</span><b class="num up">${money(win)} <span class="sub up">${signed(win - cost)}</span></b></div>${note}`;
  } else {
    const proceeds = v.notional - v.fee;
    const pos = v.st ? v.st.holders[v.holder].sides[v.side] : null;
    const basisOut = pos && pos.units ? Math.round((pos.basis * Math.min(toUnits(c), pos.units)) / pos.units) : 0;
    sum.innerHTML = `${derived}<div class="kv"><span class="sub">${esc(nameOf(v.holder))}在这边持有</span><b class="num">${qty(v.held)}张</b></div>
      <div class="tk sum"><span class="sub">卖出回款 ${esc(feeTxt)}</span><b class="num">${money(proceeds)}</b></div>
      <div class="tk sum"><span class="sub">这几张的盈亏（按平均成本）</span><b class="num ${tone(proceeds - basisOut)}">${signed(proceeds - basisOut)}</b></div>`;
  }
}

// ───────────── 记转账 ─────────────
function viewTransfer() {
  if (!isOwner()) return '<p class="empty">只有账户持有人可以记账。</p>';
  const pn = esc(fullName('partner'));
  const methods = ['Zelle', 'Venmo', '微信', '支付宝', '现金', '其他'];
  S.after = () => updateTransfer(document.querySelector('form[data-form="transfer"]'));
  return `
    <div class="nav"><button type="button" class="x" data-act="back" aria-label="关闭">✕</button>
      <div class="nav-t"><b>记转账</b><span class="sub">你们之间实际转的钱</span></div><span></span></div>
    <form data-form="transfer" class="form" novalidate>
      <span class="field-l">谁转给谁</span>
      <div class="seg radios">
        <label><input type="radio" name="direction" value="to_owner" checked><span>${pn} → 我</span></label>
        <label><input type="radio" name="direction" value="to_partner"><span>我 → ${pn}</span></label></div>
      <div class="tk-rows">
        <label class="tk"><span>金额（$）</span><input class="tk-in num" name="amount" id="t-amount" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
        <label class="tk"><span>时间</span><input class="tk-in small" type="datetime-local" name="at" id="t-at" value="${localInput()}"></label>
      </div>
      <span class="field-l">方式</span>
      <div class="chips radios">${methods.map((m, i) => `<label><input type="radio" name="method" value="${m}" ${i === 0 ? 'checked' : ''}><span>${m}</span></label>`).join('')}</div>
      <input class="in" name="note" id="t-note" placeholder="备注（可不填）" maxlength="200">
      <div id="t-summary" class="summary"></div>
      <p class="err" id="t-err" hidden></p>
      <button class="cta" type="submit">保存，等${pn}确认</button>
    </form>`;
}

function updateTransfer(f) {
  if (!f) return;
  const v = Object.fromEntries(new FormData(f));
  const amt = parseMoney(v.amount);
  const b = S.r.balance;
  const sum = f.querySelector('#t-summary');
  let html = '';
  if (v.direction === 'to_partner' && b > 0) {
    html += `<button type="button" class="link left" data-act="fill-amount" data-amount="${(b / 100).toFixed(2)}">填入 ${money(b)}，正好结清</button>`;
  }
  if (amt > 0) {
    const after = b + (v.direction === 'to_owner' ? amt : -amt);
    html += `<div class="kv"><span class="sub">记完之后</span><b class="num">${esc(balanceLabel(after))} ${after ? money(Math.abs(after)) : ''}</b></div>`;
  }
  sum.innerHTML = html;
}

// ───────────── 战绩 ─────────────
function curveSVG(curve) {
  if (curve.length < 2) return '';
  const W = 300, H = 120, padX = 6, padY = 10;
  const vals = curve.flatMap((p) => [p.owner, p.partner]);
  let min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  if (max === min) max = min + 1;
  const x = (i) => padX + (i * (W - padX * 2)) / (curve.length - 1);
  const y = (v) => padY + ((max - v) / (max - min)) * (H - padY * 2);
  const path = (k) => curve.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join(' ');
  const last = curve[curve.length - 1];
  const n = curve.length - 1;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="累计盈亏：${esc(nameOf('owner'))} ${signed(last.owner)}，${esc(nameOf('partner'))} ${signed(last.partner)}">
      <line class="base" x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>
      <path d="${path('owner')}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="${path('partner')}" fill="none" stroke="var(--series-friend)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(n).toFixed(1)}" cy="${y(last.owner).toFixed(1)}" r="3.5" fill="var(--ink)"/>
      <circle cx="${x(n).toFixed(1)}" cy="${y(last.partner).toFixed(1)}" r="3.5" fill="var(--series-friend)"/>
    </svg>
    <div class="legend2"><span><i class="dot me"></i>${esc(nameOf('owner'))} <b class="num ${tone(last.owner)}">${signed(last.owner)}</b></span>
      <span><i class="dot fr"></i>${esc(nameOf('partner'))} <b class="num ${tone(last.partner)}">${signed(last.partner)}</b></span></div>`;
}

const pctInt = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`);
const edgeText = (e) => (e == null ? '—' : `${e > 0 ? '+' : e < 0 ? '−' : ''}${Math.abs(e).toFixed(1)} 个百分点`);

function viewStats() {
  const s = stats(S.r);
  const x = insights(S.r);
  const people = ['owner', 'partner'];
  const head = `<span></span>${people.map((h) => `<span class="hd">${av(h, 'sm')}${esc(nameOf(h))}</span>`).join('')}`;
  const row = (k, f) => `<span class="k">${k}</span>${people.map((h) => f(h)).join('')}`;
  const settled = settledGames();
  const teamRow = (t) => `<div class="li"><div class="li-main"><b>${esc(t.team)}</b><span class="sub">押它赢 ${t.n} 次，中 ${t.hits} 次</span></div><span class="amt num ${tone(t.pnl)}">${signed(t.pnl)}</span></div>`;
  const bucketCell = (b) => (b.n
    ? `<span class="v cell"><b class="num ${tone(b.pnl)}">${signed(b.pnl)}</b><span class="sub">${b.n} 次 · 中 ${pctInt(b.rate)}</span></span>`
    : '<span class="v cell"><span class="sub">没押过</span></span>');
  const acc = x.accuracy;
  let verdict = '';
  if (acc.owner.n && acc.partner.n) {
    const better = acc.owner.edge === acc.partner.edge ? null : acc.owner.edge > acc.partner.edge ? 'owner' : 'partner';
    verdict = better ? `<p class="verdict">${esc(nameOf(better))}比较准，比市场多看准 ${Math.abs(acc[better].edge).toFixed(1)} 个百分点。</p>` : '';
  }
  const detail = x.months.length ? `
    <div class="sec-t">盈亏走势</div>
    ${curveSVG(x.curve)}
    <div class="cmp months">${head}
      ${x.months.map((m) => `<span class="k num">${m.month.replace('-', ' 年 ').replace(/^(\d+ 年 )0?/, '$1')} 月</span>${people.map((h) => `<span class="v num ${tone(m[h])}">${signed(m[h])}</span>`).join('')}`).join('')}
    </div>

    <div class="sec-t">谁更准</div>
    <div class="cmp">${head}
      ${row('押中', (h) => `<span class="v num">${acc[h].n ? `${acc[h].hits}/${acc[h].n} · ${pctInt(acc[h].rate)}` : '—'}</span>`)}
      ${row('平均买入价', (h) => `<span class="v num">${acc[h].n ? price(acc[h].avgPrice) : '—'}</span>`)}
      ${row('比市场准', (h) => `<span class="v num ${tone(acc[h].edge || 0)}">${edgeText(acc[h].edge)}</span>`)}
    </div>
    ${verdict}
    <span class="sub">比市场准 = 押中率 − 平均买入价</span>

    <div class="sec-t">押热门还是押冷门</div>
    <div class="cmp buckets">${head}
      ${BUCKETS.map((b) => `<span class="k">${b.label}<span class="sub"> ${b.range}</span></span>${people.map((h) => bucketCell(x.buckets[h][b.key])).join('')}`).join('')}
    </div>

    <div class="sec-t">球队</div>
    ${x.best.length ? `<span class="field-l">收益最多</span><div class="list">${x.best.map(teamRow).join('')}</div>` : ''}
    ${x.worst.length ? `<span class="field-l">亏损最多</span><div class="list">${x.worst.map(teamRow).join('')}</div>` : ''}
    <span class="sub">两人合计，串关不计入球队统计</span>`
    : '<p class="empty">结算后显示战绩</p>';
  return `
    <div class="hdr"><span class="h-t">战绩</span><span class="chip-btn">全部</span></div>
    <div class="cmp">${head}
      ${row('已结算盈亏', (h) => `<span class="v num ${tone(s.per[h].realized)}">${signed(s.per[h].realized)}</span>`)}
      ${row('回报率', (h) => `<span class="v num ${tone(s.per[h].realized)}">${pct(s.per[h].roi)}</span>`)}
      ${row('胜负', (h) => `<span class="v num">${s.per[h].wins}–${s.per[h].losses}</span>`)}
      ${row('投入', (h) => `<span class="v num">${money(s.per[h].closedCost)}</span>`)}
    </div>
    <span class="sub">仅计已结算或卖出的部分，成本含手续费</span>
    ${detail}
    <div class="sec-t">比赛</div>
    ${settled.length ? `<div class="list">${settled.map(gameRow).join('')}</div>` : '<p class="empty">还没有结算过的比赛。</p>'}`;
}

// ───────────── 记录 ─────────────
function viewRecords() {
  const onlyPending = S.params.q.get('f') === 'pending';
  const pending = pendingEvents();
  const list = (onlyPending ? pending : S.data.events).slice().sort((a, b) => b.id - a.id);
  return `
    <div class="hdr"><span class="h-t">记录</span><button type="button" class="chip-btn" data-act="csv">${ICON.down}导出</button></div>
    <div class="tabs2"><a href="#/records" class="${onlyPending ? '' : 'on'}">全部</a><a href="#/records?f=pending" class="${onlyPending ? 'on' : ''}">待确认 ${pending.length || ''}</a></div>
    ${!isOwner() && pending.length ? `<div class="banner warn"><div><b>${pending.length} 条等你确认</b></div><button type="button" class="pill" data-act="confirm-all">全部确认</button></div>` : ''}
    ${list.length ? `<div class="list">${list.map(eventRow).join('')}</div>` : `<p class="empty">${onlyPending ? '没有待确认的记录。' : '还没有记录。'}</p>`}
    <span class="sub center">记错可撤销，原记录保留</span>`;
}

function openEvent(id) {
  const e = S.eventById.get(id);
  if (!e) return;
  const d = describe(e);
  const eff = S.r.effects.get(e.id);
  const voided = S.r.voidOf.get(e.id);
  const g = S.gameById.get(e.game_id);
  const rows = [['时间', full(e.occurred_at)]];
  if (e.kind === 'fill') {
    rows.push(['比赛', gameTitle(g)], ['方向', `${e.action === 'buy' ? '买入' : '卖出'} ${sideName(g, e.side)}`],
      ['张数 · 均价', `${qty(e.contracts)} 张 · ${price(avgFillPrice(e))}`], ['成交额', money(notional(e))], ['手续费', money(e.fee_cents)],
      [e.action === 'buy' ? '成本' : '回款', money(fillAmount(e))]);
  }
  if (e.kind === 'transfer') rows.push(['金额', money(e.amount_cents)], ['方式', e.method || '—']);
  if (e.kind === 'settle') rows.push(['比赛', gameTitle(g)], ['结果', settlementLabel(g, e)]);
  if (eff && eff.involvesPartner) rows.push([`${isOwner() ? fullName('partner') : '我'}的余额`, `${signed(eff.partnerDelta)} → ${money(eff.balanceAfter)}`]);
  if (e.note) rows.push(['备注', e.note]);
  if (needsConfirm(e)) rows.push(['确认', e.confirmed_at ? `${full(e.confirmed_at)}${e.confirmed_via === 'wechat' ? ' · 微信' + (e.statement_no ? ' 对账单 #' + e.statement_no : '') : ' · App'}` : '待确认']);
  if (voided) rows.push(['状态', `已被 #${voided.id} 撤销`]);
  const canVoid = isOwner() && e.kind !== 'void' && !voided;
  $sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="记录 #${e.id}">
    <h3>#${e.id} ${esc(d.title)}</h3>
    <dl class="dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="num">${esc(v)}</dd>`).join('')}</dl>
    <div class="btns">${canVoid ? `<button type="button" class="cta danger" data-act="void" data-id="${e.id}">撤销这条</button>` : ''}
      <button type="button" class="cta ghost" data-close>关闭</button></div></div>`;
  $sheet.hidden = false;
  $sheet.onclick = (ev) => { if (ev.target === $sheet || ev.target.closest('[data-close]')) closeSheet(); };
}
function closeSheet() { $sheet.hidden = true; $sheet.innerHTML = ''; $sheet.onclick = null; }

// ───────────── 对账单 ─────────────
function statementFor(row) {
  const evs = S.data.events.filter((e) => e.id <= row.upto_event_id);
  const r = compute(evs, S.data.games);
  const prev = S.data.statements.find((s) => s.no === row.no - 1) || null;
  const st = statement(r, evs, prev, S.data.games);
  st.no = row.no;
  return st;
}

function currentStatement() {
  const list = S.data.statements;
  const latest = list[list.length - 1] || null;
  const maxId = S.data.events.reduce((m, e) => Math.max(m, e.id), 0);
  if (latest && latest.upto_event_id >= maxId) return { row: latest, st: statementFor(latest) };
  if (!isOwner()) return latest ? { row: latest, st: statementFor(latest) } : null;
  return { row: null, st: statement(S.r, S.data.events, latest, S.data.games) };
}

function viewStatement() {
  const pick = S.params.q.get('no');
  let cur;
  if (pick) {
    const row = S.data.statements.find((s) => String(s.no) === pick);
    cur = row ? { row, st: statementFor(row) } : null;
  } else cur = currentStatement();
  const history = S.data.statements.slice().reverse();
  if (cur) {
    S.after = () => {
      const m = statementModel(cur.st, S.data.games, cur.row?.created_at, fxRate());
      const img = document.getElementById('stmt-img');
      if (img) img.src = drawStatement(m).toDataURL('image/png');
    };
  }
  const status = (s) => s.confirmed_at
    ? `<span class="tag ok">${s.confirmed_via === 'wechat' ? '微信确认' : '已确认'}</span>`
    : (isOwner()
      ? `<button type="button" class="pill small" data-act="statement-confirm" data-id="${s.id}">他回了确认</button>`
      : `<button type="button" class="pill small" data-act="statement-confirm" data-id="${s.id}">确认</button>`);
  const isNew = cur && !cur.row;
  return `
    <div class="nav"><a class="x" href="#/" aria-label="返回">‹</a><div class="nav-t"><b>对账单</b><span class="sub">${cur ? `#${cur.st.no}${isNew ? ' · 还没发' : ''}` : ''}</span></div><span></span></div>
    ${cur ? `
      <p class="sub">${isOwner() ? '发给朋友，收到确认后再标记' : '请核对金额后确认'}</p>
      <div class="stmt-preview"><img id="stmt-img" alt="对账单 #${cur.st.no}"></div>
      ${isOwner() ? `<div class="btns"><button type="button" class="cta" data-act="statement-share">${ICON.share}分享图片</button><button type="button" class="cta ghost" data-act="statement-copy">复制文字</button></div>` : ''}`
      : '<p class="empty">还没有对账单。</p>'}
    <div class="sec-t">历史对账单</div>
    ${history.length ? `<div class="list">${history.map((s) => `<div class="li"><a class="li-main" href="#/statement?no=${s.no}"><b>#${s.no} · ${esc(balanceLabel(s.balance_cents))} ${money(Math.abs(s.balance_cents))}</b><span class="sub">${dt(s.created_at)}${s.confirmed_at ? ' · 确认于 ' + dt(s.confirmed_at) : ''}</span></a>${status(s)}</div>`).join('')}</div>` : '<p class="empty">还没发过对账单。</p>'}`;
}

async function ensureStatement() {
  const cur = currentStatement();
  if (cur.row) return cur;
  const row = await startWrite('正在创建对账单', () => S.store.createStatement(S.ledger.id, cur.st.balance, cur.st.uptoEventId));
  if (!await finishWrite('对账单已创建')) return null;
  const st = statementFor(row);
  return { row, st };
}

// ───────────── 设置 ─────────────
function viewSettings() {
  const store = S.store;
  return `
    <div class="nav"><a class="x" href="#/" aria-label="返回">‹</a><div class="nav-t"><b>设置</b></div><span></span></div>
    <div class="list">
      <div class="li">${av('owner')}<div class="li-main"><b>${esc(L().owner_name)}${isOwner() ? '（我）' : ''}</b><span class="sub">Kalshi 账户持有人，负责下单和记账</span></div></div>
      <div class="li">${av('partner')}<div class="li-main"><b>${esc(L().partner_name || '还没加入')}${!isOwner() ? '（我）' : ''}</b><span class="sub">跟单的朋友，查看和确认</span></div></div>
    </div>
    ${isOwner() ? `<div class="kv"><span class="sub">邀请码${L().partner_id ? '（已加入）' : ''}</span><button type="button" class="pill" data-act="copy" data-text="${esc(L().invite_code)}">${esc(L().invite_code)} · 复制</button></div>` : ''}
    ${store.demo ? `<div class="sec-t">示例模式</div><div class="seg"><button type="button" class="${store.demoRole === 'owner' ? 'on' : ''}" data-act="demo-role" data-role="owner">持有人视角</button><button type="button" class="${store.demoRole === 'partner' ? 'on' : ''}" data-act="demo-role" data-role="partner">朋友视角</button></div>` : ''}
    ${fxSettings()}
    ${kalshiSettings()}
    <div class="sec-t">帮助</div>
    <a class="li" href="https://github.com/jingweiwan/kalshi-ledger#readme" target="_blank" rel="noopener"><div class="li-main"><b>使用说明</b><span class="sub">记账规则、怎么对账</span></div><span class="chev">›</span></a>
    ${store.demo ? '' : `<p class="sub">登录邮箱：${esc(S.user?.email || '')}</p><button type="button" class="cta ghost" data-act="signout">退出登录</button>`}`;
}

function fxSettings() {
  const auto = S.data.fx;
  const agreed = L().fx_rate != null ? Number(L().fx_rate) : null;
  return `<div class="sec-t">汇率</div>
    <div class="kv"><span class="sub">自动汇率</span><b class="num">${auto ? `1 美元 = ${Number(auto.rate).toFixed(4)} 元` : '还没有'}</b></div>
    <span class="sub">${auto ? `${esc(auto.source || '')} · ${dt(auto.updated_at)} 更新` : '设置好 Kalshi 自动同步后，随同步更新'}</span>
    ${isOwner() ? `<form data-form="fx" class="form" novalidate>
      <label class="tk"><span>约定汇率</span><input class="tk-in num" name="rate" id="fx-rate" inputmode="decimal" placeholder="不填就用自动汇率" value="${agreed ?? ''}" autocomplete="off"></label>
      <p class="err" id="fx-err" hidden></p>
      <div class="btns"><button class="cta" type="submit">保存约定汇率</button>${agreed ? '<button type="button" class="cta ghost" data-act="fx-clear">改回自动汇率</button>' : ''}</div>
    </form>` : `<div class="kv"><span class="sub">约定汇率</span><b class="num">${agreed ? agreed.toFixed(4) : '没有约定，用自动汇率'}</b></div>`}
    <span class="sub">人民币仅作换算显示，账目始终以美元记录</span>`;
}

function kalshiSettings() {
  const ks = S.data.kalshiSync;
  const ignored = kalshiGroups('ignored');
  const today = localInput().slice(0, 10);
  const status = ks
    ? `<div class="kv"><span class="sub">状态</span><b>${ks.last_run_at ? `${dt(ks.last_run_at)} 同步，新导入 ${ks.last_imported ?? 0} 条` : '已设置，还没同步过'}</b></div>
       <div class="kv"><span class="sub">从这天的成交开始导入</span><b class="num">${esc(ks.since)}</b></div>`
    : '<p class="sub">每 15 分钟同步 NBA 胜负和串关成交，按官方赔付结算</p>';
  const token = S.kxToken ? `<div class="token-box">
      <b>同步令牌（只显示这一次，关掉就看不到了）</b>
      <code class="tok">${esc(S.kxToken)}</code>
      <button type="button" class="pill" data-act="copy" data-text="${esc(S.kxToken)}">复制令牌</button>
      <ol class="steps">
        <li>打开 <a href="${REPO_URL}/settings/secrets/actions" target="_blank" rel="noopener">GitHub 仓库的 Secrets 设置</a>，点 <b>New repository secret</b>。</li>
        <li>Name 填 <code>KL_SYNC_TOKEN</code>，Secret 粘贴上面的令牌，保存。</li>
        <li>同样再加两个：<code>KALSHI_KEY_ID</code> 填 Kalshi 的 Key ID，<code>KALSHI_PRIVATE_KEY</code> 填私钥整段（只读权限就够）。</li>
        <li>打开 <a href="${REPO_URL}/actions/workflows/kalshi-sync.yml" target="_blank" rel="noopener">Kalshi 同步</a>，点 <b>Run workflow</b> 先跑一次。以后每 15 分钟自动跑。</li>
      </ol></div>` : '';
  return `<div class="sec-t">Kalshi 自动同步</div>
    ${status}
    ${isOwner() ? `<form data-form="kx-token" class="form" novalidate>
      <label class="field"><span>从哪天的成交开始导入</span><input class="in" type="date" name="since" id="kx-since" value="${esc(ks?.since || today)}" max="${today}"></label>
      <p class="err" id="kx-err" hidden></p>
      <button class="cta ${ks ? 'ghost' : ''}" type="submit">${ks ? '重新生成同步令牌（旧的作废）' : '生成同步令牌'}</button>
    </form>` : ''}
    ${token}
    ${ignored.length ? `<div class="sec-t">已忽略的 Kalshi 成交</div><div class="kx-list">${ignored.map((g) => kalshiRow(g, { restore: true })).join('')}</div>` : ''}`;
}

async function newSyncToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = 'kl_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { token, hash };
}

async function updateKalshi(ids, label, message, write) {
  if (S.kalshiWrite) return;
  const update = { message, busy: true, error: null };
  S.kalshiWrite = update;
  loadingRun++; // 作废操作开始前发出的后台刷新。
  const ledgerId = S.ledger.id;
  for (const button of $app.querySelectorAll('.kx-btns button')) button.disabled = true;
  let completed = 0;
  try {
    for (const id of ids) {
      const grouped = ids.length > 1;
      showLoading(grouped ? `正在${label} ${completed + 1}/${ids.length}` : `正在${label}成交`, grouped ? completed : null, ids.length);
      await write(ledgerId, id);
      if (S.kalshiWrite !== update) return;
      completed++;
    }
  } catch (err) {
    update.error = `${label}未完成（已处理 ${completed}/${ids.length} 笔）：${err.message || String(err)}`;
  }
  update.busy = false;
  await refreshKalshi();
}

async function refreshKalshi() {
  const update = S.kalshiWrite;
  if (!update || update.busy) return;
  update.busy = true;
  try {
    const refreshed = await reload({ requireKalshi: true });
    if (S.kalshiWrite !== update) return;
    if (!refreshed) throw new Error('读取已中断');
  } catch {
    if (S.kalshiWrite !== update) return;
    update.busy = false;
    showKalshiRetry(update);
    return;
  }
  S.kalshiWrite = null;
  render();
  toast(update.error || update.message, Boolean(update.error));
}

function showKalshiRetry(update) {
  showLoading(update.error ? '成交结果待核对，刷新未完成' : `${update.message}，刷新未完成`, null, 1, { compact: true });
  $loadProgress.hidden = true;
  $loadRetry.hidden = false;
}

// ───────────── 点击 ─────────────
const ACTIONS = {
  'refresh-saved': refreshSavedWrite,
  'kx-refresh': refreshKalshi,
  back() { if (history.length > 1) history.back(); else location.hash = '#/'; },
  'auth-mode'(el) { S.authMode = el.dataset.mode; render(); },
  async signout() {
    await startWrite('正在退出登录', () => S.store.signOut());
    S.user = null;
    await enter();
  },
  async copy(el) { await copyText(el.dataset.text); toast('已复制'); },
  event(el) { openEvent(Number(el.dataset.id)); },
  async 'confirm-all'() {
    const pending = pendingEvents();
    if (!pending.length) return;
    const ok = await ask({ title: `确认 ${pending.length} 条记录？`, body: '确认表示你看过这些记录，金额没问题。', ok: '确认' });
    if (!ok) return;
    const upto = Math.max(...pending.map((e) => e.id));
    const n = await startWrite('正在确认记录', () => S.store.confirmEvents(S.ledger.id, upto));
    await finishWrite(`已确认 ${n} 条`);
  },
  async settle(el) {
    const g = S.r.games.find((x) => x.id === el.dataset.game);
    const winner = el.dataset.side;
    const n = g.holders.owner.open + g.holders.partner.open;
    const pPay = g.holders.partner.sides[winner].units;
    const ok = await ask({
      title: `结果是${sideName(g.game, winner)}？`,
      body: `这场 ${qty(n)} 张单一起结算，结算后不能再记这场的成交。${g.holders.partner.bought ? `${esc(fullName('partner'))}拿回 ${money(pPay)}。` : ''}点错了可以在记录里撤销。`,
      ok: '确认结算',
    });
    if (!ok) return;
    await startWrite('正在结算', () => S.store.addEvent({ ledger_id: S.ledger.id, kind: 'settle', game_id: g.id, winner }));
    await finishWrite('已结算');
  },
  async void(el) {
    const id = Number(el.dataset.id);
    closeSheet();
    const reason = await ask({ title: `撤销 #${id}？`, body: '原记录会保留，加一条撤销记录，所有数字重新计算。', input: '原因（可不填），比如 价格记错了', ok: '撤销', danger: true });
    if (reason === null) return;
    await startWrite('正在撤销记录', () => S.store.addEvent({ ledger_id: S.ledger.id, kind: 'void', voids: id, note: reason || null }));
    await finishWrite(`已撤销 #${id}`);
  },
  csv() {
    const csv = toCSV(S.data.events, S.data.games, { owner: L().owner_name, partner: L().partner_name || '朋友' });
    const d = new Date();
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `合买账本-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.csv`);
  },
  'fill-amount'(el) {
    const f = el.closest('form');
    f.querySelector('#t-amount').value = el.dataset.amount;
    updateTransfer(f);
  },
  async 'statement-share'(el) {
    el.disabled = true;
    try {
      const current = await ensureStatement();
      if (!current) return;
      const { row, st } = current;
      const m = statementModel(st, S.data.games, row.created_at, fxRate());
      const canvas = drawStatement(m);
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      const file = new File([blob], `对账单-${m.no}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `合买对账单 #${m.no}` }); }
        catch (e) { if (e.name !== 'AbortError') throw e; }
      } else {
        download(blob, file.name);
        toast('图片已下载。手机上也可以长按图片保存');
      }
    } finally { el.disabled = false; }
  },
  async 'statement-copy'() {
    const current = await ensureStatement();
    if (!current) return;
    const { row, st } = current;
    await copyText(statementText(statementModel(st, S.data.games, row.created_at, fxRate())));
    toast('文字已复制，去微信粘贴');
  },
  async 'statement-confirm'(el) {
    const s = S.data.statements.find((x) => x.id === Number(el.dataset.id));
    const ok = await ask(isOwner()
      ? { title: `${fullName('partner')}确认了 #${s.no}？`, body: `截至这张对账单的待确认记录都会标成「微信确认 #${s.no}」。`, ok: '他确认了' }
      : { title: `确认对账单 #${s.no}？`, body: '确认表示这张对账单上的金额没问题。', ok: '确认' });
    if (!ok) return;
    await startWrite('正在确认对账单', () => S.store.confirmStatement(s.id));
    await finishWrite('已确认');
  },
  'demo-role'(el) { S.store.setDemoRole(el.dataset.role); },
  cur(el) {
    S.cur = el.dataset.cur;
    try { localStorage.setItem('kl.cur', S.cur); } catch { /* 存不了就只在这次有效 */ }
    render();
  },
  async 'fx-clear'() {
    await startWrite('正在更新汇率', () => S.store.setLedgerFx(S.ledger.id, null));
    await finishWrite('已改回自动汇率', { ledger: true });
  },
  async 'kx-assign'(el) {
    const ids = el.dataset.ids.split(',');
    const holder = el.dataset.holder;
    await updateKalshi(ids, '分配', holder === 'partner' ? `已记给${fullName('partner')}` : '已记给我',
      (ledgerId, id) => S.store.assignKalshi(ledgerId, id, holder));
  },
  async 'kx-ignore'(el) {
    if (S.kalshiWrite) return;
    const ids = el.dataset.ids.split(',');
    const ignore = el.dataset.ignore === '1';
    if (ignore) {
      const ok = await ask({ title: '忽略这笔？', body: '不记进账本。比如和你们合买无关的单。以后可以在设置里恢复。', ok: '忽略' });
      if (!ok) return;
    }
    await updateKalshi(ids, ignore ? '忽略' : '恢复', ignore ? '已忽略' : '已放回待分配',
      (ledgerId, id) => S.store.ignoreKalshi(ledgerId, id, ignore));
  },
};

document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || ($app.inert && el !== $loadRetry)) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  ev.preventDefault();
  try { await fn(el, ev); } catch (err) { console.error(err); toast(err.message || String(err), true); }
});

// ───────────── 表单 ─────────────
function showErr(f, id, msg) {
  const p = f.querySelector('#' + id) || document.getElementById(id);
  if (!p) return toast(msg, true);
  p.textContent = msg;
  p.hidden = !msg;
}

const FORMS = {
  async fx(f) {
    const t = String(new FormData(f).get('rate') || '').trim();
    if (!/^\d{1,2}(\.\d{1,4})?$/.test(t) || Number(t) < 1 || Number(t) > 20) return showErr(f, 'fx-err', '汇率填 1 到 20 之间的数，最多 4 位小数，比如 7.2');
    await startWrite('正在保存汇率', () => S.store.setLedgerFx(S.ledger.id, Number(t)));
    await finishWrite('约定汇率已保存', { ledger: true });
  },
  async 'kx-token'(f) {
    const since = new FormData(f).get('since');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since || '')) return showErr(f, 'kx-err', '选一个开始日期');
    if (S.data.kalshiSync) {
      const ok = await ask({ title: '重新生成同步令牌？', body: '旧令牌马上作废，要把 GitHub 里的 KL_SYNC_TOKEN 换成新的。', ok: '重新生成' });
      if (!ok) return;
    }
    const { token, hash } = await newSyncToken();
    await startWrite('正在保存同步设置', () => S.store.setKalshiSync(S.ledger.id, hash, since));
    S.kxToken = token;
    await finishWrite('令牌生成好了，复制到 GitHub');
  },
  async auth(f) {
    const { email, password } = Object.fromEntries(new FormData(f));
    if (!email?.trim() || !password) return showErr(f, 'auth-err', '填上邮箱和密码');
    showErr(f, 'auth-err', '');
    S.authSubmitting = true;
    try {
      if (S.authMode === 'signup') {
        const { needsEmailConfirm } = await startWrite('正在注册', () => S.store.signUp(email.trim(), password));
        if (needsEmailConfirm) {
          hideLoading();
          return showErr(f, 'auth-err', '注册成功。去邮箱点确认链接，然后回来登录。');
        }
      } else {
        await startWrite('正在登录', () => S.store.signIn(email.trim(), password));
      }
      try {
        S.user = await S.store.user();
        await enter();
      } catch (err) {
        showOpenError(err, '已登录，暂时读不到账本');
      }
    } finally {
      S.authSubmitting = false;
    }
  },
  async create(f) {
    const name = new FormData(f).get('name').trim();
    if (!name) return showErr(f, 'setup-err', '填一下你的称呼');
    S.ledger = await startWrite('正在创建账本', () => S.store.createLedger(name));
    await finishWrite('账本已创建，可邀请朋友加入', { ledger: true });
  },
  async join(f) {
    const v = Object.fromEntries(new FormData(f));
    if (!v.code.trim() || !v.name.trim()) return showErr(f, 'setup-err', '填上邀请码和你的称呼');
    S.ledger = await startWrite('正在加入账本', () => S.store.joinLedger(v.code.trim(), v.name.trim()));
    await finishWrite('加入成功', { ledger: true });
  },
  async fill(f) {
    const v = readFill(f);
    if (v.errors.length) return showErr(f, 'f-err', v.errors.join('；'));
    showErr(f, 'f-err', '');
    const gameId = await startWrite('正在保存成交', async () => {
      let id = v.game;
      if (id === 'new') {
        const game = await S.store.addGame({ ledger_id: S.ledger.id, team_a: v.teamA, team_b: v.teamB, starts_at: v.startsAt });
        id = game.id;
      }
      await S.store.addEvent({
        ledger_id: S.ledger.id, kind: 'fill', game_id: id, holder: v.holder, action: v.action, side: v.side,
        contracts: v.contracts, price_cents: Number.isInteger(v.price) ? v.price : null, notional_cents: v.notional,
        fee_cents: v.fee, occurred_at: v.at.toISOString(), note: v.note,
      });
      return id;
    });
    await finishWrite('已保存', { hash: `#/game/${encodeURIComponent(gameId)}` });
  },
  async transfer(f) {
    const v = Object.fromEntries(new FormData(f));
    const amt = parseMoney(v.amount);
    const at = v.at ? new Date(v.at) : null;
    if (!(amt > 0)) return showErr(f, 't-err', '金额格式不对，比如 200 或 191.97');
    if (!at || Number.isNaN(at.getTime())) return showErr(f, 't-err', '填一下时间');
    await startWrite('正在保存转账', () => S.store.addEvent({
      ledger_id: S.ledger.id, kind: 'transfer', direction: v.direction, amount_cents: amt, method: v.method,
      occurred_at: at.toISOString(), note: (v.note || '').trim() || null,
    }));
    await finishWrite('已保存', { hash: '#/' });
  },
};

document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('form[data-form]');
  if (!f) return;
  ev.preventDefault();
  if ($app.inert || S.savedWrite || f.dataset.submitting) return;
  f.dataset.submitting = '1';
  const btn = f.querySelector('[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await FORMS[f.dataset.form](f);
  } catch (err) {
    console.error(err);
    const errEl = f.querySelector('.err') || document.getElementById('setup-err');
    if (errEl) { errEl.textContent = err.message || String(err); errEl.hidden = false; } else toast(err.message, true);
  } finally {
    delete f.dataset.submitting;
    if (btn && btn.isConnected) btn.disabled = false;
  }
});

const LIVE = { fill: updateFill, transfer: updateTransfer };
for (const type of ['input', 'change']) {
  document.addEventListener(type, (ev) => {
    const f = ev.target.closest('form[data-form]');
    if (f && LIVE[f.dataset.form]) LIVE[f.dataset.form](f);
  });
}

// ───────────── 启动 ─────────────
window.addEventListener('hashchange', () => { closeSheet(); render(); });

const toTop = () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
window.addEventListener('scroll', () => { $top.hidden = window.scrollY < 400; }, { passive: true });
$top.addEventListener('click', toTop);
$tabbar.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-tab]');
  if (a && a.classList.contains('on') && (location.hash || '#/') === a.getAttribute('href')) { e.preventDefault(); toTop(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$sheet.hidden) closeSheet(); });
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || $app.inert || !S.ledger || S.savedWrite || S.kalshiWrite) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return; // 别打断正在填的表单
  try { if (await reload({ compact: true })) render(); } catch (err) { if (!S.kalshiWrite) toast(`更新未完成，当前账目已保留：${err.message}`, true); }
});

// 从 github.io 打开时，如果国内用的新网址能访问，就跳过去（打不开就留在这里）
async function moveToPublicUrl() {
  if (!PUBLIC_URL || !/(^|\.)github\.io$/.test(location.hostname)) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    await fetch(PUBLIC_URL + 'manifest.webmanifest', { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    location.replace(PUBLIC_URL + location.search + location.hash);
  } catch { /* 新网址打不开 */ } finally {
    clearTimeout(timer);
  }
}

function showOpenError(err, title = '暂时读不到账本') {
  hideLoading();
  console.error(err);
  $tabbar.hidden = true;
  $app.innerHTML = `<div class="auth"><h1 class="h-t">${title}</h1><p class="sub">${esc(err.message || String(err))}</p><button class="cta" type="button" onclick="location.reload()">重试</button></div>`;
}

async function boot() {
  moveToPublicUrl();
  try {
    S.store = createStore();
    showLoading('正在确认登录状态');
    S.user = await S.store.user();
    S.store.onAuth(async (u) => {
      if (S.authSubmitting || (u?.id ?? null) === (S.user?.id ?? null)) return;
      S.user = u;
      try { await enter(); } catch (err) { showOpenError(err); }
    });
    await enter();
  } catch (err) {
    showOpenError(err);
  }
}
boot();
