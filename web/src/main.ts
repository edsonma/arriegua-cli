import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Shell } from './shell'
import { LineEditor } from './editor'

const HISTORY_KEY = 'arriegua:history'

export async function start() {
  const container = document.getElementById('terminal')!

  const term = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    fontFamily: '"Cascadia Code", "Fira Code", "JetBrains Mono", "Courier New", monospace',
    theme: {
      background: '#0d1117',
      foreground: '#c9d1d9',
      cursor: '#58a6ff',
      selectionBackground: '#264f78',
      black: '#0d1117',
      red: '#ff7b72',
      green: '#3fb950',
      yellow: '#d29922',
      blue: '#58a6ff',
      magenta: '#bc8cff',
      cyan: '#39c5cf',
      white: '#b1bac4',
      brightBlack: '#6e7681',
      brightRed: '#ffa198',
      brightGreen: '#56d364',
      brightYellow: '#e3b341',
      brightBlue: '#79c0ff',
      brightMagenta: '#d2a8ff',
      brightCyan: '#56d4dd',
      brightWhite: '#f0f6fc',
    },
  })

  const fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.loadAddon(new WebLinksAddon())
  term.open(container)
  fitAddon.fit()

  const shell = new Shell()
  shell.setColumns(term.cols)

  // ── restore history ──────────────────────────────────────────────────────
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    if (Array.isArray(saved)) shell.settings // history is seeded in Shell constructor
    const h = shell['state' as never] as never
    void h // just reference
  } catch {}

  // ── welcome banner ───────────────────────────────────────────────────────
  term.writeln('\x1b[1;38;2;0;160;80m🌵 arriegua\x1b[0m  bash com gíria do Ceará, arre égua!')
  term.writeln('\x1b[2mDigite um comando e aperte Enter. Tente \x1b[0m\x1b[1mls\x1b[0m\x1b[2m, \x1b[0m\x1b[1mgiria\x1b[0m\x1b[2m ou \x1b[0m\x1b[1mhelp\x1b[0m\x1b[2m. Vixe, bora codar, rapaz!\x1b[0m')
  term.writeln('')

  // ── line editor ──────────────────────────────────────────────────────────
  const getHistory = () => (shell as never as { state: { history: string[] } }).state.history

  const editor = new LineEditor({
    write: (s) => term.write(s),
    cols: () => term.cols,
    prompt: () => shell.prompt(),
    history: () => getHistory(),
    complete: (partial) => shell.complete(partial),
    onSubmit: (line) => {
      const out = shell.run(line, term.cols)
      if (out) term.write(out)
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(getHistory().slice(-500)))
      } catch {}
    },
  })

  term.onData((data) => editor.feed(data))

  // ── resize ───────────────────────────────────────────────────────────────
  const ro = new ResizeObserver(() => {
    fitAddon.fit()
    shell.setColumns(term.cols)
    editor.resize()
  })
  ro.observe(container)

  // ── chip buttons ─────────────────────────────────────────────────────────
  document.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.dataset['cmd'] ?? ''
      editor.setLine(cmd)
      editor.submit()
      term.focus()
    })
  })

  editor.showPrompt()
  term.focus()
}
