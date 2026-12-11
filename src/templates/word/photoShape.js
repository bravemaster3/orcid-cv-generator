// Photos in Word, shaped like react-pdf draws them: Word cannot round an
// image's corners or crop it to fill a box, so the photo is pre-rendered to a
// PNG of the exact box (transparent outside the rounded corners), with any
// border painted in.

/**
 * The photo shape of a react-pdf image style.
 * @param style    the PDF <Image> style (width/height in pt, borderRadius, border)
 * @param size     { width, height } in pt, for styles sized by their container
 */
export function photoSpec(style = {}, size = {}) {
  const width = size.width ?? style.width
  const height = size.height ?? style.height ?? (style.aspectRatio ? width / style.aspectRatio : width)
  // react-pdf (v4) does not paint borders on <Image>, and the image keeps its
  // full size, so a `border` in the style is ignored here too. drawPhoto can
  // still paint one if a spec asks for it.
  return {
    width, height,
    radius: Math.min(style.borderRadius || 0, width / 2, height / 2),
    borderWidth: 0,
    borderColor: '#000000',
  }
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/**
 * Draw `img` (iw × ih px) into a canvas of spec.width × spec.height pt at
 * `scale` px per pt, as react-pdf does: the image covers the box inside the
 * border (objectFit: cover, centred), clipped to the rounded corners, and the
 * border is painted between the outer and inner rounded outlines.
 */
export function drawPhoto(ctx, img, iw, ih, spec, scale) {
  const W = spec.width * scale, H = spec.height * scale
  const R = spec.radius * scale, B = spec.borderWidth * scale
  ctx.clearRect(0, 0, W, H)

  ctx.save()
  ctx.beginPath()
  roundRect(ctx, 0, 0, W, H, R)
  ctx.clip()
  // objectFit: cover inside the content box (inset by the border)
  const cw = W - 2 * B, ch = H - 2 * B
  const k = Math.max(cw / iw, ch / ih)
  const dw = iw * k, dh = ih * k
  ctx.drawImage(img, B + (cw - dw) / 2, B + (ch - dh) / 2, dw, dh)
  ctx.restore()

  if (B > 0) {
    ctx.beginPath()
    roundRect(ctx, 0, 0, W, H, R)
    roundRect(ctx, B, B, W - 2 * B, H - 2 * B, Math.max(0, R - B))
    ctx.fillStyle = spec.borderColor
    ctx.fill('evenodd')
  }
}

/** Pixels per pt for the rendered photo (about 300 dpi). */
export const PHOTO_SCALE = 300 / 72
