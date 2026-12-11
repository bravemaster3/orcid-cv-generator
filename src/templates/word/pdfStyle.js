// Translate react-pdf style objects into Word (docx) properties, so each Word
// template is built from the *same* StyleSheet as its PDF twin instead of
// hand-copied numbers. Units: react-pdf uses points; Word uses twips (1/20 pt)
// for spacing/indents, half-points for font size, eighths of a point for borders.

import {
  Paragraph, TextRun, ExternalHyperlink, ImageRun, AlignmentType, LineRuleType,
  TabStopType, BorderStyle, HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom,
  TextWrappingType, FrameAnchorType, PageNumber, Header, Footer,
  Table, TableRow, TableCell, WidthType, TableLayoutType, ShadingType, WpsShapeRun,
} from 'docx'
import { alignLines } from './pdfLines'

export const PAGE_W = 595.28   // A4 in pt
export const PAGE_H = 841.89

export const tw = pt => Math.round((pt || 0) * 20)
const color = c => (c ? String(c).replace('#', '') : undefined)

/** Sum the vertical padding/margin keys of a style (react-pdf shorthand aware). */
export function box(style = {}, side) {
  const s = side // 'Top' | 'Bottom' | 'Left' | 'Right'
  const axis = s === 'Top' || s === 'Bottom' ? 'Vertical' : 'Horizontal'
  const pick = k => style[`${k}${s}`] ?? style[`${k}${axis}`] ?? style[k] ?? 0
  return { margin: pick('margin'), padding: pick('padding') }
}

/** One run of text styled like a react-pdf <Text>. `style` may be an array (merged left→right). */
export function run(text, style = {}, extra = {}) {
  const st = Array.isArray(style) ? Object.assign({}, ...style) : style
  const value = st.textTransform === 'uppercase' ? String(text ?? '').toUpperCase() : String(text ?? '')
  const props = {
    font: st.fontFamily || extra.font,
    size: st.fontSize ? Math.round(st.fontSize * 2) : undefined,
    bold: st.fontWeight === 'bold' || undefined,
    italics: st.fontStyle === 'italic' || undefined,
    color: color(st.color),
    characterSpacing: st.letterSpacing ? tw(st.letterSpacing) : undefined,
    kern: 2,   // react-pdf applies the font's kerning; Word only does when asked
    ...extra,
  }
  const r = new TextRun({ text: value, ...props })
  r.__cv = { text: value, props }    // lets Flow re-split it at the PDF's line breaks
  return r
}

/** Runs made with run() (or hyperlinks of them) raised by `pt`; others unchanged. */
function raiseRuns(runs, pt) {
  const raise = r => {
    if (!r?.__cv || r.__cv.link) return r
    const props = { ...r.__cv.props, position: (r.__cv.props.position || 0) + Math.round(pt * 2) }
    const n = new TextRun({ text: r.__cv.text, ...props })
    n.__cv = { text: r.__cv.text, props }
    return n
  }
  return runs.map(r => r?.__cv?.link ? hyperlink(r.__cv.link, r.__cv.children.map(raise)) : raise(r))
}

/** A hyperlink around runs made with run(). */
export function hyperlink(url, children) {
  const h = new ExternalHyperlink({ link: url, children })
  h.__cv = { link: url, children }
  return h
}

export function link(url, text, style = {}) {
  return hyperlink(url, [run(text, style)])
}

// ── Line breaks taken from the PDF (see pdfLines.js) ──────────────────────────
let lineBook = null
let pageDecor = null
let decoratedPage = 0
let lineMeasure = null
let lastPage = null     // PDF page of the paragraph applyPdfLines() last matched

/** True while the PDF's layout is known (see useLineBook). */
export const pdfLayoutKnown = () => !!lineBook

/**
 * Paragraph options for a section heading. react-pdf does not keep a heading
 * with what follows it, so when the PDF's layout is known (and Word's lines
 * match it) Word mustn't either; otherwise keep it with the next paragraph.
 */
export const headingKeep = () => ({ keepNext: !lineBook })
/**
 * Make Flow paragraphs break their lines where the PDF does; null to stop.
 * pageDecor: rectangles (see pageRect) to anchor in the first paragraph of
 * each PDF page. Word shows header content faded while the body is edited, so
 * full-strength page decorations also go into the body; the header copy
 * stays underneath for pages whose first paragraph moved after editing.
 */
export function useLineBook(book, { pageDecor: decor = null, measure = null } = {}) {
  lineBook = book
  pageDecor = book ? decor : null
  lineMeasure = book ? measure : null
  decoratedPage = 0
}

/** Width of text in a run with these docx props, as Word draws it (pt). */
function runWidth(text, props) {
  if (!lineMeasure || !text) return 0
  return lineMeasure(text, {
    fontFamily: props.font, fontSize: (props.size || 20) / 2,
    fontWeight: props.bold ? 'bold' : undefined, fontStyle: props.italics ? 'italic' : undefined,
  }) + ((props.characterSpacing || 0) / 20) * [...text].length
}

