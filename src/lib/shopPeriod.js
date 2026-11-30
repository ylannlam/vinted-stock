// The sales period starts at midnight in Paris, while France is still on summer time.
export const salesStart = '2026-09-30T22:00:00.000Z'
export const salesPeriodLabel = 'Depuis le 1er octobre 2026'
const cutoff = Date.parse(salesStart)
export const inSalesPeriod = value => Date.parse(value) >= cutoff

// Scalency orders are requested newest first by order_date. Continue across a mixed page. Estimated dates may straddle the cutoff.
export function restrictOrderPage(page) {
  const data = page.data.filter(order => inSalesPeriod(order.order_date))
  const exhausted = page.data.length>0 && page.data.every(order => Date.parse(order.order_date) < cutoff)
  return {...page, data, has_more: !exhausted && page.has_more, next_cursor: exhausted ? null : page.next_cursor}
}
