// ===== Histórico de partidas =====
// Hoje fica salvo no navegador (localStorage). Para salvar numa conta de
// verdade no futuro, basta trocar a implementação deste arquivo — o resto do
// jogo só usa as funções exportadas aqui.

const KEY = 'wr-history-v1';
const MAX = 300;

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* armazenamento cheio */ }
}

/** Lista as partidas, da mais recente para a mais antiga. */
export function listMatches() {
  return read();
}

/** Salva uma partida (ignora se o mesmo id já existe). */
export function addMatch(match) {
  const save = () => {
    const list = read();
    if (list.some(m => m.id === match.id)) return;
    list.unshift(match);
    list.sort((a, b) => b.date - a.date);
    write(list);
  };
  // trava para duas abas do mesmo navegador não apagarem o registro uma da outra
  if (navigator.locks && navigator.locks.request) navigator.locks.request('wr-history', save).catch(save);
  else save();
}

export function clearMatches() {
  localStorage.removeItem(KEY);
}

/** Resultado da partida para este jogador: 'win' | 'loss' | 'training' */
export function outcome(m) {
  if (m.solo) return 'training';
  return m.won ? 'win' : 'loss';
}

/** Números gerais para a tela de histórico. */
export function computeStats(list = read()) {
  const real = list.filter(m => !m.solo);
  const wins = real.filter(m => m.won).length;
  const finished = list.filter(m => m.status === 'finished');
  const clicks = finished.map(m => m.clicks);
  const times = finished.map(m => m.time).filter(t => t != null);

  // sequência de vitórias (partidas com outras pessoas, da mais antiga para a mais nova)
  let streak = 0, bestStreak = 0;
  for (const m of real.slice().reverse()) {
    streak = m.won ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
  }

  return {
    total: real.length,
    wins,
    losses: real.length - wins,
    winRate: real.length ? Math.round((wins / real.length) * 100) : 0,
    training: list.length - real.length,
    arrived: finished.length,
    gaveUp: list.filter(m => m.status === 'gaveup').length,
    bestClicks: clicks.length ? Math.min(...clicks) : null,
    avgClicks: clicks.length ? Math.round((clicks.reduce((a, b) => a + b, 0) / clicks.length) * 10) / 10 : null,
    fastest: times.length ? Math.min(...times) : null,
    streak,
    bestStreak
  };
}
