import { commands, type Settings, type ShellState, type Result } from './commands'
import { expandWord, globToRegExp, parse, tokenize, SyntaxError_, type Cmd } from './parser'
import { entries, inject, makeLine } from './slang'
import { VFS, fsErrorText } from './vfs'

export interface ExecResult {
  /** Text to print, with \n line endings and slang already injected. */
  output: string
  clear: boolean
  status: number
}

const HOME = '/home/visitante'
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/

/** One command may print at most this many characters (the rest is cut), to keep the tab responsive. */
export const MAX_OUTPUT_CHARS = 1_000_000

/** Characters the shell would treat specially in a file name, so Tab completion must escape them. */
const SPECIAL = /[\s'"\\$`|&;<>()*?#!{}[\]]/g
const escapeName = (n: string) => n.replace(SPECIAL, '\\$&').replace(/^~/, '\\~')
const unescapeWord = (w: string) => w.replace(/\\(.)/g, '$1')

const C_GREEN = '\x1b[1;32m'
const C_BLUE = '\x1b[1;34m'
const C_OFF = '\x1b[0m'

export class Shell implements ShellState {
  vfs: VFS
  cwd = HOME
  prevCwd = HOME
  history: string[] = []
  status = 0
  settings: Settings = { mode: 'random', meaning: false }
  onSettings?: (s: Settings) => void
  env = new Map<string, string>([
    ['HOME', HOME],
    ['USER', 'visitante'],
    ['HOSTNAME', 'fortaleza'],
    ['SHELL', '/bin/bash'],
    ['LANG', 'pt_BR.UTF-8'],
    ['PATH', '/usr/local/bin:/usr/bin:/bin'],
    ['PWD', HOME],
    ['OLDPWD', HOME],
    ['TERM', 'xterm-256color'],
  ])

  constructor(
    public rng: () => number = Math.random,
    now: () => Date = () => new Date(),
  ) {
    this.vfs = new VFS(now)
    seedFilesystem(this.vfs)
  }

  setSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch }
    this.onSettings?.(this.settings)
  }

  /** Prompt text with colors, and its visible length (the terminal needs it for cursor math). */
  prompt(): { text: string; length: number } {
    const path = this.cwd === HOME ? '~' : this.cwd.startsWith(HOME + '/') ? '~' + this.cwd.slice(HOME.length) : this.cwd
    const plain = `visitante@fortaleza:${path}$ `
    return {
      text: `${C_GREEN}visitante@fortaleza${C_OFF}:${C_BLUE}${path}${C_OFF}$ `,
      length: [...plain].length,
    }
  }

  execute(line: string, cols = 80): ExecResult {
    const trimmed = line.trim()
    if (!trimmed) return { output: '', clear: false, status: this.status }
    if (!line.startsWith(' ') && this.history[this.history.length - 1] !== trimmed) this.history.push(trimmed)

    let display = ''
    let noSlang = false
    let clear = false

    try {
      const items = parse(tokenize(line))
      let connector: string | null = null
      for (const item of items) {
        const skip = (connector === '&&' && this.status !== 0) || (connector === '||' && this.status === 0)
        if (!skip) {
          const r = this.runPipeline(item.pipeline, cols)
          display += r.display
          this.status = r.status
          noSlang ||= r.noSlang
          clear ||= r.clear
        }
        connector = item.next
      }
    } catch (e) {
      if (!(e instanceof SyntaxError_)) throw e
      display = `bash: ${e.message}\n`
      this.status = 2
      noSlang = false
    }

    if (clear) display = ''
    const output = noSlang || clear ? display : inject(display, this.settings.mode, () => makeLine(this.settings.meaning, this.rng), this.rng)
    return { output, clear, status: this.status }
  }

  private expandArg(raw: string): string[] {
    const ex = expandWord(raw, { get: (n) => this.env.get(n) ?? '', status: this.status, home: this.env.get('HOME') ?? HOME })
    if (!ex.glob) return [ex.value]
    const slash = ex.pattern.lastIndexOf('/')
    const dirPat = slash >= 0 ? ex.pattern.slice(0, slash + 1) : ''
    const filePat = ex.pattern.slice(slash + 1)
    if (/[*?]/.test(dirPat.replace(/\\./g, ''))) return [ex.value] // only the last segment is globbed
    const dirLiteral = dirPat.replace(/\\(.)/g, '$1')
    const names = this.vfs.readdir(this.vfs.normalize(dirLiteral || '.', this.cwd))
    if (typeof names === 'string') return [ex.value]
    const re = globToRegExp(filePat)
    const showHidden = filePat.startsWith('.')
    const matches = names.filter((n) => (showHidden || !n.startsWith('.')) && re.test(n))
    return matches.length ? matches.map((n) => dirLiteral + n) : [ex.value]
  }

  private runPipeline(
    pipeline: Cmd[],
    cols: number,
  ): { display: string; status: number; noSlang: boolean; clear: boolean } {
    let stdin: string | undefined
    let display = ''
    let status = 0
    let noSlang = false
    let clear = false

    pipeline.forEach((cmd, k) => {
      const isLast = k === pipeline.length - 1
      const argv = cmd.words.flatMap((w) => this.expandArg(w))

      // redirect targets (the last one wins, earlier ones are still created/truncated like bash)
      const targets = cmd.redirs.map((r) => ({ op: r.op, path: this.expandArg(r.target)[0] ?? '' }))

      let res: Result
      if (argv.length > 0 && argv.every((a) => ASSIGN.test(a))) {
        for (const a of argv) {
          const i = a.indexOf('=')
          this.env.set(a.slice(0, i), a.slice(i + 1))
        }
        res = {}
      } else if (argv.length === 0) {
        res = {}
      } else {
        const [name, ...args] = argv as [string, ...string[]]
        const fn = Object.hasOwn(commands, name) ? commands[name] : undefined
        if (!fn) {
          res = { err: `bash: ${name}: comando não encontrado\n`, code: 127 }
        } else {
          res = fn({
            args,
            stdin,
            vfs: this.vfs,
            env: this.env,
            cols,
            color: isLast && targets.length === 0,
            shell: this,
          })
        }
      }

      display += res.err ?? ''
      status = res.code ?? 0
      noSlang ||= !!res.noSlang
      clear ||= !!res.clear
      let out = res.out ?? ''
      if (out.length > MAX_OUTPUT_CHARS) out = out.slice(0, MAX_OUTPUT_CHARS) + '\n[saída cortada: passou de 1 MB]\n'

      if (targets.length) {
        targets.forEach((t, i) => {
          const abs = this.vfs.normalize(t.path, this.cwd)
          const last = i === targets.length - 1
          const e = this.vfs.writeFile(abs, last ? out : '', last && t.op === '>>')
          if (e) {
            display += `bash: ${t.path}: ${fsErrorText[e]}\n`
            status = 1
          }
        })
        stdin = ''
      } else if (isLast) {
        display += out
      } else {
        stdin = out
      }
    })

    return { display, status, noSlang, clear }
  }

  /** Tab completion: returns where the word starts and the full replacement candidates. */
  complete(line: string, cursor: number): { start: number; candidates: string[] } {
    let start = cursor
    while (start > 0) {
      const ch = line[start - 1] as string
      if (/[|;&<>]/.test(ch)) break
      if (/\s/.test(ch)) {
        // a space preceded by an odd number of backslashes belongs to the word ("meu\\ arquivo")
        let n = 0
        for (let k = start - 2; k >= 0 && line[k] === '\\'; k--) n++
        if (n % 2 === 0) break
      }
      start--
    }
    const prefix = line.slice(start, cursor)
    const before = line.slice(0, start).trimEnd()
    const commandPosition = before === '' || /[|;&]$/.test(before)

    if (commandPosition && !prefix.includes('/')) {
      const names = Object.keys(commands).filter((n) => n.startsWith(prefix)).sort()
      return { start, candidates: names }
    }

    // the word is typed with backslash escapes ("meu\\ arq"); match against the real names, then escape the result
    const slash = prefix.lastIndexOf('/')
    const dirPart = prefix.slice(0, slash + 1)
    const filePart = unescapeWord(prefix.slice(slash + 1))
    const dirReal = unescapeWord(dirPart)
    const home = this.env.get('HOME') ?? HOME
    const dirForFs = dirReal === '~/' ? home + '/' : dirReal.startsWith('~/') ? home + dirReal.slice(1) : dirReal
    const abs = this.vfs.normalize(dirForFs || '.', this.cwd)
    const names = this.vfs.readdir(abs)
    if (typeof names === 'string') return { start, candidates: [] }
    const candidates = names
      .filter((n) => n.startsWith(filePart) && (filePart.startsWith('.') || !n.startsWith('.')))
      .map((n) => dirPart + escapeName(n) + (this.vfs.isDir(abs === '/' ? '/' + n : `${abs}/${n}`) ? '/' : ''))
    return { start, candidates }
  }
}

