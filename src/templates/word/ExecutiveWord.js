import {
  Paragraph, Document, ImageRun, Table, TableRow, TableCell, WidthType, TableLayoutType, ShadingType, BorderStyle, HeightRule,
} from 'docx'
import { normalizeEmployment, normalizeEducation, normalizePublications, normalizeFunding, buildExtraSections, formatAuthors } from '../shared/cvData'
import { styles } from '../pdf/ExecutivePDF'
import {
  Flow, run, headingKeep, pdfLayoutKnown, chip, titleDateRow, publicationBlock, decorationHeader, pageNumberFooter,
  documentOptions, pageProperties, tw, PAGE_W, PAGE_H,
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
    titleDateRow(main, {
      width: MAIN_INNER, title, titleStyle: styles.itemTitle, date, dateStyle: styles.itemDate, font: FONT,
      titlePadRight: styles.itemTitle.paddingRight, marginBottom: styles.itemHeader.marginBottom, measure,
    })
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
  // One table, so the document stays editable like a normal one: what is
  // typed pushes the rest down, onto the next page as needed. Each PDF page is
  // a row at least a page tall (so Word's pages hold exactly what the PDF's
  // do: Word ignores keep-together inside table cells); a row that grows just
  // continues onto the next page, with the following row right below it.
  // The sidebar is the left cells' shading, solid in Word's editing view
  // (header content, like the band drawn behind the page, shows faded there).
  // The page's top padding is a header row, repeated at the top of every page.
  main.gap(MAIN_PAD).spacer()
  const TOP = styles.page.paddingTop, BOTTOM = styles.page.paddingBottom
  const BODY_H = PAGE_H - TOP - BOTTOM
  const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  const fill = { type: ShadingType.CLEAR, color: 'auto', fill: styles.sidebarBg.backgroundColor.replace('#', '') }
  const cell = (width, padH, children, shaded) => new TableCell({
    children, width: { size: tw(width), type: WidthType.DXA }, shading: shaded ? fill : undefined,
    margins: { top: 0, bottom: 0, left: tw(padH), right: tw(padH), marginUnitType: WidthType.DXA },
  })
  const empty = () => [new Paragraph({ children: [], spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' } })]
  // A little under a full page (Word puts a whole row on the next page when
  // its minimum height doesn't fit); the last row leaves room for the
  // paragraph Word needs after a table.
  const row = (sideEls, mainEls, last) => new TableRow({
    height: { value: tw(BODY_H - (last ? 4 : 2)), rule: HeightRule.ATLEAST },
    children: [cell(SIDEBAR_W, SIDEBAR_PAD, sideEls, true), cell(MAIN_W, MAIN_PAD, mainEls, false)],
  })
  const topRow = new TableRow({
    tableHeader: true, cantSplit: true,
    // less the height Word gives the (empty) page header and the row's start
    height: { value: tw(TOP - 1.25), rule: HeightRule.EXACT },
    children: [cell(SIDEBAR_W, 0, empty(), true), cell(MAIN_W, 0, empty(), false)],
  })
  let rows
  if (pdfLayoutKnown()) {
    const sidePages = side.buildPages(), mainPages = main.buildPages()
    const pages = [...new Set([...sidePages.keys(), ...mainPages.keys()])].sort((a, b) => a - b)
    rows = pages.map((pg, i) => row(sidePages.get(pg) || Flow.render([], false), mainPages.get(pg) || Flow.render([], false), i === pages.length - 1))
  } else {
    rows = [row(side.build(), main.build(), true)]
  }
  const layout = [
    new Table({
      width: { size: tw(PAGE_W), type: WidthType.DXA },
      columnWidths: [tw(SIDEBAR_W), tw(MAIN_W)],
      layout: TableLayoutType.FIXED,
      borders: { top: nb, bottom: nb, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb },
      rows: [topRow, ...rows],
    }),
    // Word needs a paragraph after a table; keep it out of sight.
    new Paragraph({ children: [], spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' } }),
  ]

  return new Document({
    ...documentOptions(FONT.fontFamily),
    sections: [{
      properties: pageProperties({ top: 0, bottom: BOTTOM }),
      headers: { default: decorationHeader(PAGE_DECOR) },
      footers: { default: pageNumberFooter({ ...FONT, ...styles.pageNumber }) },
      children: layout,
    }],
  })
}
