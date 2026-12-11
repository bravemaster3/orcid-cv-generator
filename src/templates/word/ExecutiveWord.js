import { Paragraph, Document, ImageRun } from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/ExecutivePDF'
import {
  Flow, run, headingKeep, pdfLayoutKnown, rightTab, chip, publicationBlock, columns, decorationHeader, pageNumberFooter,
  documentOptions, pageProperties, PAGE_W, PAGE_H,
} from './pdfStyle'
import { photoSpec } from './photoShape'

// Every number below comes from ExecutivePDF's StyleSheet; only the page
// geometry that react-pdf derives from percentages is computed here.
const FONT = { fontFamily: styles.page.fontFamily }
const SIDEBAR_W = PAGE_W * 0.35
const SIDEBAR_PAD = styles.sidebar.paddingHorizontal
const SIDEBAR_INNER = SIDEBAR_W - 2 * SIDEBAR_PAD
const MAIN_W = PAGE_W - SIDEBAR_W
const MAIN_PAD = styles.mainContent.padding
const MAIN_INNER = MAIN_W - 2 * MAIN_PAD

const SIDEBAR_TEXT = [FONT, { color: styles.sidebar.color }, styles.sidebarText]

/** Drawn on every page (react-pdf `fixed`); see useLineBook in pdfStyle.js. */
export const PAGE_DECOR = [{ x: 0, y: 0, w: SIDEBAR_W, h: PAGE_H, color: styles.sidebarBg.backgroundColor }]

/** The photo as the PDF draws it (rounded corners, border, cover crop); see photoShape.js. */
export const PHOTO = photoSpec(styles.sidebarPhoto, { width: SIDEBAR_INNER })

