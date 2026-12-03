// ===== Acesso à Wikipédia (API pública, com CORS liberado via origin=*) =====

const cache = new Map();

// Prefixos de páginas que NÃO são artigos (arquivos, categorias, ajuda etc.)
const NS_PREFIXES = new Set([
  'ficheiro', 'arquivo', 'imagem', 'file', 'image', 'media', 'mídia', 'multimédia',
  'categoria', 'category', 'especial', 'special', 'ajuda', 'help',
  'wikipédia', 'wikipedia', 'wp', 'predefinição', 'template', 'portal',
  'usuário', 'usuária', 'utilizador', 'utilizadora', 'user', 'discussão', 'talk',
  'mediawiki', 'módulo', 'module', 'livro', 'book', 'anexo', 'wikiprojeto',
  'rascunho', 'draft', 'timedtext', 'gadget', 'tópico', 'topic', 'wikt', 'commons'
]);

function api(lang) {
  return `https://${lang}.wikipedia.org/w/api.php`;
}

function qs(params) {
  return new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params }).toString();
}

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

export function normTitle(t) {
  return String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function sameTitle(a, b) {
  return normTitle(a) === normTitle(b);
}

export function articleUrl(lang, title) {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(title).replace(/ /g, '_'))}`;
}

function isArticleTitle(title) {
  const i = title.indexOf(':');
  if (i <= 0) return true;
  const prefix = title.slice(0, i).trim().toLowerCase();
  if (NS_PREFIXES.has(prefix)) return false;
  if (prefix.includes('discuss') || prefix.includes('talk')) return false;
  return true;
}

/** Baixa e prepara o HTML de um artigo. Retorna { title, html(Element) } */
export async function fetchArticle(lang, title) {
  const key = lang + '|' + normTitle(title);
  if (cache.has(key)) return cache.get(key);
  const url = api(lang) + '?' + qs({
    action: 'parse', page: title, prop: 'text|displaytitle',
    redirects: '1', disableeditsection: '1', disabletoc: '1'
  });
  const j = await getJSON(url);
  if (j.error) throw new Error(j.error.info || 'Artigo não encontrado');
  const result = { title: j.parse.title, html: j.parse.text };
  cache.set(key, result);
  cache.set(lang + '|' + normTitle(result.title), result);
  return result;
}

/** Converte o HTML da Wikipédia em um elemento seguro, com links do jogo. */
export function buildArticleElement(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(
    'script, iframe, object, embed, link, meta, form, input, button, .mw-editsection, .mw-empty-elt, .ambox, .navbar, .noprint.metadata'
  ).forEach(el => el.remove());

  doc.querySelectorAll('*').forEach(el => {
    for (const attr of [...el.attributes]) {
      if (attr.name.startsWith('on')) el.removeAttribute(attr.name);
    }
  });

  doc.querySelectorAll('img').forEach(img => img.setAttribute('loading', 'lazy'));

  doc.querySelectorAll('a').forEach(a => {
    const href = a.getAttribute('href') || '';
    a.removeAttribute('href');
    a.removeAttribute('target');
    a.removeAttribute('title');
    let m;
    if (href.startsWith('#')) {
      a.dataset.anchor = decodeURIComponent(href.slice(1));
      a.className += ' wr-anchor';
    } else if ((m = href.match(/^(?:\/wiki\/|\.\/)([^?#]+)/))) {
      let t;
      try { t = decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { t = m[1]; }
      if (isArticleTitle(t) && !a.classList.contains('mw-file-description') && !a.querySelector('img')) {
        a.dataset.wiki = t;
        a.className += ' wr-link';
      } else {
        a.className += ' wr-dead';
      }
    } else {
      a.className += ' wr-dead';
    }
  });

  const wrap = document.createElement('div');
  wrap.className = 'wr-article-body';
  wrap.append(...doc.body.childNodes);
  return wrap;
}

/** Confirma que um artigo existe. Retorna { title, length, disambig } ou null */
export async function resolveTitle(lang, title) {
  if (!title || !title.trim()) return null;
  const j = await getJSON(api(lang) + '?' + qs({
    action: 'query', titles: title.trim(), redirects: '1',
    prop: 'info|pageprops', ppprop: 'disambiguation'
  }));
  const page = j.query && j.query.pages && j.query.pages[0];
  if (!page || page.missing || page.invalid || page.ns !== 0) return null;
  return { title: page.title, length: page.length || 0, disambig: !!(page.pageprops && 'disambiguation' in page.pageprops) };
}

/** Sorteia um artigo aleatório de verdade, evitando artigos minúsculos e listas. */
export async function randomTitle(lang, minLength = 8000, exclude = '') {
  let threshold = minLength;
  for (let attempt = 0; attempt < 10; attempt++) {
    const j = await getJSON(api(lang) + '?' + qs({
      action: 'query', generator: 'random', grnnamespace: '0', grnlimit: '40',
      prop: 'info|pageprops', ppprop: 'disambiguation'
    }));
    const pages = (j.query && j.query.pages) || [];
    const good = pages.filter(p =>
      !(p.pageprops && 'disambiguation' in p.pageprops) &&
      (p.length || 0) >= threshold &&
      !/^(lista|list of|anexo)/i.test(p.title) &&
      !/^\d/.test(p.title) &&
      !sameTitle(p.title, exclude)
    );
    if (good.length) {
      good.sort((a, b) => b.length - a.length);
      return good[Math.floor(Math.random() * Math.min(5, good.length))].title;
    }
    if (attempt >= 4) threshold = Math.floor(threshold * 0.6);
  }
  throw new Error('Não consegui sortear um artigo aleatório. Tente de novo.');
}

/** Resumo curto (descrição, primeiras linhas, imagem) para mostrar o objetivo. */
export async function summary(lang, title) {
  try {
    const j = await getJSON(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    return {
      description: j.description || '',
      extract: (j.extract || '').slice(0, 320),
      thumb: j.thumbnail ? j.thumbnail.source : ''
    };
  } catch {
    return { description: '', extract: '', thumb: '' };
  }
}

/** Sugestões para o campo de busca (autocomplete) */
export async function suggest(lang, text) {
  if (!text || text.trim().length < 2) return [];
  const j = await getJSON(api(lang) + '?' + qs({
    action: 'opensearch', search: text.trim(), limit: '8', namespace: '0'
  }));
  return Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
}
