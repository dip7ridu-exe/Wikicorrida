// ===== WikiCorrida — lógica principal =====
import * as wiki from './wiki.js';
import * as store from './storage.js';
import { CATEGORIES, DIFFICULTY, pickTopics, randomFamous } from './topics.js';
import { HostNet, ClientNet, cleanCode } from './net.js';

const $ = id => document.getElementById(id);
const COUNTDOWN_MS = 5000;
const TIME_CHIPS = [1, 2, 3, 5, 7, 10, 15, 20, 30];

// Estado local deste navegador
const S = {
  role: null,        // 'host' | 'client'
  myId: null,
  net: null,
  room: null,        // último estado recebido da sala (o que aparece na tela)
  hostRoom: null,    // estado oficial (só existe no navegador do anfitrião)
  offset: 0,         // diferença entre o relógio do anfitrião e o meu
  lastMsgAt: 0,
  lastFeedId: null,
  g: null,           // dados da minha rodada atual
  view: newView(),   // o que aparece na área do artigo (jogar ou assistir)
  scrollCache: {},   // última rolagem conhecida de cada jogador
  watchers: new Map(),   // (anfitrião) quem está assistindo quem
  lastScroll: new Map(), // (anfitrião) última rolagem de cada jogador
  recorded: new Set(),   // partidas já salvas no histórico
  hostTimer: null,
  pingTimer: null,
  cdTimer: null,
  busyStart: false
};

function newView() {
  return { mode: 'play', watchId: null, follow: true, peek: null, shownTitle: '', loading: null, failed: null, token: 0 };
}

// ---------------------------------------------------------------- utilitários
const now = () => Date.now() + S.offset;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtTime(ms) {
  if (ms == null || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function fmtMinutes(min) {
  const total = Math.round(min * 60);
  const m = Math.floor(total / 60), s = total % 60;
  if (!m) return `${s} segundos`;
  return s ? `${m} min ${s} s` : `${m} min`;
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3500);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
}

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
}

function overlay(id, on) {
  $(id).classList.toggle('hidden', !on);
}

function alertBox(title, text) {
  $('alert-title').textContent = title;
  $('alert-text').textContent = text;
  overlay('overlay-alert', true);
}

