import { jsPDF } from 'jspdf'
import { autoTable } from 'jspdf-autotable'
import { loadNxcoreLogo, drawLetterhead, drawFooters, ISSUER, PDF_COLORS } from './nxcoreLetterhead'
import { HOLDER_NOTE } from './subscriptionReportPdf'

/* SEATS INVOICE — application users and drivers beyond the free seats, one
   invoice from _NXCORE to the office. lib/seatInvoice builds the figures; this
   only draws them. Same letterhead as the super admin's other papers. */

const { BRAND, INK, MUTED, LINE, SOFT, GREEN, AMBER, RED } = PDF_COLORS
const ymd = (ts) => (ts ? String(ts).slice(0, 10) : '')
const fmt = (v, c) => `${(Number(v) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c || 'USD'}`
const longDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'long' })

const statusText = (l) => (l.state === 'paid' ? `Paid ${ymd(l.paidAt)}${l.reference ? `\n${l.reference}` : ''}`
  : l.state === 'pending' ? 'Pending' : l.state === 'free' ? 'Free' : 'Amount not recorded')
const statusColor = (t) => (/^Paid/.test(t) ? GREEN : /^Pending/.test(t) ? AMBER : /not recorded/.test(t) ? RED : MUTED)

export async function downloadSeatInvoicePdf(inv, { company = '', generatedBy = '' } = {}) {
  const logo = await loadNxcoreLogo()
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const M = 14

  let y = drawLetterhead(doc, { logo, title: 'Seats invoice', subtitle: `Application users & drivers · ${inv.number}`, margin: M })

  // ── from / bill to (left), invoice details (right) ────────────────────────
  const label = (t, x, yy) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...BRAND); doc.text(t, x, yy) }
  const big = (t, x, yy) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(...INK); doc.text(t, x, yy) }
  label('FROM', M, y); big(ISSUER, M, y + 5.5)
  label('BILL TO', M, y + 14); big(company || 'iDeliver III', M, y + 19.5)

  const info = [['Invoice No.', inv.number], ['Invoice date', longDate(inv.today)], ['Due', 'Upon receipt'], ['Prepared by', generatedBy || '—']]
  let iy = y
  for (const [k, v] of info) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text(k, W - M - 62, iy)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...INK); doc.text(String(v), W - M, iy, { align: 'right' })
    iy += 5.5
  }
  y += 28

  // ── the seats ─────────────────────────────────────────────────────────────
  const body = inv.lines.map((l, i) => [
    String(i + 1),
    l.holder + (HOLDER_NOTE[l.holderState] ? `\n${HOLDER_NOTE[l.holderState]}` : ''),
    l.roleLabel,
    l.seat,
    `${l.start || '?'}\nto ${l.end || '?'}`,
    l.amount == null ? 'not recorded' : fmt(l.amount, l.currency),
    statusText(l),
  ])
  autoTable(doc, {
    startY: y, margin: { left: M, right: M, bottom: 20 }, theme: 'plain',
    styles: { fontSize: 8, cellPadding: { top: 1.8, bottom: 1.8, left: 1.8, right: 1.8 }, textColor: INK, valign: 'middle' },
    headStyles: { fillColor: SOFT, textColor: MUTED, fontStyle: 'bold', fontSize: 7 },
    head: [['#', 'Seat holder', 'Role', 'Seat', 'Period (one year)', 'Amount', 'Status']],
    body: body.length ? body : [['', { content: 'No seat charges — every application user and driver is within the free seats.', colSpan: 6,
      styles: { fontStyle: 'normal', textColor: MUTED } }]],
    columnStyles: { 0: { cellWidth: 7, textColor: MUTED }, 1: { cellWidth: 42, fontStyle: 'bold' }, 2: { cellWidth: 26 },
                    4: { cellWidth: 24 }, 5: { cellWidth: 22, halign: 'right' }, 6: { cellWidth: 24 } },
    didParseCell: (d) => {
      if (d.section === 'head' && d.column.index === 5) d.cell.styles.halign = 'right'
      if (d.section === 'body' && d.column.index === 6) d.cell.styles.textColor = statusColor(String(d.cell.raw || ''))
    },
    didDrawCell: (d) => { if (d.section === 'body') { doc.setDrawColor(...LINE); doc.setLineWidth(0.15); doc.line(d.cell.x, d.cell.y + d.cell.height, d.cell.x + d.cell.width, d.cell.y + d.cell.height) } },
  })
  y = (doc.lastAutoTable?.finalY ?? y) + 6

  // ── totals, one block per currency ───────────────────────────────────────
  const cur = Object.keys(inv.totals)
  const boxW = 78, boxX = W - M - boxW
  const boxH = 6 + Math.max(1, cur.length) * 19 + (inv.unknown ? 5 : 0)
  if (y + boxH > doc.internal.pageSize.getHeight() - 24) { doc.addPage(); y = M + 6 }
  doc.setFillColor(...SOFT); doc.rect(boxX, y, boxW, boxH, 'F')
  let ty = y + 6
  if (!cur.length) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED); doc.text('Nothing to pay.', boxX + 4, ty + 2) }
  for (const c of cur) {
    const t = inv.totals[c]
    const row = (k, v, color, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 10.5 : 8.5); doc.setTextColor(...(bold ? INK : MUTED))
      doc.text(k, boxX + 4, ty)
      doc.setTextColor(...color); doc.text(fmt(v, c), boxX + boxW - 4, ty, { align: 'right' })
      ty += bold ? 6.5 : 5
    }
    row('Total', t.total, INK)
    row('Paid', t.paid, GREEN)
    row('Balance due', t.due, t.due ? AMBER : GREEN, true)
    ty += 2.5
  }
  if (inv.unknown) { doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...RED); doc.text(`${inv.unknown} seat(s) with no amount recorded`, boxX + 4, ty) }

  // ── left of the totals: the free seats, and how a seat is charged ─────────
  let ny = y + 4
  const noteW = boxX - M - 6
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...INK)
  doc.text('Free seats in the annual package', M, ny); ny += 4.8
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8)
  for (const a of inv.allowances) {
    const line = `${a.label}: ${a.active} active of ${a.included} free`
      + (a.beyond ? ` — ${a.beyond} beyond, ${fmt(a.rate, a.currency)} a year each` : '')
    doc.setTextColor(...INK)
    for (const part of doc.splitTextToSize(`•  ${line}`, noteW)) { doc.text(part, M + 1, ny); ny += 4 }
  }
  ny += 2
  doc.setTextColor(...MUTED); doc.setFontSize(7.3)
  const terms = [
    'Each seat beyond the free ones is charged for one year from the day it is taken. Deactivating or deleting the account or driver later does not cancel that year.',
    'Amounts are per currency and never combined.',
    ...(inv.history ? [`Earlier years, ended and paid: ${inv.history} (not listed).`] : []),
  ]
  for (const t of terms) for (const part of doc.splitTextToSize(t, noteW)) { doc.text(part, M, ny); ny += 3.6 }

  drawFooters(doc, { reference: `${inv.number} · seats beyond the free ones, per currency, never combined`, margin: M })
  doc.save(`seats-invoice-${inv.today}.pdf`)
}
