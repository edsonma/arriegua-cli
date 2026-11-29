import { VFS } from './vfs'
import { commands, type Ctx, type Settings, type ShellState } from './commands'
import { inject, entries, type Mode } from './slang'

export type { Mode }

// ── ANSI colors used in the prompt ────────────────────────────────────────
const C_GREEN = '\x1b[1;38;2;0;160;80m'
const C_BLUE = '\x1b[1;34m'
const C_OFF = '\x1b[0m'

/** Minimal pseudo-random sequence based on a seed (32-bit xorshift). */
function makeRng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 0x100000000
  }
}

// ── Glob ──────────────────────────────────────────────────────────────────
function globToRe(pattern: string): RegExp {
  const r = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp('^' + r + '$')
}

function expandGlob(pattern: string, cwd: string, vfs: VFS): string[] {
  if (!pattern.includes('*') && !pattern.includes('?')) return [pattern]
  const abs = vfs.normalize(pattern, cwd)
  const dir = abs.slice(0, abs.lastIndexOf('/') + 1) || '/'
  const base = abs.slice(dir.length)
  const re = globToRe(base)
  const names = vfs.readdir(dir) as string[]
  const hits = names.filter((n) => re.test(n)).map((n) => dir + (dir === '/' ? '' : '/').replace('//', '/') + n)
  return hits.length ? hits.map((h) => (h.startsWith(cwd + '/') ? h.slice(cwd.length + 1) : h)) : [pattern]
}

// ── Tokeniser ─────────────────────────────────────────────────────────────
type Token = { kind: 'word' | 'pipe' | 'redir' | 'seq' | 'and' | 'or' | 'bg'; value: string }

function tokenise(raw: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const len = raw.length
  while (i < len) {
    const c = raw[i] as string
    if (c === ' ' || c === '\t') { i++; continue }
    if (c === '|') {
      if (raw[i + 1] === '|') { tokens.push({ kind: 'or', value: '||' }); i += 2 } else { tokens.push({ kind: 'pipe', value: '|' }); i++ }
      continue
    }
    if (c === '&') {
      if (raw[i + 1] === '&') { tokens.push({ kind: 'and', value: '&&' }); i += 2 } else { tokens.push({ kind: 'bg', value: '&' }); i++ }
      continue
    }
    if (c === ';') { tokens.push({ kind: 'seq', value: ';' }); i++; continue }
    if (c === '>' || (c === '>' && raw[i + 1] === '>') || (raw.slice(i, i + 2) === '>>')) {
      const two = raw.slice(i, i + 2)
      if (two === '>>') { tokens.push({ kind: 'redir', value: '>>' }); i += 2 } else { tokens.push({ kind: 'redir', value: '>' }); i++ }
      continue
    }
    if (c === '<') { tokens.push({ kind: 'redir', value: '<' }); i++; continue }
    // word
    let w = ''
    while (i < len) {
      const ch = raw[i] as string
      if (' \t|&;<>'.includes(ch)) break
      if (ch === '"') {
        i++
        while (i < len && raw[i] !== '"') { w += raw[i]; i++ }
        i++
      } else if (ch === "'") {
        i++
        while (i < len && raw[i] !== "'") { w += raw[i]; i++ }
        i++
      } else if (ch === '\\') {
        i++
        if (i < len) { w += raw[i]; i++ }
      } else {
        w += ch; i++
      }
    }
    tokens.push({ kind: 'word', value: w })
  }
  return tokens
}

// ── Shell class ───────────────────────────────────────────────────────────
export class Shell {
  vfs = new VFS()
  env = new Map<string, string>([
    ['HOME', '/home/visitante'],
    ['USER', 'visitante'],
    ['HOSTNAME', 'fortaleza'],
    ['SHELL', '/bin/bash'],
    ['TERM', 'xterm-256color'],
    ['LANG', 'pt_BR.UTF-8'],
    ['PATH', '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'],
    ['PWD', '/home/visitante'],
    ['OLDPWD', '/home/visitante'],
  ])

  private state: ShellState = {
    cwd: '/home/visitante',
    prevCwd: '/home/visitante',
    history: [],
    settings: { mode: 'random' as Mode, meaning: false },
    setSettings: (patch) => Object.assign(this.state.settings, patch),
    status: 0,
    rng: makeRng(Date.now() & 0xffffffff),
  }

  private cols = 80

  constructor() {
    this.seedFilesystem()
  }

  setColumns(n: number) { this.cols = n }

  get settings() { return this.state.settings }

  prompt(): { text: string; length: number } {
    const home = this.env.get('HOME') ?? '/'
    let path = this.state.cwd
    if (path === home) path = '~'
    else if (path.startsWith(home + '/')) path = '~' + path.slice(home.length)
    const plain = `visitante@fortaleza:${path}$ `
    const text = `${C_GREEN}visitante@fortaleza${C_OFF}:${C_BLUE}${path}${C_OFF}$ `
    return { text, length: plain.length }
  }