function colorFor(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 65% 48%)`;
}

function avatar(p) {
  return `<span class="avatar" style="background:${colorFor(p.id)}">${esc((p.name || '?').charAt(0).toUpperCase())}</span>`;
}

function myPlayer() {
  return S.room && S.room.players[S.myId];
}

function isHost() {
  return S.role === 'host';
}

function sendAction(msg) {
  if (isHost()) hostHandle(S.myId, msg);
  else if (S.net) S.net.send(msg);
}

function roomLink(code) {
  return location.origin + location.pathname + '?sala=' + code;
}

function timeText(st) {
  return st.timeMode === 'free' ? '♾️ sem limite de tempo' : `⏱️ ${fmtMinutes(st.timeLimit)}`;
}

// ---------------------------------------------------------------- tela inicial
function initHome() {
  $('in-name').value = localStorage.getItem('wr-name') || '';
  const code = cleanCode(new URLSearchParams(location.search).get('sala'));
  if (code) {
    $('in-code').value = code;
    $('home-msg').textContent = `Você foi convidado para a sala ${code}. Digite seu apelido e toque em Entrar.`;
  }

  $('btn-create').onclick = () => {
    const name = requireName();
    if (name) createRoom(name);
  };
  $('btn-join').onclick = () => {
    const name = requireName();
    if (!name) return;
    const code = cleanCode($('in-code').value);
    if (code.length < 4) {
      homeMsg('Digite o código da sala.', true);
      $('in-code').focus();
      return;
    }
    joinRoom(name, code);
  };
  $('in-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });
  $('in-name').addEventListener('keydown', e => {
    if (e.key === 'Enter') (cleanCode($('in-code').value) ? $('btn-join') : $('btn-create')).click();
  });
  refreshHomeStats();
}

function refreshHomeStats() {
  const st = store.computeStats();
  $('home-stats').textContent = st.total || st.training ? `· ${st.wins}V / ${st.losses}D` : '';
}

function requireName() {
  const name = $('in-name').value.trim().slice(0, 18);
  if (!name) {
    homeMsg('Escolha um apelido primeiro.', true);
    $('in-name').focus();
    return null;
  }
  localStorage.setItem('wr-name', name);
  return name;
}

function homeMsg(text, error = false) {
  $('home-msg').textContent = text;
  $('home-msg').classList.toggle('error', error);
}

function setHomeBusy(busy, text = '', error = false) {
  $('btn-create').disabled = busy;
  $('btn-join').disabled = busy;
  homeMsg(text, error);
}

// ================================================================ ANFITRIÃO
function defaultSettings() {
  const base = {
    lang: 'pt', difficulty: 'facil', topicMode: 'random', category: 'tudo',
    customStart: '', customTarget: '', maxPlayers: 10, timeMode: 'limit', timeLimit: null
  };
  let st;
  try { st = { ...base, ...JSON.parse(localStorage.getItem('wr-settings') || '{}') }; } catch { st = base; }
  if (!DIFFICULTY[st.difficulty]) st.difficulty = 'facil';
  if (!(st.timeLimit > 0)) st.timeLimit = DIFFICULTY[st.difficulty].time / 60;
  if (st.timeMode !== 'free') st.timeMode = 'limit';
  return st;
}

function createRoom(name) {
  if (typeof Peer === 'undefined') {
    homeMsg('Não consegui carregar o módulo multiplayer (PeerJS). Verifique sua internet e recarregue a página.', true);
    return;
  }
  S.role = 'host';
  setHomeBusy(true, 'Criando sala…');
  const net = new HostNet({
    onReady: (code, id) => {
      S.myId = id;
      hostInitRoom(code, name);
      history.replaceState(null, '', '?sala=' + code);
      setHomeBusy(false);
      broadcastState();
    },
    onMessage: (id, msg) => hostHandle(id, msg),
    onLeave: id => hostPlayerLeft(id),
    onError: text => {
      if (!S.hostRoom) { resetSession(); setHomeBusy(false, text, true); }
      else toast(text, 'bad');
    }
  });
  S.net = net;
  net.start();
}

function hostInitRoom(code, name) {
  S.hostRoom = {
    code, hostId: S.myId, settings: defaultSettings(), status: 'lobby', round: 0,
    start: null, target: null, startAt: 0, endsAt: 0,
    players: {}, order: [], feed: [], feedSeq: 0, results: null, error: ''
  };
  S.watchers.clear();
  S.lastScroll.clear();
  hostAddPlayer(S.myId, name);
  clearInterval(S.hostTimer);
  let ticks = 0;
  S.hostTimer = setInterval(() => {
    ticks++;
    hostTick();
    if (ticks % 6 === 0) broadcastState(); // sinal de vida a cada ~3 s
  }, 500);
}

function uniqueName(name) {
  const names = new Set(Object.values(S.hostRoom.players).map(p => p.name.toLowerCase()));
  if (!names.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!names.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
}

function hostAddPlayer(id, name) {
  const R = S.hostRoom;
  R.players[id] = {
    id, name: uniqueName(name), clicks: 0, path: [], times: [], current: '',
    status: R.status === 'playing' ? 'spectator' : 'lobby',
    finishedAt: null, wins: 0, lastSeen: Date.now()
  };
  R.order.push(id);
}

function pushFeed(text, kind = '') {
  const R = S.hostRoom;
  R.feed.push({ id: ++R.feedSeq, text, kind });
  if (R.feed.length > 25) R.feed.shift();
}

/** Entrega uma mensagem para um jogador (ou para mim mesmo, se eu for o anfitrião). */
function hostDeliver(id, msg) {
  if (id === S.myId) handleDirectMessage(msg);
  else S.net.send(id, msg);
}

function hostHandle(id, msg) {
  const R = S.hostRoom;
  if (!R || !msg) return;
  const p = R.players[id];
  if (p) p.lastSeen = Date.now();

  switch (msg.type) {
    case 'join': {
      if (p) { broadcastState(); return; }
      if (Object.keys(R.players).length >= R.settings.maxPlayers) {
        S.net.send(id, { type: 'error', text: 'Essa sala está cheia.' });
        S.net.kick(id);
        return;
      }
      const name = String(msg.name || '').trim().slice(0, 18) || 'Jogador';
      hostAddPlayer(id, name);
      pushFeed(`👋 ${R.players[id].name} entrou na sala`);
      broadcastState();
      return;
    }
    case 'nav': return hostNav(id, msg);
    case 'giveup': {
      if (!p || R.status !== 'playing' || p.status !== 'playing') return;
      p.status = 'gaveup';
      pushFeed(`🏳️ ${p.name} desistiu`, 'bad');
      hostCheckEnd();
      broadcastState();
      return;
    }
    case 'scroll': {
      if (!p || R.status !== 'playing') return;
      const data = { y: Math.max(0, Math.min(1, Number(msg.y) || 0)), title: String(msg.title || '').slice(0, 300) };
      S.lastScroll.set(id, data);
      for (const [watcher, target] of S.watchers) {
        if (target === id && watcher !== id) hostDeliver(watcher, { type: 'scroll', id, ...data });
      }
      return;
    }
    case 'watch': {
      if (!p) return;
      const target = R.players[msg.target] ? msg.target : null;
      S.watchers.set(id, target);
      const last = target && S.lastScroll.get(target);
      if (last) hostDeliver(id, { type: 'scroll', id: target, ...last });
      return;
    }
    case 'leave': {
      hostPlayerLeft(id);
      S.net.kick(id);
      return;
    }
    default: return; // 'ping' e desconhecidos
  }
}

function hostNav(id, msg) {
  const R = S.hostRoom;
  const p = R.players[id];
  if (!p || R.status !== 'playing' || p.status !== 'playing') return;
  if (now() < R.startAt - 800) return;
  if (msg.back && !DIFFICULTY[R.settings.difficulty].back) return;
  const title = String(msg.title || '').slice(0, 300);
  if (!title) return;

  p.clicks++;
  p.path.push(title);
  p.times.push(Math.max(0, now() - R.startAt));
  p.current = title;
  S.lastScroll.set(id, { y: 0, title });
  if (wiki.sameTitle(title, R.target.title)) {
    p.status = 'finished';
    p.finishedAt = Math.max(0, now() - R.startAt);
    pushFeed(`🏁 ${p.name} chegou com ${p.clicks} clique${p.clicks === 1 ? '' : 's'}!`, 'good');
    hostCheckEnd();
  }
  broadcastState();
}

function hostPlayerLeft(id) {
  const R = S.hostRoom;
  if (!R) return;
  const p = R.players[id];
  if (!p || id === S.myId) return;
  pushFeed(`🚪 ${p.name} saiu da sala`);
  delete R.players[id];
  R.order = R.order.filter(x => x !== id);
  S.watchers.delete(id);
  S.lastScroll.delete(id);
  hostCheckEnd();
  broadcastState();
}

function hostTick() {
  const R = S.hostRoom;
  if (!R) return;
  for (const p of Object.values(R.players)) {
    if (p.id !== S.myId && Date.now() - p.lastSeen > 16000) {
      hostPlayerLeft(p.id);
      S.net.kick(p.id);
    }
  }
  if (R.status === 'playing' && R.endsAt && now() >= R.endsAt) hostEndRound('time');
}

function hostCheckEnd() {
  const R = S.hostRoom;
  if (R.status !== 'playing') return;
  const active = Object.values(R.players).filter(p => p.status !== 'spectator');
  if (active.length && active.every(p => p.status !== 'playing')) hostEndRound('all');
}

function ranking(players) {
  const order = { finished: 0, playing: 1, timeout: 1, unfinished: 1, gaveup: 2 };
  return players
    .filter(p => p.status !== 'spectator' && p.status !== 'lobby')
    .sort((a, b) => {
      const oa = order[a.status] ?? 3, ob = order[b.status] ?? 3;
      if (oa !== ob) return oa - ob;
      if (a.status === 'finished') return a.clicks - b.clicks || a.finishedAt - b.finishedAt;
      return b.clicks - a.clicks;
    });
}

function hostEndRound(reason) {
  const R = S.hostRoom;
  if (R.status !== 'playing') return;
  const endedAt = Date.now();
  for (const p of Object.values(R.players)) {
    if (p.status === 'playing') p.status = reason === 'time' ? 'timeout' : 'unfinished';
  }
  const list = ranking(Object.values(R.players));
  const winner = list.find(p => p.status === 'finished');
  if (winner) winner.wins++;
  R.results = {
    reason, round: R.round, start: R.start.title, target: R.target.title, endedAt,
    duration: Math.max(0, endedAt - R.startAt),
    settings: {
      difficulty: R.settings.difficulty, lang: R.settings.lang,
      timeMode: R.settings.timeMode, timeLimit: R.settings.timeLimit
    },
    winnerId: winner ? winner.id : null,
    ranking: list.map(p => ({
      id: p.id, name: p.name, clicks: p.clicks, time: p.finishedAt, status: p.status,
      path: p.path.slice(), times: p.times.slice()
    }))
  };
  R.status = 'results';
  S.watchers.clear();
  pushFeed(winner ? `🏆 ${winner.name} venceu a rodada ${R.round}!` : `⏱️ Rodada ${R.round} terminou sem vencedor`, 'good');
  broadcastState();
}

async function hostStartRound() {
  const R = S.hostRoom;
  if (!R || S.busyStart || (R.status !== 'lobby' && R.status !== 'results')) return;
  S.busyStart = true;
  const prevStatus = R.status;
  R.status = 'preparing';
  R.error = '';
  broadcastState();
  try {
    const { start, target } = await pickTopics(R.settings);
    const info = await wiki.summary(R.settings.lang, target);
    R.round++;
    R.start = { title: start };
    R.target = { title: target, ...info };
    R.startAt = now() + COUNTDOWN_MS;
    R.endsAt = R.settings.timeMode === 'free' ? 0 : R.startAt + Math.round(R.settings.timeLimit * 60000);
    R.results = null;
    S.watchers.clear();
    S.lastScroll.clear();
    for (const p of Object.values(R.players)) {
      Object.assign(p, { status: 'playing', clicks: 0, path: [start], times: [0], current: start, finishedAt: null });
    }
    R.status = 'playing';
    pushFeed(`🚦 Rodada ${R.round}: ${start} ➜ ${target}`);
  } catch (e) {
    R.status = prevStatus === 'results' ? 'lobby' : prevStatus;
    R.error = (e && e.message) || 'Não consegui sortear os artigos. Tente de novo.';
    if (/fetch|network|HTTP/i.test(R.error)) R.error = 'Não consegui falar com a Wikipédia. Verifique sua internet e tente de novo.';
  }
  S.busyStart = false;
  broadcastState();
}

function hostUpdateSetting(key, value) {
  const R = S.hostRoom;
  if (!isHost() || !R || (R.status !== 'lobby' && R.status !== 'results')) return;
  if (key === 'maxPlayers') {
    const count = Object.keys(R.players).length;
    value = Math.max(2, Math.min(10, Number(value) || 10));
    if (value < count) {
      toast(`Já tem ${count} jogadores na sala.`, 'bad');
      value = count;
    }
  }
  if (key === 'timeLimit') {
    value = Math.round(Number(value) * 2) / 2;
    if (!(value >= 0.5)) value = 0.5;
    if (value > 180) value = 180;
  }
  R.settings[key] = value;
  // ao trocar a dificuldade, o tempo volta para o sugerido dela
  if (key === 'difficulty') R.settings.timeLimit = DIFFICULTY[value].time / 60;
  R.error = '';
  localStorage.setItem('wr-settings', JSON.stringify(R.settings));
  broadcastState();
}

function publicRoom() {
  const copy = JSON.parse(JSON.stringify(S.hostRoom));
  for (const p of Object.values(copy.players)) delete p.lastSeen;
  return copy;
}

function broadcastState() {
  if (!S.hostRoom || !isHost()) return;
  const msg = { type: 'state', room: publicRoom(), hostNow: Date.now() };
  S.net.broadcast(msg);
  onState(msg);
}

// ================================================================ CONVIDADO
function joinRoom(name, code) {
  if (typeof Peer === 'undefined') {
    homeMsg('Não consegui carregar o módulo multiplayer (PeerJS). Verifique sua internet e recarregue a página.', true);
    return;
  }
  S.role = 'client';
  setHomeBusy(true, `Conectando na sala ${code}…`);
  const net = new ClientNet({
    onOpen: id => {
      S.myId = id;
      S.lastMsgAt = Date.now();
      net.send({ type: 'join', name });
      clearInterval(S.pingTimer);
      S.pingTimer = setInterval(() => {
        net.send({ type: 'ping' });
        if (Date.now() - S.lastMsgAt > 16000) roomClosed('Perdemos contato com o anfitrião da sala.');
      }, 3000);
    },
    onMessage: msg => {
      S.lastMsgAt = Date.now();
      if (msg.type === 'state') {
        if (!S.room) {
          setHomeBusy(false);
          history.replaceState(null, '', '?sala=' + msg.room.code);
        }
        onState(msg);
      } else if (msg.type === 'error') {
        roomClosed(msg.text || 'A sala foi encerrada.');
      } else {
        handleDirectMessage(msg);
      }
    },
    onClose: () => { if (S.role) roomClosed('A conexão com a sala caiu (o anfitrião saiu ou a internet falhou).'); },
    onError: text => {
      if (!S.room) { resetSession(); setHomeBusy(false, text, true); }
      else toast(text, 'bad');
    }
  });
  S.net = net;
  net.connect(code);
}

/** Mensagens que vão só para mim (ex.: rolagem de quem estou assistindo). */
function handleDirectMessage(msg) {
  if (msg.type === 'scroll') onWatchScroll(msg);
}

// ================================================================ SAÍDA
function resetSession() {
  clearInterval(S.hostTimer);
  clearInterval(S.pingTimer);
  clearInterval(S.cdTimer);
  if (S.net) S.net.destroy();
  Object.assign(S, {
    role: null, myId: null, net: null, room: null, hostRoom: null, g: null, offset: 0,
    lastFeedId: null, busyStart: false, view: newView(), scrollCache: {}
  });
  S.watchers.clear();
  S.lastScroll.clear();
  document.body.classList.remove('is-host');
  ['overlay-countdown', 'overlay-win', 'overlay-prep', 'overlay-goal', 'overlay-path'].forEach(id => overlay(id, false));
  $('side').classList.remove('open');
}

function roomClosed(text) {
  if (!S.role) return;
  resetSession();
  history.replaceState(null, '', location.pathname);
  showScreen('home');
  setHomeBusy(false);
  refreshHomeStats();
  alertBox('Sala encerrada', text);
}

function leaveRoom() {
  if (isHost()) {
    if (!confirm('Se você sair, a sala será encerrada para todos. Sair mesmo?')) return;
    S.net.broadcast({ type: 'error', text: 'O anfitrião encerrou a sala.' });
    const net = S.net;
    S.net = null;
    setTimeout(() => net.destroy(), 400);
  } else if (S.net) {
    S.net.send({ type: 'leave' });
  }
  resetSession();
  history.replaceState(null, '', location.pathname);
  showScreen('home');
  setHomeBusy(false);
  refreshHomeStats();
}

// ================================================================ RENDERIZAÇÃO
function onState(msg) {
  S.offset = isHost() ? 0 : msg.hostNow - Date.now();
  const prev = S.room;
  S.room = msg.room;
  render(prev);
  showFeedToasts();
}

function render(prev) {
  const R = S.room;
  document.body.classList.toggle('is-host', isHost());
  overlay('overlay-prep', R.status === 'preparing');

  if (R.status === 'lobby') {
    endLocalRound();
    showScreen('lobby');
    renderLobby();
  } else if (R.status === 'preparing') {
    if (!document.querySelector('#screen-results.active')) showScreen('lobby');
    renderLobby();
  } else if (R.status === 'playing') {
    if (!S.g || S.g.round !== R.round) startLocalRound();
    showScreen('game');
    renderGame(prev);
  } else if (R.status === 'results') {
    endLocalRound();
    recordHistory();
    showScreen('results');
    renderResults();
  }
}

function showFeedToasts() {
  const feed = S.room.feed || [];
  const last = feed.length ? feed[feed.length - 1].id : 0;
  if (S.lastFeedId == null) { S.lastFeedId = last; return; }
  for (const f of feed) {
    if (f.id > S.lastFeedId && (f.kind === 'good' || f.kind === 'bad' || S.room.status === 'lobby')) toast(f.text, f.kind);
  }
  S.lastFeedId = last;
}

// ---------------------------------------------------------------- sala
function initLobbyControls() {
  $('diff-options').innerHTML = Object.entries(DIFFICULTY)
    .map(([k, d]) => `<button data-diff="${k}">${d.emoji} ${d.label}</button>`).join('');
  $('diff-options').addEventListener('click', e => {
    const b = e.target.closest('button[data-diff]');
    if (b) hostUpdateSetting('difficulty', b.dataset.diff);
  });
  $('mode-options').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (b) hostUpdateSetting('topicMode', b.dataset.mode);
  });

  // tempo
  $('time-mode').addEventListener('click', e => {
    const b = e.target.closest('button[data-tm]');
    if (b) hostUpdateSetting('timeMode', b.dataset.tm);
  });
  $('time-chips').innerHTML = TIME_CHIPS.map(m => `<button data-min="${m}">${m} min</button>`).join('');
  $('time-chips').addEventListener('click', e => {
    const b = e.target.closest('button[data-min]');
    if (b) hostUpdateSetting('timeLimit', Number(b.dataset.min));
  });
  $('in-time').addEventListener('change', e => {
    if (e.target.value !== '') hostUpdateSetting('timeLimit', Number(e.target.value));
  });

  $('sel-category').innerHTML = Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('sel-category').onchange = e => hostUpdateSetting('category', e.target.value);
  $('sel-lang').onchange = e => hostUpdateSetting('lang', e.target.value);
  $('sel-max').innerHTML = Array.from({ length: 9 }, (_, i) => `<option value="${i + 2}">${i + 2} jogadores</option>`).join('');
  $('sel-max').onchange = e => hostUpdateSetting('maxPlayers', Number(e.target.value));

  for (const slot of ['start', 'target']) {
    const input = $('in-' + slot);
    const key = slot === 'start' ? 'customStart' : 'customTarget';
    let saveT, sugT;
    input.addEventListener('input', () => {
      clearTimeout(saveT);
      clearTimeout(sugT);
      saveT = setTimeout(() => hostUpdateSetting(key, input.value.trim()), 400);
      sugT = setTimeout(async () => {
        if (!S.room) return;
        try {
          const list = await wiki.suggest(S.room.settings.lang, input.value);
          $('dl-' + slot).innerHTML = list.map(t => `<option value="${esc(t)}">`).join('');
        } catch { /* sem sugestões */ }
      }, 250);
    });
    input.addEventListener('change', () => { clearTimeout(saveT); hostUpdateSetting(key, input.value.trim()); });
  }
  document.querySelectorAll('[data-dice]').forEach(b => {
    b.onclick = () => {
      if (!S.room) return;
      const slot = b.dataset.dice;
      let t = randomFamous(S.room.settings.category, S.room.settings.lang);
      const other = slot === 'start' ? S.room.settings.customTarget : S.room.settings.customStart;
      if (wiki.sameTitle(t, other)) t = randomFamous(S.room.settings.category, S.room.settings.lang);
      $('in-' + slot).value = t;
      hostUpdateSetting(slot === 'start' ? 'customStart' : 'customTarget', t);
    };
  });

  $('btn-start').onclick = () => hostStartRound();
  $('btn-leave-lobby').onclick = leaveRoom;
  $('btn-copy').onclick = async () => {
    const url = roomLink(S.room.code);
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copiado! Mande para os amigos 😉', 'good');
    } catch {
      if (navigator.share) navigator.share({ title: 'WikiCorrida', text: 'Entra na minha sala!', url }).catch(() => {});
      else prompt('Copie o link da sala:', url);
    }
  };
}

function setValue(el, v) {
  if (document.activeElement !== el && el.value !== String(v)) el.value = v;
}

function renderLobby() {
  const R = S.room;
  const host = isHost();
  const players = R.order.map(id => R.players[id]).filter(Boolean);
  $('lobby-code').textContent = R.code;
  $('lobby-count').textContent = `${players.length}/${R.settings.maxPlayers}`;
  $('lobby-players').innerHTML = players.map(p => `
    <li>${avatar(p)}
      <span class="p-name">${esc(p.name)}${p.id === S.myId ? ' <span class="p-tag">(você)</span>' : ''}</span>
      ${p.wins ? `<span class="p-wins">🏆 ${p.wins}</span>` : ''}
      ${p.id === R.hostId ? '<span class="p-tag">👑 anfitrião</span>' : ''}
    </li>`).join('');
  $('lobby-wait').classList.toggle('hidden', host);

  const st = R.settings;
  document.querySelector('.settings').classList.toggle('locked', !host);
  $('settings-lock').classList.toggle('hidden', host);
  document.querySelectorAll('#diff-options button').forEach(b => {
    b.classList.toggle('on', b.dataset.diff === st.difficulty);
    b.disabled = !host;
  });
  $('diff-desc').textContent = DIFFICULTY[st.difficulty].desc;
  document.querySelectorAll('#mode-options button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === st.topicMode);
    b.disabled = !host;
  });
  $('mode-random').classList.toggle('hidden', st.topicMode !== 'random');
  $('mode-custom').classList.toggle('hidden', st.topicMode !== 'custom');

  // tempo
  document.querySelectorAll('#time-mode button').forEach(b => {
    b.classList.toggle('on', b.dataset.tm === st.timeMode);
    b.disabled = !host;
  });
  $('time-limit-box').classList.toggle('hidden', st.timeMode === 'free');
  document.querySelectorAll('#time-chips button').forEach(b => {
    b.classList.toggle('on', Number(b.dataset.min) === st.timeLimit);
    b.disabled = !host;
  });
  setValue($('in-time'), st.timeLimit);
  $('in-time').disabled = !host;
  $('time-desc').textContent = st.timeMode === 'free'
    ? 'Sem limite: o cronômetro continua contando o tempo de cada um, mas a rodada só acaba quando todos chegarem/desistirem ou o anfitrião encerrar.'
    : `Cada rodada dura ${fmtMinutes(st.timeLimit)}.`;

  for (const [id, v] of [['sel-category', st.category], ['sel-lang', st.lang], ['sel-max', st.maxPlayers], ['in-start', st.customStart], ['in-target', st.customTarget]]) {
    const el = $(id);
    setValue(el, v ?? '');
    el.disabled = !host;
  }
  $('in-start').placeholder = host ? 'Ex.: Grand Theft Auto VI' : '(sorteado)';
  $('in-target').placeholder = host ? 'Ex.: Blackpink' : '(sorteado)';
  $('lobby-error').textContent = R.error || '';
  $('btn-start').classList.toggle('hidden', !host);
  $('btn-start').disabled = R.status === 'preparing';
  $('btn-start').textContent = players.length < 2 ? '▶ Começar (treino sozinho)' : `▶ Começar partida (${players.length} jogadores)`;
}

// ---------------------------------------------------------------- partida
function canPlay() {
  const R = S.room, g = S.g, me = myPlayer();
  return !!(R && g && me && !g.done && !g.spectator && R.status === 'playing' && me.status === 'playing' &&
    now() >= R.startAt && (!R.endsAt || now() < R.endsAt));
}

function iAmDone() {
  const g = S.g, me = myPlayer();
  return !!(g && (g.spectator || g.done || !me || me.status !== 'playing'));
}

function startLocalRound() {
  const R = S.room;
  const me = myPlayer();
  clearInterval(S.cdTimer);
  overlay('overlay-win', false);
  overlay('overlay-path', false);
  S.g = {
    round: R.round, stack: [R.start.title], path: [R.start.title], current: R.start.title,
    clicks: 0, loading: false, done: false, spectator: !me || me.status === 'spectator', winShown: false
  };
  S.view = newView();
  S.scrollCache = {};
  $('article').replaceChildren();
  $('article-title').textContent = '';
  $('side').classList.remove('open');

  if (S.g.spectator) {
    toast('Partida em andamento — você joga na próxima. Assistindo…');
    const target = autoWatchTarget();
    if (target) enterWatch(target, { silent: true });
    return;
  }

  navigate(R.start.title, { initial: true });

  if (now() < R.startAt) {
    $('cd-start').textContent = R.start.title;
    $('cd-target').textContent = R.target.title;
    $('cd-target-info').innerHTML = targetInfoHtml(R.target);
    const d = DIFFICULTY[R.settings.difficulty];
    $('cd-rules').textContent = `${d.emoji} ${d.label} · ${timeText(R.settings)} · ` +
      (d.back ? 'voltar é permitido (conta como clique)' : 'sem voltar');
    overlay('overlay-countdown', true);
    const tick = () => {
      const left = S.room ? S.room.startAt - now() : 0;
      $('cd-number').textContent = left > 0 ? Math.ceil(left / 1000) : 'VAI!';
      if (left <= -400 || !S.room || S.room.status !== 'playing') {
        clearInterval(S.cdTimer);
        overlay('overlay-countdown', false);
        renderGame();
      }
    };
    tick();
    S.cdTimer = setInterval(tick, 100);
  }
}

function endLocalRound() {
  if (!S.g) return;
  clearInterval(S.cdTimer);
  ['overlay-countdown', 'overlay-win', 'overlay-goal', 'overlay-path'].forEach(id => overlay(id, false));
  $('side').classList.remove('open');
  S.g = null;
  S.view = newView();
}

function targetInfoHtml(t) {
  if (!t || (!t.extract && !t.description)) return '';
  return `${t.thumb ? `<img src="${esc(t.thumb)}" alt="">` : ''}
    <div>${t.description ? `<em>${esc(t.description)}</em>` : ''}${esc(t.extract || '')}</div>`;
}

async function navigate(title, opts = {}) {
  const g = S.g;
  const R = S.room;
  if (!g || g.loading) return;
  if (!opts.initial && !canPlay()) return;
  g.loading = true;
  setLoading(true);
  try {
    const art = await wiki.fetchArticle(R.settings.lang, title);
    if (S.g !== g) return; // a rodada mudou enquanto carregava
    if (S.view.mode === 'play') renderArticle(art);
    if (!opts.initial) {
      g.clicks++;
      g.path.push(art.title);
      g.current = art.title;
      if (opts.back) g.stack.pop();
      else g.stack.push(art.title);
      if (wiki.sameTitle(art.title, S.room.target.title)) g.done = true;
      lastSentScroll = -1;
      sendAction({ type: 'nav', title: art.title, back: !!opts.back });
      if (g.done) showWin();
    }
  } catch (e) {
    if (S.g !== g) return;
    if (opts.initial) {
      $('article').innerHTML = `<p>Não consegui carregar o artigo inicial.</p><p><button class="btn btn-secondary" id="retry-start">Tentar de novo</button></p>`;
      $('retry-start').onclick = () => navigate(title, opts);
    } else {
      toast('Não consegui abrir esse artigo. Tente de novo ou outro link.', 'bad');
    }
  } finally {
    if (S.g === g) {
      g.loading = false;
      setLoading(false);
      renderGame();
    }
  }
}

function setLoading(on) {
  $('article-loading').classList.toggle('hidden', !on);
  $('article').classList.toggle('dim', on);
}

function renderArticle(art) {
  $('article-title').textContent = art.title;
  $('article').replaceChildren(wiki.buildArticleElement(art.html));
  $('article-wrap').scrollTop = 0;
  S.view.shownTitle = art.title;
}

function showWin() {
  const g = S.g, R = S.room;
  if (!g || g.winShown) return;
  g.winShown = true;
  $('win-text').innerHTML = `Você chegou em <b>${esc(R.target.title)}</b> com <b>${g.clicks} clique${g.clicks === 1 ? '' : 's'}</b> em ${fmtTime(now() - R.startAt)}.`;
  const someoneLeft = Object.values(R.players).some(p => p.id !== S.myId && p.status === 'playing');
  $('btn-win-watch').classList.toggle('hidden', !someoneLeft);
  overlay('overlay-win', true);
}

// ---------------------------------------------------------------- assistir outros jogadores
function autoWatchTarget() {
  const R = S.room;
  const playing = Object.values(R.players)
    .filter(p => p.id !== S.myId && p.status === 'playing')
    .sort((a, b) => b.clicks - a.clicks);
  if (playing.length) return playing[0].id;
  const me = myPlayer();
  if (me && me.status !== 'spectator') return me.id;
  const any = Object.values(R.players).find(p => p.status !== 'spectator');
  return any ? any.id : null;
}

function enterWatch(id, { peek = null, silent = false } = {}) {
  const R = S.room;
  if (!R || !R.players[id] || !iAmDone()) return;
  const changed = S.view.mode !== 'watch' || S.view.watchId !== id;
  S.view.mode = 'watch';
  S.view.watchId = id;
  S.view.follow = peek == null;
  S.view.peek = peek;
  if (changed) {
    S.view.shownTitle = id === S.myId ? S.view.shownTitle : '';
    sendAction({ type: 'watch', target: id });
    if (!silent && id !== S.myId) toast(`👀 Assistindo ${R.players[id].name}`);
  }
  $('side').classList.remove('open');
  renderGame();
}

function syncWatch() {
  const R = S.room, v = S.view;
  if (v.mode !== 'watch') return;
  const p = R.players[v.watchId];
  if (!p) {
    const next = autoWatchTarget();
    if (next && next !== v.watchId) enterWatch(next, { silent: true });
    return;
  }
  const want = v.follow ? (p.current || p.path[p.path.length - 1]) : v.peek;
  if (!want || wiki.sameTitle(want, v.shownTitle) || wiki.sameTitle(want, v.loading) || wiki.sameTitle(want, v.failed)) return;
  loadWatchArticle(want);
}

async function loadWatchArticle(title) {
  const v = S.view;
  const token = ++v.token;
  v.loading = title;
  setLoading(true);
  try {
    const art = await wiki.fetchArticle(S.room.settings.lang, title);
    if (token !== S.view.token || S.view.mode !== 'watch') return;
    renderArticle(art);
    v.failed = null;
    const sc = S.scrollCache[v.watchId];
    if (v.follow && sc && wiki.sameTitle(sc.title, art.title)) applyScroll(sc.y, false);
  } catch {
    if (token === S.view.token) {
      v.failed = title;
      toast('Não consegui abrir o artigo desse jogador.', 'bad');
    }
  } finally {
    if (token === S.view.token) {
      v.loading = null;
      setLoading(false);
      renderGame();
    }
  }
}

function onWatchScroll(msg) {
  S.scrollCache[msg.id] = { y: msg.y, title: msg.title };
  const v = S.view;
  if (v.mode === 'watch' && v.follow && v.watchId === msg.id && wiki.sameTitle(msg.title, v.shownTitle)) {
    applyScroll(msg.y, true);
  }
}

function applyScroll(y, smooth) {
  const wrap = $('article-wrap');
  const top = y * Math.max(0, wrap.scrollHeight - wrap.clientHeight);
  wrap.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
}

// envio da minha rolagem (para quem estiver me assistindo)
let lastSentScroll = -1;
let scrollTimer = null;
function onMyScroll() {
  if (scrollTimer) return;
  scrollTimer = setTimeout(() => {
    scrollTimer = null;
    if (S.view.mode !== 'play' || !canPlay()) return;
    const wrap = $('article-wrap');
    const max = wrap.scrollHeight - wrap.clientHeight;
    const y = max > 0 ? Math.round((wrap.scrollTop / max) * 1000) / 1000 : 0;
    if (Math.abs(y - lastSentScroll) < 0.004) return;
    lastSentScroll = y;
    sendAction({ type: 'scroll', y, title: S.g.current });
  }, 400);
}

function watchedPlayer() {
  return S.view.mode === 'watch' && S.room ? S.room.players[S.view.watchId] : null;
}

function renderWatchBar() {
  const p = watchedPlayer();
  const bar = $('watch-bar');
  if (!p) { bar.classList.add('hidden'); return; }
  const self = p.id === S.myId;
  const v = S.view;
  let status = STATUS_TXT[p.status] || '';
  if (p.status === 'finished') status = `✅ chegou em ${fmtTime(p.finishedAt)}`;
  const live = v.follow
    ? `<span class="live-dot">${p.status === 'playing' ? '🔴 Ao vivo' : '📍 Último artigo'}</span>`
    : `<button class="btn btn-ghost small" id="btn-follow">${p.status === 'playing' ? '🔴 Voltar ao vivo' : '⏭ Ir para o fim'}</button>`;
  bar.innerHTML = `
    ${avatar(p)}
    <div class="wb-text">
      <b>${self ? '📜 Revendo o seu caminho' : '👀 Assistindo ' + esc(p.name)}</b>
      <span>${p.clicks} clique${p.clicks === 1 ? '' : 's'} · ${status}</span>
    </div>
    ${live}`;
  bar.classList.remove('hidden');
  const f = $('btn-follow');
  if (f) f.onclick = () => { S.view.follow = true; S.view.peek = null; renderGame(); };
}

// ---------------------------------------------------------------- partida (tela)
const STATUS_TXT = {
  playing: 'jogando…', finished: 'chegou', gaveup: '🏳️ desistiu', spectator: '👀 assistindo',
  timeout: '⏱️ tempo esgotado', unfinished: 'não terminou', lobby: ''
};

function renderGame(prev) {
  const R = S.room, g = S.g;
  if (!R || R.status !== 'playing' || !g) return;
  const me = myPlayer();
  const diff = DIFFICULTY[R.settings.difficulty];
  const done = iAmDone();
  const watching = S.view.mode === 'watch';

  syncWatch();
  renderWatchBar();

  $('goal-title').textContent = R.target.title;
  $('my-clicks').textContent = g.spectator ? '–' : g.clicks;
  $('btn-back').classList.toggle('hidden', !diff.back || done);
  $('btn-back').disabled = !canPlay() || g.stack.length < 2;
  $('btn-giveup').classList.toggle('hidden', done);
  $('btn-giveup').disabled = !canPlay();
  $('btn-path').classList.toggle('hidden', g.spectator && !watching);
  $('btn-end-round').classList.toggle('hidden', !isHost());
  $('watch-hint').classList.toggle('hidden', !done);

  // barra de caminho: o meu, ou o de quem estou assistindo
  const shown = watchedPlayer() || (me && me.status !== 'spectator' ? { ...me, path: g.path } : null);
  const path = shown ? shown.path || [] : [];
  let activeIdx = path.length - 1;
  if (watching && !S.view.follow && S.view.peek) {
    for (let i = path.length - 1; i >= 0; i--) if (wiki.sameTitle(path[i], S.view.peek)) { activeIdx = i; break; }
  }
  $('path-bar').classList.toggle('clickable', done);
  $('path-bar').innerHTML = path.map((t, i) =>
    `${i ? '<span class="arrow">›</span>' : ''}<span class="step${i === activeIdx ? ' last' : ''}" data-i="${i}">${i}. ${esc(t)}</span>`).join('');
  const active = $('path-bar').querySelector('.step.last');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  // placar ao vivo
  const players = Object.values(R.players).filter(p => p.status !== 'lobby');
  const live = players.slice().sort((a, b) => {
    const rank = s => (s === 'finished' ? 0 : s === 'playing' ? 1 : s === 'spectator' ? 3 : 2);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    if (a.status === 'finished') return a.clicks - b.clicks || a.finishedAt - b.finishedAt;
    return a.clicks - b.clicks;
  });
  let place = 0;
  $('live-players').classList.toggle('clickable', done);
  $('live-players').innerHTML = live.map(p => {
    const mine = p.id === S.myId;
    const prevP = prev && prev.players && prev.players[p.id];
    const bumped = !!(prevP && prev.round === R.round && prevP.clicks < p.clicks);
    let status = STATUS_TXT[p.status] || '';
    if (p.status === 'finished') status = `<b>✅ ${++place}º · chegou em ${fmtTime(p.finishedAt)}</b>`;
    else if (p.status === 'playing' && (done || mine) && p.current) status = `📍 ${esc(p.current)}`;
    const isWatched = watching && S.view.watchId === p.id;
    const canWatch = done && p.status !== 'spectator';
    return `<li class="${p.status}${mine ? ' me' : ''}${isWatched ? ' watching' : ''}" ${canWatch ? `data-id="${esc(p.id)}"` : ''}>
      ${avatar(p)}
      <span class="p-name">${esc(p.name)}${mine ? ' (você)' : ''}${isWatched ? ' 👀' : ''}</span>
      <span class="clicks${bumped ? ' bump' : ''}">${p.status === 'spectator' ? '–' : p.clicks}<small>cliques</small></span>
      <span class="status">${status}</span>
    </li>`;
  }).join('');
  const finishedCount = players.filter(p => p.status === 'finished').length;
  $('players-badge').textContent = `${finishedCount}/${players.filter(p => p.status !== 'spectator').length}`;

  $('feed').innerHTML = (R.feed || []).slice(-8).reverse().map(f => `<div>${esc(f.text)}</div>`).join('');
  updateTimer();
}

function updateTimer() {
  const R = S.room;
  if (!R || R.status !== 'playing') return;
  if (!R.endsAt) {
    $('timer-label').textContent = 'Tempo ♾️';
    $('timer').textContent = fmtTime(Math.max(0, now() - R.startAt));
    $('timer').classList.remove('warn');
    return;
  }
  $('timer-label').textContent = 'Restante';
  const total = R.endsAt - R.startAt;
  const left = now() < R.startAt ? total : R.endsAt - now();
  $('timer').textContent = fmtTime(left);
  $('timer').classList.toggle('warn', left < 30000);
}

// ---------------------------------------------------------------- caminho (modal)
function openPathModal() {
  const R = S.room, g = S.g;
  if (!R || !g) return;
  const watched = watchedPlayer();
  const me = myPlayer();
  const p = watched || me;
  if (!p) return;
  const self = p.id === S.myId;
  const path = self && !watched ? g.path : p.path || [];
  const times = p.times || [];
  $('path-modal-title').textContent = self ? '📜 Seu caminho' : `📜 Caminho de ${p.name}`;
  $('path-modal-sub').textContent = `${R.start.title} ➜ ${R.target.title} · ${Math.max(0, path.length - 1)} clique${path.length === 2 ? '' : 's'}` +
    (iAmDone() ? ' · toque num passo para ver o artigo' : '');
  $('path-modal-list').innerHTML = path.map((t, i) => {
    const at = times[i];
    const delta = i && times[i] != null && times[i - 1] != null ? times[i] - times[i - 1] : null;
    const isTarget = wiki.sameTitle(t, R.target.title);
    return `<li data-i="${i}" class="${isTarget ? 'is-goal' : ''}">
      <span class="n">${i === 0 ? '🚩' : i}</span>
      <span class="t">${esc(t)}${isTarget ? ' 🎯' : ''}</span>
      <span class="tm">${at != null ? fmtTime(at) : ''}${delta != null ? `<small>+${fmtTime(delta)}</small>` : ''}</span>
    </li>`;
  }).join('');
  $('path-modal-list').dataset.player = p.id;
  $('path-modal-list').classList.toggle('clickable', iAmDone());
  overlay('overlay-path', true);
}

function peekStep(playerId, index) {
  const R = S.room;
  const p = R && R.players[playerId];
  if (!p || !iAmDone()) return;
  const path = p.path || [];
  const title = path[index];
  if (!title) return;
  enterWatch(playerId, { peek: index === path.length - 1 ? null : title });
}

function initGameControls() {
  $('article').addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.wiki) {
      const g = S.g;
      if (!g) return;
      if (S.view.mode === 'watch') { toast('Você está assistindo — os links ficam desativados.'); return; }
      if (g.done) { toast('Você já chegou! 🎉'); return; }
      if (S.room && now() < S.room.startAt) return;
      if (!canPlay()) return;
      if (wiki.sameTitle(a.dataset.wiki, g.current)) { toast('Esse link leva para o mesmo artigo.'); return; }
      navigate(a.dataset.wiki);
    } else if (a.dataset.anchor) {
      let target = null;
      try { target = $('article').querySelector('#' + CSS.escape(a.dataset.anchor)); } catch { /* id inválido */ }
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
  $('article-wrap').addEventListener('scroll', onMyScroll, { passive: true });

  $('btn-back').onclick = () => {
    const g = S.g;
    if (!g || !canPlay() || !DIFFICULTY[S.room.settings.difficulty].back) return;
    if (g.stack.length < 2) { toast('Não tem artigo anterior.'); return; }
    navigate(g.stack[g.stack.length - 2], { back: true });
  };
  $('btn-giveup').onclick = () => {
    if (!canPlay()) return;
    if (!confirm('Desistir desta rodada?')) return;
    S.g.done = true;
    sendAction({ type: 'giveup' });
    const target = autoWatchTarget();
    if (target) enterWatch(target);
    else renderGame();
  };
  $('btn-end-round').onclick = () => {
    if (isHost() && confirm('Encerrar a rodada agora para todos?')) hostEndRound('host');
  };
  $('goal-box').onclick = () => {
    const R = S.room;
    if (!R || !R.target) return;
    $('goal-modal-title').textContent = R.target.title;
    $('goal-modal-info').innerHTML = targetInfoHtml(R.target) || '<div>Sem resumo disponível.</div>';
    overlay('overlay-goal', true);
  };
  $('btn-players').onclick = () => $('side').classList.add('open');
  $('btn-close-side').onclick = () => $('side').classList.remove('open');
  $('btn-path').onclick = openPathModal;

  // tocar num jogador do placar = assistir a tela dele
  $('live-players').addEventListener('click', e => {
    const li = e.target.closest('li[data-id]');
    if (li) enterWatch(li.dataset.id);
  });
  // tocar num passo do caminho = ver aquele artigo
  $('path-bar').addEventListener('click', e => {
    const step = e.target.closest('.step[data-i]');
    if (!step || !iAmDone()) return;
    const pid = S.view.mode === 'watch' ? S.view.watchId : S.myId;
    peekStep(pid, Number(step.dataset.i));
  });
  $('path-modal-list').addEventListener('click', e => {
    const li = e.target.closest('li[data-i]');
    if (!li || !iAmDone()) return;
    overlay('overlay-path', false);
    peekStep($('path-modal-list').dataset.player, Number(li.dataset.i));
  });
  $('btn-win-watch').onclick = () => {
    overlay('overlay-win', false);
    const target = autoWatchTarget();
    if (target) enterWatch(target);
  };

  // modo escuro da Wikipédia
  const applyDark = on => {
    document.body.classList.toggle('wiki-dark', on);
    $('btn-dark').textContent = on ? '☀️' : '🌙';
    $('btn-dark').title = on ? 'Modo claro' : 'Modo escuro';
  };
  applyDark(localStorage.getItem('wr-dark') === '1');
  $('btn-dark').onclick = () => {
    const on = !document.body.classList.contains('wiki-dark');
    localStorage.setItem('wr-dark', on ? '1' : '0');
    applyDark(on);
  };

  setInterval(updateTimer, 250);
}

// ---------------------------------------------------------------- resultado
function renderResults() {
  const R = S.room, res = R.results;
  if (!res) return;
  const list = res.ranking;
  const winner = list.find(p => p.id === res.winnerId);
  $('res-title').textContent = winner ? `🏆 ${winner.name} venceu!` : 'Ninguém chegou ao objetivo 😅';
  const why = { time: 'O tempo acabou.', all: 'Todos terminaram.', host: 'O anfitrião encerrou a rodada.' }[res.reason] || '';
  $('res-route').innerHTML = `Rodada ${res.round}: <b>${esc(res.start)}</b> ➜ <b>${esc(res.target)}</b><br>${why}`;

  const finished = list.filter(p => p.status === 'finished');
  const medals = ['🥇', '🥈', '🥉'];
  const podiumOrder = [1, 0, 2].filter(i => finished[i]);
  $('res-podium').innerHTML = podiumOrder.map(i => {
    const p = finished[i];
    return `<div class="pod p${i + 1}">
      <div class="medal">${medals[i]}</div>
      <div class="nm">${esc(p.name)}</div>
      <div class="sc">${p.clicks} cliques · ${fmtTime(p.time)}</div>
    </div>`;
  }).join('');

  let pos = 0;
  $('res-list').innerHTML = list.map(p => {
    const done = p.status === 'finished';
    const wins = R.players[p.id] ? R.players[p.id].wins : 0;
    return `<div class="res-item${p.id === S.myId ? ' me' : ''}">
      <div class="top">
        <span class="pos">${done ? ++pos + 'º' : '–'}</span>
        ${avatar(p)}
        <span class="p-name">${esc(p.name)}${p.id === S.myId ? ' (você)' : ''} ${wins ? `<span class="p-wins">🏆 ${wins}</span>` : ''}</span>
        <span class="score">${p.clicks} cliques<small>${done ? fmtTime(p.time) : STATUS_TXT[p.status] || ''}</small></span>
      </div>
      ${pathChipsHtml(p.path, p.times)}
    </div>`;
  }).join('');
}

function pathChipsHtml(path = [], times = []) {
  return `<div class="route">${path.map((t, i) =>
    `<span title="${times[i] != null ? fmtTime(times[i]) : ''}">${esc(t)}${i && times[i] != null ? ` <small>${fmtTime(times[i])}</small>` : ''}</span>`
  ).join(' › ')}</div>`;
}

function initResultsControls() {
  $('btn-again').onclick = () => hostStartRound();
  $('btn-to-lobby').onclick = () => {
    if (!isHost() || !S.hostRoom) return;
    S.hostRoom.status = 'lobby';
    for (const p of Object.values(S.hostRoom.players)) p.status = 'lobby';
    broadcastState();
  };
  $('btn-leave-results').onclick = leaveRoom;
}

// ---------------------------------------------------------------- histórico
function recordHistory() {
  const R = S.room, res = R && R.results;
  if (!res || !res.endedAt) return;
  const id = `${R.code}-${res.round}-${res.endedAt}-${S.myId}`;
  if (S.recorded.has(id)) return;
  S.recorded.add(id);
  const me = res.ranking.find(p => p.id === S.myId);
  if (!me) return; // entrou no meio e só assistiu
  const finished = res.ranking.filter(p => p.status === 'finished');
  const winner = res.ranking.find(p => p.id === res.winnerId);
  store.addMatch({
    id,
    date: Date.now(),
    room: R.code,
    round: res.round,
    start: res.start,
    target: res.target,
    settings: res.settings || {},
    players: res.ranking.length,
    solo: res.ranking.length === 1,
    won: res.winnerId === S.myId,
    status: me.status,
    clicks: me.clicks,
    time: me.time,
    position: me.status === 'finished' ? finished.findIndex(p => p.id === S.myId) + 1 : null,
    path: me.path,
    times: me.times || [],
    myName: me.name,
    winnerName: winner ? winner.name : null,
    ranking: res.ranking.map(p => ({ name: p.name, clicks: p.clicks, time: p.time, status: p.status, me: p.id === S.myId }))
  });
  refreshHomeStats();
}

let histFilter = 'all';

function openHistory() {
  renderHistory();
  overlay('overlay-history', true);
}

function renderHistory() {
  const all = store.listMatches();
  const st = store.computeStats(all);
  const card = (value, label, cls = '') => `<div class="stat-card ${cls}"><b>${value}</b><span>${label}</span></div>`;
  $('hist-stats').innerHTML = [
    card(st.total, 'Partidas'),
    card(st.wins, 'Vitórias', 'good'),
    card(st.losses, 'Derrotas', 'bad'),
    card(st.total ? st.winRate + '%' : '–', 'Aproveitamento'),
    card(st.bestClicks ?? '–', 'Menos cliques'),
    card(st.avgClicks ?? '–', 'Média de cliques'),
    card(st.fastest != null ? fmtTime(st.fastest) : '–', 'Mais rápido'),
    card(`${st.streak} / ${st.bestStreak}`, 'Sequência (atual / melhor)'),
    card(st.training, 'Treinos sozinho'),
    card(st.gaveUp, 'Desistências')
  ].join('');

  document.querySelectorAll('#hist-filter button').forEach(b => b.classList.toggle('on', b.dataset.f === histFilter));
  const list = histFilter === 'all' ? all : all.filter(m => store.outcome(m) === histFilter);
  if (!list.length) {
    $('hist-list').innerHTML = `<p class="hint center">${all.length ? 'Nenhuma partida nesse filtro.' : 'Você ainda não jogou nenhuma partida. Bora criar uma sala! 🏁'}</p>`;
    $('btn-hist-clear').classList.toggle('hidden', !all.length);
    return;
  }
  $('btn-hist-clear').classList.remove('hidden');
  const badge = { win: '🏆 Vitória', loss: '❌ Derrota', training: '🎯 Treino' };
  const statusTxt = { finished: 'chegou', gaveup: 'desistiu', timeout: 'tempo esgotado', unfinished: 'não terminou' };
  $('hist-list').innerHTML = list.map(m => {
    const out = store.outcome(m);
    const diff = DIFFICULTY[m.settings && m.settings.difficulty];
    const tm = m.settings && m.settings.timeMode === 'free' ? '♾️' : m.settings && m.settings.timeLimit ? fmtMinutes(m.settings.timeLimit) : '';
    const cl = `${m.clicks} clique${m.clicks === 1 ? '' : 's'}`;
    const result = m.status === 'finished'
      ? `${cl} · ${fmtTime(m.time)}${m.position && !m.solo ? ` · ${m.position}º de ${m.players}` : ''}`
      : `${cl} · ${statusTxt[m.status] || m.status}`;
    return `<details class="hist-item ${out}">
      <summary>
        <span class="hbadge">${badge[out]}</span>
        <span class="hroute"><b>${esc(m.start)}</b> ➜ <b>${esc(m.target)}</b></span>
        <span class="hres">${result}</span>
        <span class="hmeta">${fmtDate(m.date)} · ${diff ? diff.emoji + ' ' + diff.label : ''} ${tm ? '· ' + tm : ''} · ${m.solo ? 'sozinho' : m.players + ' jogadores'}</span>
      </summary>
      <div class="hdetail">
        <span class="set-title">Seu caminho</span>
        ${pathChipsHtml(m.path, m.times)}
        ${m.solo ? '' : `<span class="set-title">Resultado da rodada${m.winnerName ? ` — vencedor: ${esc(m.winnerName)}` : ''}</span>
        <ol class="hrank">${m.ranking.map(r => `<li class="${r.me ? 'me' : ''}">${esc(r.name)}${r.me ? ' (você)' : ''} — ${r.clicks} cliques ${r.status === 'finished' ? '· ' + fmtTime(r.time) : '· ' + (statusTxt[r.status] || r.status)}</li>`).join('')}</ol>`}
      </div>
    </details>`;
  }).join('');
}

function initHistoryControls() {
  document.querySelectorAll('.open-history').forEach(b => { b.onclick = openHistory; });
  $('hist-filter').addEventListener('click', e => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    histFilter = b.dataset.f;
    renderHistory();
  });
  $('btn-hist-clear').onclick = () => {
    if (!confirm('Apagar todo o histórico de partidas deste navegador?')) return;
    store.clearMatches();
    renderHistory();
    refreshHomeStats();
  };
}

// ---------------------------------------------------------------- início
function init() {
  initHome();
  initLobbyControls();
  initGameControls();
  initResultsControls();
  initHistoryControls();
  document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => overlay(b.dataset.close, false); });
  $('alert-ok').onclick = () => overlay('overlay-alert', false);
  window.addEventListener('beforeunload', e => {
    if (S.room) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('pagehide', () => {
    if (S.role === 'client' && S.net) S.net.send({ type: 'leave' });
    if (S.role === 'host' && S.net) S.net.broadcast({ type: 'error', text: 'O anfitrião fechou a sala.' });
  });
}

init();
