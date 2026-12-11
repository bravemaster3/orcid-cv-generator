import { Document } from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/ModernMinimalPDF'
import {
  Flow, run, headingKeep, chipRows, titleDateRow, publicationBlock, columns, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, tw,
} from './pdfStyle'
import { photoSpec } from './photoShape'
import { photoRun } from './helpers'

// Built from ModernMinimalPDF's StyleSheet; see pdfStyle.js for the mapping.
const FONT = { fontFamily: styles.page.fontFamily }
const PAD = styles.page.padding
const INNER = PAGE_W - 2 * PAD

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.photo)

export function buildModernMinimalWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const jobs   = normalizeEmployment(employment)
  const edus   = normalizeEducation(education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)

  const body = new Flow()
  const h = styles.header

  // ── Header: [photo] name / bio / email / keyword chips, ruled underneath ──
  const photoW = styles.photo.width + styles.photoContainer.marginRight
  // With a photo the text column is a table cell; without, it flows in the body.
  const head = photoData ? new Flow() : body
  head.p([run(personal?.fullName || '', [FONT, styles.name])], styles.name)
  if (personal?.biography) head.p([run(personal.biography, [FONT, styles.biography])], styles.biography)
  if (personal?.emails?.length > 0) head.p([run(personal.emails[0], [FONT, styles.email])], styles.email)
  if (personal?.keywords?.length > 0) {
    const kc = styles.keywordsContainer
    chipRows(head, personal.keywords, { style: styles.keyword, font: FONT, gap: kc.gap, marginTop: kc.marginTop, measure })
  }

  if (photoData) {
    const photoCell = new Flow().p([photoRun(photoData, styles.photo.width * 25.4 / 72, styles.photo.height * 25.4 / 72)], { fontSize: 1 })
    // What is left of the text column's spacing (negative after the chip row,
    // whose exact-height line runs below the chips) adjusts the cell's padding.
    // Word gives every cell in a row the largest bottom margin, so both cells
    // get the text cell's; the photo's remaining padding is spacing after it.
    const tail = head.pending
    head.pending = 0
    const pad = Math.max(0, h.paddingBottom + tail)
    photoCell.gap(h.paddingBottom - pad).spacer()
    body.raw(columns([
      { widthPt: photoW, padding: { right: styles.photoContainer.marginRight, bottom: pad }, children: photoCell.build() },
      { widthPt: INNER - photoW, padding: { bottom: pad }, children: head.build() },
    ], { borderBottom: { width: h.borderBottomWidth, color: h.borderBottomColor } }))
    body.gap(h.marginBottom)
  } else {
    // The rule sits paddingBottom below the content: an empty bordered line.
    body.gap(h.paddingBottom)
    body.p([], { fontSize: 1, borderBottomWidth: h.borderBottomWidth, borderBottomColor: h.borderBottomColor }, {
      spacing: { line: 20, lineRule: 'exact' },
    })
    body.pending = h.marginBottom
  }

  // ── Sections ───────────────────────────────────────────────────────────────
  // keep: the PDF's Experience/Education sections are <View wrap={false}>
  const section = (title, fill, keep = false) => {
    body.top(styles.section.marginTop)
    const content = () => {
      body.p([run(title, [FONT, styles.sectionTitle])], styles.sectionTitle, headingKeep())
      fill()
    }
    if (keep) body.keep(content)
    else content()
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

  if (jobs.length > 0) section('Experience', () => jobs.forEach(j => item(j.title, j.dateRange, j.organization, j.department)), true)
  if (edus.length > 0) section('Education', () => edus.forEach(e => item(e.title, e.dateRange, e.organization, e.department)), true)

  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(body, pub, {
      font: FONT, item: styles.publicationItem, number: styles.publicationNumber,
      text: styles.publicationTitle, journal: styles.publicationJournal, doi: { color: '#6b7280' },
      fullName: personal?.fullName, formatAuthors,
    })))
  }

  if (grants.length > 0) section('Funding & Grants', () => grants.forEach(g => item(g.title, g.dateRange, g.organization)))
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
