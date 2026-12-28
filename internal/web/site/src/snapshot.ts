const MAX_DENSITY = 2
const MARGIN = 0.1
const SMALLEST_PX = 2
const SVG_LOOK = ['fill', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap', 'opacity']

const onScreen = ({ left, top, right, bottom, width }: DOMRect) => width > SMALLEST_PX && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight
const isShown = (element: Element) => element.checkVisibility({ visibilityProperty: true }) && !element.closest('.unseen')

async function pictureOf(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const shapes = [svg, ...svg.querySelectorAll('*')]
  for (const [i, shape] of [copy, ...copy.querySelectorAll('*')].entries()) {
    const look = getComputedStyle(shapes[i])
    for (const name of SVG_LOOK) shape.setAttribute(name, look.getPropertyValue(name))
  }
  const { x, y, width, height } = svg.viewBox.baseVal
  copy.setAttribute('viewBox', [x - width * MARGIN, y - height * MARGIN, width * (1 + 2 * MARGIN), height * (1 + 2 * MARGIN)].join(' '))
  const box = svg.getBoundingClientRect()
  copy.setAttribute('width', String(box.width * (1 + 2 * MARGIN) * MAX_DENSITY))
  copy.setAttribute('height', String(box.height * (1 + 2 * MARGIN) * MAX_DENSITY))
  copy.removeAttribute('style')
  const image = new Image()
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  await image.decode()
  return image
}

function drawBox(pen: CanvasRenderingContext2D, look: CSSStyleDeclaration, { left, top, width, height }: DOMRect, image?: CanvasImageSource) {
  const line = parseFloat(look.borderTopWidth) || 0
  const round = Math.min(look.borderRadius.endsWith('%') ? Infinity : parseFloat(look.borderRadius) || 0, width / 2, height / 2)
  pen.beginPath()
  pen.roundRect(left + line / 2, top + line / 2, width - line, height - line, Math.max(0, round - line / 2))
  pen.fillStyle = look.backgroundColor
  pen.fill()
  if (image) {
    pen.save()
    pen.clip()
    pen.drawImage(image, left, top, width, height)
    pen.restore()
  }
  if (!line) return
  pen.strokeStyle = look.borderTopColor
  pen.lineWidth = line
  pen.stroke()
}

function drawText(pen: CanvasRenderingContext2D, text: Text) {
  const look = getComputedStyle(text.parentElement!)
  pen.font = `${look.fontWeight} ${look.fontSize} ${look.fontFamily}`
  pen.fillStyle = look.color
  const range = document.createRange()
  for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
    range.setStart(text, index)
    range.setEnd(text, index + word.length)
    const box = range.getBoundingClientRect()
    if (!onScreen(box)) continue
    const { width, fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = pen.measureText(word)
    pen.save()
    pen.translate(box.left, box.top + (box.height * ascent) / (ascent + descent))
    pen.scale(box.width / width, 1)
    pen.fillText(word, 0, 0)
    pen.restore()
  }
}

export async function snapshot(page: Element): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
  canvas.width = innerWidth * density
  canvas.height = innerHeight * density
  const pen = canvas.getContext('2d')!
  pen.scale(density, density)
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, innerWidth, innerHeight)
  const pictures = new Map(await Promise.all([...page.querySelectorAll('svg')].filter((svg) => onScreen(svg.getBoundingClientRect())).map(async (svg) => [svg as Element, await pictureOf(svg)] as const)))
  const nodes = document.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  while (nodes.nextNode()) {
    const node = nodes.currentNode
    if (node instanceof Text) {
      if (isShown(node.parentElement!)) drawText(pen, node)
      continue
    }
    const element = node as Element
    const box = element.getBoundingClientRect()
    if (!onScreen(box) || !isShown(element)) continue
    const picture = pictures.get(element)
    if (picture) pen.drawImage(picture, box.left - box.width * MARGIN, box.top - box.height * MARGIN, box.width * (1 + 2 * MARGIN), box.height * (1 + 2 * MARGIN))
    else if (element instanceof HTMLElement) drawBox(pen, getComputedStyle(element), box, element instanceof HTMLCanvasElement || element instanceof HTMLImageElement ? element : undefined)
  }
  return canvas
}
