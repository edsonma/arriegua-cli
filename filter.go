package main

import (
	"bytes"
	"math/rand"
)

// Os marcadores são emitidos pelo bash dentro do PTY (via PS0 e PROMPT_COMMAND) como
// sequências OSC privadas. O Filter os remove do stream e usa para saber quando
// um comando começa e termina.
//
// Cada sessão adiciona um nonce aleatório aos nomes dos marcadores, impedindo que
// um programa que imprima algo parecido com um marcador injete gíria falsa.
const (
	oscPrefix   = "\x1b]7777;"
	startMarker = oscPrefix + "arriegua-start\a"
	endMarker   = oscPrefix + "arriegua-end\a"
)

// markerNames retorna os nomes dos payloads OSC para um nonce ("" dá os nomes simples).
func markerNames(nonce string) (start, end string) {
	if nonce == "" {
		return "arriegua-start", "arriegua-end"
	}
	return "arriegua-start-" + nonce, "arriegua-end-" + nonce
}

// Mode decide onde a linha de gíria é inserida em relação à saída do comando.
type Mode string

const (
	ModeBefore Mode = "before" // antes do primeiro byte de saída (padrão)
	ModeMiddle Mode = "middle" // depois da primeira linha de saída
	ModeAfter  Mode = "after"  // depois do último byte de saída
	ModeRandom Mode = "random" // escolhe um dos acima a cada comando
)

// ParseMode valida uma string de modo fornecida pelo usuário.
func ParseMode(s string) (Mode, bool) {
	switch m := Mode(s); m {
	case ModeBefore, ModeMiddle, ModeAfter, ModeRandom:
		return m, true
	}
	return "", false
}

// Filter fica entre o PTY do bash e o terminal real. É uma máquina de estados
// pura bytes-in/bytes-out, sem dependência de PTY, para facilitar testes unitários.
type Filter struct {
	mode Mode
	line func() []byte // retorna uma linha de gíria completa, incluindo CRLF final

	cmdMode   Mode
	running   bool
	injected  bool
	skip      bool // programa fullscreen detectado: nunca injeta
	sawOutput bool
	lastByte  byte
	carry     []byte // bytes retidos porque podem ser marcador partido
	tail      []byte // últimos bytes vistos, pra detectar troca de tela alt entre leituras
	startSeq  string
	endSeq    string
}

func NewFilter(mode Mode, line func() []byte) *Filter {
	return NewFilterWithNonce(mode, line, "")
}

// NewFilterWithNonce espera marcadores com o nonce fornecido (veja markerNames).
func NewFilterWithNonce(mode Mode, line func() []byte, nonce string) *Filter {
	s, e := markerNames(nonce)
	return &Filter{mode: mode, line: line, startSeq: oscPrefix + s + "\a", endSeq: oscPrefix + e + "\a"}
}

// Write consome um bloco de saída do terminal e retorna o que deve ser exibido.
func (f *Filter) Write(p []byte) []byte {
	buf := append(f.carry, p...)
	f.carry = nil
	var out []byte

	for len(buf) > 0 {
		i := bytes.Index(buf, []byte(oscPrefix))
		if i < 0 {
			keep := partialPrefixLen(buf)
			out = append(out, f.data(buf[:len(buf)-keep])...)
			f.carry = append([]byte(nil), buf[len(buf)-keep:]...)
			return out
		}

		out = append(out, f.data(buf[:i])...)
		rest := buf[i:]
		j := bytes.IndexByte(rest, '\a')
		if j < 0 {
			if len(rest) > 64 { // não é nosso, para de esperar terminador
				out = append(out, f.data(rest[:len(oscPrefix)])...)
				buf = rest[len(oscPrefix):]
				continue
			}
			f.carry = append([]byte(nil), rest...)
			return out
		}

		seq := rest[:j+1]
		buf = rest[j+1:]
		switch string(seq) {
		case f.startSeq:
			f.start()
		case f.endSeq:
			out = append(out, f.end()...)
		default:
			out = append(out, f.data(seq)...)
		}
	}
	return out
}

// Flush retorna qualquer byte ainda retido; chame quando o stream fechar.
func (f *Filter) Flush() []byte {
	out := f.carry
	f.carry = nil
	return out
}

func (f *Filter) start() {
	f.running = true
	f.injected = false
	f.skip = false
	f.sawOutput = false
	f.lastByte = 0
	f.tail = nil
	f.cmdMode = f.mode
	if f.mode == ModeRandom {
		f.cmdMode = []Mode{ModeBefore, ModeMiddle, ModeAfter}[rand.Intn(3)]
	}
}

func (f *Filter) end() []byte {
	var out []byte
	if f.running && !f.injected && !f.skip && f.sawOutput &&
		(f.cmdMode == ModeMiddle || f.cmdMode == ModeAfter) {
		if f.lastByte != '\n' {
			out = append(out, '\r', '\n')
		}
		out = append(out, f.line()...)
	}
	f.running = false
	return out
}

// data trata bytes normais do terminal (sem marcadores dentro).
func (f *Filter) data(b []byte) []byte {
	if len(b) == 0 {
		return nil
	}
	if !f.running {
		return b
	}
	f.sawOutput = true
	f.lastByte = b[len(b)-1]
	if !f.skip {
		joined := append(append([]byte(nil), f.tail...), b...)
		if hasAltScreen(joined) {
			f.skip = true
		}
		if n := len(joined); n > 7 {
			f.tail = joined[n-7:]
		} else {
			f.tail = joined
		}
	}
	if f.skip || f.injected {
		return b
	}

	switch f.cmdMode {
	case ModeBefore:
		f.injected = true
		return append(f.line(), b...)
	case ModeMiddle:
		if i := bytes.IndexByte(b, '\n'); i >= 0 {
			f.injected = true
			out := make([]byte, 0, len(b)+64)
			out = append(out, b[:i+1]...)
			out = append(out, f.line()...)
			return append(out, b[i+1:]...)
		}
	}
	return b
}

// hasAltScreen informa se b troca o terminal para o buffer alternativo
// de tela (o que vim, less, top, htop, nano etc. fazem).
func hasAltScreen(b []byte) bool {
	for _, s := range []string{"\x1b[?1049h", "\x1b[?1047h", "\x1b[?47h"} {
		if bytes.Contains(b, []byte(s)) {
			return true
		}
	}
	return false
}

// partialPrefixLen retorna o comprimento do maior prefixo próprio de oscPrefix
// que b termina com, pra um marcador partido entre leituras não vazar.
func partialPrefixLen(b []byte) int {
	for k := len(oscPrefix) - 1; k > 0; k-- {
		if k <= len(b) && bytes.HasSuffix(b, []byte(oscPrefix[:k])) {
			return k
		}
	}
	return 0
}