/**
 * Re-split a paragraph's runs at the PDF's line breaks: a line break (and the
 * hyphen react-pdf added, if any) after each line, the spaces around breaks
 * dropped. Where the PDF fits a line by shrinking its spaces a little (or
 * Word would measure it a hair too wide), the spaces of that line are
 * narrowed in Word too, so Word never wraps a line again. Text before the last
 * tab (numbers, labels) is left alone. Runs are returned unchanged when the
 * paragraph has no PDF twin.
 */
function applyPdfLines(runs, anchor) {
  lastPage = null
  if (!lineBook) return runs
  let first = 0
  runs.forEach((r, i) => { if (r?.__cv?.text?.includes('\t')) first = i + 1 })
  const region = []
  const regionRuns = runs.slice(first)
  for (const r of regionRuns) {
    if (r?.__cv?.link) r.__cv.children.forEach(c => region.push(c.__cv ? { ...c.__cv, link: r } : { opaque: c, link: r }))
    else if (r?.__cv) region.push({ ...r.__cv })
    else region.push({ opaque: r })
  }
  const text = region.map(sg => sg.text || '').join('')
  if (!text.trim()) return runs
  const entry = lineBook.take(text)
  if (!entry) return runs
  lastPage = entry.page
  // First paragraph of a new PDF page: anchor the page decorations in it.
  if (pageDecor && anchor && entry.page > decoratedPage) {
    decoratedPage = entry.page
    runs = [...pageDecor.map(r => pageRect({ ...r, x: r.x - anchor.x, y: r.y - anchor.y })), ...runs]
    first += pageDecor.length
  }
  const lines = alignLines(text, entry)
  if (!lines) return runs

  // Each line's width as Word will draw it. react-pdf fits a line by
  // shrinking its spaces slightly; Word can't, and would wrap it again. Those
  // lines get their spaces (or, without spaces, all characters) narrowed.
  const lineOf = g => { let li = 0; while (li < lines.length - 1 && g >= lines[li + 1].start) li++; return li }
  const widths = lines.map(() => 0)
  const lastProps = lines.map(() => null)
  let g0 = 0
  for (const sg of region) {
    if (sg.opaque) continue
    const t = sg.text
    let k = 0
    while (k < t.length) {
      const li = lineOf(g0 + k)
      const { start, end } = lines[li]
      const a = Math.max(k, start - g0), b = Math.min(t.length, end - g0)
      if (a < b) { widths[li] += runWidth(t.slice(a, b), sg.props); lastProps[li] = sg.props }
      // jump to the next line boundary inside this run
      const nextStart = li < lines.length - 1 ? lines[li + 1].start - g0 : t.length
      k = Math.max(k + 1, Math.min(t.length, nextStart))
    }
    g0 += t.length
  }
  lines.forEach((l, li) => { if (l.hyphen && lastProps[li]) widths[li] += runWidth('-', lastProps[li]) })
  // Word's widths can exceed fontkit's by up to ~1pt per line (more with the
  // serif font), so keep a small margin; spread over a line's spaces it is
  // invisible.
  const limit = entry.avail - (1 + 0.003 * entry.avail)
  const squeeze = lines.map((l, li) => {
    if (!lineMeasure || widths[li] <= limit) return { amount: 0 }
    const body = text.slice(l.start, l.end)
    const spaces = (body.match(/ /g) || []).length
    const n = spaces || [...body].length
    return { amount: -Math.ceil(((widths[li] - limit) / n) * 20), spacesOnly: spaces > 0 }
  })
  if (lines.length < 2 && !squeeze[0].amount) return runs

  const out = runs.slice(0, first).map(el => ({ el }))
  let li = 0, pendingBreak = 0, cur = null, lastSeg = null
  const flush = () => {
    if (!cur) return
    const props = { ...cur.sg.props }
    if (cur.squeeze) props.characterSpacing = (props.characterSpacing || 0) + cur.squeeze
    out.push({ el: new TextRun({ ...props, text: cur.text, break: cur.brk || undefined }), sg: cur.sg })
    cur = null
  }
  let g = 0
  for (const sg of region) {
    if (sg.opaque) { flush(); out.push({ el: sg.opaque, sg }); continue }
    for (const c of sg.text) {
      while (li < lines.length - 1 && g >= lines[li + 1].start) {
        flush()
        if (lines[li].hyphen && lastSeg) out.push({ el: new TextRun({ ...lastSeg.props, text: '-' }), sg: lastSeg })
        pendingBreak++    // an empty PDF line (blank line in the text) adds one more
        li++
      }
      const inLine = g >= lines[li].start && g < lines[li].end
      if (inLine) {
        const sq = (!squeeze[li].spacesOnly || c === ' ') ? squeeze[li].amount : 0
        if (!cur || cur.sg !== sg || cur.squeeze !== sq) {
          flush()
          cur = { sg, text: '', squeeze: sq, brk: pendingBreak }
          pendingBreak = 0
        }
        cur.text += c
        lastSeg = sg
      }
      g++
    }
  }
  flush()

  // Put hyperlink pieces back into (new) hyperlinks.
  const result = []
  for (const { el, sg } of out) {
    if (!el) continue
    const h = sg?.link
    const last = result[result.length - 1]
    if (h && last?.h === h) last.children.push(el)
    else if (h) result.push({ h, children: [el] })
    else result.push({ el })
  }
  return result.map(x => x.h ? new ExternalHyperlink({ link: x.h.__cv.link, children: x.children }) : x.el)
}

