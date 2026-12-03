// ===== Rede multiplayer (PeerJS / WebRTC) =====
// Quem cria a sala vira o "anfitrião": todos se conectam direto nele e ele
// mantém o estado oficial da partida. Não precisa de servidor próprio.

const PREFIX = 'wikicorrida-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeCode(n = 5) {
  let s = '';
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (let i = 0; i < n; i++) s += ALPHABET[buf[i] % ALPHABET.length];
  return s;
}

export function cleanCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function peerOptions() {
  return { debug: 1 };
}

function friendlyError(err) {
  const t = err && err.type;
  if (t === 'peer-unavailable') return 'Sala não encontrada. Confira o código.';
  if (t === 'browser-incompatible') return 'Seu navegador não suporta o modo multiplayer (WebRTC).';
  if (t === 'network' || t === 'server-error' || t === 'socket-error') return 'Falha de conexão com o servidor de salas. Verifique sua internet.';
  return (err && err.message) || 'Erro de conexão.';
}

export class HostNet {
  constructor({ onReady, onMessage, onLeave, onError }) {
    this.onReady = onReady;
    this.onMessage = onMessage;
    this.onLeave = onLeave;
    this.onError = onError;
    this.conns = new Map();
    this.tries = 0;
  }

  start() {
    const code = makeCode();
    this.code = code;
    const peer = new Peer(PREFIX + code, peerOptions());
    this.peer = peer;
    peer.on('open', id => { this.id = id; this.onReady(code, id); });
    peer.on('connection', conn => this._accept(conn));
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1000); });
    peer.on('error', err => {
      if (err.type === 'unavailable-id' && this.tries++ < 5) {
        peer.destroy();
        this.start();
        return;
      }
      if (err.type === 'peer-unavailable') return;
      this.onError(friendlyError(err));
    });
  }

  _accept(conn) {
    conn.on('open', () => this.conns.set(conn.peer, conn));
    conn.on('data', data => {
      if (!this.conns.has(conn.peer)) this.conns.set(conn.peer, conn);
      if (data && typeof data === 'object') this.onMessage(conn.peer, data);
    });
    const gone = () => {
      if (this.conns.get(conn.peer) === conn) {
        this.conns.delete(conn.peer);
        this.onLeave(conn.peer);
      }
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  send(id, msg) {
    const c = this.conns.get(id);
    if (c && c.open) { try { c.send(msg); } catch { /* ignora */ } }
  }

  broadcast(msg) {
    for (const c of this.conns.values()) {
      if (c.open) { try { c.send(msg); } catch { /* ignora */ } }
    }
  }

  kick(id) {
    const c = this.conns.get(id);
    this.conns.delete(id);
    if (c) setTimeout(() => c.close(), 400);
  }

  destroy() {
    try { this.peer && this.peer.destroy(); } catch { /* ignora */ }
  }
}

export class ClientNet {
  constructor({ onOpen, onMessage, onClose, onError }) {
    this.onOpen = onOpen;
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.onError = onError;
    this.closedByMe = false;
  }

  connect(code) {
    const peer = new Peer(peerOptions());
    this.peer = peer;
    const timer = setTimeout(() => {
      if (!this.conn || !this.conn.open) {
        this.onError('Não consegui conectar na sala (tempo esgotado). Confira o código ou tente outra rede.');
        this.destroy();
      }
    }, 20000);

    peer.on('open', id => {
      this.id = id;
      const conn = peer.connect(PREFIX + cleanCode(code), { reliable: true, serialization: 'json' });
      this.conn = conn;
      conn.on('open', () => { clearTimeout(timer); this.onOpen(id); });
      conn.on('data', data => { if (data && typeof data === 'object') this.onMessage(data); });
      conn.on('close', () => { if (!this.closedByMe) this.onClose(); });
      conn.on('error', () => { if (!this.closedByMe) this.onClose(); });
    });
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1000); });
    peer.on('error', err => {
      clearTimeout(timer);
      this.onError(friendlyError(err));
    });
  }

  send(msg) {
    if (this.conn && this.conn.open) { try { this.conn.send(msg); } catch { /* ignora */ } }
  }

  destroy() {
    this.closedByMe = true;
    try { this.peer && this.peer.destroy(); } catch { /* ignora */ }
  }
}
