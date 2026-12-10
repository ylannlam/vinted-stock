// The base sits behind a Cloudflare tunnel to the PC: most reads answer in ~0.2 s, but about
// one in four stalls for ~5 s (packet loss on the tunnel). A read that has not answered after
// `delay` is sent a second time and the first answer wins; the other one is cancelled.
// Only reads (GET/HEAD) are doubled: a write is never sent twice.
export function hedgedFetch(fetcher = (...a) => fetch(...a), { delay = 900 } = {}) {
  return async function (input, init = {}) {
    const method = String(init.method || input?.method || 'GET').toUpperCase()
    if ((method !== 'GET' && method !== 'HEAD') || input instanceof Request) return fetcher(input, init)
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
