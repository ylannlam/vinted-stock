// The base sits behind a Cloudflare tunnel to the PC: most reads answer in ~0.2 s, but about
// one in four stalls for ~5 s (packet loss on the tunnel). A read that has not answered after
// `delay` is sent a second time and the first answer wins; the other one is cancelled.
// Only reads are doubled: GET/HEAD, and the database functions below. Every one of them is declared
// STABLE in its migration (PostgreSQL refuses any write from them). A write is never sent twice.
// scalency_budget_income is left out: it always takes longer than `delay`.
export const readOnlyFunctions = new Set([
  'scalency_daily_capacity', 'scalency_publication_planning', 'scalency_publications_on_day', 'scalency_draft_counts',
  'scalency_finance', 'shein_budget_expenses', 'team_board_counts', 'workspace_overview', 'workspace_actions',
  'sales_workspace_page', 'shein_sale_choices', 'publication_snapshot', 'publication_details', 'catalog_collection_progress',
])
export function isRead(method, input) {
  if (method === 'GET' || method === 'HEAD') return true
  const name = method === 'POST' && /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(String(input?.href || input).split('?')[0])?.[1]
  return !!name && readOnlyFunctions.has(name)
}
export function hedgedFetch(fetcher = (...a) => fetch(...a), { delay = 900 } = {}) {
  return async function (input, init = {}) {
    const method = String(init.method || input?.method || 'GET').toUpperCase()
    if (input instanceof Request || !isRead(method, input)) return fetcher(input, init)
    const outer = init.signal
    const controllers = []
    const attempt = () => {
      const c = new AbortController()
      controllers.push(c)
      const signal = outer ? AbortSignal.any([outer, c.signal]) : c.signal
      return fetcher(input, { ...init, signal }).then(response => ({ response, c }))
    }
    let timer
    const first = attempt()
    const second = new Promise((resolve, reject) => {
      timer = setTimeout(() => { if (!outer?.aborted) attempt().then(resolve, reject) }, delay)
    })
    try {
      const { response, c } = await Promise.any([first, second])
      for (const other of controllers) if (other !== c) other.abort()
      return response
    } catch (error) {
      throw error instanceof AggregateError ? error.errors[0] : error
    } finally { clearTimeout(timer) }
  }
}
