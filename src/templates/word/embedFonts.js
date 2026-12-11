import JSZip from 'jszip'
import { FONT_FILES } from '../../utils/pdfFonts'

// Word reads fonts embedded in the .docx, so a CV built with the same DejaVu
// fonts as the PDF looks the same on machines that don't have them installed.
// docx (the library) can embed only a regular weight, so we patch the package
// ourselves to add bold, italic and bold-italic: without them Word would fake
// bold by smearing the regular glyphs.

const VARIANTS = [
  ['regular', 'w:embedRegular'],
  ['bold', 'w:embedBold'],
  ['italic', 'w:embedItalic'],
  ['boldItalic', 'w:embedBoldItalic'],
]

const fontCache = new Map()
export function loadFont(url) {
  if (!fontCache.has(url)) {
    fontCache.set(url, fetch(url).then(res => {
      if (!res.ok) throw new Error(`Font download failed: ${url}`)
      return res.arrayBuffer()
    }).then(buf => new Uint8Array(buf)))
  }
  return fontCache.get(url)
}

const randomBytes = n => globalThis.crypto?.getRandomValues
  ? globalThis.crypto.getRandomValues(new Uint8Array(n))
  : Uint8Array.from({ length: n }, () => Math.floor(Math.random() * 256))
const hex = n => Array.from(randomBytes(n), b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
const newGuid = () => `${hex(4)}-${hex(2)}-${hex(2)}-${hex(2)}-${hex(6)}`

// ECMA-376 Part 2 §4.9 font obfuscation: XOR the first 32 bytes with the
// reversed bytes of the font key GUID.
function obfuscate(bytes, guid) {
  const key = guid.replace(/-/g, '').match(/../g).map(h => parseInt(h, 16)).reverse()
  const out = new Uint8Array(bytes)
  for (let i = 0; i < 32; i++) out[i] ^= key[i % key.length]
  return out
}

/**
 * Embed the given font families into a packed .docx.
 * @param {Blob|ArrayBuffer|Uint8Array} docx
 * @param {string[]} families  e.g. ['DejaVu Sans']
 * @returns {Promise<Blob|Uint8Array>} same kind as the input (Blob in browsers)
 */
export async function embedFonts(docx, families) {
  const zip = await JSZip.loadAsync(docx)

  const fontEntries = []
  const rels = []
  let relId = 1

  for (const family of families) {
    const files = FONT_FILES[family]
    if (!files) continue
    const embeds = []
    for (const [variant, tag] of VARIANTS) {
      const bytes = await loadFont(files[variant])
      const guid = newGuid()
      const part = `fonts/${family.replace(/\s+/g, '')}-${variant}.odttf`
      zip.file(`word/${part}`, obfuscate(bytes, guid))
      const id = `rIdFont${relId++}`
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="${part}"/>`)
      embeds.push(`<${tag} r:id="${id}" w:fontKey="{${guid}}"/>`)
    }
    fontEntries.push(
      `<w:font w:name="${family}"><w:charset w:val="00"/><w:family w:val="swiss"/><w:pitch w:val="variable"/>${embeds.join('')}</w:font>`
    )
  }

  zip.file('word/fontTable.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:fonts xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    fontEntries.join('') + '</w:fonts>')
  zip.file('word/_rels/fontTable.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    rels.join('') + '</Relationships>')

  // Tell Word the fonts are embedded (and to keep them when the user re-saves).
  const settings = await zip.file('word/settings.xml').async('string')
  if (!settings.includes('w:embedTrueTypeFonts')) {
    zip.file('word/settings.xml', settings.replace(/(<w:settings\b[^>]*>)/, '$1<w:embedTrueTypeFonts/>'))
  }

  // Rounded chips: docx writes every shape as a plain rectangle. Shapes named
  // "rr:<adj>" (see chip() in pdfStyle.js) become rounded rectangles.
  const docXml = await zip.file('word/document.xml').async('string')
  const rounded = docXml.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, drawing => {
    const m = drawing.match(/name="rr:(\d+)"/)
    if (!m) return drawing
    let d = drawing.replace(/<a:prstGeom prst="rect">(?:<a:avLst\/>|<a:avLst><\/a:avLst>)?/,
      `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${m[1]}"/></a:avLst>`)
    // docx writes <a:noFill/><a:ln/>…<a:solidFill/>: out of schema order, so
    // Word drops the fill. Put the fill where the schema expects it.
    // (The shape fill is the <a:solidFill> right after </a:ln>; the outline
    // may contain a solidFill of its own.)
    const fill = d.match(/<\/a:ln>(<a:solidFill>(?:(?!<\/?a:ln)[\s\S])*?<\/a:solidFill>)<\/wps:spPr>/)
    if (fill) {
      d = d.replace(fill[0], '</a:ln></wps:spPr>')
      d = d.replace(/<a:noFill\/>(<a:ln[ >])/, fill[1] + '$1')
    }
    // No shadow/glow allowance around chips: it would widen the gaps between them.
    return d.replace(/<wp:effectExtent [^>]*\/>/, '<wp:effectExtent l="0" t="0" r="0" b="0"/>')
  })
  if (rounded !== docXml) zip.file('word/document.xml', rounded)

  // Paragraph style used for text Word must not hyphenate (docx lacks the option)
  const stylesXml = await zip.file('word/styles.xml').async('string')
  const noHyph = stylesXml.replace(
    /(<w:style [^>]*w:styleId="NoHyphens"[^>]*>[\s\S]*?)(<w:pPr>|<\/w:style>)/,
    (m, head, next) => next === '<w:pPr>' ? `${head}<w:pPr><w:suppressAutoHyphens/>` : `${head}<w:pPr><w:suppressAutoHyphens/></w:pPr></w:style>`)
  if (noHyph !== stylesXml) zip.file('word/styles.xml', noHyph)

  const isBlob = typeof Blob !== 'undefined' && docx instanceof Blob
  return zip.generateAsync({
    type: isBlob ? 'blob' : 'uint8array',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  })
}
