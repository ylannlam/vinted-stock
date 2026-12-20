import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { hedgedFetch } from './hedged-fetch.js'

// Server-Timing: each answer says how many database round trips it made and how long they took.
const timing = new AsyncLocalStorage()
const queryName = url => { try { const p = new URL(String(url)).pathname.split('/').filter(Boolean); return p.slice(-2).join('.').replace(/[^a-z0-9_.]/gi, '') } catch { return 'base' } }
const baseFetch = hedgedFetch()
const timedFetch = async (...args) => {
  const store = timing.getStore(), start = performance.now()
  try { return await baseFetch(...args) } finally {
    if (store) { const ms = performance.now() - start; store.count++; store.ms += ms; store.slow.push([queryName(args[0]?.url || args[0]), ms]) }
  }
}
function startTiming(res) {
  const store = { count: 0, ms: 0, start: performance.now(), slow: [] }
  timing.enterWith(store)
  const send = res.json?.bind(res)
  if (send && res.setHeader) res.json = body => {
    const slowest = store.slow.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, ms], i) => `q${i};desc="${name}";dur=${ms.toFixed(0)}`)
    try { res.setHeader('Server-Timing', [`db;desc="${store.count} requetes";dur=${store.ms.toFixed(0)}`, `total;dur=${(performance.now() - store.start).toFixed(0)}`, ...slowest].join(', ')) } catch {}
    return send(body)
  }
  return store
}

// The database sits behind a tunnel: every round trip is costly. A warm server instance keeps
// one client and remembers a checked session for a minute (never past the token's expiry).
let client = null
const sessions = new Map()
const SESSION_TTL = 60000
export const _resetAuthCache = () => { client = null; sessions.clear() }

function tokenClaims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) || {} } catch { return {} }
}

export async function authorize(req, res, roles = ['admin'], { now = Date.now } = {}) {
  res.setHeader('Cache-Control', 'no-store')
  startTiming(res)
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  if (!token) { res.status(401).json({ error: 'Connectez-vous pour continuer.' }); return null }
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) { res.status(503).json({ error: 'La connexion au serveur reste à configurer.' }); return null }
  if (!client || client.url !== url || client.key !== key)
    client = { url, key, db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: timedFetch } }) }
  const db = client.db
  const id = createHash('sha256').update(url + '\n' + token).digest('base64url')
  let known = sessions.get(id)
  if (!known || known.until <= now()) {
    sessions.delete(id)
    const claims = tokenClaims(token), profileOf = userId => db.from('profiles').select('role').eq('id', userId).single().then(r => r)
    // The profile announced by the token is read while the token is checked: one wait instead of two.
    // It only counts when the checked user is that same person.
    const guess = typeof claims.sub === 'string' && /^[0-9a-f-]{36}$/i.test(claims.sub) ? claims.sub : null
    const early = guess && profileOf(guess).catch(() => null)
    const { data, error } = await db.auth.getUser(token)
    if (error || !data.user) { res.status(401).json({ error: 'Session expirée. Reconnectez-vous.' }); return null }
    const { data: profile, error: profileError } = (guess === data.user.id && await early) || await profileOf(data.user.id)
    if (profileError || !profile?.role) { res.status(403).json({ error: 'Votre rôle ne permet pas cette action.' }); return null }
    const expiry = Number(claims.exp) * 1000 || 0
    known = { user: data.user, role: profile.role, until: Math.min(now() + SESSION_TTL, expiry || now() + SESSION_TTL) }
    if (sessions.size > 500) sessions.clear()
    if (known.until > now()) sessions.set(id, known)
  }
  if (!roles.includes(known.role)) { res.status(403).json({ error: 'Votre rôle ne permet pas cette action.' }); return null }
  return { db, user: known.user, role: known.role }
}
