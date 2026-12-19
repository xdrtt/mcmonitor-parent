import { firebaseConfig, VAPID_PUBLIC } from './config.js';

const $ = (id) => document.getElementById(id);
const show = (el, on) => el.classList.toggle('hidden', !on);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.style.display = 'none'), 2800);
}
function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}시간 전` : `${Math.round(h / 24)}일 전`;
}
function fmtTime(ms) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (!firebaseConfig) show($('setup'), true); else start();

async function start() {
  const V = '10.12.2';
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const authMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const app = initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  const db = fs.getFirestore(app);
  const fam = 'families/main';

  let unsub = [];
  let devices = {};
  let events = [];
  let liveEvents = [], olderEvents = [], olderAt = 0, olderLoading = false, liveFrom = 0;
  const startOfDay = (back) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
  function mergeEvents() {
    const seen = new Set(liveEvents.map((e) => e.id));
    events = liveEvents.concat(olderEvents.filter((e) => !seen.has(e.id) && Number(e.time) < liveFrom));
  }
  // '최근 7일'을 처음 볼 때 (또는 30분 지난 뒤) 그 이전 기록을 한 번만 읽음
  async function loadOlder() {
    if (olderLoading || Date.now() - olderAt < 30 * 60000) return;
    olderLoading = true;
    try {
      const q = fs.query(fs.collection(db, `${fam}/events`), fs.where('time', '>=', startOfDay(6)), fs.where('time', '<', liveFrom),
        fs.orderBy('time', 'desc'), fs.limit(600));
      const snap = await fs.getDocs(q);
      olderEvents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      olderAt = Date.now();
      mergeEvents();
      renderRecords();
    } catch (e) { toast('지난 기록을 불러오지 못했어요.'); }
    olderLoading = false;
  }
  let days = 1;
  let devFilter = 'all';
  let tab = 'home';
  let blockTitles = [];
  // 시각 자극 '이펙트' 편집 영상 (보호자님이 알려 준 영상에서 모은 표시 단어, 아이 앱 기본값과 같음)
  const DEFAULT_WORDS = ['effects', 'effect', 'fx', 'csupo', 'klasky', 'preview 2', 'sponsored by', 'hypercubed',
    'in confusion', 'low voice', 'crying effect', 'avs edit', 'deepfake', 'mokou', 'vocoded', 'more mobile', 'i killed'];
  // 보호자님이 보내 준 시각 자극 영상의 채널 (처음 '확인해 볼 채널' 목록에 보여 줌)
  const SEED_SUSPECTS = [
    { channel: 'Ryer Sky', titles: ['October 4, 2026', 'September 12, 2026'], reason: '보호자님이 보낸 영상 (제목이 날짜뿐)' },
    { channel: 'James rexson effects', titles: ['Shape show intro effects in low voice + I killed x', 'Shape show intro effects in G major 16'], reason: '보호자님이 보낸 영상' },
    { channel: 'The Tseh Show', titles: ['I am sega quad'], reason: '보호자님이 보낸 영상' },
    { channel: 'Bryam Vergara', titles: ['49 shapes song'], reason: '보호자님이 보낸 영상' },
    { channel: 'Kalaivani Raghavan', titles: ['The Shapes Show Intro U Major'], reason: '보호자님이 보낸 영상' },
    { channel: 'Backwere', titles: ['I KILLED Dinosaur Train Theme Song'], reason: '보호자님이 보낸 영상' },
    { channel: 'YakelsJaded', titles: ['Sonic 1 intro effects!'], reason: '보호자님이 보낸 영상' },
    { channel: 'Kids songs', titles: ['shape song more mobile++++ effect'], reason: '보호자님이 보낸 영상 (채널 이름이 흔해서 다른 영상도 확인해 보세요)' }
  ];
  let blockWords = [...DEFAULT_WORDS], blockChannels = [], blockPatterns = true, blockDismissed = [];
  // 자동 막기: 아이 앱이 확실한 이상 채널을 autoChannels에 더함 (보호 채널은 빼고)
  const DEFAULT_PROTECT = ['AniBox', '뽀로로', 'Pororo', '아이쿠', 'IKOOO', 'Cocomelon', 'Peppa', '페파피그', 'Sonic Central', 'Nintendo', '브레드이발소', '타요', 'Tayo', '핑크퐁', 'Pinkfong'];
  let blockAuto = [], blockProtect = [...DEFAULT_PROTECT], blockAutoOn = true, blockUnlearn = [];
  let learned = null; // 밤 분석이 배운 기준 (todak-data/patterns/learned.json)
  let suspects = {};
  let showAll = false;
  let catOpen = null; // 요약 칸을 눌러 펼친 종류
  const isQuietLabel = (l) => !!l && !['소리 지름', '울음', '미분류'].includes(l); // 하나하나 볼 필요 없는 소리
  let tokenDoc = null;
  let dataDoc = null;
  let reports = [];
  let dataCheckMsg = null;
  let tokenCheckMsg = null;
  const normTitle = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const isBlocked = (t) => blockTitles.some((b) => normTitle(b) === normTitle(t));

  const sortedDevices = () => Object.entries(devices).sort((a, b) => (b[1].device || '').localeCompare(a[1].device || ''));
  const isDistress = (e) => e.kind === 'burst' && (e.label === '소리 지름' || e.label === '울음');

  // ---------------- 로그인 ----------------
  $('loginBtn').onclick = async () => {
    const email = $('email').value.trim(), pw = $('pw').value;
    $('loginErr').textContent = '';
    if (!email || !pw) { $('loginErr').textContent = '이메일과 비밀번호를 넣어 주세요.'; return; }
    try { await authMod.signInWithEmailAndPassword(auth, email, pw); }
    catch (e) { $('loginErr').textContent = '로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.'; }
  };
  $('pw').addEventListener('input', () => ($('loginErr').textContent = ''));
  $('logout').onclick = () => { if (confirm('로그아웃할까요?')) authMod.signOut(auth); };

  authMod.onAuthStateChanged(auth, (user) => {
    unsub.forEach((u) => u());
    unsub = [];
    show($('login'), !user);
    show($('app'), !!user);
    show($('nav'), !!user);
    show($('savebar'), !!user && tab === 'settings');
    if (!user) return;
    $('who').textContent = `${user.email}(으)로 로그인했어요.`;
    unsub.push(fs.onSnapshot(fs.collection(db, `${fam}/status`), (snap) => {
      devices = {};
      snap.forEach((d) => { if (d.data().deviceId) devices[d.id] = d.data(); });
      renderAll();
      renderPushInfo();
    }));
    // 기록: 어제·오늘만 실시간으로 (열 때마다 많이 읽지 않게). '최근 7일'을 볼 때만 그 이전을 한 번 읽음.
    liveFrom = startOfDay(1);
    const q = fs.query(fs.collection(db, `${fam}/events`), fs.where('time', '>=', liveFrom), fs.orderBy('time', 'desc'), fs.limit(400));
    unsub.push(fs.onSnapshot(q, (snap) => {
      liveEvents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      mergeEvents();
      renderDevices();
      renderRecords();
    }, () => { $('events').innerHTML = '<p class="err">기록을 불러오지 못했어요. (Firebase 하루 한도를 넘었으면 오후 4~5시에 풀려요)</p>'; }));
    cleanOldCommands();
    unsub.push(fs.onSnapshot(fs.doc(db, `${fam}/config/block`), (snap) => {
      const d = snap.exists() ? snap.data() : {};
      const lines = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);
      blockTitles = lines(d.titles);
      // 단어·채널·규칙이 아직 저장된 적 없으면 아이 앱과 같은 기본값
      blockWords = d.words === undefined ? [...DEFAULT_WORDS] : lines(d.words);
      blockChannels = lines(d.channels);
      blockPatterns = d.patterns === undefined ? true : String(d.patterns) !== '0';
      blockDismissed = lines(d.dismissed);
      blockAuto = lines(d.autoChannels);
      blockProtect = d.protect === undefined ? [...DEFAULT_PROTECT] : lines(d.protect);
      blockAutoOn = d.autoBlock === undefined ? true : String(d.autoBlock) !== '0';
      blockUnlearn = lines(d.unlearn);
      renderSuspects();
      renderBlockList();
      renderRecords();
    }, () => {}));
    unsub.push(fs.onSnapshot(fs.query(fs.collection(db, `${fam}/suspects`), fs.orderBy('lastAt', 'desc'), fs.limit(40)), (snap) => {
      suspects = {};
      snap.forEach((d) => { suspects[d.id] = d.data(); });
      renderSuspects();
    }, () => {}));
    unsub.push(fs.onSnapshot(fs.doc(db, `${fam}/config/data`), (snap) => {
      dataDoc = snap.exists() ? snap.data() : null;
      renderDataState();
      loadLearned();
    }, () => {}));
    unsub.push(fs.onSnapshot(fs.query(fs.collection(db, `${fam}/reports`), fs.orderBy('date', 'desc'), fs.limit(14)), (snap) => {
      reports = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderReports();
    }, () => {}));
    unsub.push(fs.onSnapshot(fs.doc(db, `${fam}/config/update`), (snap) => {
      tokenDoc = snap.exists() ? snap.data() : null;
      renderTokenState();
    }, () => {}));
    updatePushUi();
  });

  // ---------------- 탭 ----------------
  document.querySelectorAll('#nav .tabs button').forEach((b) => {
    b.onclick = () => {
      tab = b.dataset.tab;
      document.querySelectorAll('#nav .tabs button').forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('[data-panel]').forEach((p) => show(p, p.dataset.panel === tab));
      show($('savebar'), tab === 'settings');
      window.scrollTo(0, 0);
      if (tab === 'settings' && !dirty) fillForm();
    };
  });

  function renderAll() {
    renderDevices();
    renderRecords();
    renderTargetSeg();
    renderUpdList();
    renderDataList();
    if (!dirty) fillForm(); else { countDiffs = renderDiffs(); updateGot(); }
    if (pending) renderApply();
  }
  setInterval(renderDevices, 30000);

  // ---------------- 홈: 기기 카드 ----------------
  function todayCount(id) {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    return events.filter((e) => e.deviceId === id && Number(e.time) >= from.getTime() && isDistress(e)).length;
  }
  // 기기가 알려 준 보고 간격(화면 켜짐 1분, 꺼짐 5분) + 2분 여유 안에 소식이 있으면 연결된 것
  function isFresh(s) {
    const every = Number(s.hbEvery || 60) * 1000;
    return Date.now() - Number(s.time || 0) < every + 120000;
  }
  function stateOf(s) {
    const fresh = isFresh(s);
    const br = Number(s.breakRemainingSec || 0);
    if (!fresh) {
      const mins = Math.max(3, Math.round((Date.now() - Number(s.time || 0)) / 60000));
      const when = mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 전` : `${Math.floor(mins / 1440)}일 전`;
      // 새 버전을 받거나 설치하는 중이면 잠깐 소식이 끊길 수 있다 (설치하면 앱이 다시 켜짐)
      if (/받는 중|설치 중/.test(s.update || '') && mins < 30) return ['warn', `업데이트 중 · ${when} 소식`];
      return ['bad', `연결 끊김 · ${when} 소식`];
    }
    if (br > 0) return ['rest', `쉬는 시간 ${Math.ceil(br / 60)}분 남음`];
    if (s.screenOn === false) return ['idle', `화면 꺼짐 · ${ago(Number(s.time || 0))} 소식`];
    if (s.running) return ['ok', '● 지켜보는 중'];
    if (s.auto) return ['warn', '잠시 대기'];
    return ['idle', s.guard ? '보호 기능만 켜짐' : '꺼짐'];
  }

  const cards = {};
  function renderDevices() {
    const box = $('devices');
    const list = sortedDevices();
    show($('allCard'), list.length > 1);
    if (!list.length) {
      box.replaceChildren(Object.assign(el('section', 'card'), { innerHTML: '<h2>아이 기기</h2><p class="muted" style="margin:0">아직 연결된 기기가 없어요. 아이 기기의 토닥 앱에서 [연결]을 해 주세요.</p>' }));
      for (const k of Object.keys(cards)) delete cards[k];
      return;
    }
    if (box.querySelector('section:not([data-dev])')) box.replaceChildren();
    for (const [id, s] of list) {
      if (!cards[id]) cards[id] = makeCard(id);
      const c = cards[id];
      if (c.root.parentNode !== box) box.append(c.root);
      const [cls, text] = stateOf(s);
      c.name.textContent = s.device || '기기';
      c.chip.className = 'chip ' + cls;
      c.chip.textContent = text;
      const n = todayCount(id);
      c.big.textContent = n > 0 ? `오늘 소리 지름 ${n}번` : '오늘 조용해요';
      const bits = [];
      // 볼륨 제한 상태
      let cur = {};
      try { cur = JSON.parse(s.settings || '{}'); } catch (e) {}
      const fresh = isFresh(s);
      const vol = Number(s.volume), cap = Number(s.volCap ?? cur.volBaseMax ?? 100);
      if (s.volume === undefined) c.vol.textContent = '';
      else if (s.reducing) c.vol.textContent = `🔉 소리 지름으로 ${cap}%까지 줄인 상태 · 지금 ${vol}% ${vol > cap ? '⚠' : '✓'}`;
      else if (cap < 100) c.vol.textContent = `🔊 최대 ${cap}% · 지금 ${vol}% ${vol > cap ? '⚠ 제한을 넘었어요' : '✓'}`;
      else c.vol.textContent = `🔊 볼륨 ${vol}% · 최대 제한 없음`;
      c.vol.className = fresh && s.volume !== undefined && vol > cap ? 'err' : 'muted';
      if (s.battery >= 0) bits.push(`배터리 ${s.battery}%${s.charging ? ' ⚡' : ''}`);
      bits.push(`${ago(Number(s.time || 0))} 소식`);
      if (fresh && /받는 중|설치 중/.test(s.update || '')) bits.push(`⬆ ${s.update}`);
      if (s.pushResult) bits.push(`🔔 마지막 알림 ${s.pushResult}`);
      c.sub.textContent = bits.join(' · ');
      // 소식이 끊겼으면 영상 줄은 '마지막 소식 때' 것이라고 밝힘
      const ytLine = s.youtube && !s.youtube.includes('없음') ? `${fresh ? '' : '(마지막 소식 때) '}▶ ${s.youtube}` : '';
      const brLine = s.browserSpeed ? `🌐 앱별 배속 확인: ${s.browserSpeed}` : '';
      c.yt.style.whiteSpace = 'pre-line';
      c.yt.textContent = [ytLine, brLine].filter(Boolean).join('\n');
      c.warn.textContent = [
        !s.auto && s.autoConsent === false ? '⚠ 이 기기는 지켜보기를 기기에서 직접 켜야 해요.' : '',
        (s.update || '').includes('확인 필요') ? '⚠ 업데이트 확인 창이 떠 있어요. 기기에서 [업데이트]를 눌러 주세요.' : '',
        s.readErr ? `⚠ 아이 기기가 설정·명령을 못 읽고 있어요: ${s.readErr}` : ''
      ].filter(Boolean).join('\n');
      c.warn.style.whiteSpace = 'pre-line';
      c.mon.textContent = s.auto ? '끄기' : '지켜보기 켜기';
      c.mon.className = s.auto ? 'btn' : 'btn primary';
      c.brk.textContent = Number(s.breakRemainingSec || 0) > 0 ? '쉬는 시간 풀기' : '쉬는 시간';
    }
    for (const id of Object.keys(cards)) if (!devices[id]) { cards[id].root.remove(); delete cards[id]; }
  }

  function makeCard(id) {
    const root = el('section', 'card');
    root.dataset.dev = id;
    const head = el('div', 'dhead');
    const name = el('b');
    const chip = el('span', 'chip');
    head.append(name, chip);
    const big = el('div', 'big');
    const sub = el('div', 'muted');
    const volLine = el('div', 'muted');
    const yt = el('div', 'muted');
    const warn = el('div', 'err');
    const row = el('div', 'row');
    const vol = el('button', 'btn', '볼륨 되돌리기');
    vol.onclick = () => sendCommand('volume_reset', [id], '볼륨 되돌리기', devices[id]?.device);
    const brk = el('button', 'btn', '쉬는 시간');
    brk.onclick = () => {
      const on = Number(devices[id]?.breakRemainingSec || 0) > 0;
      if (on) sendCommand('break_end', [id], '쉬는 시간 풀기', devices[id]?.device);
      else askBreak([id], devices[id]?.device || '기기');
    };
    const mon = el('button', 'btn', '끄기');
    mon.onclick = () => {
      const on = !!devices[id]?.auto;
      if (on && !confirm(`${devices[id]?.device || '기기'}의 지켜보기(녹화·소리 감지)를 끌까요?\n최대 볼륨과 동영상 빨리 감기 막기는 계속 작동해요.`)) return;
      sendCommand(on ? 'monitor_off' : 'monitor_on', [id], on ? '지켜보기 끄기' : '지켜보기 켜기', devices[id]?.device);
    };
    row.append(vol, brk, mon);
    root.append(head, big, volLine, sub, yt, warn, row);
    return { root, name, chip, big, sub, vol: volLine, yt, warn, mon, brk };
  }

  // 쉬는 시간 길이 고르기 (1 · 3 · 5분)
  function askBreak(ids, name) {
    $('sheetTitle').textContent = `${name} 쉬는 시간`;
    show($('sheet'), true);
    const close = () => show($('sheet'), false);
    $('sheetCancel').onclick = close;
    $('sheet').onclick = (e) => { if (e.target === $('sheet')) close(); };
    $('sheetMins').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        close();
        const m = Number(b.dataset.m);
        sendCommand('break_start', ids, `쉬는 시간 ${m}분`, name, null, m);
      };
    });
  }

  // 새 버전(받은편지함) 기기: inbox/{기기} 문서 하나에 합쳐 넣는다 → 기기는 그 문서 하나만 읽음 (Firebase 읽기 절약)
  // 옛 버전 기기: 예전처럼 commands에 하나씩
  const inboxDoc = (id) => fs.doc(db, `${fam}/inbox/${id}`);
  const newCmdId = () => `c${Date.now()}${Math.floor(Math.random() * 1000)}`;
  async function sendCommand(type, ids, label, name, json, minutes = 5) {
    if (!ids.length) { toast('연결된 기기가 없어요.'); return false; }
    try {
      const by = auth.currentUser?.email || '보호자';
      for (const target of ids) {
        if (type === 'settings' && devices[target]?.inbox && json) {
          // 바꾼 설정은 want 칸에 합쳐 넣음 (기기가 꺼져 있다 켜져도 적용됨)
          await fs.setDoc(inboxDoc(target), { want: JSON.parse(json), wantBy: by, wantAt: Date.now() }, { merge: true });
          continue;
        }
        const cmd = { type, target, minutes, by, time: Date.now() };
        if (json) cmd.json = json;
        if (devices[target]?.inbox) await fs.setDoc(inboxDoc(target), { cmds: { [newCmdId()]: cmd } }, { merge: true });
        else await fs.addDoc(fs.collection(db, `${fam}/commands`), cmd);
      }
      const slow = ids.some((id) => devices[id]?.inbox);
      toast(`${name || '모든 기기'}에 '${label}'을 보냈어요. ${slow ? '1분' : '20초'} 안에 적용돼요.`);
      return true;
    } catch (e) {
      toast('보내지 못했어요. 인터넷 연결을 확인해 주세요.');
      return false;
    }
  }
  // 옛 명령함 정리: 하루 넘게 남은 명령 지우기 (하루 한 번)
  async function cleanOldCommands() {
    try {
      const key = 'todak_cmd_clean';
      if (Date.now() - Number(localStorage.getItem(key) || 0) < 86400000) return;
      localStorage.setItem(key, String(Date.now()));
      const q = fs.query(fs.collection(db, `${fam}/commands`), fs.where('time', '<', Date.now() - 86400000), fs.limit(30));
      const snap = await fs.getDocs(q);
      await Promise.all(snap.docs.map((d) => fs.deleteDoc(d.ref)));
    } catch (e) { /* 다음에 */ }
  }
  document.querySelectorAll('button[data-all]').forEach((b) => {
    b.onclick = () => {
      const t = b.dataset.all;
      if (t === 'break_start') { askBreak(Object.keys(devices), '모든 기기'); return; }
      if (t === 'monitor_off' && !confirm('모든 기기의 지켜보기를 끌까요?')) return;
      sendCommand(t, Object.keys(devices), b.textContent, '모든 기기');
    };
  });

  // ---------------- 기록 ----------------
  document.querySelectorAll('#daySeg button').forEach((b) => {
    b.onclick = () => {
      days = Number(b.dataset.days);
      document.querySelectorAll('#daySeg button').forEach((x) => x.classList.toggle('on', x === b));
      if (days > 2) loadOlder();
      renderRecords();
    };
  });

  function renderRecords() {
    // 기기 필터
    const list = sortedDevices();
    const opts = [['all', '전체'], ...list.map(([id, s]) => [id, s.device || id])];
    if (!opts.some(([id]) => id === devFilter)) devFilter = 'all';
    const seg = $('devSeg');
    seg.replaceChildren();
    show(seg, list.length > 1);
    for (const [id, name] of opts) {
      const b = el('button', id === devFilter ? 'on' : '', name);
      b.onclick = () => { devFilter = id; renderRecords(); };
      seg.append(b);
    }
    // 요약
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
    const inRange = events.filter((e) => Number(e.time) >= from.getTime() && (devFilter === 'all' || e.deviceId === devFilter));
    // 폰과 태블릿이 같은 방에서 같은 소리를 2초 안에 함께 기록하면 한 번으로 센다 (전체 보기일 때)
    const merged = (list) => {
      if (devFilter !== 'all') return list;
      const keep = [];
      for (const e of [...list].sort((a, b) => Number(a.time) - Number(b.time))) {
        if (keep.some((x) => x.deviceId !== e.deviceId && Math.abs(Number(x.time) - Number(e.time)) <= 2000)) continue;
        keep.push(e);
      }
      return keep;
    };
    const DEDUPE = new Set(['distress', 'positive']);
    const pick = (key, f) => (DEDUPE.has(key) ? merged(inRange.filter(f)) : inRange.filter(f));
    let dupN = 0;
    const stats = [
      ['distress', '소리 지름·울음', isDistress],
      ['positive', '웃음·신남', (e) => e.kind === 'burst' && (e.label === '웃음' || e.label === '신남')],
      ['volume', '볼륨 줄임', (e) => e.kind === 'volume'],
      ['break', '쉬는 시간', (e) => e.kind === 'break' || e.kind === 'calm'],
      ['youtube', '배속·막은 영상', (e) => e.kind === 'speed' || e.kind === 'block' || e.kind === 'autoblock'],
      ['install', '새 앱 설치·삭제', (e) => e.kind === 'install' || e.kind === 'uninstall']
    ];
    const g = $('sumGrid');
    g.replaceChildren();
    for (const [key, k, f] of stats) {
      const n = pick(key, f).length;
      if (key === 'distress') dupN = inRange.filter(f).length - n;
      const d = el('button', `stat${catOpen === key ? ' on' : ''}`);
      d.append(el('span', '', k), el('b', '', n));
      d.onclick = () => { catOpen = catOpen === key ? null : key; renderRecords(); };
      g.append(d);
    }
    const open = stats.find(([key]) => key === catOpen);
    renderCat(open ? { title: open[1], list: pick(open[0], open[2]) } : null);
    $('dupLine').textContent = dupN > 0 ? `폰과 태블릿이 같은 소리를 함께 기록한 ${dupN}번은 한 번으로 셌어요.` : '';
    // 그 외 큰 소리: 아이 앱이 날짜별 숫자로만 보낸 것 + 예전에 하나씩 기록된 것
    const other = {};
    const dayKeys = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(); d.setDate(d.getDate() - i);
      dayKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
    for (const [id, st] of list) {
      if (devFilter !== 'all' && devFilter !== id) continue;
      let o = {};
      try { o = JSON.parse(st.otherLoud || '{}'); } catch (e) {}
      for (const k of dayKeys) for (const [lab, n] of Object.entries(o[k] || {})) other[lab] = (other[lab] || 0) + Number(n);
    }
    for (const e of inRange) if (e.kind === 'burst' && isQuietLabel(e.label) && e.label !== '웃음' && e.label !== '신남') other[e.label] = (other[e.label] || 0) + 1;
    const otherTotal = Object.values(other).reduce((a, b) => a + b, 0);
    $('otherLine').textContent = otherTotal
      ? `그 외 큰 소리 ${otherTotal}번 (${Object.entries(other).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ')}) · 영상·기록 없이 숫자만 세요`
      : '';
    // 앱별
    const byApp = {};
    for (const e of inRange) {
      if (e.kind !== 'burst') continue;
      const k = e.app || '알 수 없음';
      byApp[k] = byApp[k] || [0, 0];
      if (isDistress(e)) byApp[k][0]++;
      if (e.label === '웃음' || e.label === '신남') byApp[k][1]++;
    }
    const rows = Object.entries(byApp).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).slice(0, 10);
    const tb = $('appTable');
    tb.replaceChildren();
    if (!rows.length) { const tr = el('tr'); const td = el('td', 'muted', '기록이 없어요'); td.colSpan = 3; tr.append(td); tb.append(tr); }
    for (const [name, [d, l]] of rows) {
      const tr = el('tr');
      tr.append(el('td', '', name), el('td', 'n', d), el('td', 'n', l));
      tb.append(tr);
    }
    // 시간대별
    const hours = new Array(24).fill(0);
    for (const e of inRange) if (isDistress(e)) hours[new Date(Number(e.time)).getHours()]++;
    const hmax = Math.max(1, ...hours);
    const hc = $('hourChart');
    hc.replaceChildren();
    hours.forEach((v, h) => {
      const bar = el('div', v ? '' : 'zero');
      bar.style.height = v ? `${Math.max(6, Math.round((v / hmax) * 100))}%` : '2px';
      bar.title = `${h}시 ${v}번`;
      hc.append(bar);
    });
    // 직전에 보던 영상
    const byTitle = {};
    for (const e of inRange) if (isDistress(e) && e.title) byTitle[e.title] = (byTitle[e.title] || 0) + 1;
    const tl = $('titleList');
    tl.replaceChildren();
    const trows = Object.entries(byTitle).sort((a, b) => b[1] - a[1]).slice(0, 7);
    if (!trows.length) tl.append(el('p', 'muted', '아직 영상 제목이 있는 기록이 없어요. (아이 앱 2.0.21부터 기록돼요)'));
    for (const [title, n] of trows) tl.append(titleRow(title, `${n}번`));
    renderSensRec();
    // 집 영상 버튼
    const hb = $('homeBtns');
    hb.replaceChildren();
    for (const [, s] of list) {
      const b = el('button', 'btn', `${s.device || '기기'} 영상`);
      b.onclick = () => {
        if (!s.homeUrl) { $('homeMsg').textContent = `${s.device || '기기'}이(가) 와이파이에 연결돼 있지 않아요.`; return; }
        $('homeMsg').textContent = '열리지 않으면 같은 와이파이인지, 기기 화면이 켜져 있는지 확인해 주세요.';
        window.open(s.homeUrl, '_blank');
      };
      hb.append(b);
    }
    renderEvents();
  }

  const KIND = {
    event: '🎬 소리 감지 · 영상 저장', volume: '🔉 볼륨 줄임', calm: '▶ 좋아하는 영상으로 바꿈 (예전 기능)',
    break: '🌙 쉬는 시간', speed: '⏩ 빨리 감기 막음', install: '★ 새 앱 설치', uninstall: '🗑 앱 삭제', block: '⏭ 막은 영상 건너뜀', suspect: '🔎 확인해 볼 채널 발견', autoblock: '🚫 이상 채널 자동 막기', report: '📋 Claude 리포트 도착'
  };

  // 영상 제목 한 줄 + [막기]/[풀기]
  function titleRow(title, right) {
    const r = el('div', 'trow');
    r.append(el('div', 'tt', title));
    if (right) r.append(el('span', 'cnt', right));
    const on = isBlocked(title);
    const b = el('button', on ? 'sbtn danger' : 'sbtn', on ? '막힘 · 풀기' : '막기');
    b.onclick = () => toggleBlock(title);
    r.append(b);
    return r;
  }
  // 단어·채널·규칙은 함께 저장 (합치기: 다른 칸은 그대로)
  async function saveBlockCfg(extra) {
    try {
      await fs.setDoc(fs.doc(db, `${fam}/config/block`), {
        words: blockWords.join('\n'), channels: blockChannels.join('\n'), patterns: blockPatterns ? '1' : '0',
        dismissed: blockDismissed.join('\n'), protect: blockProtect.join('\n'),
        autoBlock: blockAutoOn ? '1' : '0', unlearn: blockUnlearn.join('\n'),
        ...extra, by: auth.currentUser?.email || '', time: Date.now()
      }, { merge: true });
      return true;
    } catch (e) { toast('저장하지 못했어요. 인터넷 연결을 확인해 주세요.'); return false; }
  }
  const saveBlock = (list) => saveBlockCfg({ titles: list.join('\n') });
  async function toggleBlock(title) {
    if (isBlocked(title)) {
      if (await saveBlock(blockTitles.filter((b) => normTitle(b) !== normTitle(title)))) toast('막기를 풀었어요.');
    } else {
      if (!confirm(`이 영상을 막을까요?\n\n${title}\n\n나오면 다음 영상으로 넘기거나 멈춰요. 10분 안에 모든 기기에 적용돼요.`)) return;
      if (await saveBlock([...blockTitles, title])) toast('막았어요. 10분 안에 모든 기기에 적용돼요.');
    }
  }
  function renderChips(boxId, list, onRemove, tagOf) {
    const box = $(boxId);
    box.replaceChildren();
    if (!list.length) { box.append(el('span', 'muted', '없어요')); return; }
    for (const w of list) {
      const ch = el('span', 'wchip', w);
      const tag = tagOf ? tagOf(w) : '';
      if (tag) { ch.classList.add('auto'); ch.append(el('em', 'ctag', tag)); }
      const x = el('button', '', '×');
      x.setAttribute('aria-label', `${w} 빼기`);
      x.onclick = () => onRemove(w);
      ch.append(x);
      box.append(ch);
    }
  }
  const sameWord = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  $('blockWordAdd').onclick = async () => {
    const w = $('blockWordIn').value.trim();
    if (w.replace(/[^\p{L}\p{N}]/gu, '').length < 2) { toast('두 글자 이상 넣어 주세요.'); return; }
    if (blockWords.some((x) => sameWord(x, w))) { toast('이미 있어요.'); return; }
    blockWords = [...blockWords, w];
    if (await saveBlockCfg({})) { $('blockWordIn').value = ''; toast(`'${w}'이 들어간 채널을 찾아 알려 드려요.`); }
  };
  $('blockChAdd').onclick = async () => {
    const w = $('blockChIn').value.trim();
    if (!w) return;
    if (blockChannels.some((x) => sameWord(x, w))) { toast('이미 있어요.'); return; }
    blockChannels = [...blockChannels, w];
    blockDismissed = blockDismissed.filter((x) => ckey(x) !== ckey(w));
    if (await saveBlockCfg({})) { $('blockChIn').value = ''; toast(`'${w}' 채널을 막았어요. 10분 안에 적용돼요.`); }
  };
  $('blockTitleAdd').onclick = async () => {
    const t = $('blockTitleIn').value.trim();
    if (!t) return;
    if (isBlocked(t)) { toast('이미 막았어요.'); return; }
    if (await saveBlock([...blockTitles, t])) { $('blockTitleIn').value = ''; toast('막았어요. 10분 안에 모든 기기에 적용돼요.'); }
  };
  $('blockPatterns').onchange = async (ev) => {
    blockPatterns = ev.target.checked;
    if (await saveBlockCfg({})) toast(blockPatterns ? '날짜 제목·Major 편집도 찾아요.' : '날짜 제목·Major 편집은 찾지 않아요.');
  };
  $('blockAutoOn').onchange = async (ev) => {
    blockAutoOn = ev.target.checked;
    if (await saveBlockCfg({})) toast(blockAutoOn ? '확실한 이상 채널은 자동으로 막아요.' : '자동으로 막지 않고 알려만 드려요.');
  };
  $('blockProtectAdd').onclick = async () => {
    const w = $('blockProtectIn').value.trim();
    if (!w) return;
    if (blockProtect.some((x) => sameWord(x, w))) { toast('이미 있어요.'); return; }
    blockProtect = [...blockProtect, w];
    if (await saveBlockCfg({})) { $('blockProtectIn').value = ''; toast(`'${w}'는 자동으로 막지 않아요.`); }
  };
  // 밤 분석이 배운 기준 읽기 (보관함 토큰으로, 하루 한 번 바뀜)
  let learnedLoadedAt = 0;
  async function loadLearned(force) {
    const tok = dataDoc && dataDoc.githubToken;
    if (!tok || (!force && Date.now() - learnedLoadedAt < 30 * 60_000)) { renderLearned(); return; }
    learnedLoadedAt = Date.now();
    try {
      const r = await fetch(`https://api.github.com/repos/${DATA_REPO}/contents/patterns/learned.json`, {
        headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
      learned = r.status === 200 ? await r.json() : (r.status === 404 ? { words: [], protect: [] } : learned);
    } catch (e) { /* 다음에 다시 */ }
    renderLearned();
  }
  function renderLearned() {
    const box = $('learnedWords');
    if (!box) return;
    const words = ((learned && learned.words) || []).filter((w) => !inList(blockUnlearn, w));
    const prot = ((learned && learned.protect) || []).filter((w) => !inList(blockProtect, w));
    const ev = (learned && learned.evidence) || {};
    if (!learned) { box.replaceChildren(el('span', 'muted', (dataDoc && dataDoc.githubToken) ? '불러오는 중…' : '보관함 토큰이 있어야 보여요.')); }
    else renderChips('learnedWords', words, async (w) => {
      const ex = (ev[w] || []).slice(0, 2).join('\n');
      if (!confirm(`'${w}'를 기준에서 뺄까요?${ex ? `\n\n배운 근거:\n${ex}` : ''}\n\n빼면 다시 배우지 않아요.`)) return;
      blockUnlearn = [...blockUnlearn.filter((x) => ckey(x) !== ckey(w)), w];
      if (await saveBlockCfg({})) toast('뺐어요. 다시 배우지 않아요.');
    }, (w) => ((learned.newWords || []).includes(w) ? '새로' : ''));
    const pbox = $('learnedProtect');
    show(pbox.parentElement, prot.length > 0);
    pbox.replaceChildren();
    for (const w of prot) {
      const ch = el('span', 'wchip', w);
      const b = el('button', '', '＋');
      b.setAttribute('aria-label', `${w} 보호 채널로`);
      b.onclick = async () => {
        blockProtect = [...blockProtect, w];
        if (await saveBlockCfg({})) toast(`'${w}'를 보호 채널로 넣었어요.`);
      };
      ch.append(b);
      pbox.append(ch);
    }
    const up = $('learnedUpdated');
    if (up) up.textContent = learned && learned.updated ? `마지막 분석 ${learned.updated}` : '';
  }
  const ckey = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const inList = (list, ch) => list.some((x) => ckey(x) === ckey(ch));
  async function blockChannel(ch) {
    if (!confirm(`'${ch}' 채널의 영상을 모두 막을까요?\n\n나오면 다음 영상으로 넘기거나 멈춰요. 10분 안에 모든 기기에 적용돼요.`)) return;
    blockChannels = [...blockChannels.filter((x) => ckey(x) !== ckey(ch)), ch];
    blockDismissed = blockDismissed.filter((x) => ckey(x) !== ckey(ch));
    if (await saveBlockCfg({})) toast(`'${ch}' 채널을 막았어요.`);
    renderSuspects();
  }
  async function dismissChannel(ch) {
    blockDismissed = [...blockDismissed.filter((x) => ckey(x) !== ckey(ch)), ch];
    if (await saveBlockCfg({})) toast(`'${ch}'는 다시 알리지 않을게요.`);
    renderSuspects();
  }
  // 확인해 볼 채널: 아이 기기가 찾은 것 + 보호자님이 보낸 영상의 채널 (막았거나 괜찮다고 한 것은 뺌)
  function pendingSuspects() {
    const map = {};
    for (const s of SEED_SUSPECTS) map[ckey(s.channel)] = { ...s, seed: true };
    for (const d of Object.values(suspects)) {
      if (!d.channel) continue;
      const k = ckey(d.channel);
      const prev = map[k];
      const titles = String(d.titles || '').split('\n').filter(Boolean);
      map[k] = { channel: d.channel, titles: prev ? [...new Set([...titles, ...prev.titles])] : titles,
        reason: d.reason || '', count: Number(d.count || titles.length), lastAt: Number(d.lastAt || 0), device: d.device || '', app: d.app || '' };
    }
    return Object.values(map).filter((x) => !inList(blockChannels, x.channel) && !inList(blockAuto, x.channel) && !inList(blockDismissed, x.channel))
      .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  }
  function renderSuspects() {
    const list = pendingSuspects();
    const box = $('suspectList');
    if (box) {
      box.replaceChildren();
      if (!list.length) box.append(el('p', 'muted', '지금은 확인할 채널이 없어요.'));
      for (const x of list) {
        const d = el('div', 'susp');
        d.append(el('div', 'nm', x.channel));
        const meta = [x.reason, x.count ? `영상 ${x.count}개` : '', x.device, x.lastAt ? ago(x.lastAt) : ''].filter(Boolean).join(' · ');
        d.append(el('div', 'muted', meta));
        const ul = el('ul');
        for (const t of x.titles.slice(0, 3)) ul.append(el('li', '', t));
        d.append(ul);
        const row = el('div', 'row');
        row.style.marginTop = '0';
        const b1 = el('button', 'sbtn danger', '채널 막기');
        b1.onclick = () => blockChannel(x.channel);
        const b2 = el('button', 'sbtn', '괜찮아요');
        b2.onclick = () => dismissChannel(x.channel);
        row.append(b1, b2);
        d.append(row);
        box.append(d);
      }
    }
    const home = $('suspectHome');
    if (home) {
      show(home, list.length > 0);
      $('suspectN').textContent = list.length ? `${list.length}개` : '';
      $('suspectHomeText').textContent = list.slice(0, 3).map((x) => x.channel).join(', ') + (list.length > 3 ? ' …' : '');
    }
  }
  $('suspectGo').onclick = () => {
    document.querySelector('#nav button[data-tab=settings]').click();
    setTimeout(() => $('suspectHead').scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };
  function renderBlockList() {
    renderChips('blockWords', blockWords, async (w) => {
      if (!confirm(`'${w}' 단어를 기준에서 뺄까요?`)) return;
      blockWords = blockWords.filter((x) => x !== w);
      if (await saveBlockCfg({})) toast('뺐어요.');
    });
    // 자동으로 막은 채널: 풀면 '괜찮은 채널'로 기억해서 다시 자동으로 막지 않음
    const autoOnly = blockAuto.filter((x) => !inList(blockChannels, x) && !inList(blockDismissed, x));
    renderChips('blockChannels', [...blockChannels, ...autoOnly], async (w) => {
      if (inList(autoOnly, w)) {
        if (!confirm(`'${w}'는 자동으로 막은 채널이에요. 풀까요?\n\n풀면 앞으로 이 채널은 자동으로 막지 않아요.`)) return;
        blockAuto = blockAuto.filter((x) => ckey(x) !== ckey(w));
        blockDismissed = [...blockDismissed.filter((x) => ckey(x) !== ckey(w)), w];
        if (await saveBlockCfg({ autoChannels: blockAuto.join('\n') })) toast('풀었어요. 다시 자동으로 막지 않아요.');
        return;
      }
      if (!confirm(`'${w}' 채널 막기를 풀까요?`)) return;
      blockChannels = blockChannels.filter((x) => x !== w);
      if (await saveBlockCfg({})) toast('뺐어요.');
    }, (w) => inList(autoOnly, w) ? '자동' : '');
    $('blockAutoOn').checked = blockAutoOn;
    renderChips('blockProtect', blockProtect, async (w) => {
      if (!confirm(`'${w}'를 보호 채널에서 뺄까요?\n\n빼면 이상해 보일 때 자동으로 막힐 수 있어요.`)) return;
      blockProtect = blockProtect.filter((x) => x !== w);
      if (await saveBlockCfg({})) toast('뺐어요.');
    });
    renderLearned();
    $('blockPatterns').checked = blockPatterns;
    const box = $('blockList');
    box.replaceChildren();
    if (!blockTitles.length) { box.append(el('p', 'muted', '막은 영상이 없어요.')); return; }
    for (const t of blockTitles) box.append(titleRow(t, null));
  }

  // [맞음]/[아님] 표시: 같은 순간의 '영상 저장' 기록과 '소리' 기록을 함께 표시
  async function setMark(e, mark) {
    const val = e.mark === mark ? '' : mark;
    const pair = events.find((x) => x.id !== e.id && x.deviceId === e.deviceId
      && (e.kind === 'event' ? x.kind === 'burst' : x.kind === 'event')
      && Math.abs(Number(x.time) - Number(e.time)) < 10000);
    try {
      for (const x of pair ? [e, pair] : [e]) {
        await fs.updateDoc(fs.doc(db, `${fam}/events/${x.id}`), { mark: val, markedBy: auth.currentUser?.email || '' });
        x.mark = val;
      }
      // 영상을 보는 중에는 목록을 다시 그리지 않으므로, 누른 버튼만 바로 바꿔 준다
      for (const x of pair ? [e, pair] : [e]) {
        document.querySelectorAll(`button[data-mark-id="${x.id}"]`).forEach((b) => b.classList.toggle('on', b.dataset.markVal === val));
      }
      if (val) toast(val === 'yes' ? '맞음으로 표시했어요.' : '아님으로 표시했어요.');
      renderRecords();
    } catch (err) { toast('저장하지 못했어요.'); }
  }

  // 분류 확인: '소리 지름·울음'으로 분류된 기록 중 보호자가 맞음/아님을 표시한 비율
  function renderSensRec() {
    const box = $('sensRec');
    box.replaceChildren();
    for (const [id, s] of sortedDevices()) {
      const marked = events.filter((e) => e.deviceId === id && e.kind === 'burst' && !isQuietLabel(e.label) && (e.mark === 'yes' || e.mark === 'no'));
      const yes = marked.filter((e) => e.mark === 'yes').length, no = marked.length - yes;
      const r = el('div', 'rec');
      const head = el('div', '', s.device || '기기');
      head.style.fontWeight = '700';
      r.append(head);
      if (!marked.length) r.append(el('div', 'muted', '아직 표시한 기록이 없어요.'));
      else {
        r.append(el('div', '', `표시한 ${marked.length}개 중 맞음 ${yes} · 아님 ${no} (${Math.round((yes / marked.length) * 100)}% 맞음)`));
        if (no >= 3 && no > yes) r.append(el('div', 'muted', '아닌데 소리 지름으로 잡힌 게 많아요. 어떤 소리였는지(예: 게임 비명 효과음) 알려 주시면 분류를 더 엄격하게 바꿔 볼게요.'));
      }
      box.append(r);
    }
  }

  // ---------------- 요약 칸 펼치기 ----------------
  // 같은 기기에서 15초 안에 저장된 영상 기록 (소리·볼륨 기록과 짝)
  function clipFor(e) {
    if (e.kind === 'event') return e;
    let best = null, bestGap = 15001;
    for (const x of events) {
      if (x.kind !== 'event' || x.deviceId !== e.deviceId) continue;
      const gap = Math.abs(Number(x.time) - Number(e.time));
      if (gap < bestGap) { best = x; bestGap = gap; }
    }
    return best;
  }
  function renderCat(sel) {
    const box = $('catList');
    if (openPreview && box.contains(document.querySelector(`[data-pv="${openPreview}"]`))) return; // 영상 재생 중
    box.replaceChildren();
    show(box, !!sel);
    if (!sel) return;
    const multi = Object.keys(devices).length > 1;
    box.append(el('div', 'cathead', `${sel.title} ${sel.list.length}건`));
    if (!sel.list.length) { box.append(el('p', 'muted', '이 기간에는 없어요.')); return; }
    for (const e of [...sel.list].sort((a, b) => Number(b.time) - Number(a.time)).slice(0, 50)) {
      const d = el('div', 'ev');
      const t = el('div', 't');
      if (multi && e.device) t.append(el('span', 'dev', e.device));
      t.append(document.createTextNode(fmtTime(Number(e.time))));
      let text = e.kind === 'burst' ? `🔊 ${e.label}` : (KIND[e.kind] || e.kind);
      if (e.kind === 'volume') text += ` → ${e.label}`;
      if (e.kind === 'speed') text += ` (${e.label})`;
      if (e.kind === 'install' || e.kind === 'uninstall') text += `: ${e.app}`;
      if (e.kind === 'install' && e.label) text += ` (${e.label})`;
      d.append(t, el('div', 'm', text));
      const extra = [e.kind !== 'install' && e.kind !== 'uninstall' ? e.app : '', e.kind === 'block' || e.kind === 'speed' ? '' : (e.title || '')].filter(Boolean);
      if (extra.length) d.append(el('div', 'muted', extra.join(' · ')));
      if (e.kind === 'speed' && e.title) d.append(titleRow(e.title, null));
      if (e.kind === 'block' && e.label) d.append(titleRow(e.label, null));
      else if ((e.kind === 'suspect' || e.kind === 'autoblock') && e.title) d.append(el('div', 'muted', `영상: ${e.title}`));
      if (['burst', 'volume', 'event', 'calm', 'break'].includes(e.kind)) {
        const clip = clipFor(e);
        if (clip) {
          const vb = videoButtons(clip);
          vb.dataset.pv = clip.id;
          d.append(vb.querySelector('button') ? vb : el('div', 'muted', '영상은 아이 기기에 있어요. 집 와이파이에서 기록 탭 [저장 영상 보기]로 볼 수 있어요.'));
        }
        else d.append(el('div', 'muted', '영상 없음 (업데이트 전 기록이거나, 화면이 꺼져 녹화 중이 아니었어요)'));
      }
      box.append(d);
    }
  }

  // ---------------- 영상 보기 ----------------
  const previewCache = {};
  let openPreview = null; // 재생 중인 짧은 영상이 있으면 목록을 다시 그리지 않는다 (20초마다 끊기지 않게)
  function clipIdOf(e) {
    if (e.clipId) return e.clipId;
    const pre = `ev_${e.deviceId}_`;
    return e.id && e.id.startsWith(pre) ? e.id.slice(pre.length) : null;
  }
  function videoButtons(e) {
    const wrap = el('div');
    const row = el('div', 'vbtns');
    const box = el('div', 'pv');
    if (Number(e.preview) > 0) {
      const b = el('button', 'sbtn on', `▶ 바로 보기 (${e.previewSec || 12}초)`);
      b.onclick = () => playPreview(e, box, b);
      row.append(b);
    } else {
      let st = {};
      try { st = JSON.parse(devices[e.deviceId]?.settings || '{}'); } catch (x) {}
      const age = Date.now() - Number(e.time);
      if (e.clipId && st.previewEnabled !== false && age < 3 * 86400000 && age > 0) {
        row.append(el('span', 'muted', st.previewWifiOnly === false ? '짧은 영상 올리는 중…' : '짧은 영상: 아이 기기가 와이파이에 연결되면 올라와요'));
      }
    }
    const home = devices[e.deviceId]?.homeUrl;
    const cid = clipIdOf(e);
    if (home && cid) {
      const h = el('button', 'sbtn', '🏠 집에서 영상 보기');
      h.onclick = () => {
        // 그 영상 하나만 나오는 화면(/w)으로: 소리 난 순간 5초 전부터 바로 재생
        let url;
        // 2.0.27부터 '영상 하나만' 화면(/w)이 있다. 그 전 버전은 목록 화면에서 그 영상으로 이동
        const vn = Number(String(devices[e.deviceId]?.version || '').split('.')[2]);
        if (!(vn >= 27)) {
          window.open(`${home}#e=${encodeURIComponent(cid)}${e.clipPart ? `&p=${e.clipPart}` : ''}`, '_blank');
          toast('아이 기기를 업데이트하면 그 영상만 바로 열려요.');
          return;
        }
        try {
          const u = new URL(home);
          u.pathname = '/w';
          u.searchParams.set('e', cid);
          if (e.clipPart) u.searchParams.set('p', e.clipPart);
          if (e.clipOffset !== undefined) u.searchParams.set('o', e.clipOffset);
          url = u.toString();
        } catch (x) { url = `${home}#e=${encodeURIComponent(cid)}`; }
        window.open(url, '_blank');
        toast('집 와이파이에서 아이 기기 화면이 켜져 있어야 열려요.');
      };
      row.append(h);
    }
    if (row.childElementCount) wrap.append(row);
    wrap.append(box);
    return wrap;
  }
  async function playPreview(e, box, btn) {
    if (box.querySelector('video')) { box.replaceChildren(); openPreview = null; btn.textContent = `▶ 바로 보기 (${e.previewSec || 12}초)`; return; }
    btn.textContent = '불러오는 중…';
    try {
      let url = previewCache[e.id];
      if (!url) {
        const n = Number(e.preview);
        const snaps = await Promise.all([...Array(n).keys()].map((i) => fs.getDoc(fs.doc(db, `${fam}/previews/${e.id}_${i}`))));
        const b64 = snaps.map((sn) => (sn.exists() ? sn.data().data || '' : '')).join('');
        if (!b64) throw new Error('empty');
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        url = previewCache[e.id] = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      }
      const v = el('video');
      v.controls = true; v.playsInline = true; v.autoplay = true; v.src = url;
      v.onerror = () => box.replaceChildren(el('p', 'err', '재생하지 못했어요. 집에서 영상 보기로 확인해 주세요.'));
      box.replaceChildren(v);
      openPreview = e.id;
      btn.textContent = '닫기';
      v.play().catch(() => {});
    } catch (err) {
      btn.textContent = `▶ 바로 보기 (${e.previewSec || 12}초)`;
      toast('영상을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
  }

  function renderEvents(force) {
    if (openPreview && !force) return;
    openPreview = null;
    const box = $('events');
    box.replaceChildren();
    const multi = Object.keys(devices).length > 1;
    const pairOf = (e) => events.find((x) => x.kind === 'burst' && x.deviceId === e.deviceId && Math.abs(Number(x.time) - Number(e.time)) < 10000);
    const quiet = (e) => (e.kind === 'burst' && isQuietLabel(e.label))
      || (e.kind === 'event' && (() => { const p = pairOf(e); return p && isQuietLabel(p.label); })());
    const all = events.filter((e) => (e.kind !== 'burst' || e.label) && (devFilter === 'all' || e.deviceId === devFilter));
    const hiddenN = all.filter(quiet).length;
    const list = (showAll ? all : all.filter((e) => !quiet(e))).slice(0, 60);
    const sb = $('showAllBtn');
    show(sb, hiddenN > 0);
    sb.textContent = showAll ? '소리 지름·울음만 보기' : `모두 보기 (웃음·게임 소리 등 ${hiddenN}개 더)`;
    sb.onclick = () => { showAll = !showAll; renderEvents(true); };
    if (!list.length) { box.append(el('p', 'muted', showAll ? '아직 기록이 없어요.' : '소리 지름·울음 기록이 없어요.')); return; }
    for (const e of list) {
      const d = el('div', 'ev');
      const t = el('div', 't');
      if (multi && e.device) t.append(el('span', 'dev', e.device));
      t.append(document.createTextNode(fmtTime(Number(e.time))));
      let text = KIND[e.kind] || e.kind;
      if (e.kind === 'event' && e.reason) text = `🎬 ${e.reason} · 영상 저장`;
      if (e.kind === 'burst') text = `🔊 ${e.label || '큰 소리'}`;
      if (e.kind === 'volume') text += ` → ${e.label}`;
      if (e.kind === 'break' && e.detail) text += ` ${e.detail}`;
      if (e.kind === 'speed') text += ` (${e.label})`;
      if (e.kind === 'install' || e.kind === 'uninstall') text += `: ${e.app}`;
      if (e.kind === 'burst' && e.level !== undefined) text += ` · 크기 ${e.level}`;
      const m = el('div', 'm', text);
      d.append(t, m);
      const extra = [];
      if (e.app && e.kind !== 'install' && e.kind !== 'uninstall') extra.push(e.app);
      if ((e.kind === 'event' || e.kind === 'burst') && e.detail) extra.push(e.detail);
      if (e.kind === 'install' && e.label) extra.push(e.label);
      if (e.kind === 'block' && e.detail) extra.push(e.detail);
      if (e.kind === 'suspect' || e.kind === 'autoblock') extra.push(`채널: ${e.label}`, e.detail || '');
      if (extra.length) d.append(el('div', 'muted', extra.join(' · ')));
      if (e.kind === 'block' && e.label) d.append(titleRow(e.label, null));
      else if ((e.kind === 'burst' || e.kind === 'event' || e.kind === 'speed') && e.title) d.append(titleRow(e.title, null));
      if (Array.isArray(e.thumbs) && e.thumbs.length) {
        const th = el('div', 'thumbs');
        for (const b64 of e.thumbs) {
          const img = el('img');
          img.src = 'data:image/jpeg;base64,' + b64;
          img.alt = '감지 직전 화면';
          img.onclick = () => { $('zoom').querySelector('img').src = img.src; $('zoom').style.display = 'flex'; };
          th.append(img);
        }
        d.append(th);
      }
      if (e.kind === 'event') d.append(videoButtons(e));
      if (!quiet(e) && (e.kind === 'event' || (e.kind === 'burst' && e.label))) {
        const mk = el('div', 'marks');
        mk.append(el('span', 'muted', '정말 소리 지름이었나요?'));
        for (const [v, label] of [['yes', '맞음'], ['no', '아님']]) {
          const b = el('button', e.mark === v ? 'sbtn on' : 'sbtn', label);
          b.dataset.markId = e.id;
          b.dataset.markVal = v;
          b.onclick = () => setMark(e, v);
          mk.append(b);
        }
        d.append(mk);
      }
      box.append(d);
    }
  }
  $('zoom').onclick = () => ($('zoom').style.display = 'none');

  // ---------------- 설정 ----------------
  let target = 'all';
  const changed = new Set();          // 이번에 고친 항목 ([모두]로 저장할 때 이것만 보낸다)
  let dirty = false;
  let pending = null;                 // 저장 후 적용 확인 { sent, ids, at }
  let countDiffs = 0;
  const fields = {};
  document.querySelectorAll('[data-k]').forEach((inp) => { fields[inp.dataset.k] = inp; });
  const PRESET_HELP = [
    '기록과 영상만 남기고, 아무것도 바꾸지 않아요.',
    '소리 지를 때마다 볼륨을 단계별로 줄이고, 조용해지면 서서히 되돌려요.',
    '볼륨을 줄이고, 짧은 시간에 여러 번 지르면 쉬는 시간이 시작돼요.'
  ];
  const PRESET_NAME = ['기록만', '볼륨 줄이기', '+ 쉬는 시간'];
  const markDirty = (...keys) => {
    keys.forEach((k) => changed.add(k));
    dirty = changed.size > 0;
    $('formErr').textContent = '';
    updateGot();
  };
  for (const [k, inp] of Object.entries(fields)) {
    inp.addEventListener('input', () => markDirty(k));
    inp.addEventListener('change', () => markDirty(k));
  }

  function setPreset(p) {
    fields._preset = p;
    document.querySelectorAll('#presetSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.p) === p));
    $('presetHelp').textContent = PRESET_HELP[p] ?? '';
  }
  document.querySelectorAll('#presetSeg button').forEach((b) => b.onclick = () => { setPreset(Number(b.dataset.p)); markDirty('volEnabled', 'ivEnabled'); });
  function setSens(v) {
    const n = Number(v);
    let hit = false;
    document.querySelectorAll('#sensSeg button').forEach((b) => { const on = Number(b.dataset.s) === n; b.classList.toggle('on', on); hit = hit || on; });
    $('sensMode').textContent = v === '' || v === undefined || !Number.isFinite(n) ? '' : hit ? '' : '· 직접 맞춤';
  }
  const stepTh = (d) => {
    const cur = Number(fields.threshold.value) || 60;
    const v = Math.max(5, Math.min(100, cur + d));
    fields.threshold.value = String(v);
    setSens(v);
    markDirty('threshold');
  };
  $('thMinus').onclick = () => stepTh(-5);
  $('thPlus').onclick = () => stepTh(5);
  document.querySelectorAll('#sensSeg button').forEach((b) => b.onclick = () => { fields.threshold.value = b.dataset.s; setSens(b.dataset.s); markDirty('threshold'); });
  fields.threshold.addEventListener('input', () => setSens(fields.threshold.value));

  function renderTargetSeg() {
    const seg = $('targetSeg');
    const list = sortedDevices();
    seg.replaceChildren();
    if (target !== 'all' && !devices[target]) target = 'all';
    const opts = list.length > 1 ? [['all', '모두'], ...list.map(([id, s]) => [id, s.device || id])] : list.map(([id, s]) => [id, s.device || id]);
    if (list.length === 1) target = list[0][0];
    for (const [id, name] of opts) {
      const b = el('button', id === target ? 'on' : '', name);
      b.onclick = () => {
        if (dirty && !confirm('저장하지 않은 변경이 있어요. 다른 기기로 바꿀까요?')) return;
        target = id; changed.clear(); dirty = false; renderTargetSeg(); fillForm();
      };
      seg.append(b);
    }
    show($('nameRow'), target !== 'all');
  }

  function settingsOf(id) {
    try { return JSON.parse(devices[id]?.settings || 'null'); } catch (e) { return null; }
  }
  function sourceDevice() {
    if (target !== 'all') return devices[target];
    const l = sortedDevices();
    return l.length ? l[0][1] : null;
  }
  const presetOf = (cur) => (cur.ivEnabled ? 2 : cur.volEnabled ? 1 : 0);
  function fmtVal(k, v) {
    if (v === undefined || v === null) return '-';
    if (typeof v === 'boolean') return v ? '켬' : '끔';
    if (k === 'volBaseMax') return Number(v) >= 100 ? '제한 없음' : `${v}%`;
    if (k === 'speedMax') return `${Number(v)}배`;
    if (k === '_preset') return PRESET_NAME[v];
    return String(v);
  }
  const same = (k, a, b) => (k === 'speedMax' ? Math.abs(Number(a) - Number(b)) < 0.01 : a === b);

  /** [모두]일 때 기기끼리 다른 항목 옆에 "폰 60 · 태블릿 70" 표시. 다른 항목 수를 돌려준다. */
  function renderDiffs() {
    document.querySelectorAll('.diff:not(.upd)').forEach((d) => d.remove());
    const list = sortedDevices().filter(([id]) => settingsOf(id));
    if (target !== 'all' || list.length < 2) return 0;
    const note = (anchor, k, vals) => {
      const d = el('div', 'diff', `기기마다 달라요: ${vals.map(([n, v]) => `${n} ${fmtVal(k, v)}`).join(' · ')}`);
      anchor.append(d);
    };
    let n = 0;
    const keys = Object.keys(fields).filter((k) => !k.startsWith('_') && k !== 'pin' && k !== 'deviceName');
    for (const k of keys) {
      const vals = list.map(([id, s]) => [s.device || '기기', settingsOf(id)[k]]);
      if (vals.every(([, v]) => same(k, v, vals[0][1]))) continue;
      n++;
      const lab = fields[k].closest('.li')?.querySelector('.lab');
      if (lab) note(lab, k, vals);
    }
    const pv = list.map(([id, s]) => [s.device || '기기', presetOf(settingsOf(id))]);
    if (!pv.every(([, v]) => v === pv[0][1])) { n++; note($('presetDiff'), '_preset', pv); }
    return n;
  }

  function updateGot() {
    const s = sourceDevice();
    if (!s) { $('gotMsg').textContent = '연결된 기기가 없어요.'; return; }
    if (!s.settings) { $('gotMsg').textContent = '아이 앱이 오래된 버전이라 지금 설정을 받지 못했어요. 업데이트해 주세요.'; return; }
    const nd = countDiffs;
    if (dirty) {
      $('gotMsg').textContent = target === 'all'
        ? `고친 ${changed.size}개 항목만 모든 기기에 저장돼요. 나머지는 기기마다 그대로예요.`
        : '고치는 중이에요. 아래 [저장하기]를 눌러야 적용돼요.';
    } else if (target === 'all') {
      $('gotMsg').textContent = nd > 0
        ? `기기마다 다른 설정이 ${nd}개 있어요 (주황 글씨). 여기서 고친 항목만 모든 기기에 같은 값으로 저장돼요.`
        : `두 기기 설정이 같아요 · ${ago(Number(s.time || 0))} 받음`;
    } else {
      $('gotMsg').textContent = `지금 설정이에요 · ${ago(Number(s.time || 0))} 받음`;
    }
  }
  function fillForm() {
    const s = sourceDevice();
    let cur = {};
    try { cur = JSON.parse((s && s.settings) || '{}'); } catch (e) {}
    for (const [k, inp] of Object.entries(fields)) {
      if (k.startsWith('_')) continue;
      if (inp.type === 'checkbox') inp.checked = !!cur[k];
      else if (k === 'pin') inp.value = '';
      else if (k === 'speedMax') inp.value = String(Number(cur[k] ?? 1));
      else if (k === 'volBaseMax') {
        const v = String(cur[k] ?? 100);
        if (![...inp.options].some((o) => o.value === v)) inp.append(Object.assign(el('option', '', `${v}%`), { value: v }));
        inp.value = v;
      } else inp.value = cur[k] ?? '';
    }
    setPreset(s && s.settings ? presetOf(cur) : 1);
    setSens(cur.threshold);
    changed.clear();
    dirty = false;
    $('formErr').textContent = '';
    countDiffs = renderDiffs();
    updateGot();
  }

  function valueOf(k) {
    const inp = fields[k];
    if (inp.type === 'checkbox') return inp.checked;
    if (k === 'speedMax') return Number(inp.value);
    const v = Number(inp.value);
    if (inp.value === '' || !Number.isFinite(v)) return undefined;
    return Math.round(v);
  }

  function collect() {
    const out = {};
    const p = fields._preset ?? 1;
    const keys = target === 'all' ? [...changed] : Object.keys(fields).filter((k) => !k.startsWith('_')).concat(['volEnabled', 'ivEnabled']);
    for (const k of keys) {
      if (k === 'volEnabled') { out.volEnabled = p >= 1; continue; }
      if (k === 'ivEnabled') { out.ivEnabled = p === 2; continue; }
      if (k === 'pin') {
        const v = fields.pin.value;
        if (v === '') continue;
        if (!/^\d{4,}$/.test(v)) { $('formErr').textContent = '보호자 비밀번호는 숫자 4자리 이상이에요.'; $('mgmtCard').open = true; return null; }
        out.pin = v;
        continue;
      }
      if (k === 'deviceName') { if (target !== 'all' && fields.deviceName.value.trim()) out.deviceName = fields.deviceName.value.trim(); continue; }
      const v = valueOf(k);
      if (v === undefined) {
        if (k === 'threshold') { $('formErr').textContent = '감지 기준 숫자를 넣어 주세요 (5~100).'; return null; }
        $('formErr').textContent = '자세한 설정의 숫자 칸을 비울 수 없어요.'; $('advCard').open = true; return null;
      }
      out[k] = k === 'threshold' ? Math.max(5, Math.min(100, v)) : v;
    }
    return out;
  }

  $('saveBtn').onclick = async () => {
    const v = collect();
    if (!v) return;
    if (!Object.keys(v).length) { toast('바꾼 항목이 없어요.'); return; }
    const ids = target === 'all' ? Object.keys(devices) : [target];
    const name = target === 'all' ? '모든 기기' : devices[target]?.device;
    if (await sendCommand('settings', ids, '설정 저장', name, JSON.stringify(v))) {
      changed.clear();
      dirty = false;
      fields.pin.value = '';
      pending = { sent: v, ids, at: Date.now() };
      renderApply();
    }
  };

  // ---------------- 저장 후 적용 확인 ----------------
  function applied(id, sent) {
    const cur = settingsOf(id);
    if (!cur) return false;
    return Object.entries(sent).every(([k, v]) => k === 'pin' || same(k, cur[k], v));
  }
  function renderApply() {
    const box = $('saveStatus');
    if (!pending) { box.textContent = ''; show(box, false); return; }
    const elapsed = Date.now() - pending.at;
    const parts = pending.ids.map((id) => {
      const s = devices[id] || {};
      const name = s.device || '기기';
      if (applied(id, pending.sent)) return `${name} ✓`;
      // 새 버전은 받은편지함을 화면 켜짐 30초, 꺼짐 3분마다 읽음
      const wait = s.inbox ? (s.screenOn === false ? 240000 : 90000) : 45000;
      if (elapsed < wait) return `${name} 적용 기다리는 중…${s.screenOn === false ? ' (화면 꺼짐, 최대 4분)' : ''}`;
      const fresh = isFresh(s);
      return fresh ? `⚠ ${name} 아직 적용 안 됨` : `⚠ ${name} 연결 끊김 (켜지면 적용돼요)`;
    });
    const done = pending.ids.every((id) => applied(id, pending.sent));
    box.textContent = (done ? '적용됐어요 · ' : '') + parts.join(' · ');
    box.className = done ? 'ok' : elapsed >= 45000 ? 'warn' : '';
    show(box, true);
    if (done || elapsed > 300000) {
      const p = pending;
      setTimeout(() => { if (pending === p) { pending = null; renderApply(); } }, done ? 6000 : 30000);
    }
  }
  setInterval(() => { if (pending) renderApply(); }, 2000);

  // ---------------- 업데이트 · 토큰 ----------------
  function renderUpdList() {
    const box = $('updList');
    box.replaceChildren();
    show($('updAllBtn'), sortedDevices().length > 1);
    for (const [id, s] of sortedDevices()) {
      const r = el('div', 'li');
      const lab = el('div', 'lab', s.device || '기기');
      const warnInstall = s.canInstall === false && !(s.update || '').includes('허용') ? ' · 기기에서 \'알 수 없는 앱 설치\' 허용 필요' : '';
      lab.append(el('small', '', `버전 ${s.version || '-'} · ${s.update || '-'}${warnInstall}`));
      if ((s.update || '').includes('확인 필요')) {
        const w = el('div', 'diff upd', '⚠ 업데이트가 아이 기기 확인 창에서 멈춰 있어요. 기기에서 [업데이트]를 한 번 눌러 주세요. 2.0.28부터는 묻지 않고 설치돼요.');
        lab.append(w);
      }
      const b = el('button', 'btn', '업데이트');
      b.style.flex = 'none'; b.style.padding = '8px 12px';
      b.onclick = () => sendCommand('update_now', [id], '지금 업데이트', s.device);
      r.append(lab, b);
      box.append(r);
    }
  }
  // 토큰이 있으면 입력칸은 [토큰 바꾸기]를 눌렀을 때만 보인다
  let tokenEditing = false, dataEditing = false;
  function setTokenUi(prefix, hasToken, editing) {
    show($(`${prefix}Edit`), !hasToken || editing);
    show($(`${prefix}Actions`), hasToken && !editing);
    show($(`${prefix}Cancel`), hasToken);
  }
  $('tokenBtn').onclick = () => { tokenEditing = true; renderTokenState(); $('tokenInput').focus(); };
  $('tokenCancel').onclick = () => { tokenEditing = false; $('tokenInput').value = ''; $('tokenMsg').textContent = ''; renderTokenState(); };
  $('dataBtn').onclick = () => { dataEditing = true; renderDataState(); $('dataInput').focus(); };
  $('dataCancel').onclick = () => { dataEditing = false; $('dataInput').value = ''; $('dataMsg').textContent = ''; renderDataState(); };
  $('tokenSave').onclick = async () => {
    const tok = $('tokenInput').value.trim();
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]+$/.test(tok)) { $('tokenMsg').textContent = 'github_pat_ 로 시작하는 토큰을 붙여 넣어 주세요.'; return; }
    try {
      await fs.setDoc(fs.doc(db, `${fam}/config/update`), { githubToken: tok, by: auth.currentUser?.email || '', time: Date.now() });
      $('tokenInput').value = '';
      tokenCheckMsg = null;
      tokenEditing = false;
      renderTokenState();
      $('tokenMsg').textContent = '저장했어요. [토큰 확인]으로 작동하는지 볼 수 있어요.';
    } catch (e) { $('tokenMsg').textContent = '저장하지 못했어요.'; }
  };
  $('tokenInput').addEventListener('input', () => ($('tokenMsg').textContent = ''));

  function renderTokenState() {
    const st = $('tokenState');
    const tok = tokenDoc && tokenDoc.githubToken;
    if (!tok) {
      st.className = 'tokstate warn';
      st.textContent = '⚠ 토큰이 없어요. 자동 업데이트가 작동하지 않아요.';
      $('tokenInput').placeholder = 'GitHub 토큰 (github_pat_…)';
      setTokenUi('token', false, false);
      return;
    }
    const d = tokenDoc.time ? new Date(Number(tokenDoc.time)) : null;
    const when = d ? `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} 저장` : '저장됨';
    let text = `✓ 토큰 저장됨 · ${when} · …${String(tok).slice(-4)}`;
    let cls = 'tokstate ok';
    if (tokenCheckMsg) { text += `\n${tokenCheckMsg.text}`; if (!tokenCheckMsg.ok) cls = 'tokstate warn'; }
    st.className = cls;
    st.style.whiteSpace = 'pre-line';
    st.textContent = text;
    $('tokenInput').placeholder = '새 GitHub 토큰 (github_pat_…)';
    setTokenUi('token', true, tokenEditing);
  }
  $('tokenCheck').onclick = async () => {
    const tok = tokenDoc && tokenDoc.githubToken;
    if (!tok) return;
    tokenCheckMsg = { ok: true, text: '확인 중…' };
    renderTokenState();
    try {
      const r = await fetch('https://api.github.com/repos/xdrtt/MinecraftMonitor/releases?per_page=1', {
        headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json' }
      });
      const exp = r.headers.get('github-authentication-token-expiration');
      let expText = '';
      if (exp) {
        const ed = new Date(exp.replace(' UTC', 'Z').replace(' ', 'T'));
        if (!isNaN(ed)) {
          const left = Math.ceil((ed - Date.now()) / 86400000);
          expText = ` · 만료 ${ed.getFullYear()}.${ed.getMonth() + 1}.${ed.getDate()} (${left}일 남음)`;
        }
      }
      if (r.status === 200) tokenCheckMsg = { ok: true, text: `✓ 작동해요${expText}` };
      else if (r.status === 401) tokenCheckMsg = { ok: false, text: '⚠ 토큰이 만료됐거나 잘못됐어요. GitHub에서 새로 만들어 넣어 주세요.' };
      else if (r.status === 403 || r.status === 404) tokenCheckMsg = { ok: false, text: '⚠ 이 토큰은 MinecraftMonitor 저장소를 읽을 권한이 없어요.' };
      else tokenCheckMsg = { ok: false, text: `⚠ 확인하지 못했어요 (응답 ${r.status})` };
    } catch (e) {
      tokenCheckMsg = { ok: false, text: '⚠ 확인하지 못했어요. 인터넷 연결을 확인해 주세요.' };
    }
    renderTokenState();
  };
  $('updAllBtn').onclick = () => sendCommand('update_now', Object.keys(devices), '지금 업데이트', '모든 기기');

  // ---------------- Claude 리포트 ----------------
  const escHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function mdToHtml(md) {
    const out = [];
    let inList = false;
    const inline = (t) => escHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    for (const raw of String(md || '').split('\n')) {
      const line = raw.trimEnd();
      const li = line.match(/^\s*[-*•]\s+(.*)$/);
      if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
      if (inList) { out.push('</ul>'); inList = false; }
      if (!line.trim()) continue;
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) out.push(h[1].length <= 1 ? `<h3>${inline(h[2])}</h3>` : `<h4>${inline(h[2])}</h4>`);
      else out.push(`<p>${inline(line.replace(/^>\s?/, ''))}</p>`);
    }
    if (inList) out.push('</ul>');
    return out.join('');
  }
  const fmtDay = (d) => { const [y, m, dd] = String(d).split('-'); return `${Number(m)}/${Number(dd)}`; };
  function renderReports() {
    // 홈: 오늘(또는 어제) 리포트
    const card = $('reportCard');
    const latest = reports[0];
    const yday = new Date(Date.now() - 86400000);
    const ystr = `${yday.getFullYear()}-${String(yday.getMonth() + 1).padStart(2, '0')}-${String(yday.getDate()).padStart(2, '0')}`;
    if (latest && latest.date >= ystr) {
      show(card, true);
      $('reportDate').textContent = fmtDay(latest.date);
      const body = $('reportBody');
      const key = `${latest.id}:${latest.sha || latest.time || ''}`; // 리포트가 고쳐지면 다시 그림
      if (body.dataset.id !== key) {
        body.dataset.id = key;
        body.innerHTML = mdToHtml(latest.text);
        body.classList.add('clamp');
        $('reportMore').textContent = '전체 보기';
      }
      $('reportMore').onclick = () => {
        const open = body.classList.toggle('clamp');
        $('reportMore').textContent = open ? '전체 보기' : '접기';
      };
    } else show(card, false);
    // 기록 탭: 지난 리포트
    const list = $('reportList');
    list.replaceChildren();
    if (!reports.length) { list.append(el('p', 'muted', '아직 리포트가 없어요. 첫 리포트는 보관함 연결 후 밤 10시쯤 와요.')); return; }
    for (const r of reports) {
      const d = el('details', 'rrow');
      const sm = el('summary');
      sm.append(el('span', '', `${fmtDay(r.date)} 리포트`), el('span', 'muted', '›'));
      const b = el('div', 'rep');
      b.innerHTML = mdToHtml(r.text);
      d.append(sm, b);
      list.append(d);
    }
  }

  // ---------------- Claude 분석 보관함 ----------------
  const DATA_REPO = 'xdrtt/todak-data';
  function renderDataState() {
    const st = $('dataState');
    const tok = dataDoc && dataDoc.githubToken;
    st.style.whiteSpace = 'pre-line';
    if (!tok) {
      st.className = 'tokstate warn';
      st.textContent = '⚠ 보관함 토큰이 없어요. 넣으면 매일 밤 Claude 분석이 시작돼요.';
      $('dataInput').placeholder = 'todak-data 토큰 (github_pat_…)';
      setTokenUi('data', false, false);
      return;
    }
    const d = dataDoc.time ? new Date(Number(dataDoc.time)) : null;
    let text = `✓ 보관함 토큰 저장됨 · ${d ? `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} 저장` : ''} · …${String(tok).slice(-4)}`;
    let cls = 'tokstate ok';
    if (dataCheckMsg) { text += `\n${dataCheckMsg.text}`; if (!dataCheckMsg.ok) cls = 'tokstate warn'; }
    st.className = cls;
    st.textContent = text;
    $('dataInput').placeholder = '새 todak-data 토큰 (github_pat_…)';
    setTokenUi('data', true, dataEditing);
  }
  function renderDataList() {
    const box = $('dataList');
    box.replaceChildren();
    for (const [, s] of sortedDevices()) {
      let ds = s.dataStatus || '아이 앱 업데이트 필요 (2.0.29부터)';
      if (ds === '설정 전') ds = '아직 안 올림 · 밤 9시 이후에 올려요';
      const r = el('div', 'muted', `${s.device || '기기'}: ${ds}`);
      box.append(r);
    }
  }
  $('dataSave').onclick = async () => {
    const tok = $('dataInput').value.trim();
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]+$/.test(tok)) { $('dataMsg').textContent = 'github_pat_ 로 시작하는 토큰을 붙여 넣어 주세요.'; return; }
    try {
      await fs.setDoc(fs.doc(db, `${fam}/config/data`), { githubToken: tok, repo: DATA_REPO, by: auth.currentUser?.email || '', time: Date.now() });
      $('dataInput').value = '';
      dataCheckMsg = null;
      dataEditing = false;
      renderDataState();
      $('dataMsg').textContent = '저장했어요. [연결 확인]으로 보관함에 쓸 수 있는지 볼 수 있어요.';
    } catch (e) { $('dataMsg').textContent = '저장하지 못했어요.'; }
  };
  $('dataInput').addEventListener('input', () => ($('dataMsg').textContent = ''));
  $('dataCheck').onclick = async () => {
    const tok = dataDoc && dataDoc.githubToken;
    if (!tok) return;
    dataCheckMsg = { ok: true, text: '확인 중…' };
    renderDataState();
    try {
      const r = await fetch(`https://api.github.com/repos/${DATA_REPO}`, { headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json' } });
      if (r.status === 200) {
        const j = await r.json().catch(() => ({}));
        const canWrite = !j.permissions || j.permissions.push !== false;
        const exp = r.headers.get('github-authentication-token-expiration');
        let expText = '';
        if (exp) {
          const ed = new Date(exp.replace(' UTC', 'Z').replace(' ', 'T'));
          if (!isNaN(ed)) expText = ` · 만료 ${ed.getFullYear()}.${ed.getMonth() + 1}.${ed.getDate()}`;
        }
        dataCheckMsg = canWrite
          ? { ok: true, text: `✓ 보관함 연결됨${j.private === false ? ' (⚠ 공개 보관함이에요. 비공개로 바꿔 주세요)' : ''}${expText}` }
          : { ok: false, text: '⚠ 보관함은 보이지만 쓰기 권한이 없어요. 토큰의 Contents를 Read and write로 해 주세요.' };
      } else if (r.status === 401) dataCheckMsg = { ok: false, text: '⚠ 토큰이 만료됐거나 잘못됐어요.' };
      else if (r.status === 404) dataCheckMsg = { ok: false, text: '⚠ todak-data 보관함을 찾을 수 없어요. 이름과 토큰의 보관함 선택을 확인해 주세요.' };
      else dataCheckMsg = { ok: false, text: `⚠ 확인하지 못했어요 (응답 ${r.status})` };
    } catch (e) { dataCheckMsg = { ok: false, text: '⚠ 확인하지 못했어요. 인터넷 연결을 확인해 주세요.' }; }
    renderDataState();
  };
  $('dataNow').onclick = () => sendCommand('data_upload_now', Object.keys(devices), '기록 지금 올리기', '모든 기기');

  // ---------------- 알림 ----------------
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  async function updatePushUi() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      $('pushMsg').textContent = isIos && !standalone
        ? '아이폰은 Safari [공유] → [홈 화면에 추가] 후, 홈 화면 아이콘으로 열어서 알림을 켜 주세요.'
        : '이 브라우저는 알림을 지원하지 않아요.';
      $('pushBtn').disabled = true;
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === 'granted') { $('pushMsg').textContent = '이 폰에서 알림을 받고 있어요.'; $('pushBtn').textContent = '알림 다시 등록'; }
    } catch (e) {}
  }
  // [테스트 알림]: 연결된 기기 하나(화면 켜진 것 먼저)가 바로 알림을 보냄 → 결과가 아래에 보임
  $('pushTest').onclick = async () => {
    const ids = Object.keys(devices).filter((id) => isFresh(devices[id]) && devices[id].inbox);
    if (!ids.length) { toast('보낼 수 있는 기기가 없어요. 아이 기기를 켜고 최신 버전인지 확인해 주세요.'); return; }
    ids.sort((a, b) => (devices[b].screenOn ? 1 : 0) - (devices[a].screenOn ? 1 : 0));
    const id = ids[0];
    if (await sendCommand('test_push', [id], '테스트 알림', devices[id].device || '기기')) {
      $('pushInfo').textContent = `${devices[id].device || '기기'}에서 보내는 중… 1분 안에 알림이 와야 해요.`;
      pushTestAt = Date.now();
    }
  };
  let pushTestAt = 0;
  function renderPushInfo() {
    const box = $('pushInfo');
    if (!box) return;
    const list = Object.values(devices).filter((s) => s.pushResult || s.pushSubs !== undefined);
    if (!list.length) { if (!pushTestAt) box.textContent = ''; return; }
    const subs = Math.max(...list.map((s) => Number(s.pushSubs ?? -1)));
    const lines = [];
    if (subs >= 0) lines.push(subs > 0 ? `알림 받는 폰 ${subs}대` : '⚠ 알림 받는 폰이 없어요. 위의 [알림 켜기]를 눌러 주세요.');
    for (const s of list) if (s.pushResult) lines.push(`${s.device || '기기'}: 마지막 알림 ${s.pushResult}`);
    box.textContent = '';
    lines.forEach((t) => box.append(el('div', '', t)));
  }
  function b64ToBytes(s) {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function sha(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // [알림 켜기 / 다시 등록]: 옛 알림 주소는 지우고 항상 새 주소를 받는다 (차단했다 풀면 옛 주소가 죽어 있을 수 있음)
  $('pushBtn').onclick = async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { $('pushMsg').textContent = '알림이 허용되지 않았어요. 폰 설정에서 이 앱(또는 Chrome)의 알림을 허용해 주세요.'; return; }
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (old) {
        try { await fs.deleteDoc(fs.doc(db, `${fam}/push/${await sha(old.endpoint)}`)); } catch (e) {}
        try { await old.unsubscribe(); } catch (e) {}
      }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
      const j = sub.toJSON();
      await fs.setDoc(fs.doc(db, `${fam}/push/${await sha(j.endpoint)}`), {
        endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
        by: auth.currentUser?.email || '', device: navigator.userAgent.slice(0, 120), time: Date.now()
      });
      $('pushMsg').textContent = '이 폰에서 알림을 받고 있어요. [테스트 알림]으로 확인해 보세요.';
      $('pushBtn').textContent = '알림 다시 등록';
      toast('알림을 새로 등록했어요.');
    } catch (e) { $('pushMsg').textContent = '알림을 켜지 못했어요: ' + (e.message || e); }
  };
}
