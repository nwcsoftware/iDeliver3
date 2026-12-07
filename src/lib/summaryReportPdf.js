import { jsPDF } from 'jspdf'
import { autoTable } from 'jspdf-autotable'
import logoUrl from '../assets/Logo.png'
import { fmtAmount } from './orderAmounts'
import { dayText, qtyText } from './summaryReport'

/* The Summary report as a one-page document.

   Same furniture as the Performance PDF — blue band, logo, the window spelled
   out in chips, page numbers in the footer — so the office's printed reports
   look like one family. Portrait, because this one is a short table and a pie,
   not a wide chart.

   The pie is DRAWN, not captured: a slice is a filled polygon traced round its
   arc, so it prints sharp on white paper at any zoom.

   jsPDF's built-in Helvetica is WinAnsi: no "→", no Arabic. Text here keeps to
   plain Latin punctuation for that reason. */

const W = 210, H = 297, M = 14
const BRAND   = [37, 99, 235]
const BRAND_D = [30, 64, 175]
const INK     = [17, 24, 39]
const BODY    = [55, 65, 81]
const MUTED   = [107, 114, 128]
const FAINT   = [156, 163, 175]
const LINE    = [226, 232, 240]
const CARD    = [248, 250, 252]
const GROUP   = [239, 244, 255]
const WHITE   = [255, 255, 255]

const setFill   = (doc, c) => doc.setFillColor(c[0], c[1], c[2])
const setText   = (doc, c) => doc.setTextColor(c[0], c[1], c[2])
const setStroke = (doc, c) => doc.setDrawColor(c[0], c[1], c[2])

/* A malformed colour costs one grey slice, never the export: jsPDF throws on NaN. */
const hex = (h) => {
  const s = String(h ?? '').replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(s)) return [148, 163, 184]
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

export function fit(doc, text, maxW) {
  let s = String(text ?? '')
  if (doc.getTextWidth(s) <= maxW) return s
  while (s.length > 1 && doc.getTextWidth(s + '…') > maxW) s = s.slice(0, -1)
  return s + '…'
}

/* The logo is optional furniture — a missing file must never cost the report. */
let logoPromise = null
export function loadLogo() {
  if (!logoPromise) {
    logoPromise = fetch(logoUrl)
      .then(r => r.blob())
      .then(b => new Promise((res, rej) => {
        const fr = new FileReader()
        fr.onload = () => res(String(fr.result))
        fr.onerror = rej
        fr.readAsDataURL(b)
      }))
      .catch(() => null)
  }
  return logoPromise
}

export function drawHeader(doc, logo, { title, subtitle, generated, by }) {
  setFill(doc, BRAND);   doc.rect(0, 0, W, 26, 'F')
  setFill(doc, BRAND_D); doc.rect(0, 26, W, 1.2, 'F')
  let tx = M
  if (logo) {
    try {
      setFill(doc, WHITE)
      doc.roundedRect(M, 5.5, 15, 15, 2.2, 2.2, 'F')
      const p = doc.getImageProperties(logo)
      const scale = Math.min(11.5 / p.width, 11.5 / p.height)
      const iw = p.width * scale, ih = p.height * scale
      doc.addImage(logo, 'PNG', M + (15 - iw) / 2, 5.5 + (15 - ih) / 2, iw, ih, 'ideliver-logo', 'FAST')
      tx = M + 19
    } catch { /* the header still prints without it */ }
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); setText(doc, WHITE)
  doc.text(title, tx, 13)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(206, 222, 253)
  doc.text(fit(doc, subtitle, W - tx - M - 52), tx, 19.5)
  doc.setFontSize(7)
  doc.text(generated, W - M, 12, { align: 'right' })
  if (by) doc.text(by, W - M, 16.5, { align: 'right' })
}

/* What the document covers, spelled out — a report that does not say which
   dates it is about gets asked "for when?" every time it is sent. */