  complete(partial: string): string[] {
    const cwd = this.state.cwd
    const slashIdx = partial.lastIndexOf('/')
    if (slashIdx >= 0) {
      const dirPart = partial.slice(0, slashIdx + 1)
      const basePart = partial.slice(slashIdx + 1)
      const abs = this.vfs.normalize(dirPart || '/', cwd)
      const names = this.vfs.readdir(abs) as string[]
      return names.filter((n) => n.startsWith(basePart)).map((n) => dirPart + n + (this.vfs.isDir(abs + '/' + n) ? '/' : ''))
    }
    if (!partial.includes(' ')) {
      const cmds = Object.keys(commands).filter((c) => c.startsWith(partial))
      const names = this.vfs.readdir(cwd) as string[]
      const files = names.filter((n) => n.startsWith(partial)).map((n) => n + (this.vfs.isDir(cwd + '/' + n) ? '/' : ''))
      return [...new Set([...cmds, ...files])].sort()
    }
    return []
  }

  /** Run a full command string; returns ANSI text for the terminal. */
  run(raw: string, cols = this.cols): string {
    const trimmed = raw.trim()
    if (trimmed && this.state.history[this.state.history.length - 1] !== trimmed) this.state.history.push(trimmed)
    if (!trimmed) return ''
    return this.execList(trimmed, undefined, cols)
  }

  // ── execution layers ────────────────────────────────────────────────────

  private execList(raw: string, stdin: string | undefined, cols: number): string {
    // Split on ; (but not && or ||)
    const parts = splitOnSemicolons(raw)
    return parts.map((p) => this.execAndOr(p.trim(), stdin, cols)).join('')
  }

  private execAndOr(raw: string, stdin: string | undefined, cols: number): string {
    const [first, ...rest] = splitOnAndOr(raw)
    if (!first) return ''
    let out = this.execPipe(first.value, stdin, cols)
    for (const seg of rest) {
      if (seg.op === '&&' && this.state.status !== 0) break
      if (seg.op === '||' && this.state.status === 0) break
      out += this.execPipe(seg.value, undefined, cols)
    }
    return out
  }

  private execPipe(raw: string, stdinStr: string | undefined, cols: number): string {
    const segments = splitOnPipe(raw)
    if (segments.length === 1) return this.execRedir(segments[0]!, stdinStr, true, cols)
    let acc = stdinStr
    let final = ''
    for (let i = 0; i < segments.length; i++) {
      const isLast = i === segments.length - 1
      final = this.execRedir(segments[i]!, acc, isLast, cols)
      acc = stripAnsi(final)
    }
    return final
  }

  private execRedir(raw: string, stdinStr: string | undefined, color: boolean, cols: number): string {
    const tokens = tokenise(raw)
    const wordTokens: string[] = []
    let redirectFile: string | null = null
    let redirectMode: 'trunc' | 'append' | null = null
    let stdinFile: string | null = null
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!
      if (t.kind === 'redir') {
        const target = tokens[i + 1]?.value ?? ''
        i++
        if (t.value === '>>' || t.value === '>') { redirectFile = target; redirectMode = t.value === '>>' ? 'append' : 'trunc' }
        else if (t.value === '<') stdinFile = target
      } else {
        wordTokens.push(t.value)
      }
    }

    let expanded: string[] = []
    for (const w of wordTokens) {
      const varsExpanded = w.replace(/\$([A-Za-z_][A-Za-z0-9_]*|\?)/g, (_, v) => v === '?' ? String(this.state.status) : (this.env.get(v) ?? ''))
      expanded.push(...expandGlob(varsExpanded, this.state.cwd, this.vfs))
    }

    if (stdinFile) {
      const r = this.vfs.readFile(this.vfs.normalize(stdinFile, this.state.cwd))
      stdinStr = r.ok ? r.content : stdinStr
    }

    const [name, ...args] = expanded
    if (!name) return ''
    const result = this.execCmd(name, args, stdinStr, color, cols)

    if (redirectFile) {
      const abs = this.vfs.normalize(redirectFile, this.state.cwd)
      const existing = redirectMode === 'append' ? (this.vfs.readFile(abs).ok ? this.vfs.readFile(abs).content : '') : ''
      this.vfs.writeFile(abs, existing + stripAnsi(result.out ?? ''), false)
    }