/**
 * Vertical-flow builder. react-pdf adds margins between boxes; Word adds
 * paragraph spacing. We accumulate every gap and emit it as the *next*
 * paragraph's "space before", which maps 1:1 without double counting.
 * Paragraphs are stored as options and only built in build(), so groups
 * (react-pdf wrap={false}) can set keep-with-next afterwards.
 */
export class Flow {
  /**
   * @param anchor  where page decorations may be anchored (see useLineBook):
   *   the top-left corner, in pt on the page, of the box this flow's text
   *   sits in. Word places objects anchored in a table cell relative to the
   *   cell, so flows inside a layout table give the cell's corner (on pages
   *   the row continues onto, i.e. the page's top margin). Flows without one
   *   never carry decorations.
   */
  constructor({ anchor = null } = {}) {
    this.items = []      // { opts } for paragraphs, { el } for raw elements
    this.pending = 0
    this.group = null
    this.anchor = anchor
  }

  gap(pt) { this.pending += pt || 0; return this }

  /**
   * The marginTop of the next block. Unlike a plain gap, react-pdf keeps it
   * when that block starts a new page (a margin *below* a block is dropped).
   * Word suppresses "space before" at the top of a page, so it becomes an
   * empty exact-height paragraph kept with the block, moving with it.
   */
  top(pt) {
    if (!(pt > 0.05)) return this
    this.spacer()
    const item = { spacer: true, opts: { children: [], keepNext: true, spacing: { before: 0, after: 0, line: tw(pt), lineRule: LineRuleType.EXACT } } }
    this.items.push(item)
    if (this.group) this.group.push(item)
    return this
  }

  /**
   * Add a paragraph.
   * @param runs    TextRun/ExternalHyperlink array
   * @param style   react-pdf style of the block (fontSize for line height, lineHeight,
   *                textAlign, margins, padding, bottom/left borders); arrays are merged
   * @param opts    extra docx Paragraph options
   */
  p(runs, style = {}, opts = {}) {
    const st = Array.isArray(style) ? Object.assign({}, ...style) : style
    const fontSize = st.fontSize || 10
    // A paragraph without text (an image, a rule) takes its line depth from the
    // paragraph mark's font: give the mark the paragraph's own size, not
    // Word's 10pt default.
    if (!opts.run && !runs.some(r => r?.__cv?.text || r?.__cv?.link)) {
      opts = { ...opts, run: { size: Math.max(2, Math.round(fontSize * 2)) } }
    }
    const top = box(st, 'Top'), bottom = box(st, 'Bottom')
    const left = box(st, 'Left'), right = box(st, 'Right')

    // A gap between two paragraphs becomes the previous paragraph's "space
    // after": like react-pdf margins, Word drops it when a page breaks there.
    // (Word keeps "space before" at the top of a page inside table cells.)
    const prev = this.items[this.items.length - 1]
    // react-pdf sets the baseline at line top + ascent, leaving any extra
    // lineHeight *below* the text; Word's "exact" spacing puts it above. Shift
    // the paragraph up by that amount (taken from the space above it) and give
    // the space back below.
    // (Word splits the extra by the font's ascent:descent ratio, 1901:483.)
    const extra = st.lineHeight ? Math.max(0, st.lineHeight * fontSize - fontSize * 1.164) * 1901 / 2384 : 0
    // The block's own marginTop joins the gap: Word does not add a paragraph's
    // "space before" to the previous one's "space after", it uses the larger.
    let gapAbove = this.pending + top.margin - extra
    let before = top.padding
    if (prev?.opts) {
      const prevAfter = (prev.opts.spacing?.after || 0) / 20
      const after = Math.max(0, prevAfter + gapAbove)
      prev.opts.spacing = { ...prev.opts.spacing, after: tw(after) }
      gapAbove = prevAfter + gapAbove - after      // what could not be absorbed (≤ 0)
    }
    // An empty spacer paragraph above can give up height too.
    if (gapAbove < 0 && prev?.spacer) {
      const h = prev.opts.spacing.line / 20
      const cut = Math.min(-gapAbove, h - 0.05)
      prev.opts.spacing = { ...prev.opts.spacing, line: tw(h - cut) }
      gapAbove += cut
    }
    // No room above to move into (e.g. first paragraph of a table cell):
    // raise the text itself instead, which moves every line equally.
    // (The paragraph itself does not move, so less space is given back below.)
    const raised = gapAbove < -0.05 ? -gapAbove : 0
    if (raised) runs = raiseRuns(runs, raised)
    before += Math.max(0, gapAbove)
    const spacing = { before: tw(before), after: 0 }
    if (st.lineHeight) {
      spacing.line = tw(st.lineHeight * fontSize)
      spacing.lineRule = LineRuleType.EXACT
    }
    const border = {}
    if (st.borderBottomWidth) {
      border.bottom = { style: BorderStyle.SINGLE, size: Math.round(st.borderBottomWidth * 8), color: color(st.borderBottomColor) || '000000', space: Math.round(bottom.padding) }
    }
    if (st.borderLeftWidth) {
      border.left = { style: BorderStyle.SINGLE, size: Math.round(st.borderLeftWidth * 8), color: color(st.borderLeftColor) || '000000', space: Math.round(left.padding) }
    }
    this.pending = bottom.margin + (border.bottom ? 0 : bottom.padding) + extra - raised

    const indentLeft = left.margin + left.padding + (border.left ? st.borderLeftWidth : 0)
    const indentRight = right.margin + right.padding
    // docx has no suppressAutoHyphens option: mark the paragraph through its
    // style id and embedFonts.js turns the marker into <w:suppressAutoHyphens/>.
    if (opts.suppressAutoHyphens) {
      opts = { ...opts, style: 'NoHyphens' }
      delete opts.suppressAutoHyphens
    }
    const item = {
      opts: {
        children: applyPdfLines(runs.filter(Boolean), this.anchor),
        spacing,
        alignment: st.textAlign === 'center' ? AlignmentType.CENTER
          : st.textAlign === 'right' ? AlignmentType.RIGHT
          : st.textAlign === 'justify' ? AlignmentType.JUSTIFIED : undefined,
        indent: (indentLeft || indentRight) ? { left: tw(indentLeft), right: tw(indentRight) } : undefined,
        border: Object.keys(border).length ? border : undefined,
        ...opts,
        // callers may set line rules; the gap bookkeeping above stays in charge
        spacing: { ...spacing, ...(opts.spacing || {}), before: spacing.before },
      },
    }
    item.page = lastPage
    this.items.push(item)
    if (this.group) this.group.push(item)
    return this
  }

