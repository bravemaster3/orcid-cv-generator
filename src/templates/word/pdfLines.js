// Read the exact line breaks of the PDF version of a CV, so the Word version
// can break its lines at the same places.
//
// react-pdf breaks lines with Knuth-Plass (spaces may shrink a little) and
// hyphenates words; Word breaks greedily. Left alone, the two wrap some
// paragraphs differently, and everything below them moves. Instead we lay the
// PDF out (the same layout pass its export runs), collect every <Text>'s lines,
// and let the Word builder insert line breaks (and the hyphens) where react-pdf
// put them. The PDF itself is not changed.

import { createElement, cloneElement } from 'react'
import { pdf } from '@react-pdf/renderer'

const norm = s => String(s).toLowerCase().replace(/[\s\-­]/g, '')

/** Width of a laid-out line without its trailing spaces, in pt. */
function lineWidth(line) {
  const positions = line.runs.flatMap(r => r.positions || [])
  let w = positions.reduce((s, p) => s + p.xAdvance, 0)
  const trailing = line.string.length - line.string.trimEnd().length
  for (let i = 0; i < trailing && positions.length - 1 - i >= 0; i++) w -= positions[positions.length - 1 - i].xAdvance
  return w
}

function collect(node, out, page) {
  if (node.type === 'TEXT') {
    if (node.lines?.length > 0) {
      const b = node.box || {}
      const avail = (b.width || 0) - (b.paddingLeft || 0) - (b.paddingRight || 0)
        - (b.borderLeftWidth || 0) - (b.borderRightWidth || 0)
      out.push({
        text: node.lines.map(l => l.string).join(''),
        lines: node.lines.map(l => ({ string: l.string, width: lineWidth(l) })),
        avail,
        page,
      })
    }
    return          // nested <Text> children belong to this paragraph
  }
  for (const c of node.children || []) collect(c, out, page)
}

/** The lines of every paragraph of a PDF template rendered with `data`. */
export async function collectPdfLines(PdfTemplate, data) {
  // The templates return their <Document>; its onRender callback receives the
  // layout. Cloning it with that prop leaves the PDF itself untouched.
  const element = PdfTemplate.prototype?.isReactComponent ? createElement(PdfTemplate, { data }) : PdfTemplate({ data })
  let layout = null
  await pdf(cloneElement(element, { onRender: p => { layout = p._INTERNAL__LAYOUT__DATA_ } })).toBlob()
  const entries = []
  // The document's children are its pages, in order (numbered from 1).
  if (layout) (layout.children || []).forEach((pg, i) => collect(pg, entries, i + 1))
  return new LineBook(entries)
}

/** Paragraph lines and pages keyed by their text, handed out in document order. */
export class LineBook {
  constructor(entries) {
    this.byText = new Map()
    for (const e of entries) {
      const k = norm(e.text)
      if (!this.byText.has(k)) this.byText.set(k, [])
      this.byText.get(k).push(e)
    }
  }

  /** The next unused PDF paragraph with this text, or null. */
  take(text) {
    const q = this.byText.get(norm(text))
    return q?.length ? q.shift() : null
  }
}

/**
 * Line `text` up with the PDF's lines. Returns one entry per line:
 * { start, end, next, hyphen, width } where [start, end) is the line's text
 * without surrounding spaces, `next` is where the following line starts
 * looking, hyphen says react-pdf added a hyphen after it, and width is the
 * PDF's width of the line in pt. Returns null if they cannot be lined up.
 */
export function alignLines(text, entry) {
  const eq = (a, b) => a.toLowerCase() === b.toLowerCase()
  const skip = c => /\s/.test(c) || c === '\u00ad'
  const out = []
  let j = 0
  for (const line of entry.lines) {
    const s = line.string
    while (j < text.length && skip(text[j])) j++
    const start = j
    let hyphen = false
    for (let i = 0; i < s.length;) {
      if (j < text.length && eq(s[i], text[j])) { i++; j++ }
      else if (s[i] === '-' && i === s.length - 1) { hyphen = true; i++ }   // added by hyphenation
      else if (j < text.length && skip(text[j])) j++
      else if (/\s/.test(s[i])) i++
      else return null
    }
    let end = j
    while (end > start && /\s/.test(text[end - 1])) end--
    out.push({ start, end, next: j, hyphen, width: line.width })
  }
  if (text.slice(j).trim()) return null
  return out
}
