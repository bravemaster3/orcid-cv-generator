import { Font } from '@react-pdf/renderer'

let registered = false

/**
 * Unicode-capable fonts shared by the PDF templates and the Word export
 * (which embeds the same files, so both formats look identical).
 *
 * DejaVu Sans  — metric-compatible with Vera Sans, excellent Unicode coverage
 *                (Polish Ł, Slovenian č/š/ž, and thousands more glyphs)
 * DejaVu Serif — serif companion with the same broad Unicode coverage
 *
 * Both fonts are served from jsDelivr npm CDN (cdn.jsdelivr.net/npm/)
 * using the dejavu-fonts-ttf@2.37.3 package — confirmed reliable.
 */
const BASE = 'https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf'

export const FONT_FILES = {
  'DejaVu Sans': {
    regular:    `${BASE}/DejaVuSans.ttf`,
    bold:       `${BASE}/DejaVuSans-Bold.ttf`,
    italic:     `${BASE}/DejaVuSans-Oblique.ttf`,
    boldItalic: `${BASE}/DejaVuSans-BoldOblique.ttf`,
  },
  'DejaVu Serif': {
    regular:    `${BASE}/DejaVuSerif.ttf`,
    bold:       `${BASE}/DejaVuSerif-Bold.ttf`,
    italic:     `${BASE}/DejaVuSerif-Italic.ttf`,
    boldItalic: `${BASE}/DejaVuSerif-BoldItalic.ttf`,
  },
}

export function registerPdfFonts() {
  if (registered) return
  registered = true

  for (const [family, f] of Object.entries(FONT_FILES)) {
    Font.register({
      family,
      fonts: [
        { src: f.regular },
        { src: f.bold,       fontWeight: 'bold' },
        { src: f.italic,     fontStyle: 'italic' },
        { src: f.boldItalic, fontWeight: 'bold', fontStyle: 'italic' },
      ],
    })
  }
}
