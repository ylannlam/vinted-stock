importScripts('diagnostics.js')

const stockOrigin = 'https://vinted-stock.vercel.app'
const chatOrigin = 'https://chatgpt.com'
const sessionKey = 'stockVintedPhotoJobs'
const receiptKey = id => 'photo-send:' + id
const receiptText = {
  check: 'Vérifie le chat avant d’autoriser un nouvel envoi.',
  sent: 'Demande de génération envoyée à ChatGPT.',
}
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
function notifyTrace(job) {
  messageSource(job, {type: 'diagnostics-dirty'}).catch(() => {})
}
async function trace(job, step, outcome, details, state) {
  // Diagnostics must never grant, cancel or repeat a send, even if their storage is full.
  try {
    if (await stockPhotoDiagnostics.append(job?.attemptId, step, outcome, details, state, jobs)) notifyTrace(job)
  } catch { /* The next snapshot can still be recovered from the journal. */ }
}

// Only the state and time of a potential send persist across browser restarts.
const readReceipt = async id => (await chrome.storage.local.get(receiptKey(id)))[receiptKey(id)]
const writeReceipt = (id, state) => chrome.storage.local.set({[receiptKey(id)]: {state, at: Date.now()}})

async function finish(id, job, state, text, reason, advance = true) {
  if (state === 'check' || state === 'sent') {
    const receipt = await readReceipt(id)
    if (receipt?.state === 'sent' && state !== 'sent') {state = 'sent'; text = receiptText.sent}
    if (receipt?.state !== state) await writeReceipt(id, state)
  }
  const status = {state, text, attemptId: job.attemptId}
  const outcome = state === 'sent' || state === 'prepared' ? 'ok' : state
  await trace(job, 'finish', outcome, reason ? {reason} : {}, state)
  await save(id, status)
  release(job)
  if (advance) await advanceWindow(job.windowId)
  return status
}

async function reconcile(id, receipt) {
  const job = jobs[id]
  if (!receipt) return job
  if (receipt.state === 'sending' && job?.authorized && Date.now() - receipt.at < 120000) return job
  const state = receipt.state === 'sent' ? 'sent' : 'check'
  if (job?.state === state) return job
  if (job?.state === 'running') return finish(id, job, state, receiptText[state])
  return {state, text: receiptText[state]}
}

// Open the destination only when this job can prepare it. Background tabs that
// have never loaded ChatGPT cannot restore or write another job's shared draft.
async function advanceWindow(windowId) {
  const running = Object.entries(jobs).filter(([,job]) => job.state === 'running' && job.windowId === windowId)
  if (running.some(([,job]) => Number.isInteger(job.tab))) return
  for (const [id, job] of running) {
    let tab
    try {
      tab = await chrome.tabs.create({url: chatOrigin + '/', active: true, windowId})
      await save(id, {...job, tab: tab.id, text: 'Préparation du chat. Si ChatGPT demande une connexion, termine-la dans cet onglet.'})
      await trace(job, 'tab', 'ok')
      return
    } catch {
      if (Number.isInteger(tab?.id)) await chrome.tabs.remove(tab.id).catch(() => {})
      await finish(id, job, 'error', 'Impossible d’ouvrir ChatGPT.', 'tab_open_failed', false)
    }
  }
}

async function interrupt(id, job, message, reason, advance = true) {
  return finish(id, job, job.claimedBy ? 'check' : 'error', message, reason, advance)
}

