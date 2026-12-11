import { Document, Paragraph } from 'docx'
import { buildTimelineItems, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/TimelinePDF'
import {
  Flow, run, headingKeep, photo, chipRows, hgap, dot, grid, publicationBlock, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, tw,
} from './pdfStyle'
import { photoSpec } from './photoShape'

// Built from TimelinePDF's StyleSheet; see pdfStyle.js for the mapping.
const FONT = { fontFamily: styles.page.fontFamily }
const PAD = styles.page.padding
const INNER = PAGE_W - 2 * PAD
const INDIGO = '#6366f1'
const EMERALD = '#10b981'
const DARK = '#1e293b'
const LIGHT = '#94a3b8'
const RULE = '#e2e8f0'
const ASCENT = 1901 / 2048
const LINE = 2384 / 2048

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.photo)

export function buildTimelineWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const timelineItems = buildTimelineItems(employment, education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)

  const body = new Flow()
  const center = { textAlign: 'center' }

  // ── Header (centred) ───────────────────────────────────────────────────────
  if (photoData) {
    const p = styles.photo
    body.p([photo(photoData, p.width, p.height)], { fontSize: 1, ...center })
    body.gap(styles.photoContainer.marginBottom)
  }
  body.p([run(personal?.fullName || '', [FONT, styles.name])], [styles.name, center])
  if (personal?.emails?.length > 0) body.p([run(personal.emails[0], [FONT, styles.email])], [styles.email, center])
  if (personal?.biography) {
    const b = styles.biography
    body.p([run(personal.biography, [FONT, b])], { ...b, marginLeft: b.marginHorizontal, marginRight: b.marginHorizontal })
  }
  if (personal?.keywords?.length > 0) {
    const kc = styles.keywordsContainer
    chipRows(body, personal.keywords, { style: styles.keyword, font: FONT, gap: kc.gap, marginTop: kc.marginTop, measure, align: 'center' })
  }
  body.gap(styles.header.marginBottom)

  // ── Section header: centred title, optionally followed by a dot legend ────
  const st = styles.sectionTitle
  const sectionHeader = (title, legend) => {
    const runs = [run(title, [FONT, st])]
    if (legend) {
      // react-pdf centres the legend vertically on the title (alignItems: center)
      const lbl = styles.legendLabel
      const raise = Math.round(((st.fontSize * ASCENT) - (st.fontSize * LINE / 2 - lbl.fontSize * LINE / 2 + lbl.fontSize * ASCENT)) * 2)
      runs.push(hgap(styles.sectionHeader.gap))
      legend.forEach(([label, c], i) => {
        if (i > 0) runs.push(hgap(styles.legend.gap))
        runs.push(dot(styles.legendDot.width, c), hgap(styles.legendItem.gap), run(label, [FONT, lbl], { position: raise }))
      })
    }
    body.p(runs, { ...st, ...center, marginBottom: styles.sectionHeader.marginBottom }, headingKeep())
  }
  const section = (title, fill, legend) => {
    body.top(styles.section.marginTop)
    sectionHeader(title, legend)
    fill()
  }

  // ── Timeline: [date | dot + rail | content] per item ───────────────────────
  if (timelineItems.length > 0) {
    const d = styles.timelineDate
    const td = styles.timelineDot
    const connW = styles.timelineConnector.width
    const contentW = INNER - d.width - connW
    const dotRowH = td.marginTop + td.height + styles.timelineLine.marginTop
    section('Academic & Career Timeline', () => timelineItems.forEach((it, idx) => {
      const c = it.itemType === 'employment' ? INDIGO : EMERALD
      // Paddings become paragraph spacing/indent, not cell margins: Word applies
      // the largest top cell margin of a row to every cell in it.
      // keepNext on every cell paragraph keeps the row with the gap after it
      const k = { keepNext: true }
      const date = new Flow().p([run(it.dateRange, [FONT, d])], d, { ...k, suppressAutoHyphens: true }).build()
      const content = new Flow()
      content.p([run(it.title, [FONT, styles.timelineTitle])], styles.timelineTitle, k)
      content.p([run(it.organization, [FONT, styles.timelineOrg, { color: c }])], styles.timelineOrg, k)
      if (it.department) content.p([run(it.department, [FONT, styles.timelineDept])], styles.timelineDept, k)
      content.pending = 0
      const dotCell = [new Paragraph({ children: [dot(td.width, c, { ring: 2 })], alignment: 'center', keepNext: true, spacing: { before: tw(td.marginTop), after: 0 }, run: { size: 2 } })]
      const last = idx === timelineItems.length - 1
      const rows = [{
        height: dotRowH,
        cells: [
          { children: date, rowSpan: last ? 1 : 2 },
          { children: dotCell, span: 2 },
          { children: content.build(), rowSpan: last ? 1 : 2, padding: { left: styles.timelineContent.paddingLeft } },
        ],
      }]
      // the rail: the border between two half-width cells sits on the connector's centre line
      if (!last) rows.push({ cells: [{ borderRight: { width: styles.timelineLine.width, color: RULE } }, {}] })
      body.keep(() => {
        body.raw(grid([d.width, connW / 2, connW / 2, contentW], rows))
        body.gap(styles.timelineItem.marginBottom)
      })
    }), [['Employment', INDIGO], ['Education', EMERALD]])
  }

  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(body, pub, {
      font: FONT, item: styles.publicationItem, number: styles.pubNumber,
      text: styles.pubText, journal: styles.pubJournal, doi: { color: LIGHT },
      fullName: personal?.fullName, formatAuthors,
    })))
  }

  // Funding and the extra sections: left-ruled blocks
  const fi = styles.fundingItem
  const ruled = (title, org, date) => {
    const rule = { borderLeftWidth: fi.borderLeftWidth, borderLeftColor: fi.borderLeftColor, paddingLeft: fi.paddingLeft }
    body.keep(() => {
      body.p([run(title, [FONT, { fontSize: 10, fontWeight: 'bold', color: DARK }])], { fontSize: 10, ...rule })
      body.p([run(org, [FONT, { fontSize: 9, color: INDIGO }])], { fontSize: 9, ...rule })
      body.p([run(date, [FONT, { fontSize: 8, color: LIGHT }])], { fontSize: 8, ...rule })
    })
    body.gap(fi.marginBottom).spacerParagraph()
  }
  if (grants.length > 0) section('Grants & Funding', () => grants.forEach(g => ruled(g.title, g.organization, g.dateRange)))
  extras.forEach(s => section(s.title, () => s.items.forEach(i => ruled(i.title, i.organization, i.dateRange))))

  return new Document({
    ...documentOptions(FONT.fontFamily),
    sections: [{
      properties: pageProperties({ top: PAD, bottom: PAD, left: PAD, right: PAD }),
      footers: { default: pageNumberFooter({ ...FONT, ...styles.pageNumber }) },
      children: body.build(),
    }],
  })
}
