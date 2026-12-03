// Restricted by the manifest to Stock Vinted. The site stays responsible for
// authenticating photo downloads; the worker reads only an active transfer token.
(() => {
  const origin = 'https://vinted-stock.vercel.app'
  if (window !== window.top || location.origin !== origin) return
  const channel = 'stock-vinted-photo-v1'
  const pending = new Map()
  const tellSite = (type, data = {}) => window.postMessage({channel, from: 'extension', type, ...data}, origin)
  const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value)

  window.addEventListener('message', async event => {
    const data = event.data
    if (event.source !== window || event.origin !== origin || data?.channel !== channel || data.from !== 'site') return
    if (data.type === 'discover') { tellSite('available'); return }
    if (!uuid(data.callId)) return
    if (data.type === 'image-result') {
      const callback = pending.get(data.callId)
      if (callback) callback(data.ok ? {ok: true, value: data.value} : {ok: false, error: data.error})
      return
    }
    if (data.type !== 'request' || !['run', 'status', 'reset'].includes(data.request?.action)) return
    try {
      const result = await chrome.runtime.sendMessage({type: 'stock', request: data.request})
      if (typeof result?.ok !== 'boolean') throw Error('Extension indisponible. Actualise Stock Vinted.')
      tellSite('reply', {callId: data.callId, ...result})
    } catch {
      tellSite('reply', {callId: data.callId, ok: false, error: 'Actualise Stock Vinted pour reconnecter l’extension.'})
    }
  })

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !uuid(message?.token)) return
    if (message.type === 'end-photo') {
      tellSite('release', {token: message.token})
      respond({ok: true})
      return
    }
    if (message.type !== 'read-photo' || !Number.isInteger(message.index) || message.index < 0 || message.index >= 200) return
    const callId = crypto.randomUUID()
    const finish = result => {
      clearTimeout(timer)
      pending.delete(callId)
      respond(result)
    }
    const timer = setTimeout(() => finish({ok: false, error: 'Le site n’a pas pu lire la photo à temps.'}), 90000)
    pending.set(callId, finish)
    tellSite('image', {callId, token: message.token, index: message.index})
    return true
  })
  tellSite('available')
})()