export function drawChips(doc, y, chips) {
  doc.setFontSize(6.8)
  let cx = M
  for (const c of chips) {
    doc.setFont('helvetica', 'bold')
    const kw = doc.getTextWidth(c.k + ' ')
    doc.setFont('helvetica', 'normal')
    const w = kw + doc.getTextWidth(c.v) + 5
    if (cx + w > W - M) { cx = M; y += 7.5 }
    setFill(doc, CARD); setStroke(doc, LINE); doc.setLineWidth(0.2)
    doc.roundedRect(cx, y - 3.4, w, 5.6, 1.2, 1.2, 'FD')
    doc.setFont('helvetica', 'bold'); setText(doc, MUTED)
    doc.text(c.k, cx + 2.5, y)
    doc.setFont('helvetica', 'normal'); setText(doc, INK)
    doc.text(c.v, cx + 2.5 + kw, y)
    cx += w + 2.5
  }
  return y
}

/* One slice: centre, out to the arc, round it in short chords, and back. */
function drawSlice(doc, cx, cy, r, a0, a1, color) {
  const steps = Math.max(2, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 90))
  const pts = [[cx, cy]]
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  const rel = []
  for (let i = 1; i < pts.length; i++) rel.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]])
  setFill(doc, hex(color)); setStroke(doc, WHITE); doc.setLineWidth(0.6)
  doc.lines(rel, cx, cy, [1, 1], 'FD', true)
}

function drawPie(doc, { x, y, slices, title, note }) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); setText(doc, INK)
  doc.text(title, x, y)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8); setText(doc, MUTED)
  doc.text(note, x, y + 4.5)
  y += 10

  if (!slices.length) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); setText(doc, FAINT)
    doc.text('No retail items sold in this window.', x, y + 6)
    return y + 12
  }

  const r = 26, cx = x + r + 2, cy = y + r + 2
  const total = slices.reduce((s, d) => s + d.value, 0) || 1
  let a = -Math.PI / 2               // start at twelve o'clock, as a reader expects
  if (slices.length === 1) {
    setFill(doc, hex(slices[0].color)); doc.circle(cx, cy, r, 'F')
  } else {
    for (const s of slices) {
      const b = a + (s.value / total) * Math.PI * 2
      drawSlice(doc, cx, cy, r, a, b, s.color)
      a = b
    }
  }
  // A hole in the middle, so it reads as a share of a whole rather than as a target.
  setFill(doc, WHITE); doc.circle(cx, cy, r * 0.5, 'F')

  /* The legend carries the figures, so nothing here depends on telling two
     colours apart. */
  const lx = cx + r + 12
  const lw = W - M - lx
  let ly = y + 4
  doc.setFontSize(7.6)
  for (const s of slices) {
    setFill(doc, hex(s.color)); doc.roundedRect(lx, ly - 2.6, 3, 3, 0.5, 0.5, 'F')
    doc.setFont('helvetica', 'normal'); setText(doc, BODY)
    doc.text(fit(doc, s.label, lw - 40), lx + 5, ly)
    doc.setFont('helvetica', 'bold'); setText(doc, INK)
    doc.text(`${qtyText(s.value)} units`, W - M - 12, ly, { align: 'right' })
    doc.setFont('helvetica', 'normal'); setText(doc, MUTED)
    doc.text(`${s.share}%`, W - M, ly, { align: 'right' })
    ly += 6.2
  }
  return Math.max(cy + r, ly) + 4
}

