import { Document } from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/SwissMinimalPDF'
import {
  Flow, run, headingKeep, photo, hgap, titleDateRow, publicationBlock, columns, decorationHeader, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, tw,
} from './pdfStyle'
import { photoSpec } from './photoShape'

// Built from SwissMinimalPDF's StyleSheet; see pdfStyle.js for the mapping.
const FONT = { fontFamily: styles.page.fontFamily }
const PG = styles.page
const INNER = PAGE_W - 2 * PG.paddingHorizontal
const LINE = 2384 / 2048

/** Drawn on every page (react-pdf `fixed`); see useLineBook in pdfStyle.js. */
export const PAGE_DECOR = [{ x: 0, y: 0, w: PAGE_W, h: styles.topBar.height, color: styles.topBar.backgroundColor }]

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.photo)

export function buildSwissMinimalWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const jobs   = normalizeEmployment(employment)
  const edus   = normalizeEducation(education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)
  const hasBody = jobs.length > 0 || edus.length > 0 || pubs.length > 0 || grants.length > 0 || extras.length > 0

  const body = new Flow({ anchor: { x: 0, y: 0 } })

  // ── Header: name / email / bio / keywords, photo on the right ─────────────
  const left = photoData ? new Flow() : body
  left.p([run(personal?.fullName || '', [FONT, styles.name])], styles.name)
  if (personal?.emails?.length > 0) left.p([run(personal.emails[0], [FONT, styles.email])], styles.email)
  if (personal?.biography) left.p([run(personal.biography, [FONT, styles.bio])], styles.bio)
  if (personal?.keywords?.length > 0) {
    // Plain-text keywords in a wrapping row; the row gap equals the column gap.
    const kw = styles.keyword
    const gap = styles.keywordsRow.gap
    const width = photoData ? INNER - styles.photo.width - styles.photo.marginLeft : INNER
    const total = personal.keywords.reduce((s, k, i) => s + measure(k, [FONT, kw]) + (i ? gap : 0), 0)
    const wraps = total > width
    left.p(personal.keywords.flatMap((k, i) => [...(i ? [hgap(gap)] : []), run(k, [FONT, kw])]),
      wraps ? { ...kw, lineHeight: (kw.fontSize * LINE + gap) / kw.fontSize } : kw)
    if (wraps) left.gap(-gap)
  }
  if (photoData) {
    const p = styles.photo
    const after = left.pending
    left.pending = 0
    body.raw(columns([
      { widthPt: INNER - p.width - p.marginLeft, children: left.build() },
      { widthPt: p.width + p.marginLeft, padding: { left: p.marginLeft }, children: new Flow().p([photo(photoData, p.width, p.height)], { fontSize: 1 }).build() },
    ]))
    body.gap(Math.max(0, after))
  }
  body.gap(styles.headerRow.marginBottom)

  // Red rule under the header
  if (hasBody) {
    const r = styles.headerRule
    body.gap(r.marginTop)
    body.p([], { fontSize: 1 }, {
      spacing: { line: 2, lineRule: 'exact' },
      border: { bottom: { style: 'single', size: Math.round(r.height * 8), color: r.backgroundColor.replace('#', ''), space: 0 } },
    })
    body.gap(r.marginBottom)
  }

  // ── Section header: "LABEL ────────" (hairline vertically centred) ────────
  const sl = styles.sectionLabel
  const sectionHeader = title => {
    const sh = styles.sectionHeaderRow
    const labelW = measure(title, [FONT, sl]) + sl.paddingRight
    const lineH = sl.fontSize * LINE
    const line = styles.sectionLine
    body.top(sh.marginTop)
    body.raw(columns([
      { widthPt: labelW, children: new Flow().p([run(title, [FONT, sl])], { fontSize: sl.fontSize }, headingKeep()).build() },
      { widthPt: INNER - labelW, children: new Flow().p([], { fontSize: 1 }, {
        ...headingKeep(),
        spacing: { line: tw(lineH / 2), lineRule: 'exact' },
        border: { bottom: { style: 'single', size: Math.max(2, Math.round(line.height * 8)), color: line.backgroundColor.replace('#', ''), space: 0 } },
      }).build() },
    ]))
    body.gap(sh.marginBottom)
  }

  const item = (title, date, org, dept) => body.keep(() => {
    titleDateRow(body, {
      width: INNER, title, titleStyle: styles.itemTitle, date, dateStyle: styles.itemDate, font: FONT,
      gap: styles.itemDate.marginLeft, marginBottom: styles.itemTitle.marginBottom, measure,
    })
    body.p([run(org, [FONT, styles.itemOrg])], styles.itemOrg)
    if (dept) body.p([run(dept, [FONT, styles.itemDept])], styles.itemDept)
    body.gap(styles.item.marginBottom)
  })
  const section = (title, fill) => { sectionHeader(title); fill() }

  if (jobs.length > 0) section('Experience', () => jobs.forEach(j => item(j.title, j.dateRange, j.organization, j.department)))
  if (edus.length > 0) section('Education', () => edus.forEach(e => item(e.title, e.dateRange, e.organization, e.department)))
  if (grants.length > 0) section('Grants & Funding', () => grants.forEach(g => item(g.title, g.dateRange, g.organization)))
  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(body, pub, {
      font: FONT, item: styles.pubRow, number: styles.pubNum,
      text: styles.pubText, journal: styles.pubJournal, doi: { color: '#999999' },
      fullName: personal?.fullName, formatAuthors,
    })))
  }
  extras.forEach(s => section(s.title, () => s.items.forEach(i => item(i.title, i.dateRange, i.organization))))

  return new Document({
    ...documentOptions(FONT.fontFamily),
    sections: [{
      properties: pageProperties({ top: PG.paddingTop, bottom: PG.paddingBottom, left: PG.paddingHorizontal, right: PG.paddingHorizontal }),
      headers: { default: decorationHeader(PAGE_DECOR) },
      footers: { default: pageNumberFooter({ ...FONT, ...styles.pageNumber }) },
      children: body.build(),
    }],
  })
}
