// ===== WikiCorrida — lógica principal =====
import * as wiki from './wiki.js';
import { CATEGORIES, DIFFICULTY, pickTopics, randomFamous } from './topics.js';
import { HostNet, ClientNet, cleanCode } from './net.js';

const $ = id => document.getElementById(id);
const COUNTDOWN_MS = 5000;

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
  hostTimer: null,
  pingTimer: null,
  cdTimer: null,
  busyStart: false
};

// ---------------------------------------------------------------- utilitários
const now = () => Date.now() + S.offset;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtTime(ms) {
  if (ms == null || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
  const base = { lang: 'pt', difficulty: 'facil', topicMode: 'random', category: 'tudo', customStart: '', customTarget: '', maxPlayers: 10 };
  try { return { ...base, ...JSON.parse(localStorage.getItem('wr-settings') || '{}') }; } catch { return base; }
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
    id, name: uniqueName(name), clicks: 0, path: [], current: '',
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
  p.current = title;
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
  for (const p of Object.values(R.players)) {
    if (p.status === 'playing') p.status = reason === 'time' ? 'timeout' : 'unfinished';
  }
  const list = ranking(Object.values(R.players));
  const winner = list.find(p => p.status === 'finished');
  if (winner) winner.wins++;
  R.results = {
    reason, round: R.round, start: R.start.title, target: R.target.title,
    winnerId: winner ? winner.id : null,
    ranking: list.map(p => ({
      id: p.id, name: p.name, clicks: p.clicks, time: p.finishedAt, status: p.status, path: p.path.slice()
    }))
  };
  R.status = 'results';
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
    const diff = DIFFICULTY[R.settings.difficulty];
    R.round++;
    R.start = { title: start };
    R.target = { title: target, ...info };
    R.startAt = now() + COUNTDOWN_MS;
    R.endsAt = R.startAt + diff.time * 1000;
    R.results = null;
    for (const p of Object.values(R.players)) {
      Object.assign(p, { status: 'playing', clicks: 0, path: [start], current: start, finishedAt: null });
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
  R.settings[key] = value;
  R.error = '';
  localStorage.setItem('wr-settings', JSON.stringify(R.settings));
  broadcastState();
}

function publicRoom() {
  const R = S.hostRoom;
  const copy = JSON.parse(JSON.stringify(R));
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

// ================================================================ SAÍDA
function resetSession() {
  clearInterval(S.hostTimer);
  clearInterval(S.pingTimer);
  clearInterval(S.cdTimer);
  if (S.net) S.net.destroy();
  Object.assign(S, { role: null, myId: null, net: null, room: null, hostRoom: null, g: null, offset: 0, lastFeedId: null, busyStart: false });
  document.body.classList.remove('is-host');
  ['overlay-countdown', 'overlay-win', 'overlay-prep', 'overlay-goal'].forEach(id => overlay(id, false));
  $('side').classList.remove('open');
}

function roomClosed(text) {
  if (!S.role) return;
  resetSession();
  history.replaceState(null, '', location.pathname);
  showScreen('home');
  setHomeBusy(false);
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

function startLocalRound() {
  const R = S.room;
  const me = myPlayer();
  clearInterval(S.cdTimer);
  overlay('overlay-win', false);
  S.g = {
    round: R.round, stack: [R.start.title], path: [R.start.title], current: R.start.title,
    clicks: 0, loading: false, done: false, spectator: !me || me.status === 'spectator', winShown: false
  };
  $('article').replaceChildren();
  $('article-title').textContent = '';
  $('side').classList.remove('open');
  $('spectate-box').classList.toggle('hidden', !S.g.spectator);

  if (S.g.spectator) {
    $('spectate-box').innerHTML = `<h2>👀 Partida em andamento</h2>
      <p>Você entrou no meio da rodada. Acompanhe o placar — na próxima partida você joga!</p>
      <p><b>${esc(R.start.title)}</b> ➜ <b>${esc(R.target.title)}</b></p>`;
    return;
  }

  navigate(R.start.title, { initial: true });

  if (now() < R.startAt) {
    $('cd-start').textContent = R.start.title;
    $('cd-target').textContent = R.target.title;
    $('cd-target-info').innerHTML = targetInfoHtml(R.target);
    const d = DIFFICULTY[R.settings.difficulty];
    $('cd-rules').textContent = `${d.emoji} ${d.label} · ${Math.round(d.time / 60)} min · ` +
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
  overlay('overlay-countdown', false);
  overlay('overlay-win', false);
  overlay('overlay-goal', false);
  $('side').classList.remove('open');
  S.g = null;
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
    renderArticle(art);
    if (!opts.initial) {
      g.clicks++;
      g.path.push(art.title);
      g.current = art.title;
      if (opts.back) g.stack.pop();
      else g.stack.push(art.title);
      if (wiki.sameTitle(art.title, S.room.target.title)) g.done = true;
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
  document.querySelector('.article-wrap').scrollTop = 0;
}

function showWin() {
  const g = S.g, R = S.room;
  if (!g || g.winShown) return;
  g.winShown = true;
  $('win-text').innerHTML = `Você chegou em <b>${esc(R.target.title)}</b> com <b>${g.clicks} clique${g.clicks === 1 ? '' : 's'}</b> em ${fmtTime(now() - R.startAt)}.`;
  overlay('overlay-win', true);
}

const STATUS_TXT = {
  playing: 'jogando…', finished: 'chegou', gaveup: '🏳️ desistiu', spectator: '👀 assistindo',
  timeout: '⏱️ tempo esgotado', unfinished: 'não terminou', lobby: ''
};

function renderGame(prev) {
  const R = S.room, g = S.g;
  if (!R || R.status !== 'playing' || !g) return;
  const me = myPlayer();
  const diff = DIFFICULTY[R.settings.difficulty];
  const iAmDone = g.spectator || g.done || (me && me.status !== 'playing');

  $('goal-title').textContent = R.target.title;
  $('my-clicks').textContent = g.spectator ? '–' : g.clicks;
  $('btn-back').classList.toggle('hidden', !diff.back || g.spectator);
  $('btn-back').disabled = !canPlay() || g.stack.length < 2;
  $('btn-giveup').disabled = !canPlay();
  $('btn-giveup').classList.toggle('hidden', g.spectator);
  $('btn-end-round').classList.toggle('hidden', !isHost());

  $('path-bar').innerHTML = g.spectator ? '' : g.path.map((t, i) =>
    `${i ? '<span class="arrow">›</span>' : ''}<span class="step${i === g.path.length - 1 ? ' last' : ''}">${esc(t)}</span>`).join('');
  const pb = $('path-bar');
  pb.scrollLeft = pb.scrollWidth;

  // placar ao vivo
  const players = Object.values(R.players).filter(p => p.status !== 'lobby');
  const live = players.slice().sort((a, b) => {
    const rank = s => (s === 'finished' ? 0 : s === 'playing' ? 1 : s === 'spectator' ? 3 : 2);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    if (a.status === 'finished') return a.clicks - b.clicks || a.finishedAt - b.finishedAt;
    return a.clicks - b.clicks;
  });
  let place = 0;
  $('live-players').innerHTML = live.map(p => {
    const mine = p.id === S.myId;
    const prevP = prev && prev.players && prev.players[p.id];
    const bumped = !!(prevP && prev.round === R.round && prevP.clicks < p.clicks);
    let status = STATUS_TXT[p.status] || '';
    if (p.status === 'finished') status = `<b>✅ ${++place}º · chegou em ${fmtTime(p.finishedAt)}</b>`;
    else if (p.status === 'playing' && (iAmDone || mine) && p.current) status = `📍 ${esc(p.current)}`;
    return `<li class="${p.status}${mine ? ' me' : ''}">
      ${avatar(p)}
      <span class="p-name">${esc(p.name)}${mine ? ' (você)' : ''}</span>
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
  const total = R.endsAt - R.startAt;
  const left = now() < R.startAt ? total : R.endsAt - now();
  $('timer').textContent = fmtTime(left);
  $('timer').classList.toggle('warn', left < 30000);
}

function initGameControls() {
  $('article').addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.wiki) {
      const g = S.g;
      if (!g) return;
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
    renderGame();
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
    return `<div class="res-item">
      <div class="top">
        <span class="pos">${done ? ++pos + 'º' : '–'}</span>
        ${avatar(p)}
        <span class="p-name">${esc(p.name)}${p.id === S.myId ? ' (você)' : ''} ${wins ? `<span class="p-wins">🏆 ${wins}</span>` : ''}</span>
        <span class="score">${p.clicks} cliques<small>${done ? fmtTime(p.time) : STATUS_TXT[p.status] || ''}</small></span>
      </div>
      <div class="route">${p.path.map(t => `<span>${esc(t)}</span>`).join(' › ')}</div>
    </div>`;
  }).join('');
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

// ---------------------------------------------------------------- início
function init() {
  initHome();
  initLobbyControls();
  initGameControls();
  initResultsControls();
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
