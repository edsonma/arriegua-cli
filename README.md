# arriegua-cli 🌵

> bash com gíria cearense, direto no terminal e no browser. **Arre égua, rapaz!**

Um fork do [laele-cli](https://github.com/edsonma/laele-cli) adaptado para o Ceará: mesma arquitetura PTY + xterm.js, nova identidade cearense.

## Funcionalidades

- **CLI Go**: wraps bash em um pseudo-terminal (PTY), injeta gírias cearenses no output de qualquer comando
- **Web**: terminal interativo no browser via xterm.js com shell emulado em TypeScript
- **45 gírias** autênticas do Ceará (Arre égua, Arretado, Aperreado, Cajuína, Vixe…)
- Cor **verde-cearense** `rgb(0, 160, 80)` nas gírias
- Emoji 🌵 (cactus do sertão nordestino)
- Deploy pronto para **Railway** via Dockerfile + Caddy

## Uso rápido

### CLI

```bash
go install github.com/edsonma/arriegua-cli@latest
arriegua          # abre bash com gírias
```

### Web (desenvolvimento)

```bash
cd web
npm install
npm run dev      # http://localhost:5173
```

### Build completo

```bash
make all         # CLI + web
make dev         # watch mode (web)
make test        # testes Go
```

## Arquitetura

```
arriegua-cli/
├── main.go           # ponto de entrada CLI, spawna PTY
├── filter.go         # máquina de estados: injeta gíria no output
├── slang.go          # carrega slang.json, formata linha de gíria
├── slang.json        # 45 gírias cearenses
├── filter_test.go    # testes do filtro
├── Makefile
├── Dockerfile        # multi-stage: node→caddy
├── railway.json      # deploy Railway
└── web/
    ├── index.html    # UI com bandeiras do Ceará e ilustrações SVG
    ├── package.json
    ├── vite.config.ts
    ├── deploy/
    │   └── Caddyfile
    └── src/
        ├── entry.ts      # ponto de entrada Vite
        ├── main.ts       # inicializa xterm.js + shell
        ├── shell.ts      # emulador bash (pipes, redirecionamentos, globs)
        ├── commands.ts   # comandos builtin (ls, cat, grep, giria…)
        ├── slang.ts      # injeção de gíria no output
        ├── editor.ts     # line editor com cursor Unicode
        ├── parser.ts     # parser de escape sequences ANSI
        ├── vfs.ts        # filesystem em memória (VFS POSIX)
        ├── width.ts      # largura Unicode/emoji
        └── style.css
```

## Gírias

As gírias são do povo cearense. Fontes consultadas:
- Dicionário Cearense da ABIH-CE
- Uso popular em Fortaleza e interior

Comando `giria` no terminal lista todas. `giria -r` mostra uma aleatória.

## Deploy no Railway

1. Fork este repo
2. No [Railway](https://railway.app), crie um novo projeto → "Deploy from GitHub repo"
3. Selecione o repositório — Railway detecta o `Dockerfile` automaticamente
4. Aguarde o build; a URL aparece no dashboard

Nenhuma variável de ambiente extra é necessária. O `Caddyfile` lê `$PORT` automaticamente.

## Licença

MIT © 2026 Edson Ma / Malek Technologies

---

*Feito com amor, cajuína e forró. Terra da Luz! 🌵*