  /** Raw docx element (e.g. a Table); any pending gap becomes a spacer first. */
  raw(el) {
    this.spacer()
    this.items.push({ el })
    return this
  }

  /** Emit the pending gap as an empty exact-height paragraph. */
  spacer() {
    const prev = this.items[this.items.length - 1]
    if (this.pending > 0.5 && prev?.opts) {
      prev.opts.spacing = { ...prev.opts.spacing, after: tw(this.pending) }
    } else if (this.pending > 0.5) {
      this.items.push({ spacer: true, opts: { children: [], spacing: { before: 0, after: 0, line: tw(this.pending), lineRule: LineRuleType.EXACT } } })
    }
    this.pending = 0
    return this
  }

  /**
   * Emit the pending gap as its own empty paragraph. Needed after bordered
   * paragraphs: Word draws a paragraph's border through its space after.
   */
  spacerParagraph() {
    if (this.pending > 0.5) {
      this.items.push({ spacer: true, opts: { children: [], spacing: { before: 0, after: 0, line: tw(this.pending), lineRule: LineRuleType.EXACT } } })
    }
    this.pending = 0
    return this
  }

  /** Like react-pdf <View wrap={false}>: keep every paragraph added in fn() on one page. */
  keep(fn) {
    const outer = this.group
    this.group = []
    fn()
    // react-pdf only places a wrap={false} box on a page if its marginBottom
    // fits too. Make the trailing gap a spacer paragraph inside the group so
    // Word needs the same room (and it moves to the next page with the box).
    if (this.pending > 0.5) {
      const spacer = { spacer: true, opts: { children: [], spacing: { before: 0, after: 0, line: tw(this.pending), lineRule: LineRuleType.EXACT } } }
      this.items.push(spacer)
      this.group.push(spacer)
      this.pending = 0
    }
    const g = this.group
    g.forEach((item, i) => {
      item.opts.keepLines = true
      if (i < g.length - 1) item.opts.keepNext = true
    })
    this.group = outer
    if (outer) outer.push(...g)
    return this
  }

  /** Build the docx children. A cell must end with a paragraph, so pass endWithParagraph. */
  build({ endWithParagraph = false } = {}) {
    return Flow.render(this.items, endWithParagraph)
  }

  /**
   * Build the flow split by the PDF page its paragraphs are on (known while
   * a line book is in use). Items without a page of their own (spacers,
   * shapes, tables) go with the paragraph before them.
   * @returns {Map<number, Array>} page number → docx elements
   */
  buildPages({ endWithParagraph = false } = {}) {
    const groups = new Map()
    let cur = 1
    for (const it of this.items) {
      if (it.page) cur = Math.max(cur, it.page)
      if (!groups.has(cur)) groups.set(cur, [])
      groups.get(cur).push(it)
    }
    if (groups.size === 0) groups.set(1, [])
    return new Map([...groups].map(([pg, items]) => [pg, Flow.render(items, endWithParagraph)]))
  }

