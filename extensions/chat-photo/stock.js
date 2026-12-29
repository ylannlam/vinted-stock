// Restricted by the manifest to Stock Vinted. The site stays responsible for
// authenticating photo downloads; the worker reads only an active transfer token.
(() => {
  const origin = location.origin
  if (window !== window.top || !['https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev', 'https://vinted-stock.vercel.app'].includes(origin)) return
  const channel = 'stock-vinted-photo-v1'
  const pending = new Map()
  let diagnosticsTimer
  const tellSite = (type, data = {}) => window.postMessage({channel, from: 'extension', type, ...data}, origin)
  const announce = () => tellSite('available', {version: chrome.runtime.getManifest().version})
  const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value)

  window.addEventListener('message', async event => {
    const data = event.data
    if (event.source !== window || event.origin !== origin || data?.channel !== channel || data.from !== 'site') return
    if (data.type === 'discover') { announce(); return }
    if (!uuid(data.callId)) return
    if (data.type === 'image-result' || data.type === 'confirm-result' || data.type === 'deposit-result') {
      const callback = pending.get(data.callId)
      if (callback?.type === data.type) callback.finish(data.ok ? {ok: true, value: data.value} : {ok: false, error: data.error})
      return
    }
    if (data.type !== 'request' || !['run', 'status', 'reset', 'recover-deposit', 'confirm-generated', 'diagnostics', 'ack-diagnostics'].includes(data.request?.action)) return
    try {
      const result = await chrome.runtime.sendMessage({type: 'stock', request: data.request})
      if (typeof result?.ok !== 'boolean') throw Error('Extension indisponible. Actualise Stock Vinted.')
      tellSite('reply', {callId: data.callId, ...result})
    } catch {
      tellSite('reply', {callId: data.callId, ok: false, error: 'Actualise Stock Vinted pour reconnecter l’extension.'})
    }
  })

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return
    if (message?.type === 'diagnostics-dirty') {
      if (!diagnosticsTimer) diagnosticsTimer = setTimeout(() => {
        diagnosticsTimer = null
        tellSite('diagnostics-dirty')
      }, 500)
      respond({ok: true})
      return
    }
    if (!uuid(message?.token)) return
    if (message.type === 'end-photo') {
      tellSite('release', {token: message.token})
      respond({ok: true})
      return
    }
    const confirming = message.type === 'confirm-send'
    const deposit=message.type==='deposit'
    if (!deposit && !confirming && (message.type !== 'read-photo' || !Number.isInteger(message.index) || message.index < 0 || message.index >= 200)) return
    const callId = crypto.randomUUID()
    const finish = result => {
      clearTimeout(timer)
      pending.delete(callId)
      respond(result)
    }
    const timer = setTimeout(() => finish({ok: false, error: deposit?'Stock Vinted n’a pas confirmé le dépôt à temps.':confirming?'Le site n’a pas pu confirmer le prix à temps.':'Le site n’a pas pu lire la photo à temps.'}), deposit?100000:confirming?30000:90000)
    pending.set(callId, {type: deposit?'deposit-result':confirming?'confirm-result':'image-result', finish})
    if(deposit){const {type,...data}=message;tellSite('deposit',{...data,callId});return true}
    tellSite(confirming?'confirm':'image', {callId, token: message.token, index: message.index})
    return true
  })
  announce()
})()