export function buildExecutiveWord(data, photoData, { measure }) {
  const { personal, employment, education, publications, funding } = data
  const jobs   = normalizeEmployment(employment)
  const edus   = normalizeEducation(education)
  const pubs   = normalizePublications(publications)
  const grants = normalizeFunding(funding)
  const extras = buildExtraSections(data)

  // ── Sidebar ────────────────────────────────────────────────────────────────
  // (Decorations anchored in the layout table's cells are placed relative to the cell.)
  const side = new Flow({ anchor: { x: 0, y: styles.page.paddingTop } })

  if (photoData) {
    side.p([new ImageRun({
      data: photoData.data, type: photoData.type,
      transformation: { width: SIDEBAR_INNER * 96 / 72, height: SIDEBAR_INNER * 96 / 72 },
    })], { fontSize: 1 })
    side.gap(styles.sidebarPhoto.marginBottom)
  }

  const sidebarSection = (title, body) => {
    side.p([run(title, [FONT, styles.sidebarTitle])], styles.sidebarTitle)
    body()
    side.gap(styles.sidebarSection.marginBottom)
  }

  if (personal?.biography) {
    sidebarSection('About', () => {
      side.p([run(personal.biography, SIDEBAR_TEXT)], styles.sidebarText)
    })
  }

  if (edus.length > 0) {
    sidebarSection('Education', () => {
      edus.forEach(edu => side.keep(() => {
        side.p([run(edu.title, [...SIDEBAR_TEXT, { fontWeight: 'bold' }])], { ...styles.sidebarText, marginBottom: 4 })
        side.p([run(edu.organization, SIDEBAR_TEXT)], styles.sidebarText)
        side.p([run(edu.dateRange, [...SIDEBAR_TEXT, { fontSize: 9 }])], { ...styles.sidebarText, fontSize: 9, marginTop: 2 })
        side.gap(15)
      }))
    })
  }

  if (personal?.keywords?.length > 0) {
    sidebarSection('Expertise', () => {
      // Each keyword is a full-width rounded box (a block <Text> in the PDF)
      personal.keywords.forEach(keyword => {
        side.p([chip(keyword, [FONT, styles.keyword], measure, { width: SIDEBAR_INNER })], { fontSize: 1 })
        side.gap(styles.keyword.marginBottom)
      })
    })
  }

  if (personal?.emails?.length > 0) {
    sidebarSection('Contact', () => {
      side.p([run(personal.emails[0], SIDEBAR_TEXT)], styles.sidebarText)
    })
  }

  // ── Main column ────────────────────────────────────────────────────────────
  // Word applies the largest top cell margin to every cell in a row, so the
  // main column's top/bottom padding is expressed as spacing instead.
  const main = new Flow({ anchor: { x: SIDEBAR_W, y: styles.page.paddingTop } }).gap(MAIN_PAD)
  main.p([run(personal?.fullName || '', [FONT, styles.name])], styles.name)
  main.p([run('Professional Profile', [FONT, styles.tagline])], styles.tagline)

  const section = (title, body) => {
    main.p([run(title, [FONT, styles.sectionTitle])], styles.sectionTitle, headingKeep())
    body()
    main.gap(styles.section.marginBottom)
  }

  const item = (title, date, org, dept) => main.keep(() => {
    main.p([
      run(title, [FONT, styles.itemTitle]),
      run('\t', [FONT, styles.itemTitle]),
      run(date, [FONT, styles.itemDate]),
    ], { ...styles.itemTitle, marginBottom: styles.itemHeader.marginBottom }, { tabStops: [rightTab(MAIN_INNER)] })
    main.p([run(org, [FONT, styles.itemOrg])], styles.itemOrg)
    if (dept) main.p([run(dept, [FONT, styles.itemDept])], styles.itemDept)
    main.gap(styles.item.marginBottom)
  })

  if (jobs.length > 0) {
    section('Experience', () => jobs.forEach(job => item(job.title, job.dateRange, job.organization, job.department)))
  }

  if (pubs.length > 0) {
    section('Publications', () => pubs.forEach(pub => publicationBlock(main, pub, {
      font: FONT, item: styles.publicationItem, number: styles.publicationNumber,
      text: styles.publicationTitle, journal: styles.publicationJournal, doi: { color: '#94a3b8' },
      fullName: personal?.fullName, formatAuthors,
    })))
  }

  if (grants.length > 0) {
    section('Grants & Funding', () => grants.forEach(g => item(g.title, g.dateRange, g.organization)))
  }
  extras.forEach(s => section(s.title, () => s.items.forEach(i => item(i.title, i.dateRange, i.organization))))

  // ── Page ───────────────────────────────────────────────────────────────────
  main.gap(MAIN_PAD).spacer()
  const row = (sideEls, mainEls) => columns([
    { widthPt: SIDEBAR_W, padding: { left: SIDEBAR_PAD, right: SIDEBAR_PAD }, children: sideEls },
    { widthPt: MAIN_W, padding: { left: MAIN_PAD, right: MAIN_PAD }, children: mainEls },
  ])
  // Word ignores keep-together inside table cells, so one long two-column
  // table breaks pages wherever it runs out of room. When the PDF's layout
  // is known, build one table per PDF page instead, each starting a new page,
  // so Word's pages hold exactly what the PDF's do.
  let layout
  if (pdfLayoutKnown()) {
    const sidePages = side.buildPages(), mainPages = main.buildPages()
    const pages = [...new Set([...sidePages.keys(), ...mainPages.keys()])].sort((a, b) => a - b)
    layout = pages.flatMap((pg, i) => [
      ...(i > 0 ? [new Paragraph({ pageBreakBefore: true, children: [], spacing: { before: 0, after: 0, line: 1, lineRule: 'exact' } })] : []),
      row(sidePages.get(pg) || Flow.render([], false), mainPages.get(pg) || Flow.render([], false)),
    ])
  } else {
    layout = [row(side.build(), main.build())]
  }

  return new Document({
    ...documentOptions(FONT.fontFamily),
    sections: [{
      properties: pageProperties({ top: styles.page.paddingTop, bottom: styles.page.paddingBottom }),
      headers: { default: decorationHeader(PAGE_DECOR) },
      footers: { default: pageNumberFooter({ ...FONT, ...styles.pageNumber }) },
      children: layout,
    }],
  })
}
