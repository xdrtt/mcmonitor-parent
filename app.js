import { firebaseConfig, VAPID_PUBLIC } from './config.js';

const $ = (id) => document.getElementById(id);
const show = (el, on) => el.classList.toggle('hidden', !on);

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.style.display = 'none'), 2600);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (!firebaseConfig) {
  show($('setup'), true);
} else {
  start();
}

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
  let devices = {};   // deviceId → 상태
  let events = [];
  let days = 1;
  let devFilter = 'all';

  // ---------- 로그인 ----------
  $('loginBtn').onclick = async () => {
    const email = $('email').value.trim(), pw = $('pw').value;
    $('loginErr').textContent = '';
    if (!email || !pw) { $('loginErr').textContent = '이메일과 비밀번호를 넣어 주세요.'; return; }
    try {
      await authMod.signInWithEmailAndPassword(auth, email, pw);
    } catch (e) {
      $('loginErr').textContent = '로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.';
    }
  };
  $('pw').addEventListener('input', () => ($('loginErr').textContent = ''));
  $('logout').onclick = () => { if (confirm('로그아웃할까요?')) authMod.signOut(auth); };

  // ---------- 탭 ----------
  document.querySelectorAll('#tabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('[data-panel]').forEach((p) => show(p, p.dataset.panel === b.dataset.tab));
      window.scrollTo(0, 0);
      if (b.dataset.tab === 'settings') for (const id of Object.keys(sets)) if (!sets[id].dirty) sets[id].fill();
    };
  });

  authMod.onAuthStateChanged(auth, (user) => {
    unsub.forEach((u) => u());
    unsub = [];
    show($('login'), !user);
    show($('app'), !!user);
    show($('tabs'), !!user);
    if (user) $('who').textContent = `${user.email}(으)로 로그인했어요.`;
    if (!user) return;

    unsub.push(fs.onSnapshot(fs.collection(db, `${fam}/status`), (snap) => {
      devices = {};
      snap.forEach((d) => { if (d.data().deviceId) devices[d.id] = d.data(); });
      renderDevices();
      renderSettings();
      renderDevSeg();
    }));
    const q = fs.query(fs.collection(db, `${fam}/events`), fs.orderBy('time', 'desc'), fs.limit(400));
    unsub.push(fs.onSnapshot(q, (snap) => {
      events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderEvents();
      renderReport();
    }, () => {
      $('events').innerHTML = '<p class="bad">기록을 불러오지 못했어요.</p>';
    }));
    updatePushUi();
  });

  // ---------- 상태 ----------
  function ago(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return '방금';
    if (m < 60) return `${m}분 전`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h}시간 전` : `${Math.round(h / 24)}일 전`;
  }

  const sortedDevices = () => Object.entries(devices).sort((a, b) => (a[1].device || '').localeCompare(b[1].device || ''));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function stat(label, value, small) {
    const d = el('div', 'stat');
    d.append(el('span', 'muted', label));
    const b = el('b', '', value);
    if (small) b.style.fontSize = '14px';
    d.append(b);
    return d;
  }

  // 기기 카드는 한 번 만들고, 상태 부분만 고친다 (설정을 고치는 중에 지워지지 않게)
  const cards = {};

  const FIELDS = [
    ['threshold', '감지 기준 (5~100, 높을수록 덜 민감)', 'num'],
    ['hq', '고화질 녹화 (배터리 더 씀)', 'bool'],
    ['volEnabled', '소리 지르면 볼륨 줄이기', 'bool'],
    ['volStart', '첫 번째 볼륨 (%)', 'num'],
    ['volStep', '한 번마다 줄일 양 (%)', 'num'],
    ['volMin', '가장 낮은 볼륨 (%)', 'num'],
    ['volQuiet', '몇 분 조용하면 되돌리기 시작', 'num'],
    ['volBaseMax', '평소 최대 볼륨 (%, 100=제한 없음)', 'num'],
    ['hint', '🤫 안내 보여주기', 'bool'],
    ['ivEnabled', '진정 도우미 (좋아하는 영상·쉬는 시간)', 'bool'],
    ['ivWindow', '진정 도우미: 몇 분 안에', 'num'],
    ['ivCount', '진정 도우미: 몇 번 소리 지르면', 'num'],
    ['ivBreak', '쉬는 시간 (분, 0=안 씀)', 'num'],
    ['soundApply', '소리 분류 적용 (소리 지름·울음만 셈)', 'bool'],
    ['speedEnabled', '유튜브 배속 제한', 'bool'],
    ['speedMax', '허용 최대 속도', 'speed'],
    ['autoUpdate', '자동 업데이트', 'bool'],
    ['deviceName', '기기 이름', 'text'],
    ['pin', '보호자 비밀번호 바꾸기 (숫자 4자리 이상, 비우면 그대로)', 'pin']
  ];

  function buildSettingsForm(id) {
    const form = el('div');
    form.style.marginTop = '4px';
    const inputs = {};
    const GROUP = { threshold: '감지 · 녹화', volEnabled: '볼륨 줄이기', hint: '안내 · 진정 도우미', soundApply: '소리 분류', speedEnabled: '유튜브', autoUpdate: '기기' };
    for (const [key, label, type] of FIELDS) {
      if (GROUP[key]) {
        const g = el('div', '', GROUP[key]);
        g.style.cssText = 'font-weight:600;font-size:13px;color:var(--brand);margin:12px 0 2px;padding-top:8px;border-top:1px solid var(--line)';
        form.append(g);
      }
      const row = el('label');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.padding = '4px 0';
      row.append(el('span', '', label));
      let inp;
      if (type === 'bool') {
        inp = el('input'); inp.type = 'checkbox'; inp.style.width = '22px'; inp.style.height = '22px'; inp.style.margin = '0';
      } else if (type === 'speed') {
        inp = el('select');
        for (const v of ['1', '1.25', '1.5']) { const o = el('option', '', `${v}배`); o.value = v; inp.append(o); }
        inp.style.padding = '8px'; inp.style.borderRadius = '8px';
      } else {
        inp = el('input');
        inp.type = type === 'num' ? 'number' : type === 'pin' ? 'password' : 'text';
        if (type === 'pin') inp.inputMode = 'numeric';
        if (type === 'pin') inp.placeholder = '바꿀 때만';
        inp.style.width = type === 'text' ? '120px' : '90px';
        inp.style.margin = '0';
        inp.style.padding = '8px';
      }
      inputs[key] = [inp, type];
      row.append(inp);
      form.append(row);
    }
    const err = el('p', 'bad');
    err.style.margin = '6px 0';
    const r = el('div', 'row savebar');
    const reload = el('button', 'act', '현재 값 불러오기');
    const saveOne = el('button', 'act primary', '이 기기에 저장');
    const saveAll = el('button', 'act', '모든 기기에 저장');
    r.append(reload, saveOne, saveAll);
    form.append(err, r, el('p', 'muted', '저장하면 20초 안에 아이 기기에 적용돼요.'));
    const api = { el: form, dirty: false, fill: null };

    const fill = () => {
      let cur = {};
      try { cur = JSON.parse((devices[id] && devices[id].settings) || '{}'); } catch (e) {}
      for (const [key, [inp, type]] of Object.entries(inputs)) {
        if (type === 'bool') inp.checked = !!cur[key];
        else if (type === 'speed') inp.value = String(cur[key] ?? 1).replace(/\.0$/, '');
        else if (type === 'pin') inp.value = '';
        else inp.value = cur[key] ?? '';
      }
      err.textContent = '';
      api.dirty = false;
    };
    api.fill = fill;
    const collect = () => {
      const out = {};
      for (const [key, [inp, type]] of Object.entries(inputs)) {
        if (type === 'bool') out[key] = inp.checked;
        else if (type === 'speed') out[key] = Number(inp.value);
        else if (type === 'num') {
          const v = Number(inp.value);
          if (inp.value === '' || !Number.isFinite(v)) { err.textContent = '숫자 칸을 비울 수 없어요.'; return null; }
          out[key] = Math.round(v);
        } else if (type === 'pin') {
          if (inp.value !== '') {
            if (!/^\d{4,}$/.test(inp.value)) { err.textContent = '비밀번호는 숫자 4자리 이상이에요.'; return null; }
            out.pin = inp.value;
          }
        } else if (inp.value.trim()) out[key] = inp.value.trim();
      }
      return out;
    };
    for (const [inp] of Object.values(inputs)) {
      inp.addEventListener('input', () => { err.textContent = ''; api.dirty = true; });
      inp.addEventListener('change', () => { api.dirty = true; });
    }
    reload.onclick = fill;
    saveOne.onclick = async () => {
      const v = collect(); if (!v) return;
      await sendCommand('settings', [id], '설정 저장', devices[id]?.device, JSON.stringify(v));
      api.dirty = false;
    };
    saveAll.onclick = async () => {
      const v = collect(); if (!v) return;
      delete v.deviceName; // 기기 이름은 기기마다 달라야 함
      await sendCommand('settings', Object.keys(devices), '설정 저장', '모든 기기', JSON.stringify(v));
      api.dirty = false;
    };
    fill();
    return api;
  }

  // 설정 탭: 기기마다 카드 하나 (업데이트 상태 + 설정 폼)
  const sets = {};
  function renderSettings() {
    const box = $('settingsBox');
    const list = sortedDevices();
    if (!list.length) { box.replaceChildren(); return; }
    for (const [id, s] of list) {
      if (!sets[id]) {
        const c = el('section', 'card');
        const title = el('h2');
        const upd = el('div', 'muted');
        const b = el('button', 'act', '지금 업데이트');
        b.style.width = '100%';
        b.style.margin = '8px 0 4px';
        b.onclick = () => sendCommand('update_now', [id], '지금 업데이트', devices[id]?.device);
        const f = buildSettingsForm(id);
        const got = el('div', 'muted');
        got.style.marginTop = '6px';
        c.append(title, upd, b, got, f.el);
        sets[id] = Object.assign(f, { card: c, title, upd, got });
      }
      const st = sets[id];
      if (st.card.parentNode !== box) box.append(st.card);
      st.title.textContent = `${s.device || '기기'} 설정`;
      st.got.textContent = s.settings
        ? `아래 값은 아이 기기에서 받은 지금 설정이에요 · ${ago(Number(s.time || 0))} 받음` + (st.dirty ? ' · 고치는 중' : '')
        : '아이 앱이 2.0 이전 버전이라 지금 설정을 받지 못했어요. 업데이트해 주세요.';
      if (!st.dirty) st.fill(); // 고치는 중이 아니면 새로 받은 값으로 채움
      st.upd.textContent = `앱 버전 ${s.version || '-'} · 업데이트: ${s.update || '-'}`
        + (s.canInstall === false && !(s.update || '').includes('허용') ? ' · ⚠ 기기에서 \'알 수 없는 앱 설치\' 허용 필요' : '');
    }
    for (const id of Object.keys(sets)) if (!devices[id]) { sets[id].card.remove(); delete sets[id]; }
  }

  function makeCard(id) {
    const c = el('section', 'card');
    const refs = {
      title: el('h2'), state: el('div', 'big'), line: el('div', 'muted'),
      grid: el('div', 'grid'), yt: el('div', 'muted'), upd: el('div', 'muted'), msg: el('p', 'muted')
    };
    refs.grid.style.marginTop = '10px';
    refs.yt.style.marginTop = '8px';
    refs.upd.style.marginTop = '4px';
    refs.msg.style.margin = '6px 0 0';
    c.append(refs.title, refs.state, refs.line, refs.grid, refs.yt);

    const row = el('div', 'row');
    row.style.marginTop = '10px';
    for (const [type, label] of [['volume_reset', '볼륨 원래대로'], ['break_start', '쉬는 시간 5분'], ['break_end', '쉬는 시간 풀기']]) {
      const b = el('button', 'act', label);
      b.onclick = () => sendCommand(type, [id], label, devices[id]?.device);
      row.append(b);
    }
    c.append(row);

    const row2 = el('div', 'row');
    row2.style.marginTop = '8px';
    const mon = el('button', 'act', '모니터링');
    mon.onclick = () => {
      const on = !!(devices[id] && devices[id].auto);
      if (on && !confirm(`${devices[id]?.device || '기기'}의 모니터링(녹화·소리 감지)을 끌까요? 최대 볼륨·배속 제한은 계속 작동해요.`)) return;
      sendCommand(on ? 'monitor_off' : 'monitor_on', [id], on ? '모니터링 끄기' : '모니터링 켜기', devices[id]?.device);
    };
    refs.mon = mon;
    const home = el('button', 'act', '집에서 영상 보기');
    home.onclick = () => {
      const s = devices[id] || {};
      if (!s.homeUrl) { refs.msg.textContent = `${s.device || '기기'}이(가) 와이파이에 연결돼 있지 않아요.`; return; }
      refs.msg.textContent = '열리지 않으면 같은 와이파이인지, 기기 화면이 켜져 있는지 확인해 주세요.';
      window.open(s.homeUrl, '_blank');
    };
    row2.append(mon, home);
    c.append(row2, refs.msg);
    return { card: c, refs };
  }

  function renderDevices() {
    const box = $('devices');
    const list = sortedDevices();
    show($('allCard'), list.length > 1);
    if (!list.length) {
      box.innerHTML = '';
      const c = el('section', 'card');
      c.append(el('h2', '', '아이 기기'), el('p', 'muted', '아직 연결된 기기가 없어요. 아이 폰과 태블릿의 마크 모니터에서 [연결]을 해 주세요.'));
      box.append(c);
      return;
    }
    if (box.querySelector('section') && !box.querySelector('[data-dev]')) box.innerHTML = '';
    for (const [id, s] of list) {
      if (!cards[id]) { cards[id] = makeCard(id); cards[id].card.dataset.dev = id; }
      const { card, refs } = cards[id];
      if (card.parentNode !== box) box.append(card);
      const t = Number(s.time || 0);
      const fresh = Date.now() - t < 3 * 60000;
      refs.title.textContent = `${s.device || '기기'} 상태`;
      refs.state.className = 'big ' + (!fresh ? 'bad' : s.running ? 'ok' : 'warn');
      refs.state.textContent = !fresh ? '연결 끊김' : s.running ? '● 녹화 중' : s.auto ? '◐ 대기 중 (화면 꺼짐 등)'
        : s.guard ? '○ 모니터링 꺼짐 · 보호 기능 작동 중' : '○ 모니터링 꺼짐';
      refs.line.textContent = `마지막 소식 ${ago(t)} · 앱 버전 ${s.version || '-'}`;
      const br = Number(s.breakRemainingSec || 0);
      refs.grid.replaceChildren(
        stat('볼륨', `${s.volume ?? '-'}%` + (s.reducing ? ` (상한 ${s.volCap}%)` : '')),
        stat('배터리', s.battery >= 0 ? `${s.battery}%${s.charging ? ' ⚡' : ''}` : '-'),
        stat('쉬는 시간', br > 0 ? `${Math.floor(br / 60)}분 ${br % 60}초 남음` : '없음'),
        stat('소리 분류', s.sound || '-', true));
      refs.yt.textContent = (s.youtube ? `유튜브: ${s.youtube}` : '')
        + (!s.auto && s.autoConsent === false ? (s.youtube ? '\n' : '') + '⚠ 이 기기는 자동 동의가 안 돼서, 모니터링은 기기에서 직접 켜야 해요.' : '');
      refs.yt.style.whiteSpace = 'pre-line';
      refs.mon.textContent = s.auto ? '모니터링 끄기' : '모니터링 켜기';
      refs.mon.className = s.auto ? 'act' : 'act primary';
    }
    // 목록에서 사라진 기기 카드 정리
    for (const id of Object.keys(cards)) if (!devices[id]) { cards[id].card.remove(); delete cards[id]; }
  }
  setInterval(renderDevices, 30000);

  // ---------- 원격 조작 ----------
  async function sendCommand(type, ids, label, name, json) {
    if (type === 'break_start' && !confirm(`${name || '모든 기기'}에 5분 쉬는 시간을 시작할까요?`)) return;
    try {
      for (const target of ids) {
        const cmd = { type, target, minutes: 5, by: auth.currentUser?.email || '보호자', time: Date.now() };
        if (json) cmd.json = json;
        await fs.addDoc(fs.collection(db, `${fam}/commands`), cmd);
      }
      toast(`${name || '모든 기기'}에 '${label}'을 보냈어요. 20초 안에 적용돼요.`);
    } catch (e) {
      toast('보내지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
  }
  $('tokenBtn').onclick = async () => {
    const tok = $('tokenInput').value.trim();
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]+$/.test(tok)) { $('tokenMsg').className = 'bad'; $('tokenMsg').textContent = 'github_pat_ 로 시작하는 토큰을 붙여 넣어 주세요.'; return; }
    try {
      await fs.setDoc(fs.doc(db, `${fam}/config/update`), { githubToken: tok, by: auth.currentUser?.email || '', time: Date.now() });
      $('tokenInput').value = '';
      $('tokenMsg').className = 'ok';
      $('tokenMsg').textContent = '저장했어요. 아이 기기가 6시간 안에 새 버전을 확인해요. 바로 하려면 [지금 업데이트]를 누르세요.';
    } catch (e) {
      $('tokenMsg').className = 'bad';
      $('tokenMsg').textContent = '저장하지 못했어요.';
    }
  };
  $('tokenInput').addEventListener('input', () => ($('tokenMsg').textContent = ''));
  $('updAllBtn').onclick = () => sendCommand('update_now', Object.keys(devices), '지금 업데이트', '모든 기기');

  document.querySelectorAll('button[data-all]').forEach((b) => {
    b.onclick = () => sendCommand(b.dataset.all, Object.keys(devices), b.textContent, '모든 기기');
  });

  // ---------- 알림 ----------
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  async function updatePushUi() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      if (isIos && !standalone) {
        $('pushMsg').textContent = '아이폰은 Safari 아래쪽 [공유] → [홈 화면에 추가]를 한 뒤, 홈 화면의 아이콘으로 열어서 알림을 켜 주세요.';
      } else {
        $('pushMsg').textContent = '이 브라우저는 알림을 지원하지 않아요.';
      }
      $('pushBtn').disabled = true;
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === 'granted') {
        $('pushMsg').textContent = '이 폰에서 알림을 받고 있어요.';
        $('pushBtn').textContent = '알림 다시 등록';
      }
    } catch (e) {}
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

  $('pushBtn').onclick = async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { $('pushMsg').textContent = '알림이 허용되지 않았어요. 폰 설정에서 이 앱의 알림을 허용해 주세요.'; return; }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
      const j = sub.toJSON();
      await fs.setDoc(fs.doc(db, `${fam}/push/${await sha(j.endpoint)}`), {
        endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
        by: auth.currentUser?.email || '', device: navigator.userAgent.slice(0, 120), time: Date.now()
      });
      $('pushMsg').textContent = '이 폰에서 알림을 받고 있어요.';
      toast('알림을 켰어요.');
    } catch (e) {
      $('pushMsg').textContent = '알림을 켜지 못했어요: ' + (e.message || e);
    }
  };

  // ---------- 기록 ----------
  const KIND = {
    event: ['🎬', '소리 감지 (영상 저장)'], burst: ['🔊', '큰 소리'], volume: ['🔉', '볼륨 줄이기'],
    calm: ['▶', '좋아하는 영상으로 전환'], break: ['🌙', '쉬는 시간'], speed: ['⏩', '배속 제한'], install: ['★', '새 앱 설치']
  };

  function fmtTime(ms) {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderEvents() {
    const box = $('events');
    box.innerHTML = '';
    const list = events.filter((e) => (e.kind !== 'burst' || e.label) && (devFilter === 'all' || e.deviceId === devFilter)).slice(0, 60);
    const multi = Object.keys(devices).length > 1;
    if (!list.length) { box.innerHTML = '<p class="muted">아직 기록이 없어요.</p>'; return; }
    for (const e of list) {
      const [icon, name] = KIND[e.kind] || ['•', e.kind];
      const div = document.createElement('div');
      div.className = 'ev';
      const t = document.createElement('div'); t.className = 't';
      if (multi && e.device) t.append(el('span', 'dev', e.device));
      t.append(document.createTextNode(fmtTime(Number(e.time))));
      const m = document.createElement('div');
      let text = `${icon} ${name}`;
      if (e.kind === 'burst') text = `${icon} ${e.label || '큰 소리'}`;
      if (e.kind === 'volume') text += ` → ${e.label} (${e.detail})`;
      if (e.kind === 'break' && e.detail) text += ` ${e.detail}`;
      if (e.kind === 'speed') text += ` ${e.label} → ${e.detail}`;
      if (e.kind === 'install') text += `: ${e.app} (${e.label})`;
      m.textContent = text;
      div.append(t, m);
      if (e.app && e.kind !== 'install') {
        const a = document.createElement('div'); a.className = 'muted';
        a.textContent = e.app + (e.kind === 'event' && e.detail ? ` · ${e.detail}` : '') + (e.kind === 'burst' && e.detail ? ` · ${e.detail}` : '');
        div.append(a);
      }
      if (Array.isArray(e.thumbs) && e.thumbs.length) {
        const th = document.createElement('div'); th.className = 'thumbs';
        for (const b64 of e.thumbs) {
          const img = document.createElement('img');
          img.src = 'data:image/jpeg;base64,' + b64;
          img.alt = '감지 직전 화면';
          img.onclick = () => { $('zoom').querySelector('img').src = img.src; $('zoom').style.display = 'flex'; };
          th.append(img);
        }
        div.append(th);
      }
      box.append(div);
    }
  }
  $('zoom').onclick = () => ($('zoom').style.display = 'none');

  // ---------- 리포트 ----------
  document.querySelectorAll('.seg button[data-days]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.seg button[data-days]').forEach((x) => x.classList.toggle('on', x === b));
      days = Number(b.dataset.days);
      renderReport();
    };
  });

  function renderDevSeg() {
    const list = sortedDevices();
    const opts = [['all', '전체 기기'], ...list.map(([id, s]) => [id, s.device || id])];
    if (!opts.some(([id]) => id === devFilter)) devFilter = 'all';
    for (const segId of ['devSeg', 'devSegRec']) {
      const seg = $(segId);
      seg.innerHTML = '';
      show(seg, list.length > 1);
      for (const [id, name] of opts) {
        const b = el('button', id === devFilter ? 'on' : '', name);
        b.onclick = () => { devFilter = id; renderDevSeg(); renderReport(); renderEvents(); };
        seg.append(b);
      }
    }
  }

  function renderReport() {
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
    const list = events.filter((e) => Number(e.time) >= from.getTime() && (devFilter === 'all' || e.deviceId === devFilter));
    const cnt = (f) => list.filter(f).length;
    const isDis = (e) => e.kind === 'burst' && (e.label === '소리 지름' || e.label === '울음');
    const stats = [
      ['소리 지름·울음', cnt(isDis)],
      ['웃음', cnt((e) => e.kind === 'burst' && e.label === '웃음')],
      ['신남', cnt((e) => e.kind === 'burst' && e.label === '신남')],
      ['큰 소리 전체', cnt((e) => e.kind === 'burst')],
      ['볼륨 줄이기', cnt((e) => e.kind === 'volume')],
      ['진정 도우미', cnt((e) => e.kind === 'calm' || e.kind === 'break')],
      ['배속 제한', cnt((e) => e.kind === 'speed')],
      ['새 앱 설치', cnt((e) => e.kind === 'install')]
    ];
    const g = $('sumGrid');
    g.innerHTML = '';
    for (const [k, v] of stats) {
      const d = document.createElement('div'); d.className = 'stat';
      const s = document.createElement('span'); s.className = 'muted'; s.textContent = k;
      const b = document.createElement('b'); b.textContent = v;
      d.append(s, b); g.append(d);
    }
    const byApp = {};
    for (const e of list) {
      if (e.kind !== 'burst') continue;
      const k = e.app || '알 수 없음';
      byApp[k] = byApp[k] || [0, 0];
      if (isDis(e)) byApp[k][0]++;
      if (e.label === '웃음') byApp[k][1]++;
    }
    const rows = Object.entries(byApp).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).slice(0, 10);
    const tb = $('appTable');
    tb.innerHTML = '';
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="3" class="muted">기록이 없어요</td></tr>'; return; }
    for (const [name, [d, l]] of rows) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = name;
      const b = document.createElement('td'); b.className = 'n'; b.textContent = d;
      const c = document.createElement('td'); c.className = 'n'; c.textContent = l;
      tr.append(a, b, c); tb.append(tr);
    }
  }
}
