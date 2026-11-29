import '@fontsource/bagel-fat-one/latin-400.css'
import '@fontsource/spline-sans-mono/latin-400.css'
import '@fontsource/spline-sans-mono/latin-700.css'
import '@xterm/xterm/css/xterm.css'
import './style.css'

import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'

import { LineEditor } from './editor'
import { Shell } from './shell'

const HISTORY_KEY = 'arriegua:history'

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(-200) : []
  } catch {
    return [] // storage can be blocked (private mode, sandboxed iframes)
  }
}

function saveHistory(h: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(-200)))
  } catch {
    /* ignore */
  }
}

export async function start() {
  const host = document.getElementById('terminal') as HTMLElement
  const meaning = document.getElementById('meaning-toggle') as HTMLInputElement | null
  const modeInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="mode"]')]

  // Wait for the webfont so xterm measures the real character cell, not the fallback's.
  await Promise.race([
    Promise.all([
      document.fonts.load('400 14px "Spline Sans Mono"'),
      document.fonts.load('700 14px "Spline Sans Mono"'),
    ]),
    delay(1500),
  ])

  const small = window.matchMedia('(max-width: 40rem)').matches
  const term = new Terminal({
    fontFamily: '"Spline Sans Mono", ui-monospace, Menlo, Consolas, monospace',
    fontSize: small ? 13 : 15,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 2000,
    allowProposedApi: true,
    theme: {
      background: '#0d1117',
      foreground: '#c9d1d9',
      cursor: '#00a050',
      cursorAccent: '#0d1117',
      selectionBackground: 'rgba(201, 209, 217, 0.3)',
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
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new Unicode11Addon())
  term.unicode.activeVersion = '11'
  term.open(host)
  fit.fit()

  const shell = new Shell()
  shell.history = loadHistory()

  const syncControls = () => {
    for (const r of modeInputs) r.checked = r.value === shell.settings.mode
    if (meaning) meaning.checked = shell.settings.meaning
  }
  shell.onSettings = syncControls
  syncControls()

  const editor = new LineEditor(term, shell, {
    onHistory: saveHistory,
    onClear: () => term.write('\x1b[H\x1b[2J\x1b[3J'),
  })

  term.writeln('\x1b[1;38;2;0;160;80m🌵 arriegua\x1b[0m  bash com gíria do Ceará, arre égua!')
  term.writeln('Digite um comando e aperte Enter. Tente \x1b[1mls\x1b[0m, \x1b[1mgiria\x1b[0m ou \x1b[1mhelp\x1b[0m. Vixe, bora codar, rapaz!')
  term.writeln('')
  editor.start()

  term.onData((d) => editor.feed(d))
  term.onResize(() => editor.resize())
  new ResizeObserver(() => fit.fit()).observe(host)

  // The inline <script> in index.html dispatches a command for the mode radios and
  // the "meaning" toggle; type it into the terminal so the visitor sees it run.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let typing = false
  const runLine = async (cmd: string) => {
    if (!cmd || typing) return
    typing = true
    editor.feed('\x05\x15') // end of line, then kill everything before the cursor
    for (const ch of cmd) {
      editor.feed(ch)
      if (!reduceMotion) await delay(24)
    }
    editor.feed('\r')
    typing = false
    term.focus()
  }

  document.addEventListener('arriegua:cmd', (e) => {
    void runLine((e as CustomEvent<string>).detail)
  })

  // Suggestion chips type the command out so the visitor sees what is happening.
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.chips button')) {
    btn.addEventListener('click', () => {
      void runLine(btn.dataset.cmd ?? '')
    })
  }

  term.focus()
  return { term, shell, editor }
}