export async function buildSummaryPdf({ model, period, slices, company = null, generatedBy = '' }) {
  const logo = await loadLogo()
  const doc  = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const title = 'Summary Report'
  const range = `${dayText(model.from)} - ${dayText(model.to)}`

  drawHeader(doc, logo, {
    title,
    subtitle: `${company?.name || 'iDeliver III'}  ·  ${period.label}  ·  ${range}`,
    generated: `Generated ${new Date().toLocaleString()}`,
    by: generatedBy ? `by ${generatedBy}` : '',
  })

  const chipsEnd = drawChips(doc, 35, [
    { k: 'Period', v: period.label },
    { k: 'Range', v: range },
    { k: 'Scope', v: `Closed orders only (${model.counted.toLocaleString()})` },
    ...(model.freeSkipped ? [{ k: 'Free orders', v: `${model.freeSkipped.toLocaleString()} left out` }] : []),
  ])

  const curs = model.currencies
  const money = (m, c) => (m?.[c] ? fmtAmount(m[c], c) : '-')

  /* A main row carries two lines in its first two cells — the figure in bold,
     what it counts in grey beneath. autoTable styles a cell as one piece, so
     those two cells are left empty for it and drawn by hand in didDrawCell. */
  const twoLine = (l, col) => (col === 0
    ? [l.label, l.what]
    : [`${qtyText(l.qty)} ${l.unit}`, l.sub || ''])
  const isMain = l => l.kind === 'line' || l.kind === 'group'

  autoTable(doc, {
    startY: chipsEnd + 6,
    head: [['Description', 'Quantity', ...curs.map(c => `Total ${c}`)]],
    body: model.lines.map(l => [
      isMain(l) ? '' : `    ${l.label}${l.what ? `  (${l.what})` : ''}`,
      isMain(l) ? '' : `${qtyText(l.qty)} ${l.unit}`,
      ...curs.map(c => money(l.money, c)),
    ]),
    margin: { left: M, right: M, bottom: 16 },
    styles:     { fontSize: 7.6, cellPadding: 2, valign: 'middle', textColor: BODY, lineColor: LINE, lineWidth: 0.1 },
    headStyles: { fillColor: INK, textColor: WHITE, fontStyle: 'bold', fontSize: 7.2 },
    columnStyles: Object.fromEntries([
      [0, { cellWidth: 'auto' }],
      [1, { cellWidth: 34 }],
      ...curs.map((_, i) => [i + 2, { halign: 'right', cellWidth: 30 }]),
    ]),
    didParseCell: (data) => {
      if (data.section !== 'body') return
      const l = model.lines[data.row.index]
      if (isMain(l)) {
        data.cell.styles.fontStyle = 'bold'
        data.cell.styles.textColor = INK
        data.cell.styles.minCellHeight = 10.5
      }
      if (l.kind === 'group') data.cell.styles.fillColor = GROUP
      if (l.kind === 'item')  data.cell.styles.fontSize = 7.2
      if (data.column.index >= 2 && data.cell.raw === '-') data.cell.styles.textColor = FAINT
    },
    didDrawCell: (data) => {
      if (data.section !== 'body' || data.column.index > 1) return
      const l = model.lines[data.row.index]
      if (!isMain(l)) return
      const [main, sub] = twoLine(l, data.column.index)
      const x  = data.cell.x + 2
      const cy = data.cell.y + data.cell.height / 2
      const w  = data.cell.width - 4
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.6); setText(doc, INK)
      doc.text(fit(doc, main, w), x, sub ? cy - 0.6 : cy + 1)
      if (sub) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.6); setText(doc, MUTED)
        doc.text(fit(doc, sub, w), x, cy + 3)
      }
    },
  })

  let y = doc.lastAutoTable.finalY + 5
  doc.setFont('helvetica', 'italic'); doc.setFontSize(6.6); setText(doc, MUTED)
  const note = 'Each line answers its own question and the lines overlap (a partner\'s order may be billed to a credit account; '
    + 'most retail items sit on credit orders), so they are never added together. Totals are the orders\' own totals, '
    + 'one column per currency; currencies are never converted. Dated by the order\'s closing day.'
  const wrapped = doc.splitTextToSize(note, W - M * 2)
  doc.text(wrapped, M, y)
  y += wrapped.length * 3 + 8

  if (y + 75 > H - 16) { doc.addPage(); y = 20 }
  drawPie(doc, {
    x: M, y, slices,
    title: 'Retail items sold',
    note: 'Share of units sold in the window. Units add up across items whatever currency each sold in.',
  })

  const n = doc.internal.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    setStroke(doc, LINE); doc.setLineWidth(0.2)
    doc.line(M, H - 10, W - M, H - 10)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.6); setText(doc, FAINT)
    doc.text(`${title} · ${period.label} · ${range}`, M, H - 6)
    doc.text(`Page ${i} of ${n}`, W - M, H - 6, { align: 'right' })
  }
  return doc
}

/* Filename that says what it holds, so a folder of these stays sortable. */
export const summaryPdfName = (model) => `ideliver-summary-${model.from}-to-${model.to}.pdf`