function seedFilesystem(vfs: VFS): void {
  const w = (path: string, content: string) => {
    const err = vfs.writeFile(path, content)
    if (err) throw new Error(`seed ${path}: ${err}`)
  }
  for (const d of [HOME + '/Jericoacoara', HOME + '/Dragao-do-Mar', '/tmp', '/etc']) vfs.mkdir(d, true)

  w(
    HOME + '/README.md',
    `arriegua 🌵
Um terminal que fala cearense. A cada comando, uma gíria do Ceará, arre égua!

Experimente:
  ls
  cat giria.txt | grep -i caju
  giria arretado
  arriegua -mode random
  arriegua -meaning

Digite help pra ver os comandos, rapaz!
`,
  )
  w(HOME + '/giria.txt', entries.map((e) => `${e.term}: ${e.meaning}\n`).join(''))
  w(HOME + '/.bashrc', '# aqui não tem nada de útil não, rapaz!\n')

  w(
    HOME + '/cajuina.txt',
    `Cajuína — a bebida símbolo do Ceará.
Suco clarificado de caju, sem açúcar, feito artesanalmente. Caetano
Veloso eternizou ela na canção "Cajuína", viu! Tomada gelada, é arretado.
`,
  )
  w(
    HOME + '/cordel.txt',
    `Literatura de Cordel — tesouro do Nordeste.
Folhetos vendidos em feiras e pendurados em cordas (daí o nome). Capas
em xilogravura, histórias de Lampião, da seca e da peleja. Um barato!
`,
  )
  w(
    HOME + '/Jericoacoara/dunas.txt',
    'Em Jericoacoara, a Duna do Pôr do Sol enche todo dia: o céu vai do laranja ao roxo. É obrigatório, rapaz!\n',
  )
  w(
    HOME + '/Jericoacoara/lagoa-azul.txt',
    'A Lagoa do Paraíso tem água cristalina e redes dentro d\'água. Mergulho depois de escalar as dunas, arretado!\n',
  )
  w(
    HOME + '/Dragao-do-Mar/centro-cultural.txt',
    'O Centro Cultural Dragão do Mar, na Praia de Iracema, é o maior complexo cultural do Nordeste. À noite vira point de arte e forró!\n',
  )
  w('/etc/hostname', 'fortaleza\n')
  w('/etc/os-release', 'NAME="Arriegua OS"\nVERSION="1.0 (Terra da Luz)"\nID=arriegua\nPRETTY_NAME="Arriegua OS 1.0 (Terra da Luz)"\n')
}