  static render(items, endWithParagraph) {
    const out = items.map(it => it.el || new Paragraph(it.opts))
    if (out.length === 0 || (endWithParagraph && items[items.length - 1].el)) {
      out.push(new Paragraph({ children: [], spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT } }))
    }
    return out
  }
}

/** Right-aligned tab stop at `widthPt` from the paragraph's left edge. */
export const rightTab = widthPt => ({ type: TabStopType.RIGHT, position: tw(widthPt) })

// ── Page decorations ─────────────────────────────────────────────────────────

/** Encode a 1×1 solid PNG (no deps): used to paint full-page colour bands. */
export function solidPng(hex) {
  const rgb = String(hex).replace('#', '').match(/../g).map(h => parseInt(h, 16))
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = bytes => {
    let c = 0xffffffff
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
  const chunk = (type, data) => {
    const td = [...type].map(ch => ch.charCodeAt(0)).concat(data)
    return [...u32(data.length), ...td, ...u32(crc(td))]
  }
  const raw = [0, ...rgb]                      // filter byte + one RGB pixel
  let a = 1, b = 0
  for (const x of raw) { a = (a + x) % 65521; b = (b + a) % 65521 }
  const zlib = [0x78, 0x01, 0x01, raw.length, 0, (~raw.length) & 255, 0xff, ...raw, ...u32((b << 16) | a)]
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32(1), ...u32(1), 8, 2, 0, 0, 0]),
    ...chunk('IDAT', zlib),
    ...chunk('IEND', []),
  ])
}

const PX = pt => pt * 96 / 72
const EMU = pt => Math.round(pt * 12700)

/** A coloured rectangle positioned on the page, behind the text. */
export function pageRect({ x = 0, y = 0, w, h, color: c }) {
  return new ImageRun({
    type: 'png',
    data: solidPng(c),
    transformation: { width: PX(w), height: PX(h) },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: EMU(x) },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: EMU(y) },
      behindDocument: true,
      allowOverlap: true,
      wrap: { type: TextWrappingType.NONE },
    },
  })
}

/** An image placed at an absolute page position (e.g. a photo in a header band). */
export function pageImage({ x, y, w, h, data, type }) {
  return new ImageRun({
    type, data,
    transformation: { width: PX(w), height: PX(h) },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: EMU(x) },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: EMU(y) },
      allowOverlap: true,
      wrap: { type: TextWrappingType.NONE },
    },
  })
}

/**
 * Header that paints the given rectangles on every page (react-pdf `fixed`
 * backgrounds). The header paragraph itself is collapsed to ~0 height.
 */
export function decorationHeader(rects) {
  return new Header({
    children: [new Paragraph({
      children: rects.map(pageRect),
      spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
    })],
  })
}

/**
 * "n / N" page number at the exact spot react-pdf draws it
 * (absolute, `bottom` pt from the page edge, centred).
 */
export function pageNumberFooter(style) {
  const fs = style.fontSize || 9
  const lineH = fs * 1.164
  const runStyle = { ...style }
  return new Footer({
    children: [new Paragraph({
      children: [
        new TextRun({ children: [PageNumber.CURRENT], font: style.fontFamily || 'DejaVu Sans', size: fs * 2, color: color(style.color) }),
        run(' / ', runStyle, { font: style.fontFamily || 'DejaVu Sans' }),
        new TextRun({ children: [PageNumber.TOTAL_PAGES], font: style.fontFamily || 'DejaVu Sans', size: fs * 2, color: color(style.color) }),
      ],
      alignment: AlignmentType.CENTER,
      frame: {
        type: 'absolute',
        position: { x: 0, y: tw(PAGE_H - (style.bottom ?? 20) - lineH) },
        width: tw(PAGE_W),
        height: tw(lineH),
        anchor: { horizontal: FrameAnchorType.PAGE, vertical: FrameAnchorType.PAGE },
        rule: 'exact',
      },
      spacing: { before: 0, after: 0 },
    })],
  })
}

/** Document-wide settings shared by every template. */
export function documentOptions(fontFamily = 'DejaVu Sans') {
  return {
    styles: {
      default: {
        document: {
          run: { font: fontFamily, size: 20, language: { value: 'en-US' } },
          paragraph: { spacing: { before: 0, after: 0, line: 240 } },
        },
      },
      // Paragraphs react-pdf never hyphenates in practice (dates); the
      // suppressAutoHyphens flag is added to this style in embedFonts.js.
      paragraphStyles: [{ id: 'NoHyphens', name: 'No Hyphenation', basedOn: 'Normal', quickFormat: false }],
    },
    // react-pdf hyphenates long words; let Word do the same.
    hyphenation: { autoHyphenation: true, hyphenationZone: 1, doNotHyphenateCaps: true },
  }
}

