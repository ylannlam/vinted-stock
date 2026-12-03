const stockOrigin = 'https://vinted-stock.vercel.app'
const chatOrigin = 'https://chatgpt.com'
const sessionKey = 'stockVintedPhotoJobs'
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const idle = {state: 'ready', text: ''}
let jobs
let pending = Promise.resolve()

// Tab creation, claims and state changes must stay ordered, even across a batch of four clicks.
function transaction(fn) {
  const result = pending.then(async () => {
    jobs ??= (await chrome.storage.session.get(sessionKey))[sessionKey] || {}
    return fn()
  })
  pending = result.catch(() => {})
  return result
}

async function save(id, job) {
  const next = {...jobs}
  if (job) next[id] = job
  else delete next[id]
  await chrome.storage.session.set({[sessionKey]: next})
  jobs = next
}

function publicStatus(job) {
  return job ? {state: job.state, text: job.text} : idle
}

function messageSource(job, message) {
  return chrome.tabs.sendMessage(job.sourceTab, message, {frameId: 0, documentId: job.sourceDocument})
}

function release(job) {
  if (job.token) messageSource(job, {type: 'end-photo', token: job.token}).catch(() => {})
}

async function finish(id, job, state, text) {
  const status = {state, text}
  await save(id, status)
  release(job)
  return status
}

async function interrupt(id, job, message) {
  return finish(id, job, job.claimedBy ? 'check' : 'error', message)
}

async function stockRequest(req, sender) {
  if (req?.action === 'status') {
    if (!Array.isArray(req.ids) || req.ids.length > 100 || !req.ids.every(uuid)) throw Error('Sélection incorrecte.')
    for (const [id, job] of Object.entries(jobs)) {
      if (job.state === 'running' && job.sourceTab === sender.tab.id && job.sourceDocument !== sender.documentId) {
        await interrupt(id, job, 'La page Stock Vinted a été rechargée. Vérifie le chat avant de reprendre.')
      }
    }
    return Object.fromEntries(req.ids.map(id => [id, publicStatus(jobs[id])]))
  }
  if (!uuid(req?.id)) throw Error('Identifiant de robe incorrect.')
  const job = jobs[req.id]
  if (req.action === 'reset') {
    if (job?.state === 'running') throw Error('Ferme le chat de cette robe pour interrompre sa préparation.')
    await save(req.id, null)
    return idle
  }
  if (req.action !== 'run' || !uuid(req.token) || !['high', 'extra'].includes(req.mode) ||
      !Number.isInteger(req.count) || req.count < 2 || req.count > 200 ||
      typeof req.prompt !== 'string' || !req.prompt.trim() || req.prompt.length > 100000) throw Error('Données de préparation incorrectes.')
  const source = {sourceTab: sender.tab.id, sourceDocument: sender.documentId, token: req.token}
  if (job && job.state !== 'error') {
    if (job.token !== req.token) release(source)
    return publicStatus(job)
  }
  if (Object.values(jobs).filter(j => j.state === 'running').length >= 4) throw Error('Quatre chats sont déjà en préparation.')
  // Persist the association before loading ChatGPT. A content script cannot claim another tab's job.
  const tab = await chrome.tabs.create({url: 'about:blank', active: false, windowId: sender.tab.windowId})
  const assigned = {...source, tab: tab.id, mode: req.mode, count: req.count, prompt: req.prompt,
    state: 'running', text: 'Ouvre le chat si une connexion ou une vérification est demandée.'}
  try {
    await save(req.id, assigned)
    await chrome.tabs.update(tab.id, {url: chatOrigin + '/'})
  } catch {
    await chrome.tabs.remove(tab.id).catch(() => {})
    if (jobs[req.id] === assigned) await finish(req.id, assigned, 'error', 'Impossible d’ouvrir ChatGPT.')
    throw Error('Impossible d’ouvrir ChatGPT.')
  }
  return publicStatus(assigned)
}

function assignedTo(tab) {
  return Object.entries(jobs).find(([, job]) => job.state === 'running' && job.tab === tab)
}

async function chatRequest(req, sender) {
  const assignment = assignedTo(sender.tab.id)
  if (!assignment) {
    if (req.action === 'claim') return null
    throw Error('Ce chat n’a plus de préparation en cours.')
  }
  const [id, job] = assignment
  if (req.action === 'claim') {
    if (job.claimedBy) {
      if (job.claimedBy !== sender.documentId) {
        await interrupt(id, job, 'Le chat a été rechargé. Vérifie les éléments déjà ajoutés avant de reprendre.')
      }
      return null
    }
    await save(id, {...job, claimedBy: sender.documentId, text: 'Préparation du brouillon ChatGPT.'})
    return {id, mode: job.mode, count: job.count, prompt: job.prompt}
  }
  if (job.claimedBy !== sender.documentId) throw Error('Ce document n’a pas reçu cette robe.')
  if (req.action === 'photo') {
    if (!Number.isInteger(req.index) || req.index < 0 || req.index >= job.count) throw Error('Indice de photo incorrect.')
    return {id, job}
  }
  if (req.action !== 'progress' || !['running', 'prepared', 'error', 'check'].includes(req.state) ||
      typeof req.text !== 'string' || !req.text.trim() || req.text.length > 600) throw Error('État de préparation incorrect.')
  if (req.state !== 'running') return finish(id, job, req.state, req.text)
  const next = {...job, text: req.text}
  await save(id, next)
  return publicStatus(next)
}

async function handle(req, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
      !sender.documentId || !sender.url) throw Error('Document non autorisé.')
  const {origin, pathname} = new URL(sender.url)
  if (origin === stockOrigin && req?.type === 'stock') return transaction(() => stockRequest(req.request, sender))
  if (origin !== chatOrigin || req?.type !== 'chat') throw Error('Origine non autorisée.')
  if (pathname !== '/') {
    if (req.action === 'claim') return null
    throw Error('Utilise le nouveau chat ouvert pour cette robe.')
  }
  const result = await transaction(() => chatRequest(req, sender))
  if (req.action !== 'photo') return result
  // A slow image on one account must not block other tabs, their progress, or cleanup.
  const {job, id} = result
  const read = await messageSource(job, {type: 'read-photo', token: job.token, index: req.index})
  if (!read?.ok) throw Error(typeof read?.error === 'string' ? read.error : 'La photo est inaccessible.')
  const file = read.value
  if (!['jpg', 'png', 'webp', 'gif'].includes(file?.ext) || typeof file.base64 !== 'string' ||
      !file.base64.length || file.base64.length > 4 * Math.ceil(20 * 1024 * 1024 / 3)) throw Error('Fichier photo incorrect.')
  await transaction(() => {
    if (jobs[id]?.token !== job.token || jobs[id]?.claimedBy !== sender.documentId) throw Error('Cette préparation a été interrompue.')
  })
  return {ext: file.ext, base64: file.base64}
}

chrome.runtime.onMessage.addListener((req, sender, respond) => {
  handle(req, sender).then(value => respond({ok: true, value}), error => respond({ok: false, error: error.message || 'Communication interrompue.'}))
  return true
})

chrome.tabs.onRemoved.addListener(tab => {
  transaction(async () => {
    for (const [id, job] of Object.entries(jobs)) {
      if (job.state !== 'running') continue
      if (job.tab === tab) await interrupt(id, job, 'L’onglet ChatGPT a été fermé avant la fin de la préparation.')
      else if (job.sourceTab === tab) await interrupt(id, job, 'La page Stock Vinted a été fermée. Vérifie le chat avant de reprendre.')
    }
  }).catch(console.error)
})
