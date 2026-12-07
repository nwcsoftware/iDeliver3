import { jsPDF } from 'jspdf'
import { autoTable } from 'jspdf-autotable'
import { loadLogo, drawHeader, drawChips } from './summaryReportPdf'
import { PLAN_KINDS, PLAN_STATE_LABEL, customerLabel, scheduleText, fmtMoney, fmtDay } from './deliveryPlans'

/* The Plans monitor as printed — the same rows and totals the page shows, from
   the same buildMonitor() result, drawn on the reports' letterhead. Money is
   per currency, in its own lines; nothing is added across currencies. */

const W = 210, H = 297, M = 12
const INK = [17, 24, 39], BODY = [55, 65, 81], MUTED = [107, 114, 128], FAINT = [156, 163, 175]
const LINE = [226, 232, 240], WHITE = [255, 255, 255], AMBER = [180, 83, 9], RED = [185, 28, 28]

const moneyLines = (money, key) => Object.entries(money || {})
  .filter(([, m]) => m[key]).map(([c, m]) => fmtMoney(m[key], c)).join('\n') || '-'

export async function buildPlansMonitorPdf({ monitor, company = null, generatedBy = '', filterLabel = '' }) {
  const logo = await loadLogo()
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const { view, rows, totals } = monitor
  const range = `${fmtDay(view.start)} - ${fmtDay(view.end)}`
  const title = 'Delivery Plans Monitor'

  drawHeader(doc, logo, {
    title,
    subtitle: `${company?.name || 'iDeliver III'}  ·  ${view.label}`,
    generated: `Generated ${new Date().toLocaleString()}`,
    by: generatedBy ? `by ${generatedBy}` : '',
  })
  const y0 = drawChips(doc, 35, [
    { k: 'Period', v: view.label },
    { k: 'Range', v: range },
    { k: 'Plans', v: String(rows.length) },
    ...(filterLabel ? [{ k: 'Filter', v: filterLabel }] : []),
  ])

  autoTable(doc, {
    startY: y0 + 6,
    head: [['Customer / plan', 'Schedule', 'Trips', 'Charged', 'Cash paid', 'Cash pending', 'On account', 'State']],
    body: rows.map(r => [
      `${customerLabel(r.plan.customer)}\n${r.plan.name || PLAN_KINDS[r.plan.kind]}`,
      scheduleText(r.plan),
      `${r.used} of ${r.planned}\n${r.done} done · ${r.open} open${r.over ? ` · ${r.over} over` : ''}`,
      moneyLines(r.money, 'charged'),
      moneyLines(r.money, 'cashPaid'),
      moneyLines(r.money, 'cashPending'),
      moneyLines(r.money, 'onAccount'),
      [PLAN_STATE_LABEL[r.state],
        r.flags.noPrice ? 'no price' : '', r.flags.unposted ? 'not charged' : '',
        r.flags.overdue ? 'overdue' : '', r.flags.usedUp ? 'used up' : '', r.flags.endingSoon ? 'ending soon' : '',
      ].filter(Boolean).join('\n'),
    ]),
    margin: { left: M, right: M, bottom: 16 },
    styles: { fontSize: 6.8, cellPadding: 1.6, valign: 'top', textColor: BODY, lineColor: LINE, lineWidth: 0.1 },
    headStyles: { fillColor: INK, textColor: WHITE, fontStyle: 'bold', fontSize: 6.6 },
    columnStyles: {
      0: { cellWidth: 38 }, 1: { cellWidth: 30 }, 2: { cellWidth: 22 },
      3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { cellWidth: 20 },
    },
    didParseCell: (d) => {
      if (d.section !== 'body') return
      if (d.cell.raw === '-') d.cell.styles.textColor = FAINT
      if (d.column.index === 5 && d.cell.raw !== '-') d.cell.styles.textColor = AMBER
      if (d.column.index === 7 && /overdue/.test(d.cell.raw)) d.cell.styles.textColor = RED
    },
  })

  // Totals, one line per currency.
  let y = doc.lastAutoTable.finalY + 6
  const curs = Object.keys(totals)
  if (curs.length) {
    autoTable(doc, {
      startY: y,
      head: [['Totals', 'Charged', 'Cash paid', 'Cash pending', 'On credit accounts']],
      body: curs.map(c => [c, fmtMoney(totals[c].charged, c), fmtMoney(totals[c].cashPaid, c),
        fmtMoney(totals[c].cashPending, c), fmtMoney(totals[c].onAccount, c)]),
      margin: { left: M, right: M, bottom: 16 },
      styles: { fontSize: 7.4, cellPadding: 1.8, textColor: INK, lineColor: LINE, lineWidth: 0.1 },
      headStyles: { fillColor: [239, 244, 255], textColor: INK, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    })
    y = doc.lastAutoTable.finalY + 5
  }
  doc.setFont('helvetica', 'italic'); doc.setFontSize(6.6); doc.setTextColor(...MUTED)
  const note = 'Trips: plan orders dated in the period; cancelled and failed orders do not count. A plan\'s periods are its own '
    + '(weekly plans show the weeks starting in the period). Cash charges are paid or pending as recorded on the monitor; '
    + 'credit charges are on the customer\'s statement and settled there with the rest of the account. '
    + 'Amounts are per currency and never converted.'
  const wrapped = doc.splitTextToSize(note, W - M * 2)
  if (y + wrapped.length * 3 > H - 16) { doc.addPage(); y = 20 }
  doc.text(wrapped, M, y)

  const n = doc.internal.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, H - 10, W - M, H - 10)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.6); doc.setTextColor(...FAINT)
    doc.text(`${title} · ${view.label}`, M, H - 6)
    doc.text(`Page ${i} of ${n}`, W - M, H - 6, { align: 'right' })
  }
  return doc
}

export const plansMonitorPdfName = (view) => `ideliver-plans-${view.period}-${view.start}.pdf`