async function stockRequest(req, sender) {
  if (req?.action === 'diagnostics') return stockPhotoDiagnostics.list(req, jobs)
  if (req?.action === 'ack-diagnostics') return stockPhotoDiagnostics.acknowledge(req.receipts, jobs)
  if (req?.action === 'status') {
    if (!Array.isArray(req.ids) || req.ids.length > 100 || !req.ids.every(uuid)) throw Error('Sélection incorrecte.')
    const windows = new Set()
    for (const [id, job] of Object.entries(jobs)) {
      if (job.state === 'running') windows.add(job.windowId)
      if (job.state === 'running' && job.claimedBy && job.activity && Date.now() - job.activity > 240000) {
        await interrupt(id, job, 'Le chat ne répond plus. Vérifie le brouillon de cette robe.', 'chat_stalled', false)
      } else if (job.state === 'running' && job.sourceTab === sender.tab.id && job.sourceDocument !== sender.documentId) {
        await interrupt(id, job, 'La page Stock Vinted a été rechargée. Vérifie le chat avant de reprendre.', 'source_reloaded', false)
      }
    }
    for (const windowId of windows) await advanceWindow(windowId)
    const receipts = await chrome.storage.local.get(req.ids.map(receiptKey))
    const result = {}
    for (const id of req.ids) result[id] = publicStatus(await reconcile(id, receipts[receiptKey(id)]))
    return result
  }
  if (!uuid(req?.id)) throw Error('Identifiant de robe incorrect.')
  if (req.action === 'run' && req.autoSend !== true) throw Error('Actualise Stock Vinted pour autoriser l’envoi automatique.')
  const job = await reconcile(req.id, await readReceipt(req.id))
  if (req.action === 'reset') {
    if (job?.state === 'running') throw Error('Ferme le chat de cette robe pour interrompre sa préparation.')
    await save(req.id, null)
    await chrome.storage.local.remove(receiptKey(req.id))
    return idle
  }
  if (req.action !== 'run' || !uuid(req.token) || !['high', 'extra'].includes(req.mode) ||
      !Number.isInteger(req.count) || req.count < 2 || req.count > 200 ||
      typeof req.prompt !== 'string' || !req.prompt.trim() || req.prompt.length > 100000) throw Error('Données de préparation incorrectes.')
  const source = {sourceTab: sender.tab.id, sourceDocument: sender.documentId, token: req.token}
  if (job && !['error', 'blocked'].includes(job.state)) {
    if (job.token !== req.token) release(source)
    return publicStatus(job)
  }
  if (Object.values(jobs).filter(j => j.state === 'running').length >= 4) throw Error('Quatre chats sont déjà en préparation.')
  // Even a claim received during tabs.create waits for this transaction to persist the association.
  const attemptId = await stockPhotoDiagnostics.start(req.id, req, jobs).catch(() => null)
  const accountSkus = Array.isArray(req.accountSkus) ? [...new Set(req.accountSkus.filter(sku =>
    typeof sku === 'string' && sku.length > 0 && sku.length <= 120 && !/[\r\n]/.test(sku)))].slice(0, 500) : []
  const assigned = {...source, accountSkus, windowId: sender.tab.windowId, attemptId, autoSend: true, mode: req.mode, count: req.count, prompt: req.prompt,
    state: 'running', text: 'En attente du prochain envoi.'}
  await save(req.id, assigned)
  await advanceWindow(assigned.windowId)
  return publicStatus(jobs[req.id])
}

function assignedTo(tab) {
  return Object.entries(jobs).find(([, job]) => job.state === 'running' && job.tab === tab)
}

