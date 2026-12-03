// ===== Temas (artigos famosos por categoria) e sorteio por dificuldade =====
import * as wiki from './wiki.js';

export const CATEGORIES = {
  tudo: '🎲 Tudo misturado',
  games: '🎮 Games',
  musica: '🎵 Música',
  esportes: '⚽ Esportes',
  cinema: '🎬 Filmes e séries',
  anime: '🍥 Anime e mangá',
  ciencia: '🔬 Ciência e espaço',
  historia: '🏛️ História',
  geografia: '🌍 Países e lugares',
  tecnologia: '💻 Tecnologia',
  animais: '🐾 Animais',
  comida: '🍕 Comidas'
};

// [título em português, título em inglês]
const LIST = {
  games: [
    ['Grand Theft Auto VI', 'Grand Theft Auto VI'], ['Minecraft', 'Minecraft'], ['Roblox', 'Roblox'],
    ['Fortnite', 'Fortnite'], ['The Legend of Zelda', 'The Legend of Zelda'], ['Super Mario Bros.', 'Super Mario Bros.'],
    ['Pokémon', 'Pokémon'], ['PlayStation 5', 'PlayStation 5'], ['Nintendo', 'Nintendo'],
    ['League of Legends', 'League of Legends'], ['Tetris', 'Tetris'], ['Sonic the Hedgehog', 'Sonic the Hedgehog'],
    ['Garena Free Fire', 'Garena Free Fire'], ['Grand Theft Auto V', 'Grand Theft Auto V'], ['Xbox', 'Xbox']
  ],
  musica: [
    ['Blackpink', 'Blackpink'], ['BTS', 'BTS'], ['The Beatles', 'The Beatles'], ['Michael Jackson', 'Michael Jackson'],
    ['Taylor Swift', 'Taylor Swift'], ['Anitta', 'Anitta'], ['Beyoncé', 'Beyoncé'], ['Elvis Presley', 'Elvis Presley'],
    ['Queen (banda)', 'Queen (band)'], ['Samba', 'Samba'], ['Funk carioca', 'Funk carioca'], ['K-pop', 'K-pop'],
    ['Ludwig van Beethoven', 'Ludwig van Beethoven'], ['Bob Marley', 'Bob Marley'], ['Eminem', 'Eminem']
  ],
  esportes: [
    ['Futebol', 'Association football'], ['Pelé', 'Pelé'], ['Neymar', 'Neymar'], ['Lionel Messi', 'Lionel Messi'],
    ['Cristiano Ronaldo', 'Cristiano Ronaldo'], ['Copa do Mundo FIFA', 'FIFA World Cup'], ['Jogos Olímpicos', 'Olympic Games'],
    ['Ayrton Senna', 'Ayrton Senna'], ['Fórmula 1', 'Formula One'], ['Basquetebol', 'Basketball'],
    ['Michael Jordan', 'Michael Jordan'], ['Usain Bolt', 'Usain Bolt'], ['Voleibol', 'Volleyball'], ['Serena Williams', 'Serena Williams']
  ],
  cinema: [
    ['Star Wars', 'Star Wars'], ['Harry Potter', 'Harry Potter'], ['O Senhor dos Anéis', 'The Lord of the Rings'],
    ['Titanic (filme de 1997)', 'Titanic (1997 film)'], ['Homem-Aranha', 'Spider-Man'], ['Batman', 'Batman'],
    ['Os Simpsons', 'The Simpsons'], ['Breaking Bad', 'Breaking Bad'], ['Stranger Things', 'Stranger Things'],
    ['Toy Story', 'Toy Story'], ['Netflix', 'Netflix'], ['Marvel Studios', 'Marvel Studios'], ['Shrek', 'Shrek'], ['Friends', 'Friends']
  ],
  anime: [
    ['Naruto', 'Naruto'], ['One Piece', 'One Piece'], ['Dragon Ball', 'Dragon Ball'], ['Shingeki no Kyojin', 'Attack on Titan'],
    ['Kimetsu no Yaiba', 'Demon Slayer: Kimetsu no Yaiba'], ['Studio Ghibli', 'Studio Ghibli'], ['Hayao Miyazaki', 'Hayao Miyazaki'],
    ['Death Note', 'Death Note'], ['Anime', 'Anime'], ['Mangá', 'Manga'], ['Saint Seiya', 'Saint Seiya'], ['Sailor Moon', 'Sailor Moon']
  ],
  ciencia: [
    ['Albert Einstein', 'Albert Einstein'], ['Isaac Newton', 'Isaac Newton'], ['Lua', 'Moon'], ['Sol', 'Sun'],
    ['Buraco negro', 'Black hole'], ['Ácido desoxirribonucleico', 'DNA'], ['Big Bang', 'Big Bang'], ['Sistema Solar', 'Solar System'],
    ['Marte (planeta)', 'Mars'], ['Charles Darwin', 'Charles Darwin'], ['Marie Curie', 'Marie Curie'], ['Vacina', 'Vaccine'],
    ['Átomo', 'Atom'], ['Gravidade', 'Gravity']
  ],
  historia: [
    ['Segunda Guerra Mundial', 'World War II'], ['Roma Antiga', 'Ancient Rome'], ['Antigo Egito', 'Ancient Egypt'],
    ['Napoleão Bonaparte', 'Napoleon'], ['Império Romano', 'Roman Empire'], ['Revolução Francesa', 'French Revolution'],
    ['Independência do Brasil', 'Independence of Brazil'], ['Leonardo da Vinci', 'Leonardo da Vinci'], ['Cleópatra', 'Cleopatra'],
    ['Idade Média', 'Middle Ages'], ['Vikings', 'Vikings'], ['Guerra Fria', 'Cold War'], ['Pedro II do Brasil', 'Pedro II of Brazil'],
    ['RMS Titanic', 'Titanic']
  ],
  geografia: [
    ['Brasil', 'Brazil'], ['Japão', 'Japan'], ['Coreia do Sul', 'South Korea'], ['Estados Unidos', 'United States'],
    ['Rio de Janeiro', 'Rio de Janeiro'], ['São Paulo', 'São Paulo'], ['Floresta amazônica', 'Amazon rainforest'],
    ['Monte Everest', 'Mount Everest'], ['Oceano Pacífico', 'Pacific Ocean'], ['Saara', 'Sahara'], ['Torre Eiffel', 'Eiffel Tower'],
    ['Grande Muralha da China', 'Great Wall of China'], ['Antártida', 'Antarctica'], ['Islândia', 'Iceland']
  ],
  tecnologia: [
    ['Internet', 'Internet'], ['Google', 'Google'], ['YouTube', 'YouTube'], ['Apple', 'Apple Inc.'], ['Microsoft', 'Microsoft'],
    ['Inteligência artificial', 'Artificial intelligence'], ['ChatGPT', 'ChatGPT'], ['Bitcoin', 'Bitcoin'], ['Elon Musk', 'Elon Musk'],
    ['SpaceX', 'SpaceX'], ['iPhone', 'iPhone'], ['Wikipédia', 'Wikipedia'], ['Computador', 'Computer'], ['Steve Jobs', 'Steve Jobs'],
    ['Robô', 'Robot']
  ],
  animais: [
    ['Gato', 'Cat'], ['Cão', 'Dog'], ['Tubarão', 'Shark'], ['Dinossauro', 'Dinosaur'], ['Leão', 'Lion'],
    ['Baleia-azul', 'Blue whale'], ['Pinguim', 'Penguin'], ['Polvo', 'Octopus'], ['Elefante', 'Elephant'],
    ['Capivara', 'Capybara'], ['Abelha', 'Bee'], ['Tiranossauro', 'Tyrannosaurus']
  ],
  comida: [
    ['Pizza', 'Pizza'], ['Chocolate', 'Chocolate'], ['Café', 'Coffee'], ['Sushi', 'Sushi'], ['Hambúrguer', 'Hamburger'],
    ['Feijoada', 'Feijoada'], ['Brigadeiro (doce)', 'Brigadeiro'], ['Pão de queijo', 'Pão de queijo'], ['Coca-Cola', 'Coca-Cola'],
    ['Sorvete', 'Ice cream'], ['Pipoca', 'Popcorn'], ['Açaí', 'Euterpe oleracea']
  ]
};

