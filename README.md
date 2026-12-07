<h1 align="center">✂️ Video Cutter</h1>

<p align="center">
  Arraste vários vídeos, marque início e fim de cada corte, dê um nome e exporte tudo de uma vez com ffmpeg.
</p>

<p align="center">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" />
  <img alt="macOS" src="https://img.shields.io/badge/platform-macOS-000000?logo=apple&logoColor=white" />
  <img alt="ffmpeg" src="https://img.shields.io/badge/ffmpeg-obrigatório-2f9e44?logo=ffmpeg&logoColor=white" />
  <a href="https://github.com/renanliberato/video-trimmer/actions/workflows/test.yml">
    <img alt="Testes" src="https://github.com/renanliberato/video-trimmer/actions/workflows/test.yml/badge.svg" />
  </a>
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Video Cutter com dois vídeos na fila" width="920" />
</p>

## O que faz

- **Vários vídeos de uma vez** — arraste um lote de arquivos (ou ⌘O) e corte todos na mesma sessão.
- **Timeline de dois handles** — arraste o início e o fim direto na barra, ou digite o tempo com precisão de milissegundos (`mm:ss.mmm`, `h:mm:ss` ou segundos).
- **Preview sincronizado** — o player usa o próprio arquivo original e as alças movem o playhead para você conferir o frame.
- **"Usar atual"** — define início ou fim no tempo em que o vídeo está pausado.
- **Nome por corte** — cada saída tem seu nome, com extensão mostrada conforme o modo de corte.
- **Exportação em fila** — progresso por clipe e geral, cancelamento e status individual; nomes repetidos viram `clipe (2).mp4` em vez de sobrescrever.
- **Pasta de destino lembrada** — padrão em `~/Movies/Video Cutter`, configurável pelo chip no topo.
- **Sem re-encode opcional** — modo "Corte rápido" que só copia os streams.

## Requisitos

- macOS (o layout assume a barra de título `hiddenInset`)
- Node.js 20+
- [ffmpeg](https://ffmpeg.org/) e `ffprobe` no `PATH` — no macOS: `brew install ffmpeg`

Se os binários estiverem fora do `PATH` (ex.: abrindo o app pelo Finder), defina antes de abrir:

```bash
export FFMPEG_PATH="/opt/homebrew/bin/ffmpeg"
export FFPROBE_PATH="/opt/homebrew/bin/ffprobe"
```

O app mostra um banner no topo quando não encontra o ffmpeg.

## Instalar e rodar

```bash
git clone git@github.com:renanliberato/video-trimmer.git
cd video-trimmer
npm install
npm start
```

## Como usar

1. **Arraste os vídeos** para a janela (ou clique em *Adicionar vídeos*).
2. Ajuste **início** e **fim** de cada corte — pelas alças do timeline, pelos campos de tempo ou pelos botões *usar atual*.
3. Edite o **nome do arquivo** de saída.
4. Confira a **pasta de destino** no topo.
5. Clique em **Exportar cortes** (⌘↩) e acompanhe o progresso.

### Precisão x velocidade

| Modo | Como corta | Vantagens | Limitação |
| --- | --- | --- | --- |
| **Padrão** (re-encode) | `libx264` + `aac`, `-ss`/`-t` com seek preciso | Corte exato no frame pedido, saída `.mp4` | Re-encoda (mais lento em vídeos longos) |
| **Corte rápido** | `-c copy` | Praticamente instantâneo, sem perda de qualidade | O corte começa no keyframe anterior mais próximo |

### Atalhos

| Atalho | Ação |
| --- | --- |
| <kbd>⌘</kbd> <kbd>O</kbd> | Adicionar vídeos |
| <kbd>⌘</kbd> <kbd>↩</kbd> | Exportar cortes |

## Como funciona

```
┌────────────────────────────── Electron ──────────────────────────────┐
│  renderer (UI)          preload (bridge)            main (Node)      │
│  cards + timeline  ⇄  contextBridge/IPC      ⇄  ffprobe, ffmpeg, FS  │
└──────────────────────────────────────────────────────────────────────┘
```

- `main.js` — janela, protocolo `clipfile://` (com `Range` requests, para o preview fazer seek sem carregar o arquivo inteiro), `ffprobe` para duração/resolução e execução sequencial do ffmpeg lendo `-progress pipe:1`.
- `preload.js` — expõe só o necessário via `contextBridge` (`contextIsolation` ligado, sem `nodeIntegration`).
- `renderer.js` — cards, timeline de dois handles, validação de tempos, fila de exportação e estados de progresso/erro.
- `lib/cut.js` — parsing e formatação de tempo, sanitização de nomes, geração dos argumentos do ffmpeg e nomes de saída únicos. É compartilhado entre main e renderer como UMD e é o alvo dos testes unitários.
- `test/` — testes unitários (`node:test`) e um teste de integração que gera um vídeo de teste, corta de verdade com o ffmpeg e confere a duração.

## Testes

```bash
npm test
```

Cobrem parsing/formatação de tempo, sanitização de nome, argumentos gerados e o fluxo real de corte (re-encode e copy). O teste de integração é pulado automaticamente se `ffmpeg`/`ffprobe` não estiverem disponíveis.

## Problemas comuns

**"ffmpeg não encontrado"** — instale com `brew install ffmpeg` e reabra o app, ou aponte `FFMPEG_PATH`/`FFPROBE_PATH`.

**O vídeo não aparece no preview** — o protocolo `clipfile://` só serve arquivos registrados na sessão; formatos exóticos podem não ser suportados pelo Chromium para preview, mas o corte com ffmpeg continua funcionando.

**O corte ficou alguns segundos deslocado** — você está no modo *Corte rápido*; desligue-o para cortar no frame exato.

**Exportação travada** — use *Cancelar*; o ffmpeg em execução é encerrado e o arquivo parcial é removido.

---

Feito para uso pessoal, com Electron + ffmpeg.