async function chatRequest(req, sender, afterClick) {
  const assignment = assignedTo(sender.tab.id)
  if (!assignment) {
    if (req.action === 'claim') return null
    throw Error('Ce chat n’a plus de préparation en cours.')
  }
  const [id, job] = assignment
  if (afterClick && !job.authorized) throw Error('Aucun envoi autorisé dans ce document.')
  if (req.action === 'claim') {
    if (job.claimedBy) {
      if (job.claimedBy !== sender.documentId) {
        await interrupt(id, job, 'Le chat a été rechargé. Vérifie les éléments déjà ajoutés avant de reprendre.', 'chat_reloaded')
      }
      return null
    }
    await chrome.tabs.update(job.tab, {active: true})
    await save(id, {...job, claimedBy: sender.documentId, activity: Date.now(), text: 'Préparation du brouillon ChatGPT.'})
    await trace(job, 'editor', 'ok', {present: true})
    return {id, ...(job.accountSkus?.length ? {accountSkus: job.accountSkus} : {}), autoSend: job.autoSend === true, mode: job.mode, count: job.count, prompt: job.prompt}
  }
  if (job.claimedBy !== sender.documentId) throw Error('Ce document n’a pas reçu cette robe.')
  if (req.action === 'diagnostic') {
    if (!stockPhotoDiagnostics.chatStep(req.step) || !stockPhotoDiagnostics.outcome(req.outcome)) throw Error('Étape de diagnostic incorrecte.')
    await trace(job, req.step, req.outcome, req.details)
    return true
  }
  if (req.action === 'before-send') {
    if (job.autoSend !== true || job.authorized || await readReceipt(id)) throw Error('Cet envoi est déjà réservé ou à vérifier.')
    return {id, job}
  }
  if (req.action === 'photo') {
    if (!Number.isInteger(req.index) || req.index < 0 || req.index >= job.count) throw Error('Indice de photo incorrect.')
    return {id, job}
  }
  if (req.action !== 'progress' || !['running', 'prepared', 'error', 'check', 'sent', 'blocked'].includes(req.state) ||
      typeof req.text !== 'string' || !req.text.trim() || req.text.length > 600) throw Error('État de préparation incorrect.')
  if (req.state === 'sent' && (!job.authorized || (await readReceipt(id))?.state !== 'sending')) throw Error('Cet onglet n’a pas reçu l’autorisation d’envoi.')
  if (job.authorized && !['sent', 'check'].includes(req.state)) return finish(id, job, 'check', receiptText.check)
  if (req.state !== 'running') return finish(id, job, req.state, req.text)
  const next = {...job, activity: Date.now(), text: req.text}
  await save(id, next)
  return publicStatus(next)
}

async function handle(req, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
      !sender.documentId || !sender.url) throw Error('Document non autorisé.')
  const {origin, pathname} = new URL(sender.url)
  if (origin === stockOrigin && req?.type === 'stock') return transaction(() => stockRequest(req.request, sender))
  if (origin !== chatOrigin || req?.type !== 'chat') throw Error('Origine non autorisée.')
  const home = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(pathname)
  // A submitted message may change the URL of the same ChatGPT document before its confirmation reaches us.
  const afterClick = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?c\/[\w-]+\/?$/i.test(pathname) &&
    (req.action === 'progress' && ['sent', 'check'].includes(req.state) ||
     req.action === 'diagnostic' && ['send', 'ack'].includes(req.step))
  if (!home && !afterClick) {
    if (req.action === 'claim') return null
    throw Error('Utilise le nouveau chat ouvert pour cette robe.')
  }
  const result = await transaction(() => chatRequest(req, sender, afterClick))
  if (req.action === 'before-send') {
    const {id, job} = result
    const validation = await messageSource(job, {type: 'confirm-send', token: job.token}).catch(() => null)
    if (!validation?.ok || validation.value !== true) await transaction(() => trace(job, 'reservation', 'blocked', {reason: 'reservation_denied'}))
    if (!validation?.ok || validation.value !== true) throw Error(validation?.error || 'Le prix ou la taille n’a pas été confirmé avant l’envoi.')
    return transaction(async () => {
      const current = jobs[id]
      if (current?.state !== 'running' || current.token !== job.token || current.tab !== sender.tab.id ||
          current.claimedBy !== sender.documentId || !current.autoSend || current.authorized || await readReceipt(id)) {
        throw Error('Cette autorisation d’envoi a expiré ou a déjà été utilisée.')
      }
      // The durable lock must exist before the permission to click leaves this worker.
      await writeReceipt(id, 'sending')
      await save(id, {...current, authorized: true, text: 'Envoi en cours dans ChatGPT.'})
      await trace(current, 'reservation', 'ok')
      return true
    })
  }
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
    const windows = new Set()
    for (const [id, job] of Object.entries(jobs)) {
      if (job.state !== 'running' || (job.tab !== tab && job.sourceTab !== tab)) continue
      windows.add(job.windowId)
      if (job.tab === tab) await interrupt(id, job, 'L’onglet ChatGPT a été fermé avant la fin de la préparation.', 'chat_closed', false)
      else await interrupt(id, job, 'La page Stock Vinted a été fermée. Vérifie le chat avant de reprendre.', 'source_closed', false)
    }
    for (const windowId of windows) await advanceWindow(windowId)
  }).catch(console.error)
})
