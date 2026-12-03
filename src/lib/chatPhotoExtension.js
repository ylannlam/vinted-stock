const origin = 'https://vinted-stock.vercel.app'
const channel = 'stock-vinted-photo-v1'
const readers = new Map()
const requests = new Map()
const listeners = new Set()
let started = false
let available = false

const post = (type, data = {}) => window.postMessage({channel, from: 'site', type, ...data}, origin)

async function receive(event) {
  const data = event.data
  if (event.source !== window || event.origin !== origin || data?.channel !== channel || data.from !== 'extension') return
  if (data.type === 'available') {
    available = true
    listeners.forEach(notify => notify())
  } else if (data.type === 'reply') {
    requests.get(data.callId)?.(data)
  } else if (data.type === 'release') {
    readers.delete(data.token)
  } else if (data.type === 'image') {
    try {
      const entry = readers.get(data.token)
      if (!entry) throw Error('Le transfert photo a expiré. Reviens dans Articles à préparer.')
      const value = await entry.read(data.index)
      post('image-result', {callId: data.callId, ok: true, value})
    } catch (error) {
      post('image-result', {callId: data.callId, ok: false, error: error.message || 'Lecture de la photo impossible.'})
    }
  }
}

export function watchPhotoExtension(notify) {
  if (typeof window.postMessage !== 'function' || window.location?.origin !== origin) return () => {}
  if (!started) { window.addEventListener('message', receive); started = true }
  listeners.add(notify)
  if (available) notify()
  post('discover')
  return () => listeners.delete(notify)
}

export function registerExtensionPhotos(token, id, read) {
  const entry = {id, read, running: false}
  readers.set(token, entry)
  return {started: () => { entry.running = true }, release: () => readers.delete(token)}
}

export function requestPhotoExtension(request) {
  return new Promise((resolve, reject) => {
    const callId = crypto.randomUUID()
    // An earlier status reply must never release the token of a later retry.
    const active = request.action === 'status' ? [...readers].filter(([, entry]) => entry.running) : []
    const timer = setTimeout(() => {
      requests.delete(callId)
      reject(Error('L’extension ne répond pas. Vérifie les onglets ouverts puis actualise Stock Vinted.'))
    }, 20000)
    requests.set(callId, reply => {
      requests.delete(callId)
      clearTimeout(timer)
      if (!reply.ok) { reject(Error(reply.error || 'Extension indisponible.')); return }
      if (request.action === 'status') {
        for (const [token, entry] of active) {
          if (['prepared', 'check', 'error'].includes(reply.value?.[entry.id]?.state)) readers.delete(token)
        }
      }
      resolve(reply.value)
    })
    post('request', {callId, request})
  })
}
