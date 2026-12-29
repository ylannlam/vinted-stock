const sites = ['https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev', 'https://vinted-stock.vercel.app']
const here = () => window.location?.origin
const channel = 'stock-vinted-photo-v1'
const readers = new Map()
const requests = new Map()
const listeners = new Set()
const diagnosticListeners = new Set()
let started = false
let installedVersion = null

const post = (type, data = {}) => window.postMessage({channel, from: 'site', type, ...data}, here())

async function receive(event) {
  const data = event.data
  if (event.source !== window || event.origin !== here() || data?.channel !== channel || data.from !== 'extension') return
  if (data.type === 'available') {
    // The first unpacked release announced its presence without a version.
    installedVersion = typeof data.version === 'string' && /^\d+(?:\.\d+){0,3}$/.test(data.version) ? data.version : '0'
    listeners.forEach(notify => notify(installedVersion))
  } else if (data.type === 'deposit') {
    try {
      const {receivePhotoDeposit}=await import('./generatedPhotoDeposit')
      post('deposit-result',{callId:data.callId,ok:true,value:await receivePhotoDeposit(data)})
    }catch(error){post('deposit-result',{callId:data.callId,ok:false,error:error.message||'Dépôt interrompu.'})}
  } else if (data.type === 'diagnostics-dirty') {
    diagnosticListeners.forEach(notify => notify())
  } else if (data.type === 'reply') {
    requests.get(data.callId)?.(data)
  } else if (data.type === 'release') {
    readers.delete(data.token)
  } else if (data.type === 'image' || data.type === 'confirm') {
    const confirming = data.type === 'confirm'
    const reply = confirming ? 'confirm-result' : 'image-result'
    try {
      const entry = readers.get(data.token)
      if (!entry) throw Error('Le transfert photo a expiré. Reviens dans Articles à préparer.')
      const value = confirming ? await entry.confirm() : await entry.read(data.index)
      if (readers.get(data.token) !== entry) throw Error('La préparation de cette robe a été interrompue.')
      post(reply, {callId: data.callId, ok: true, value})
    } catch (error) {
      post(reply, {callId: data.callId, ok: false, error: error.message || 'Transfert interrompu.'})
    }
  }
}

export function connectPhotoBridge(){
  if(!started&&sites.includes(here())){window.addEventListener('message',receive);started=true}
}
export function watchPhotoExtension(notify) {
  if (typeof window.postMessage !== 'function' || !sites.includes(here())) return () => {}
  connectPhotoBridge()
  listeners.add(notify)
  if (installedVersion) notify(installedVersion)
  post('discover')
  return () => listeners.delete(notify)
}

export function watchPhotoDiagnostics(notify) {
  diagnosticListeners.add(notify)
  return () => diagnosticListeners.delete(notify)
}

export function registerExtensionPhotos(token, id, read, confirm) {
  const entry = {id, read, confirm, running: false}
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
          if (['sent', 'check', 'error'].includes(reply.value?.[entry.id]?.state)) readers.delete(token)
        }
      }
      resolve(reply.value)
    })
    post('request', {callId, request})
  })
}