/** A4 page with the given padding (pt), matching react-pdf <Page style={…}>. */
export function pageProperties({ top = 0, bottom = 0, left = 0, right = 0 } = {}) {
  return {
    page: {
      size: { width: tw(PAGE_W), height: tw(PAGE_H) },
      margin: { top: tw(top), bottom: tw(bottom), left: tw(left), right: tw(right), header: 0, footer: 0 },
    },
  }
}

// ── Shared content blocks ────────────────────────────────────────────────────

/**
 * Runs for one publication, mirroring the PDF templates' nested <Text>s:
 * authors (ORCID owner bold) (year): **title**. journal, vol(issue), pages doi
 * @param base         style of the enclosing <Text> (inherited by every run)
 * @param journalStyle style of the journal <Text>
 * @param doiStyle     style of the DOI <Link> (react-pdf underlines links)
 */
export function publicationRuns(pub, fullName, formatAuthors, base, journalStyle = {}, doiStyle = {}) {
  // base may itself be an array of styles; flatten it so run() merges styles, not arrays
  const baseList = [base].flat(Infinity)
  const r = (text, extra = {}) => run(text, [...baseList, extra])
  const runs = []
  if (pub.authors.length > 0) {
    formatAuthors(pub.authors, fullName).forEach(seg => runs.push(r(seg.text, seg.bold ? { fontWeight: 'bold' } : {})))
    runs.push(r(' '))
  }
  if (pub.year) runs.push(r(`(${pub.year}): `))
  runs.push(r(pub.title, { fontWeight: 'bold' }))
  if (pub.journal) runs.push(r(`. ${pub.journal}`, journalStyle))
  if (pub.volume) runs.push(r(`, ${pub.volume}`))
  if (pub.issue) runs.push(r(`(${pub.issue})`))
  if (pub.pages) runs.push(r(`, ${pub.pages}`))
  if (pub.doi) {
    runs.push(hyperlink(`https://doi.org/${pub.doi}`, [run(` https://doi.org/${pub.doi}`, [...baseList, doiStyle], { underline: {} })]))
  }
  return runs
}

/** A one-cell table: the closest Word analogue to a padded, filled react-pdf <View>. */
export function filledBox({ children, widthPt, fill, padding = {}, borderColor }) {
  const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  const b = borderColor ? { style: BorderStyle.SINGLE, size: 4, color: color(borderColor) } : nb
  return new Table({
    width: { size: tw(widthPt), type: WidthType.DXA },
    columnWidths: [tw(widthPt)],
    layout: TableLayoutType.FIXED,
    borders: { top: b, bottom: b, left: b, right: b, insideHorizontal: nb, insideVertical: nb },
    rows: [new TableRow({
      children: [new TableCell({
        children,
        width: { size: tw(widthPt), type: WidthType.DXA },
        shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill: color(fill) } : undefined,
        margins: {
          top: tw(padding.top), bottom: tw(padding.bottom),
          left: tw(padding.left), right: tw(padding.right),
          marginUnitType: WidthType.DXA,
        },
      })],
    })],
  })
}

/**
 * Borderless fixed-width multi-column layout table (react-pdf flexDirection: 'row').
 * For more complex grids use grid().
 */
export function columns(cols, { cantSplit = false, borderBottom, indentPt = 0 } = {}) {
  const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  const total = cols.reduce((s, c) => s + tw(c.widthPt), 0)
  const bottom = borderBottom
    ? { style: BorderStyle.SINGLE, size: Math.round(borderBottom.width * 8), color: color(borderBottom.color) }
    : nb
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: cols.map(c => tw(c.widthPt)),
    layout: TableLayoutType.FIXED,
    // react-pdf boxes start exactly at the content edge (plus any marginLeft).
    indent: { size: tw(indentPt), type: WidthType.DXA },
    borders: { top: nb, bottom, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb },
    rows: [new TableRow({
      cantSplit,
      children: cols.map(c => new TableCell({
        children: c.children,
        width: { size: tw(c.widthPt), type: WidthType.DXA },
        verticalAlign: c.verticalAlign,
        shading: c.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: color(c.fill) } : undefined,
        margins: {
          top: tw(c.padding?.top), bottom: tw(c.padding?.bottom),
          left: tw(c.padding?.left), right: tw(c.padding?.right),
          marginUnitType: WidthType.DXA,
        },
      })),
    })],
  })
}

/**
 * A filled, rounded "chip" (react-pdf <Text> with backgroundColor, padding and
 * borderRadius) as an inline Word shape, sized from the measured text so it
 * wraps in a row exactly like the PDF's flexWrap chips. Rounded corners are
 * applied in embedFonts.js (docx only writes rectangles); the shape's name
 * carries the corner radius ("rr:<adj>").
 */