export const DIFFICULTY = {
  facil: {
    label: 'Fácil', emoji: '🟢', time: 600, back: true,
    desc: 'Dois artigos famosos do tema escolhido. Pode voltar. Tempo sugerido: 10 min.'
  },
  medio: {
    label: 'Médio', emoji: '🟡', time: 420, back: true,
    desc: 'Começa num artigo famoso, mas o objetivo é sorteado de toda a Wikipédia. Pode voltar. Tempo sugerido: 7 min.'
  },
  dificil: {
    label: 'Difícil', emoji: '🔴', time: 300, back: false,
    desc: 'Início e objetivo totalmente aleatórios. Sem botão de voltar. Tempo sugerido: 5 min.'
  }
};

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function famousPool(category, lang) {
  const idx = lang === 'en' ? 1 : 0;
  const lists = category === 'tudo' || !LIST[category] ? Object.values(LIST) : [LIST[category]];
  return shuffle(lists.flat().map(p => p[idx]));
}

/** Escolhe um título famoso aleatório (usado pelo botão 🎲 do modo "escolher"). */
export function randomFamous(category, lang) {
  return famousPool(category, lang)[0];
}

/**
 * Sorteia/valida início e objetivo de acordo com as configurações da sala.
 * Retorna { start, target } com os títulos oficiais da Wikipédia.
 */
export async function pickTopics(settings) {
  const { lang, difficulty, topicMode, category, customStart, customTarget } = settings;
  const pool = famousPool(category, lang);
  let poolIndex = 0;

  async function famous(exclude) {
    while (poolIndex < pool.length) {
      const candidate = pool[poolIndex++];
      if (wiki.sameTitle(candidate, exclude)) continue;
      const r = await wiki.resolveTitle(lang, candidate).catch(() => null);
      if (r && !r.disambig && !wiki.sameTitle(r.title, exclude)) return r.title;
    }
    throw new Error('Não encontrei artigos para esse tema.');
  }

  async function auto(slot, exclude = '') {
    if (difficulty === 'facil') return famous(exclude);
    if (difficulty === 'medio') return slot === 'start' ? famous(exclude) : wiki.randomTitle(lang, 15000, exclude);
    return wiki.randomTitle(lang, slot === 'start' ? 6000 : 10000, exclude);
  }

  async function custom(text) {
    const r = await wiki.resolveTitle(lang, text);
    if (!r) throw new Error(`O artigo "${text}" não existe na Wikipédia (${lang}).`);
    return r.title;
  }

  let start, target;
  if (topicMode === 'custom') {
    start = customStart && customStart.trim() ? await custom(customStart) : await auto('start');
    target = customTarget && customTarget.trim() ? await custom(customTarget) : await auto('target', start);
  } else {
    start = await auto('start');
    target = await auto('target', start);
  }
  if (wiki.sameTitle(start, target)) throw new Error('O início e o objetivo não podem ser o mesmo artigo.');
  return { start, target };
}
