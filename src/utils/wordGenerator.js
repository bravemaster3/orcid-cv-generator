import { Packer } from 'docx'
import { wordTemplates } from '../templates/word'
import { embedFonts } from '../templates/word/embedFonts'
import { createMeasurer } from '../templates/word/measure'
import { useLineBook } from '../templates/word/pdfStyle'
import { collectPdfLines } from '../templates/word/pdfLines'
import { pdfTemplates } from '../templates/pdf'
import { drawPhoto, PHOTO_SCALE } from '../templates/word/photoShape'

/** Async: draw photo onto canvas clipped to a circle, return PNG data URL */
function makeCircularPng(photo) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const size = Math.min(img.naturalWidth || 400, img.naturalHeight || 400)
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      ctx.beginPath()
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(img, -(img.naturalWidth - size) / 2, -(img.naturalHeight - size) / 2)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => resolve(null)
    img.src = photo
  })
}

/** Async: convert webp data URL to JPEG data URL via canvas */
function webpToJpeg(photo) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth || 400
      canvas.height = img.naturalHeight || 400
      canvas.getContext('2d').drawImage(img, 0, 0)
      resolve(canvas.toDataURL('image/jpeg', 0.92))
    }
    img.onerror = () => resolve(null)
    img.src = photo
  })
}

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.split(',')[1]
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Async: the photo pre-rendered in the template's PDF shape (see photoShape.js), as PNG bytes */
function shapedPng(photo, spec) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(spec.width * PHOTO_SCALE)
      canvas.height = Math.round(spec.height * PHOTO_SCALE)
      drawPhoto(canvas.getContext('2d'), img, img.naturalWidth || 400, img.naturalHeight || 400, spec, PHOTO_SCALE)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => resolve(null)
    img.src = photo
  })
}

async function preprocessPhoto(photo, circular = false, spec = null) {
  if (!photo) return null
  try {
    if (spec) {
      const dataUrl = await shapedPng(photo, spec)
      if (!dataUrl) return null
      return { data: dataUrlToBytes(dataUrl), type: 'png', shaped: true }
    }
    if (circular) {
      const dataUrl = await makeCircularPng(photo)
      if (!dataUrl) return null
      return { data: dataUrlToBytes(dataUrl), type: 'png' }
    }

    let dataUrl = photo
    let type = 'jpg'
    if (photo.includes('image/png')) type = 'png'
    else if (photo.includes('image/gif')) type = 'gif'
    else if (photo.includes('image/webp')) {
      dataUrl = await webpToJpeg(photo)
      if (!dataUrl) return null
      type = 'jpg'
    }
    return { data: dataUrlToBytes(dataUrl), type }
  } catch {
    return null
  }
}

/**
 * Build the .docx for a CV: Blob in the browser, bytes elsewhere.
 * photoData: { data, type } as made by preprocessPhoto, or null.
 */
export async function buildWordFile(cvData, templateKey, photoData) {
  const templateConfig = wordTemplates[templateKey]
  if (!templateConfig) throw new Error(`Word template ${templateKey} not found`)
  const { build: buildTemplate, fonts = ['DejaVu Sans'], pageDecor } = templateConfig

  // Measure text with the PDF's own font files so chips and rows get its sizes
  const measure = await createMeasurer(fonts)

  // Break lines (and place page decorations) where the PDF does; see pdfLines.js
  let lineBook = null
  try {
    if (pdfTemplates[templateKey]) lineBook = await collectPdfLines(pdfTemplates[templateKey], cvData)
  } catch (err) {
    console.warn('Could not read the PDF line breaks; Word will wrap lines itself.', err)
  }
  useLineBook(lineBook, { pageDecor, measure })
  let doc
  try {
    doc = buildTemplate(cvData, photoData, { measure })
  } finally {
    useLineBook(null)
  }

  // Embed the PDF's fonts so the Word file renders identically
  const inBrowser = typeof document !== 'undefined'
  return embedFonts(inBrowser ? await Packer.toBlob(doc) : await Packer.toBuffer(doc), fonts)
}

export async function generateWord(cvData, templateKey) {
  const templateConfig = wordTemplates[templateKey]
  if (!templateConfig) throw new Error(`Word template ${templateKey} not found`)
  const photoData = await preprocessPhoto(cvData.photo, templateConfig.circularPhoto, templateConfig.photo)
  const blob = await buildWordFile(cvData, templateKey, photoData)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  const name = cvData.personal?.fullName || 'CV'
  link.download = `${name.replace(/\s+/g, '_')}_CV.docx`
  link.click()
  URL.revokeObjectURL(url)
}
