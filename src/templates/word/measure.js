import * as fontkit from 'fontkit'
import { FONT_FILES } from '../../utils/pdfFonts'
import { loadFont } from './embedFonts'

/**
 * Text measurement with the same font files and engine (fontkit) that
 * react-pdf uses, so Word layouts that need explicit sizes (keyword pills,
 * title/date rows) get exactly the PDF's widths.
 *
 * @returns {Promise<(text: string, style: object) => number>} width in pt
 */
export async function createMeasurer(families = ['DejaVu Sans']) {
  const fonts = {}
  for (const family of families) {
    const files = FONT_FILES[family]
    if (!files) continue
    fonts[family] = {}
    for (const variant of ['regular', 'bold', 'italic', 'boldItalic']) {
      fonts[family][variant] = fontkit.create(await loadFont(files[variant]))
    }
  }
  const fallback = families[0]

  return function measure(text, style = {}) {
    const st = Array.isArray(style) ? Object.assign({}, ...style) : style
    const family = fonts[st.fontFamily] || fonts[fallback]
    const bold = st.fontWeight === 'bold'
    const italic = st.fontStyle === 'italic'
    const font = family[bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular']
    const value = st.textTransform === 'uppercase' ? String(text).toUpperCase() : String(text)
    const size = st.fontSize || 10
    const glyphs = font.layout(value)
    return glyphs.advanceWidth / font.unitsPerEm * size + (st.letterSpacing || 0) * value.length
  }
}

/** Line height (pt) react-pdf uses for a font size when no lineHeight is set. */
export const naturalLineHeight = fontSize => fontSize * (1901 + 483) / 2048