export function chip(text, style, measure, { width } = {}) {
  const st = Array.isArray(style) ? Object.assign({}, ...style) : style
  const { margin: _m, padding: padV } = box(st, 'Top')
  const padH = box(st, 'Left').padding
  const lineH = (st.fontSize || 10) * 1.164
  const w = width ?? (measure(text, st) + 2 * padH + 0.6)   // +0.6pt guards against rounding wraps
  const h = lineH + 2 * padV
  const adj = Math.round(Math.min((st.borderRadius || 0) / Math.min(w, h), 0.5) * 100000)
  return new WpsShapeRun({
    type: 'wps',
    transformation: { width: PX(w), height: PX(h) },
    solidFill: { type: 'rgb', value: color(st.backgroundColor) || 'FFFFFF' },
    outline: { type: 'noFill' },
    altText: { name: `rr:${adj}` },
    bodyProperties: {
      // Word starts textbox text ~2.4pt right of and ~2.9pt below the inset
      // (measured); subtract that so the text sits where react-pdf puts it.
      margins: { top: EMU(Math.max(0, padV - 2.9)), bottom: 0, left: EMU(Math.max(0, padH - 2.4)), right: 0 },
      noAutoFit: true,
    },
    children: [new Paragraph({
      children: [run(text, { ...st, backgroundColor: undefined })],
      spacing: { before: 0, after: 0, line: tw(lineH), lineRule: LineRuleType.EXACT },
    })],
  })
}

/** Horizontal gap of `pt` points between inline chips (a breakable space). */
export function hgap(pt) {
  const spaceW = 0.318   // DejaVu space advance at 1pt (651/2048)
  return new TextRun({ text: ' ', size: 2, characterSpacing: tw(pt - spaceW) })
}

const ASCENT = 1901 / 2048   // DejaVu ascent per pt of font size

/**
 * react-pdf item header: <View flexDirection=row justifyContent=space-between>
 * with a title (flex: 1, may wrap) and a date (intrinsic width), top-aligned.
 * When the title fits on one line it is a single paragraph with a right tab
 * (the date raised to share the title's top edge); otherwise a two-cell row
 * whose title cell is exactly as wide as react-pdf's flex box.
 */
export function titleDateRow(flow, { width, title, titleStyle, date, dateStyle, gap = 0, titlePadRight = 0, marginBottom = 0, measure, font = {} }) {
  const ts = [font, titleStyle], ds = [font, dateStyle]
  const tFont = Object.assign({}, ...ts), dFont = Object.assign({}, ...ds)
  // The date box is the text's width, or the style's minWidth if larger;
  // the date sits inside it per its textAlign (left by default).
  const textW = date ? measure(date, dFont) : 0
  const dateW = Math.max(textW, dFont.minWidth || 0)
  const titleBox = width - dateW - (date ? gap : 0)
  const flush = dFont.textAlign === 'right'
  const dateTab = flush
    ? { type: TabStopType.RIGHT, position: tw(width) }
    : { type: TabStopType.LEFT, position: tw(width - dateW) }
  // top-align the date with the title, then apply its own paddingTop
  const raise = Math.round((((tFont.fontSize || 10) - (dFont.fontSize || 10)) * ASCENT - (dFont.paddingTop || 0)) * 2)
  // The negative right indent gives the date a little overflow room: Word may
  // draw it a fraction of a point wider than measured and would then wrap it.
  const blockStyle = { fontSize: Math.max(tFont.fontSize || 10, dFont.fontSize || 10), marginBottom, marginRight: flush ? 0 : -6 }

  if (measure(title, tFont) <= titleBox - titlePadRight + 0.01) {
    flow.p([
      run(title, ts),
      ...(date ? [run('\t', ts), run(date, ds, raise ? { position: raise } : {})] : []),
    ], blockStyle, { tabStops: [dateTab] })
    return
  }
  // Inside a keep() group, the row must stay with what follows it.
  const k = flow.group ? { keepNext: true, keepLines: true } : {}
  const titleCell = new Flow().p([run(title, ts)], { ...tFont, paddingRight: titlePadRight }, k)
  const dateCell = new Flow().p([run(date || '', ds)],
    { ...dFont, marginLeft: 0, marginRight: flush ? 0 : -6, minWidth: undefined },
    { ...k, suppressAutoHyphens: true })
  flow.raw(columns([
    { widthPt: titleBox, children: titleCell.build() },
    { widthPt: width - titleBox, padding: { left: date ? gap : 0 }, children: dateCell.build() },
  ], { cantSplit: true }))
  flow.gap(marginBottom)
}

/** An inline photo of w×h pt, optionally with a border (react-pdf `border`). */
export function photo(photoData, w, h, { borderWidth, borderColor } = {}) {
  if (!photoData) return null
  return new ImageRun({
    type: photoData.type,
    data: photoData.data,
    transformation: { width: PX(w), height: PX(h) },
    // A photo pre-rendered by the export (photoShape.js) has its border painted in
    outline: borderWidth && !photoData.shaped
      ? { type: 'solidFill', solidFillType: 'rgb', value: color(borderColor) || '000000', width: EMU(borderWidth) }
      : undefined,
  })
}

/**
 * Keyword chips in a react-pdf flexWrap row (gap between chips and rows).
 * Word sits each chip on the baseline of an exact-height line whose baseline
 * is at 1901/2384 of the line height; spacing is compensated accordingly.
 */
