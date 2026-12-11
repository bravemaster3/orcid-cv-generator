import { Document } from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/ProfessionalPDF'
import {
  Flow, run, headingKeep, photo, chipRows, titleDateRow, publicationBlock, columns, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, tw,
} from './pdfStyle'
import { photoSpec } from './photoShape'

// Built from ProfessionalPDF's StyleSheet; see pdfStyle.js for the mapping.
const FONT = { fontFamily: styles.page.fontFamily }
const PAD = styles.page.padding
const INNER = PAGE_W - 2 * PAD

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.photo)

export function buildProfessionalWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const jobs   = normalizeEmployment(employment)
  const edus   = normalizeEducation(education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)

  const body = new Flow()

  // ── Header: name, then [photo] email / bio / chips, then a blue line ──────
  body.p([run(personal?.fullName || '', [FONT, styles.name])], styles.name)

  // With a photo the info column is a table cell; without, it flows in the body.
  const info = photoData ? new Flow() : body
  if (personal?.emails?.length > 0) info.p([run(personal.emails[0], [FONT, styles.email])], styles.email)
  if (personal?.biography) info.p([run(personal.biography, [FONT, styles.biography])], styles.biography)
  if (personal?.keywords?.length > 0) {
    const kc = styles.keywordsContainer
    chipRows(info, personal.keywords, { style: styles.keyword, font: FONT, gap: kc.gap, marginBottom: kc.marginBottom, measure })
  }
  const hc = styles.headerContent
  if (photoData) {
    const p = styles.photo
    // The info column's trailing margin belongs inside the row (react-pdf's
    // row is as tall as its tallest column, margins included).
    info.spacer()
    body.raw(columns([
      { widthPt: p.width + hc.gap, padding: { right: hc.gap }, children: new Flow().p([photo(photoData, p.width, p.height)], { fontSize: 1 }).build() },
      { widthPt: INNER - p.width - hc.gap, children: info.build() },
    ]))
  }
  // blue line: a 2pt rule, headerContent.marginBottom + blueLine.marginTop below
  const bl = styles.blueLine
  body.gap(hc.marginBottom + bl.marginTop)
  body.p([], { fontSize: 1 }, {
    spacing: { line: 2, lineRule: 'exact' },
    border: { bottom: { style: 'single', size: Math.round(bl.height * 8), color: bl.backgroundColor.replace('#', ''), space: 0 } },
  })
  body.pending = styles.header.marginBottom

  // ── Sections ───────────────────────────────────────────────────────────────
  const section = (title, fill) => {
    body.p([run(title, [FONT, styles.sectionTitle])], styles.sectionTitle, headingKeep())
    fill()
    body.gap(styles.section.marginBottom)
  }
  const it = styles.itemTitle
  const item = (title, date, org, dept) => body.keep(() => {
    titleDateRow(body, {
      width: INNER, title, titleStyle: it, date, dateStyle: styles.itemDate, font: FONT,
      gap: styles.itemHeader.gap, titlePadRight: it.paddingRight,
      marginBottom: styles.itemHeader.marginBottom, measure,
    })
    body.p([run(org, [FONT, styles.itemOrg])], styles.itemOrg)
    if (dept) body.p([run(dept, [FONT, styles.itemDept])], styles.itemDept)
    body.gap(styles.item.marginBottom)
  })

  if (jobs.length > 0) section('Experience', () => jobs.forEach(j => item(j.title, j.dateRange, j.organization, j.department)))
  if (edus.length > 0) section('Education', () => edus.forEach(e => item(e.title, e.dateRange, e.organization, e.department)))
  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(body, pub, {
      font: FONT, item: styles.publicationItem, number: styles.publicationNumber,
      text: styles.publicationTitle, journal: styles.publicationJournal, doi: { color: '#94a3b8' },
      fullName: personal?.fullName, formatAuthors,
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