    const out = redirectFile ? (result.err ?? '') : (result.out ?? '') + (result.err ?? '')
    return out
  }

  private execCmd(name: string, args: string[], stdin: string | undefined, color: boolean, cols: number): { out?: string; err?: string } {
    const handler = commands[name]
    if (!handler) {
      this.state.status = 127
      return { err: `bash: ${name}: comando não encontrado\n` }
    }

    const ctx: Ctx = {
      args,
      stdin,
      vfs: this.vfs,
      env: this.env,
      cols,
      color,
      shell: this.state,
    }

    const result = handler(ctx)
    this.state.status = result.code ?? 0

    if (result.clear) return { out: '\x1b[2J\x1b[H' }

    const rawOut = result.out ?? ''
    const shouldInject = !result.noSlang && color && rawOut.trim().length > 0

    let out = rawOut
    if (shouldInject) {
      const e = entries[Math.floor(this.state.rng() * entries.length)] as typeof entries[number]
      out = inject(e, rawOut, this.state.settings.mode, this.state.settings.meaning, this.state.rng)
    }

    return { out, err: result.err }
  }

  // ── filesystem seed ─────────────────────────────────────────────────────
  private seedFilesystem() {
    const HOME = '/home/visitante'
    const w = (p: string, c: string) => this.vfs.writeFile(p, c, true)

    for (const d of [HOME, HOME + '/Jericoacoara', HOME + '/Dragao-do-Mar', '/tmp', '/etc']) {
      this.vfs.mkdir(d, true)
    }

    w(HOME + '/README.md', `arriegua 🌵
Um terminal que fala cearense, arre égua!

Comandos especiais:
  giria           lista todas as gírias cadastradas
  giria -r        mostra uma gíria aleatória
  giria <termo>   busca uma gíria específica
  arriegua -h     ajuda sobre o modo de injeção

Arquivos pra explorar:
  Jericoacoara/   paraíso de dunas e lagoas
  Dragao-do-Mar/  coração cultural de Fortaleza
  cajuina.txt     a bebida símbolo do Ceará
  cordel.txt      a literatura de cordel

Vixe, bora codar, rapaz!
`)

    w(HOME + '/cajuina.txt', `Cajuína — A bebida símbolo do Ceará
=====================================
A cajuína é o suco clarificado de caju, sem adição de açúcar ou
conservantes, feito artesanalmente no Ceará. O nome foi registrado
na lei estadual como patrimônio cultural imaterial.

A fruta original do cajueiro (Anacardium occidentale) é chamada
"pseudofruto" — a castanha é o fruto verdadeiro. O Ceará é o maior
produtor de castanha de caju do Brasil.

Caetano Veloso eternizou a cajuína na música "Cajuína" (1979):
"Existirmos: a que será que se destina?"

Tomando cajuína gelada em Fortaleza, tudo fica bem, rapaz!
`)

    w(HOME + '/cordel.txt', `Literatura de Cordel — Tesouro do Nordeste
==========================================
O cordel é uma das maiores expressões da cultura popular nordestina.
Surgiu no século XIX com folhetos vendidos em feiras e pendurados em
cordas (daí o nome).

Temas clássicos:
 - Histórias de Lampião e Maria Bonita
 - O Boi Suindara e as festas juninas
 - A seca e a coragem do sertanejo
 - Cordel de amor e de peleja

O Ceará tem tradição fortíssima: a Academia Brasileira de Literatura
de Cordel (ABLC) fica no Rio de Janeiro, mas o coração bate no Nordeste.

Xilogravura: cada cordel tem uma capa com gravura em madeira,
arte que é patrimônio imaterial da humanidade pela UNESCO.

Viva a cultura do Nordeste, arretado!
`)

    w(HOME + '/Jericoacoara/dunas.txt', `Dunas de Jericoacoara — Beleza sem igual
=========================================
Jericoacoara, carinhosamente chamada de "Jeri", é um paraíso no
litoral oeste do Ceará. Village protegida pelo Parque Nacional
de Jericoacoara, onde carros são proibidos.

Duna do Pôr do Sol:
  A duna mais famosa do Ceará. Todo dia centenas de pessoas
  sobem para assistir o pôr do sol — um espetáculo de cores
  que vai do laranja ao roxo intenso. É obrigatório, rapaz!

Duna da Tatajuba:
  Entre Jeri e Camocim, as dunas móveis cobrem lagoas e criam
  paisagens que mudam a cada estação.

Pedra Furada:
  Formação rochosa na praia, esculpida pelas ondas. Símbolo
  de Jericoacoara, especialmente linda ao pôr do sol.

Como chegar: 4x4 desde Jijoca de Jericoacoara. A estrada é
de areia — parte da aventura!
`)

    w(HOME + '/Jericoacoara/lagoa-azul.txt', `Lagoa Azul e Lagoa do Paraíso
==============================
As lagoas de água doce são o cartão-postal do interior cearense.
Contrastam com as dunas de areia branca em tons de turquesa e azul.

Lagoa Azul (Jericoacoara):
  Pequena e cristalina, perfeita para um mergulho depois de
  escalar as dunas. Redes entre as árvores ao redor. 🌵

Lagoa do Paraíso (Jijoca):
  Maior e mais movimentada. Barcos coloridos, pranchas de
  windsurf e kitesurf fazendo manobras. Restaurantes na beira.

Lagoa de Tatajuba:
  Mais isolada, para quem busca tranquilidade. Rodeada de
  palmeias carnaubeiras — a árvore símbolo do Ceará.

A Carnaúba (Copernicia prunifera):
  "A árvore da vida" — tudo dela é aproveitado: folhas para
  cera carnaúba, palha para chapéus e cestos, frutos para
  alimentação. O Ceará é o maior produtor mundial de cera carnaúba.
`)

    w(HOME + '/Dragao-do-Mar/centro-cultural.txt', `Centro Cultural Dragão do Mar — Coração de Fortaleza
=====================================================
Inaugurado em 1999, o Dragão do Mar é o maior complexo cultural do
Nordeste. Localizado na Praia de Iracema, em Fortaleza.

Espaços:
  Teatro Dragão do Mar     — apresentações de grande porte
  Cineteatro São Luiz      — cinema e teatro histórico (1958)
  Museu de Arte Contemporânea do Ceará (MAC-Ce)
  Memorial da Cultura Cearense
  Planetário Rubens de Azevedo — sessões de astronomia

O nome homenageia Francisco José do Nascimento,
o "Dragão do Mar" — jangadeiro cearense que se recusou
a transportar escravos em 1881, tornando Fortaleza o
primeiro porto a abolir o tráfico negreiro no Brasil.

À noite, a área externa vira point de arte e gastronomia.
Bares, food trucks e música ao vivo toda semana. Arretado!
`)

    w(HOME + '/Dragao-do-Mar/anfiteatro.txt', `Anfiteatro do Dragão do Mar
============================
O anfiteatro ao ar livre é o coração vivo do centro cultural.
Capacidade para mais de 5.000 pessoas, palco de festivais
nacionais e internacionais.

Festivais que acontecem por lá:
  Fortal (Carnaval fora de época)  — maior carnaval fora de época do mundo
  Ceará Music                      — rock, pop e música alternativa
  Dragão Fashion Week              — moda nordestina
  Festival Nordestino de Teatro

A arquitetura mistura rampas, pontes e espelhos d'água.
O projeto é do arquiteto Fausto Nilo — cearense, claro!

Dica: vá na sexta ou sábado à noite — tem sempre show,
forró, música ao vivo ou feira de artesanato. É um barato!
`)

    w('/etc/hostname', 'fortaleza\n')
    w('/etc/os-release', 'NAME="Arriegua OS"\nVERSION="1.0 (Terra da Luz)"\nID=arriegua\nPRETTY_NAME="Arriegua OS 1.0 (Terra da Luz)"\n')
    w('/tmp/giria.txt', entries.map((e) => `${e.term}: ${e.meaning}`).join('\n') + '\n')
  }
}

