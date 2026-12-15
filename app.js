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
  $('logout').onclick = () => authMod.signOut(auth);

  authMod.onAuthStateChanged(auth, (user) => {
    unsub.forEach((u) => u());
    unsub = [];
    show($('login'), !user);
    show($('app'), !!user);
    show($('logout'), !!user);
    if (!user) return;

    unsub.push(fs.onSnapshot(fs.collection(db, `${fam}/status`), (snap) => {
      devices = {};
      snap.forEach((d) => { if (d.data().deviceId) devices[d.id] = d.data(); });
      renderDevices();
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

  function renderDevices() {
    const box = $('devices');
    box.innerHTML = '';
    const list = sortedDevices();
    show($('allCard'), list.length > 1);
    if (!list.length) {
      const c = el('section', 'card');
      c.append(el('h2', '', '아이 기기'), el('p', 'muted', '아직 연결된 기기가 없어요. 아이 폰과 태블릿의 마크 모니터에서 [연결]을 해 주세요.'));
      box.append(c);
      return;
    }
    for (const [id, s] of list) {
      const c = el('section', 'card');
      c.append(el('h2', '', `${s.device || '기기'} 상태`));
      const t = Number(s.time || 0);
      const fresh = Date.now() - t < 3 * 60000;
      c.append(el('div', 'big ' + (!fresh ? 'bad' : s.running ? 'ok' : 'warn'),
        !fresh ? '연결 끊김' : s.running ? '● 녹화 중' : s.auto ? '◐ 대기 중 (화면 꺼짐 등)' : '○ 모니터링 꺼짐'));
      c.append(el('div', 'muted', `마지막 소식 ${ago(t)} · 앱 버전 ${s.version || '-'}`));
      const g = el('div', 'grid');
      g.style.marginTop = '10px';
      const br = Number(s.breakRemainingSec || 0);
      g.append(
        stat('볼륨', `${s.volume ?? '-'}%` + (s.reducing ? ` (상한 ${s.volCap}%)` : '')),
        stat('배터리', s.battery >= 0 ? `${s.battery}%${s.charging ? ' ⚡' : ''}` : '-'),
        stat('쉬는 시간', br > 0 ? `${Math.floor(br / 60)}분 ${br % 60}초 남음` : '없음'),
        stat('소리 분류', s.sound || '-', true));
      c.append(g);
      if (s.youtube) { const y = el('div', 'muted', `유튜브: ${s.youtube}`); y.style.marginTop = '8px'; c.append(y); }

      const row = el('div', 'row');
      row.style.marginTop = '10px';
      for (const [type, label] of [['volume_reset', '볼륨 원래대로'], ['break_start', '쉬는 시간 5분'], ['break_end', '쉬는 시간 풀기']]) {
        const b = el('button', 'act', label);
        b.onclick = () => sendCommand(type, [id], label, s.device);
        row.append(b);
      }
      c.append(row);

      const home = el('button', 'act', '집에서 저장 영상 보기');
      home.style.width = '100%';
      home.style.marginTop = '8px';
      const msg = el('p', 'muted');
      msg.style.margin = '6px 0 0';
      home.onclick = () => {
        if (!s.homeUrl) { msg.textContent = `${s.device}이(가) 와이파이에 연결돼 있지 않아요.`; return; }
        msg.textContent = '열리지 않으면 같은 와이파이인지, 기기 화면이 켜져 있는지 확인해 주세요.';
        window.open(s.homeUrl, '_blank');
      };
      c.append(home, msg);
      box.append(c);
    }
  }
  setInterval(renderDevices, 30000);

  // ---------- 원격 조작 ----------
  async function sendCommand(type, ids, label, name) {
    if (type === 'break_start' && !confirm(`${name || '모든 기기'}에 5분 쉬는 시간을 시작할까요?`)) return;
    try {
      for (const target of ids) {
        await fs.addDoc(fs.collection(db, `${fam}/commands`), {
          type, target, minutes: 5, by: auth.currentUser?.email || '보호자', time: Date.now()
        });
      }
      toast(`${name || '모든 기기'}에 '${label}'을 보냈어요. 20초 안에 적용돼요.`);
    } catch (e) {
      toast('보내지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
  }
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
  document.querySelectorAll('.seg button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
      days = Number(b.dataset.days);
      renderReport();
    };
  });

  function renderDevSeg() {
    const seg = $('devSeg');
    seg.innerHTML = '';
    const list = sortedDevices();
    show(seg, list.length > 1);
    const opts = [['all', '전체 기기'], ...list.map(([id, s]) => [id, s.device || id])];
    if (!opts.some(([id]) => id === devFilter)) devFilter = 'all';
    for (const [id, name] of opts) {
      const b = el('button', id === devFilter ? 'on' : '', name);
      b.onclick = () => { devFilter = id; renderDevSeg(); renderReport(); renderEvents(); };
      seg.append(b);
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
