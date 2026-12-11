import { Document, BorderStyle } from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/AcademicClassicPDF'
import {
  Flow, run, headingKeep, photo, publicationBlock, columns, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, tw,
} from './pdfStyle'
import { photoSpec } from './photoShape'

// Built from AcademicClassicPDF's StyleSheet; see pdfStyle.js for the mapping.
const FONT = { fontFamily: styles.page.fontFamily }
const PAD = styles.page.padding
const INNER = PAGE_W - 2 * PAD

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.photo)

export function buildAcademicClassicWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const jobs   = normalizeEmployment(employment)
  const edus   = normalizeEducation(education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)

  const body = new Flow()
  const center = { textAlign: styles.header.textAlign }

  // ── Header: centred name + email over a double rule ───────────────────────
  const h = styles.header
  body.p([run(personal?.fullName || '', [FONT, styles.name])], [styles.name, center])
  const lastHeaderStyle = personal?.emails?.length > 0 ? [styles.email, center] : null
  if (lastHeaderStyle) body.p([run(personal.emails[0], [FONT, styles.email])], lastHeaderStyle)
  // react-pdf ignores borderBottomStyle 'double' and draws one solid 3pt rule,
  // paddingBottom below the last line's own marginBottom.
  const last = body.items[body.items.length - 1]
  last.opts.border = { bottom: {
    style: BorderStyle.SINGLE, size: Math.round(h.borderBottomWidth * 8),
    color: h.borderBottomColor.replace('#', ''), space: Math.round(body.pending + h.paddingBottom),
  } }
  body.pending = h.marginBottom

  // ── Biography + research interests (beside the photo when there is one) ──
  const intro = flow => {
    if (personal?.biography) flow.p([run(personal.biography, [FONT, styles.biography])], styles.biography)
    if (personal?.keywords?.length > 0) {
      flow.keep(() => {
        flow.p([run('Research Interests', [FONT, styles.researchTitle])], styles.researchTitle)
        flow.p([run(personal.keywords.join(' • '), [FONT, styles.keywords])], styles.keywords)
      })
      flow.gap(styles.researchInterests.marginBottom)
    }
  }
  if (photoData) {
    const p = styles.photo
    const side = new Flow()
    intro(side)
    // The text column's trailing margin counts toward the row's height (as in
    // react-pdf's flex layout); the row's own marginBottom comes after it.
    side.spacer()
    body.raw(columns([
      { widthPt: p.width + styles.photoRow.gap, padding: { right: styles.photoRow.gap },
        children: new Flow().p([photo(photoData, p.width, p.height)], { fontSize: 1 }).build() },
      { widthPt: INNER - p.width - styles.photoRow.gap, children: side.build() },
    ]))
    body.gap(styles.photoRow.marginBottom)
  } else {
    intro(body)
  }

  // ── Sections ───────────────────────────────────────────────────────────────
  const section = (title, fill) => {
    body.top(styles.section.marginTop)
    body.p([run(title, [FONT, styles.sectionTitle])], styles.sectionTitle, headingKeep())
    fill()
  }

  // Item: [title / org / dept] | date (minWidth 100, right-aligned), indented 15pt
  const it = styles.item
  const rowW = INNER - it.marginLeft
  const item = (title, date, org, dept) => {
    const dateW = Math.max(styles.itemDate.minWidth, date ? measure(date, [FONT, styles.itemDate]) : 0)
    const leftW = rowW - dateW - styles.itemHeader.gap
    // keepNext on the cells' paragraphs keeps the row with the spacer after it:
    // react-pdf only places an item (wrap={false}) where its marginBottom fits too.
    const k = { keepNext: true }
    const left = new Flow()
    left.p([run(title, [FONT, styles.itemTitle])], styles.itemTitle, k)
    left.p([run(org, [FONT, styles.itemOrg])], styles.itemOrg, k)
    if (dept) left.p([run(dept, [FONT, styles.itemDept])], styles.itemDept, k)
    left.pending = 0
    const right = new Flow().p([run(date || '', [FONT, styles.itemDate])], styles.itemDate, k)
    const table = columns([
      { widthPt: leftW, padding: { right: styles.itemLeft.paddingRight }, children: left.build() },
      { widthPt: rowW - leftW, children: right.build() },
    ], { cantSplit: true, indentPt: it.marginLeft })
    body.keep(() => {
      body.raw(table)
      body.gap(it.marginBottom)
    })
  }

  if (edus.length > 0) section('Education', () => edus.forEach(e => item(e.title, e.dateRange, e.organization, e.department)))
  if (jobs.length > 0) section('Academic Appointments', () => jobs.forEach(j => item(j.title, j.dateRange, j.organization, j.department)))

  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(body, pub, {
      font: FONT, item: styles.publicationItem, number: styles.publicationNumber,
      text: styles.publicationText, journal: styles.publicationJournal, doi: { color: '#333333' },
      fullName: personal?.fullName, formatAuthors, indentPt: styles.publicationsList.marginLeft,
    })))
  }

  if (grants.length > 0) section('Grants & Funding', () => grants.forEach(g => item(g.title, g.dateRange, g.organization)))
  extras.forEach(s => section(s.title, () => s.items.forEach(i => item(i.title, i.dateRange, i.organization))))

  return new Document({
    ...documentOptions(FONT.fontFamily),
    sections: [{
      properties: pageProperties({ top: PAD, bottom: PAD, left: PAD, right: PAD }),
      footers: { default: pageNumberFooter({ ...FONT, ...styles.pageNumber }) },
      children: body.build(),
    }],
  })
}
