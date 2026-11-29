import { describe, it, expect } from 'vitest'
import { Shell } from './shell'

describe('Shell public API (editor.ts contract)', () => {
  const makeShell = () => new Shell(() => 0.5, () => new Date('2026-01-01T12:00:00'))

  it('prompt() returns fortaleza prompt with length', () => {
    const p = makeShell().prompt()
    expect(p.text).toContain('visitante@fortaleza')
    expect(p.length).toBeGreaterThan(0)
  })

  it('history is a public array that grows', () => {
    const sh = makeShell()
    expect(Array.isArray(sh.history)).toBe(true)
    sh.execute('ls', 80)
    expect(sh.history).toContain('ls')
  })

  it('execute() returns {output, clear, status}', () => {
    const r = makeShell().execute('ls', 80)
    expect(Object.keys(r).sort()).toEqual(['clear', 'output', 'status'])
    expect(r.output.length).toBeGreaterThan(0)
  })

  it('complete(buf, cur) returns {start, candidates}', () => {
    const c = makeShell().complete('ca', 2)
    expect(c.start).toBe(0)
    expect(c.candidates).toContain('cat')
  })

  it('cat cajuina.txt reads seeded Ceará file', () => {
    const r = makeShell().execute('cat cajuina.txt', 80)
    expect(r.output).toContain('Cajuína')
  })

  it('rm -rf / is guarded with a cearense message', () => {
    const r = makeShell().execute('rm -rf /', 80)
    expect(r.output).toMatch(/Arre égua|nem pensar/)
  })

  it('arriegua -mode before updates settings', () => {
    const sh = makeShell()
    sh.execute('arriegua -mode before', 80)
    expect(sh.settings.mode).toBe('before')
  })

  it('uname -a reports fortaleza arriegua kernel', () => {
    const r = makeShell().execute('uname -a', 80)
    expect(r.output).toContain('Linux fortaleza 6.1.0-arriegua #1 SMP x86_64 GNU/Linux')
  })

  it('pipe + grep works (cat giria.txt | grep -i caju)', () => {
    const r = makeShell().execute('cat giria.txt | grep -i caju', 80)
    expect(r.output.toLowerCase()).toContain('caju')
  })
})