// ── helpers ────────────────────────────────────────────────────────────────

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
}

function splitOnSemicolons(raw: string): string[] {
  const parts: string[] = []
  let cur = ''
  let depth = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as string
    if ((c === '"' || c === "'") && depth === 0) { depth++; cur += c }
    else if ((c === '"' || c === "'") && depth > 0) { depth--; cur += c }
    else if (c === ';' && depth === 0) { if (cur.trim()) parts.push(cur.trim()); cur = '' }
    else cur += c
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

type Segment = { value: string; op?: '&&' | '||' }

function splitOnAndOr(raw: string): Segment[] {
  const segs: Segment[] = []
  let cur = ''
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '&' && raw[i + 1] === '&') { segs.push({ value: cur.trim() }); cur = ''; i++ }
    else if (c === '|' && raw[i + 1] === '|') {
      segs.push({ value: cur.trim(), op: '||' as const })
      cur = ''; i++
    } else cur += c
  }
  segs.push({ value: cur.trim() })
  if (segs.length > 1 && !segs[0]!.op) {
    // Fix ops: each seg's op is the separator *before* it, skip first
    for (let i = segs.length - 1; i > 0; i--) {
      segs[i]!.op = segs[i - 1]!.op ?? '&&'
    }
    segs[0]!.op = undefined
  }
  return segs
}

function splitOnPipe(raw: string): string[] {
  const parts: string[] = []
  let cur = ''
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as string
    if (c === '|' && raw[i + 1] !== '|') { parts.push(cur.trim()); cur = '' }
    else cur += c
  }
  parts.push(cur.trim())
  return parts.filter(Boolean)
}
