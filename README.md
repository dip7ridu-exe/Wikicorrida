# 🏁 WikiCorrida

Jogo multiplayer no navegador: todo mundo começa no mesmo artigo da Wikipédia e precisa chegar no **artigo objetivo** clicando só nos links do texto. Vence quem chegar com **menos cliques** (empate: quem chegou mais rápido).

## O que tem

- **Salas de 2 a 10 jogadores** com código de 5 letras e link de convite (`?sala=CODIGO`)
- **Placar ao vivo**: cliques de cada jogador, quem já chegou, posição e tempo
- **Resultado** com pódio, caminho completo de cada jogador e contagem de vitórias da sala
- **Dificuldade** (escolhida pelo anfitrião entre as partidas):
  - 🟢 Fácil: dois artigos famosos do tema · pode voltar · tempo sugerido 10 min
  - 🟡 Médio: começa famoso, objetivo sorteado de toda a Wikipédia · pode voltar · 7 min
  - 🔴 Difícil: início e objetivo aleatórios · sem voltar · 5 min
- **Tempo configurável**: atalhos de 1 a 30 min ou qualquer valor (de 30 s a 180 min), ou **sem limite** — o cronômetro continua contando, mas a rodada só acaba quando todos terminarem ou o anfitrião encerrar
- **Modo escuro** da Wikipédia (botão 🌙 na partida, fica salvo)
- **Assistir a tela dos outros**: depois de chegar (ou desistir), toque num jogador do placar para ver ao vivo o artigo em que ele está, inclusive a rolagem da página; toque num passo do caminho para ver um artigo anterior
- **Caminho detalhado** (botão 📜): cada artigo visitado com o tempo de cada passo
- **Histórico de partidas** (📊 Meu histórico): vitórias, derrotas, aproveitamento, menos cliques, mais rápido, sequência de vitórias e o caminho de cada partida — salvo no navegador
- **Temas**: sortear (com categoria: Games, Música, Esportes, Anime…) ou **escolher** os artigos de início e objetivo (com sugestões enquanto digita e botão 🎲)
- Wikipédia em **português** ou **inglês**
- Funciona no celular e no computador

## Como publicar no GitHub Pages

1. Crie um repositório no GitHub (ex.: `wikicorrida`).
2. Envie **o conteúdo** desta pasta (o `index.html` precisa ficar na raiz do repositório):
   ```
   index.html
   css/style.css
   js/main.js
   js/net.js
   js/topics.js
   js/wiki.js
   js/storage.js
   ```
3. No repositório: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. Em 1–2 minutos o jogo estará em `https://SEU-USUARIO.github.io/wikicorrida/`.

> Não dá para testar abrindo o `index.html` direto do computador (duplo clique), porque o navegador bloqueia módulos JavaScript em `file://`. Use o GitHub Pages ou um servidor local (ex.: `python -m http.server` dentro da pasta e abra `http://localhost:8000`).

## Como funciona por dentro

- **Sem servidor próprio.** O multiplayer usa [PeerJS](https://peerjs.com/) (WebRTC): quem cria a sala vira o *anfitrião* e os outros se conectam direto no navegador dele. O servidor gratuito do PeerJS só serve para os navegadores se encontrarem.
- Os artigos vêm da **API pública da Wikipédia** e são mostrados dentro do jogo. Links para arquivos, categorias, páginas externas e links vermelhos ficam desativados.
- Cada clique em link conta 1. O botão **Voltar** do jogo também conta 1 clique.

## Limitações conhecidas

- **Se o anfitrião fechar a aba, a sala acaba** para todos. O anfitrião deve manter o jogo aberto.
- Algumas redes muito restritas (Wi‑Fi de empresa/escola) podem bloquear WebRTC.
- O histórico fica só no navegador/aparelho onde a partida foi jogada.
- A contagem de cliques é feita no navegador de cada jogador; é um jogo entre amigos, não à prova de trapaça.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `index.html` | Estrutura das telas (início, sala, partida, resultado) |
| `css/style.css` | Visual do jogo e dos artigos |
| `js/main.js` | Regras, telas, placar, rodadas |
| `js/net.js` | Conexão multiplayer (PeerJS) |
| `js/wiki.js` | Busca e exibição dos artigos da Wikipédia |
| `js/topics.js` | Categorias de temas, lista de artigos famosos e dificuldades |
| `js/storage.js` | Histórico de partidas (hoje no navegador; é o único arquivo a trocar para salvar numa conta) |

Para adicionar artigos famosos ou novas categorias, edite as listas no começo do `js/topics.js` (cada item é `['Título em português', 'Title in English']`).