export function chipRows(flow, texts, { style, font = {}, gap, marginTop = 0, marginBottom = 0, measure, align }) {
  const st = Object.assign({}, font, style)
  const chipH = (st.fontSize || 10) * 1.164 + 2 * box(st, 'Top').padding
  const rowH = chipH + gap
  const lead = rowH * 1901 / 2384 - chipH      // space Word leaves above each chip
  flow.gap(marginTop - lead)
  flow.p(texts.flatMap((t, i) => [...(i > 0 ? [hgap(gap)] : []), chip(t, st, measure)]),
    { fontSize: st.fontSize, textAlign: align }, {
      spacing: { line: tw(rowH), lineRule: LineRuleType.EXACT },
      run: { size: 2 },
    })
  flow.pending = marginBottom - (rowH - lead - chipH)   // no row gap below the last row
}

/**
 * One publication as in the PDF templates: a row of [number box | text],
 * optionally inside a left-bordered, padded box, indented by indentPt.
 */
export function publicationBlock(flow, pub, { font = {}, item = {}, number, text, journal = {}, doi = {}, fullName, formatAuthors, indentPt = 0 }) {
  const border = item.borderLeftWidth || 0
  const padL = item.paddingLeft || 0
  const start = indentPt + border + padL          // left edge of the number box
  const W = number.width
  const rightAligned = number.textAlign === 'right'
  // number.paddingTop lowers the number relative to the text's first line
  const numExtra = number.paddingTop ? { position: -Math.round(number.paddingTop * 2) } : {}
  flow.keep(() => {
    flow.p([
      ...(rightAligned ? [run('\t', [font, number])] : []),
      run(`${pub.number}.`, [font, number], numExtra),
      run('\t', [font, number]),
      ...publicationRuns(pub, fullName, formatAuthors, [font, text], journal, doi),
    ], text, {
      indent: { left: tw(start + W), hanging: tw(W) },
      tabStops: [
        ...(rightAligned ? [{ type: TabStopType.RIGHT, position: tw(start + W - (number.paddingRight || 0)) }] : []),
        { type: TabStopType.LEFT, position: tw(start + W) },
      ],
      border: border ? { left: { style: BorderStyle.SINGLE, size: Math.round(border * 8), color: color(item.borderLeftColor), space: Math.round(padL) } } : undefined,
    })
    flow.gap(item.marginBottom || 0)
  })
  // Word draws a paragraph's border through its space after: keep gaps outside it
  if (border) flow.spacerParagraph()
}

/**
 * A filled circle of `d` pt (react-pdf View with borderRadius d/2), optionally
 * with an inner `ring` pt border of ringColor drawn over its edge.
 */
export function dot(d, fill, { ring = 0, ringColor = '#ffffff' } = {}) {
  // Word centres an outline on the shape edge; react-pdf draws borders inside.
  const size = d - ring
  return new WpsShapeRun({
    type: 'wps',
    transformation: { width: PX(size), height: PX(size) },
    solidFill: { type: 'rgb', value: color(fill) },
    outline: ring
      ? { type: 'solidFill', solidFillType: 'rgb', value: color(ringColor), width: EMU(ring) }
      : { type: 'noFill' },
    altText: { name: 'rr:50000' },
    bodyProperties: { margins: { top: 0, bottom: 0, left: 0, right: 0 }, noAutoFit: true },
    children: [new Paragraph({ children: [] })],
  })
}

/**
 * Borderless fixed-width table with explicit rows. Each cell:
 * { children, span (columns), rowSpan, padding, borderRight: {width, color}, verticalAlign }
 */
export function grid(widthsPt, rows, { cantSplit = true, indentPt = 0 } = {}) {
  const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  return new Table({
    width: { size: widthsPt.reduce((s, w) => s + tw(w), 0), type: WidthType.DXA },
    columnWidths: widthsPt.map(tw),
    layout: TableLayoutType.FIXED,
    indent: { size: tw(indentPt), type: WidthType.DXA },
    borders: { top: nb, bottom: nb, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb },
    rows: rows.map(r => new TableRow({
      cantSplit,
      height: r.height ? { value: tw(r.height), rule: 'atLeast' } : undefined,
      children: r.cells.map(c => new TableCell({
        children: c.children || [new Paragraph({ children: [], spacing: { line: 20, lineRule: LineRuleType.EXACT } })],
        columnSpan: c.span,
        rowSpan: c.rowSpan,
        verticalAlign: c.verticalAlign,
        borders: c.borderRight
          ? { top: nb, bottom: nb, left: nb, right: { style: BorderStyle.SINGLE, size: Math.round(c.borderRight.width * 8), color: color(c.borderRight.color) } }
          : undefined,
        margins: {
          top: tw(c.padding?.top), bottom: tw(c.padding?.bottom),
          left: tw(c.padding?.left), right: tw(c.padding?.right),
          marginUnitType: WidthType.DXA,
        },
      })),
    })),
  })
}
