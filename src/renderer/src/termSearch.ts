import type { IBufferLine, Terminal } from '@xterm/xterm'

export interface TermMatch {
  row: number
  col: number
  len: number
}

/**
 * Extracts visible text from an xterm buffer line while mapping each UTF-16 offset to its
 * terminal cell column so selections stay aligned even on lines with CJK/wide characters.
 */
function lineTextAndCols(line: IBufferLine): { text: string; cols: number[] } {
  let text = ''
  const cols: number[] = []
  const cell = line.getCell(0)
  for (let col = 0; col < line.length; col++) {
    const c = line.getCell(col, cell)
    if (!c) break
    const width = c.getWidth()
    if (width === 0) continue // trailing cell of a wide character
    const chars = c.getChars() || ' '
    for (let k = 0; k < chars.length; k++) cols.push(col)
    text += chars
  }
  const trimmed = text.trimEnd()
  cols.push(line.length)
  return { text: trimmed, cols }
}

const MAX_MATCHES = 2000

/** Searches the active terminal buffer (scrollback + viewport) and returns cell-accurate matches. */
export function findTermMatches(term: Terminal, query: string, caseSensitive: boolean): TermMatch[] {
  if (!query) return []
  const needle = caseSensitive ? query : query.toLowerCase()
  const buf = term.buffer.active
  const matches: TermMatch[] = []

  for (let row = 0; row < buf.length; row++) {
    const line = buf.getLine(row)
    if (!line) continue
    const raw = line.translateToString(true)
    if (!raw) continue
    const quick = caseSensitive ? raw : raw.toLowerCase()
    if (!quick.includes(needle)) continue

    const { text, cols } = lineTextAndCols(line)
    const haystack = caseSensitive ? text : text.toLowerCase()
    let pos = 0
    while (pos <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, pos)
      if (idx < 0) break
      const startCol = cols[idx] ?? idx
      const endCol = cols[idx + needle.length] ?? startCol + needle.length
      matches.push({ row, col: startCol, len: Math.max(1, endCol - startCol) })
      if (matches.length >= MAX_MATCHES) return matches
      pos = idx + needle.length
    }
  }
  return matches
}
