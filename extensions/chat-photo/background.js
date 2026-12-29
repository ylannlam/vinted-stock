importScripts('diagnostics.js')
importScripts('thread.js')

// Le site tourne sur le PC ; l'ancienne adresse reste acceptée le temps du déménagement.
const stockOrigins = ['https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev', 'https://vinted-stock.vercel.app']
const chatOrigin = 'https://chatgpt.com'
const sessionKey = 'stockVintedPhotoJobs'
const receiptKey = id => 'photo-send:' + id
const receiptText = {
  check: 'Vérifie le chat avant d’autoriser un nouvel envoi.',
  sent: 'Génération en cours dans ChatGPT.',
  submitted: 'Envoi effectué. En attente de ChatGPT.',
  generated: 'Images générées',
}
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const idle = {state: 'ready', text: ''}
let jobs, tabLimit, pausedUntil=0, orphans={}
const validTabLimit=n=>Number.isInteger(n)&&n>=1&&n<=10
const probeRetries=new Map()
// 16/12/2026 : one slow page held the whole queue for 5 minutes. The tab is brought forward at 20 s, reloaded at 60 s,
// replaced at 150 s. A sign-in or verification page is different: the queue waits for the user instead of failing robe after robe.
const editorNudge=20000, editorReload=60000, editorTimeout=150000
// A robe interrupted before its message left has sent nothing: it starts again by itself in a new tab, three tries in all.
const maxTries=3
const limitPause=1800000
const waitingText={
  login:'Connecte-toi à ChatGPT dans l’onglet ouvert : la file reprend toute seule ensuite.',
  verification:'ChatGPT demande une vérification dans l’onglet ouvert. Termine-la : la file reprend toute seule ensuite.',
}
// A sent chat with no result after 30 minutes keeps its tab and its watcher (a late result is still deposited)
// but stops holding a slot: one chat that never ends must not freeze every other robe.
const stallAfter=1800000
// A watched chat that still has not delivered after 45 minutes frees its tab for good (13/12/2026: 8 robes held all 4 tabs for 5 hours).
const resultTimeout=2700000
// After a browser restart only the receipt of a sent robe remains. Its chat is reopened by Stock Vinted; if nothing could
// take it back within an hour of use, the robe is free again instead of waiting for ever.
const orphanTimeout=3600000,orphanKey='photoOrphans'
const stalled=job=>!!(job?.watching&&job.watchSince&&Date.now()-job.watchSince>stallAfter)
// Coupe-circuit (25/12/2026). Quand ChatGPT ne livre plus rien (page changée, panne), chaque robe gardait sa place 30 minutes puis
// la suivante partait : toute la liste « À préparer » dépensait deux images par robe pour rien. Deux robes de suite sans aucune
// photo 30 minutes après leur envoi arrêtent la file : elle n'envoie plus qu'une robe d'essai par heure. Un dépôt réussi, même
// tardif, ou « Reprendre la file » sur Stock Vinted, la relance. Gardé hors session : un redémarrage de Chrome ne l'efface pas.
// Trois erreurs ChatGPT de suite (bandeau « une erreur s'est produite ») arrêtent aussi la file, avec un essai au bout de 15 minutes.
// Limite d'images atteinte : la pause passe de 30 minutes à 1 h puis 2 h tant que la limite revient, au lieu d'user un essai
// par robe toutes les 30 minutes.
const dryLimit=2,dryProbe=3600000,errorLimit=3,errorProbe=900000,dryKey='photoDry'
const dryNone={count:0,errors:0,limits:0,halted:false,probeAt:0}
let dry={...dryNone}
const setDry=async next=>{dry=next;await chrome.storage.local.set({[dryKey]:next})}
const clearDry=async()=>{if(dry.count||dry.errors||dry.limits||dry.halted)await setDry({...dryNone})}
const noImageText='ChatGPT a répondu sans image (refus ou question). Ouvre ce chat pour lire sa réponse, puis autorise un nouvel envoi si tu veux réessayer.'
const seenText='ChatGPT a produit des images pour cette robe, mais elles n’ont pas pu être déposées en 45 minutes (photo manquante, en trop ou collage). '+
  'Ouvre ce chat : si les photos sont bonnes, dépose-les à la main ; sinon autorise un nouvel envoi.'
let pending = Promise.resolve(), nextProbe = 0

// Tab creation, claims and state changes must stay ordered, when several articles start together.
function transaction(fn) {
  const result = pending.then(async () => {
    if(!jobs){
      const stored=await chrome.storage.session.get([sessionKey,'photoTabLimit','photoPausedUntil',orphanKey])
      jobs=stored[sessionKey]||{}
      orphans=stored[orphanKey]||{}
      tabLimit=validTabLimit(stored.photoTabLimit)?stored.photoTabLimit:4
      pausedUntil=Number(stored.photoPausedUntil)||0
      const kept=(await chrome.storage.local.get(dryKey))[dryKey]
      if(kept&&typeof kept==='object')dry={count:Number(kept.count)||0,errors:Number(kept.errors)||0,limits:Number(kept.limits)||0,halted:kept.halted===true,probeAt:Number(kept.probeAt)||0}
    }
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

const closeTab=async tab=>{
  if(!Number.isInteger(tab))return
  try{await chrome.tabs.remove(tab)}catch{/* Already closed. */}
}
const forgetReceipt=id=>chrome.storage.local.remove(receiptKey(id))
function publicStatus(job) {
  if(job?.state==='running' && !Number.isInteger(job.tab) && Date.now()<pausedUntil)
    return {state:'running',attention:true,text:'Limite ChatGPT atteinte. Reprise automatique à '+new Date(pausedUntil).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+'.'}
  if(job?.state==='running' && !Number.isInteger(job.tab) && dry.halted)
    return {state:'running',attention:true,halted:true,text:'ChatGPT n’a livré aucune photo pour les dernières robes envoyées : la file est arrêtée pour ne pas dépenser d’images pour rien. '+
      'Une seule robe d’essai part de temps en temps'+(dry.probeAt>Date.now()?' (prochaine à '+new Date(dry.probeAt).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+')':'')+'. Elle repart seule dès qu’une robe est déposée.'}
  return job ? {state: job.state, text: job.text, ...(job.waiting?{attention:true}:{}), ...(job.again?{again:true}:{}), ...((job.path||job.candidatePath) ? {url: chatOrigin + (job.path||job.candidatePath)} : {}), ...((job.detached||job.sourceLost)&&!job.deposited ? {needsDepositRecovery:true} : {}), ...(job.deposited ? {deposited:job.deposited} : {}), ...(job.deposit?{pendingDeposit:true}:{}), ...(stalled(job)?{stalled:true}:{})} : idle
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
const writeReceipt = (id, state, path, attemptId,deposited,candidatePath=jobs?.[id]?.candidatePath,reference=jobs?.[id]?.deposit?.reference) => chrome.storage.local.set({[receiptKey(id)]: {state, at: Date.now(), ...(reference?{reference}:{}), ...(deposited?{deposited}:{}), ...(!path && candidatePath?{candidatePath}:{}), ...(path ? {path} : {}), ...(attemptId ? {attemptId} : {})}})

async function finish(id, job, state, text, reason, advance = true, extra = {}) {
  if (state === 'check' || state === 'sent') {
    const receipt = await readReceipt(id)
    if (receipt?.state === 'sent' && state !== 'sent') {state = 'sent'; text = receiptText.sent}
    if (receipt?.state !== state) await writeReceipt(id, state)
  }
  const status = {state, text, attemptId: job.attemptId, ...extra}
  const outcome = state === 'sent' || state === 'prepared' ? 'ok' : state
  await trace(job, 'finish', outcome, reason ? {reason} : {}, state)
  await save(id, status)
  release(job)
  if (advance) await advanceQueues()
  return status
}

// Only for a robe whose message has certainly not left: its preparation starts again from zero, behind the others.
async function retry(id, job, text, reason, advance = true, keepTab = false) {
  const tries = (job.tries || 1) + 1
  if (tries > maxTries) return finish(id, job, 'error', text, reason, advance, {again: true})
  await trace(job, 'run', 'changed', {reason: reason || 'auto_retry'})
  const {tab, tabOpened, claimedBy, activity, authorized, nudged, waiting, back, ...rest} = job
  const next = {...rest, tries, queued: Date.now(), notBefore: Date.now() + 2000 * tries, text: ('Nouvel essai automatique (' + tries + ' sur ' + maxTries + '). ' + text).slice(0, 600)}
  // Saved before the tab is closed: its closure must not be read as the user's decision.
  await save(id, next)
  if (!keepTab) await closeTab(tab)
  if (advance) await advanceQueues()
  return publicStatus(next)
}
// The Stock Vinted page that supplies the photos is gone. An unsent robe goes back to « À préparer » without an error:
// the next page takes it again. A robe already authorized no longer needs that page to send.
async function sourceGone(id, job, reason) {
  if (job.authorized) return save(id, {...job, sourceLost: true})
  await trace(job, 'finish', 'closed', {reason}, 'error')
  await save(id, null)
  await closeTab(job.tab)
}

async function reconcile(id, receipt) {
  const job = jobs[id]
  // Earlier versions asked to check a chat in which nothing had been sent. The journal proves it: the robe is free again.
  if (receipt?.state === 'check' && !job && !receipt.path && !receipt.candidatePath && await stockPhotoDiagnostics.neverSent(id, jobs).catch(() => false)) {
    await forgetReceipt(id)
    return job
  }
  if (!receipt || job?.timedOut) return job
  if (receipt.timedOut && !job) return {state:'check',text:receipt.note==='no_image'?noImageText:seenText,timedOut:true,...(receipt.path?{path:receipt.path}:{}),...(receipt.attemptId?{attemptId:receipt.attemptId}:{})}
  if (receipt.state === 'sending' && job?.authorized && Date.now() - receipt.at < 120000) return job
  if (job?.watching && ['submitted','sent','check','sending'].includes(receipt.state)) return job
  const state = ['sent','generated'].includes(receipt.state) ? receipt.state : 'check'
  if (job?.state === state) return job
  if (job?.state === 'running') return finish(id, job, state, receiptText[state])
  // A deposited robe is finished: nothing to resume.
  const detached=state==='sent'&&!receipt.deposited||!!receipt.attemptId&&state!=='generated'&&!receipt.deposited
  if(detached){
    if(!orphans[id]){orphans={...orphans,[id]:Date.now()};await chrome.storage.session.set({[orphanKey]:orphans})}
    else if(state==='sent'&&Date.now()-orphans[id]>orphanTimeout){
      const {[id]:seen,...rest}=orphans
      orphans=rest
      await chrome.storage.session.set({[orphanKey]:orphans})
      await forgetReceipt(id)
      const lost={state:'error',text:'Le navigateur a redémarré pendant cette génération et ses photos n’ont pas été retrouvées. Relance la robe.',
        ...(receipt.attemptId?{attemptId:receipt.attemptId}:{}),...(receipt.path?{path:receipt.path}:{}),timedOut:true}
      await trace(lost,'generation','timeout',{reason:'result_timeout'},'error')
      await save(id,lost)
      return lost
    }
  }
  return {state, detached, text: receiptText[state], path: receipt.path,candidatePath:receipt.candidatePath, attemptId:receipt.attemptId,deposited:receipt.deposited}
}

// The tab the user was on before this chat took the foreground; a chat of the queue hands over its own origin.
async function activeTab(windowId) {
  try {
    const id = (await chrome.tabs.query({active: true, windowId}))[0]?.id
    const chat = Object.values(jobs).find(job => job.tab === id)
    return chat ? chat.back : id
  } catch { return undefined }
}
// Text typed while a chat is in front lands in ChatGPT: give the screen back as soon as the message has left.
async function giveBack(job) {
  if (!Number.isInteger(job.back)) return
  try { if ((await chrome.tabs.get(job.tab)).active) await chrome.tabs.update(job.back, {active: true}) } catch { /* The user closed or moved it. */ }
}

// Open the destination only when this job can prepare it. Background tabs that
// have never loaded ChatGPT cannot restore or write another job's shared draft.
async function advanceWindow(windowId) {
  if(Date.now()<pausedUntil)return
  const held=Object.values(jobs).filter(job=>Number.isInteger(job.tab)&&(job.watching||job.state==='running'))
  // File arrêtée par le coupe-circuit : une robe d'essai par heure, jamais pendant qu'une autre est encore attendue.
  if(dry.halted&&(Date.now()<dry.probeAt||held.some(job=>!stalled(job))))return
  // Stalled chats free their slots, at most one extra round of tabs: a general outage does not open tabs without end.
  const occupied=held.length-Math.min(held.filter(stalled).length,tabLimit)
  if(occupied>=tabLimit)return
  const running = Object.entries(jobs).filter(([,job]) => job.state === 'running' && job.windowId === windowId)
  if (running.some(([,job]) => Number.isInteger(job.tab))) return
  // Session storage sorts its keys: the order of the queue is kept in the jobs themselves.
  const next = running.filter(([,job]) => !(job.notBefore > Date.now())).sort((a, b) => (a[1].queued || 0) - (b[1].queued || 0))
  for (const [id, job] of next) {
    let tab
    const back = await activeTab(windowId)
    try {
      tab = await chrome.tabs.create({url: chatOrigin + '/', active: true, windowId})
      const {nudged, waiting, ...rest} = job
      await save(id, {...rest, tab: tab.id, tabOpened: Date.now(), ...(Number.isInteger(back) ? {back} : {}), text: 'Préparation du chat. Si ChatGPT demande une connexion, termine-la dans cet onglet.'})
      await trace(job, 'tab', 'ok')
      if(dry.halted)await setDry({...dry,probeAt:Date.now()+(dry.count>=dryLimit?dryProbe:errorProbe)})
      return
    } catch {
      await closeTab(tab?.id)
      await finish(id, job, 'error', 'Impossible d’ouvrir ChatGPT.', 'tab_open_failed', false)
    }
  }
}

async function advanceQueues(){
  const windows=new Set(Object.values(jobs).filter(j=>j.state==='running').map(j=>j.windowId))
  for(const windowId of windows)await advanceWindow(windowId)
}

// « À vérifier » is kept for a robe whose message may really have left.
async function interrupt(id, job, message, reason, advance = true) {
  return job.authorized ? finish(id, job, 'check', message, reason, advance) : retry(id, job, message, reason, advance)
}
// ChatGPT may hold back its pictures in a hidden tab: after 5 minutes without a saved view, the chat is shown once for
// 20 seconds, never while another robe is being prepared in that window.
async function showSlowChat(id, job) {
  if (job.shown === 'done') return
  if (job.shown) {
    if (Date.now() - job.shown < 20000) return
    await save(id, {...job, shown: 'done'})
    return giveBack(job)
  }
  if (Date.now() - job.watchSince < 300000 || Object.keys(job.deposit?.photos || {}).length ||
      Object.values(jobs).some(j => j.state === 'running' && Number.isInteger(j.tab) && j.windowId === job.windowId)) return
  const back = await activeTab(job.windowId)
  if (back === job.tab) return save(id, {...job, shown: 'done'})
  await save(id, {...job, shown: Date.now(), ...(Number.isInteger(back) ? {back} : {})})
  try { await chrome.tabs.update(job.tab, {active: true}) } catch { /* Closed: handled by onRemoved. */ }
}
async function wakeEditor(id, job) {
  if (job.waiting) return
  const age = Date.now() - job.tabOpened, step = job.nudged || 0
  if (age > editorTimeout) return retry(id, job, 'ChatGPT n’a pas affiché la zone de message.', 'editor_timeout', false)
  if (!(age > editorNudge && step < 1 || age > editorReload && step < 2)) return
  let page
  try { page = await chrome.tabs.get(job.tab) } catch { /* Its closure is handled by onRemoved. */ }
  // The address is only readable on chatgpt.com: a loaded page without one is the sign-in page.
  if (page && page.status === 'complete' && !page.url) return save(id, {...job, waiting: 'login', text: waitingText.login})
  await save(id, {...job, nudged: step + 1})
  try {
    if (step < 1) await chrome.tabs.update(job.tab, {active: true})
    else await chrome.tabs.reload(job.tab)
  } catch { /* Replaced at the final delay. */ }
}

const observerFiles=['thread.js','transcript.js','deposit.js','result.js']
async function wakeWatcher(job){
  try{
    if(await chrome.tabs.sendMessage(job.tab,{type:'photo-result-probe',attemptId:job.attemptId},{frameId:0})===true)return
    if(!chrome.scripting)return
  }catch{}
  const now=Date.now()
  if(now<(probeRetries.get(job.tab)||0))return
  probeRetries.set(job.tab,now+30000)
  try{
    const tab=await chrome.tabs.get(job.tab)
    const url=new URL(tab.url)
    if(url.origin!==chatOrigin||!conversation(url.pathname)||tab.status==='loading')return
    if(tab.discarded){await chrome.tabs.reload(job.tab);return}
    await chrome.scripting.executeScript({target:{tabId:job.tab,frameIds:[0]},files:observerFiles})
  }catch{/* A closed or navigating tab is reconciled on the next status read. */}
}

async function recoverDeposit(req,sender){
  const receipt=await readReceipt(req.id)
  let path=conversation(receipt?.path)
  const candidatePath=conversation(receipt?.candidatePath)
  let matchedConversation=!!path
  if(!uuid(receipt?.attemptId)||!['sent','submitted','check'].includes(receipt.state))throw Error('Aucun chat enregistré à reprendre pour cette annonce.')
  if(!uuid(req.reference)||!uuid(req.token)||typeof req.sku!=='string'||!req.sku||!Number.isInteger(req.minimum)||req.minimum<0||req.minimum>20)
    throw Error('Autorisation de dépôt incomplète.')
  // The chat ends with the marker of its own launch: a later grant of the same robe would never recognise it.
  if(receipt.reference&&receipt.reference!==req.reference)throw Error('Cette autorisation correspond à une autre tentative.')
  const prior=jobs[req.id]
  if(prior?.deposit&&(prior.deposit.reference!==req.reference||prior.deposit.token!==req.token))throw Error('Cette autorisation correspond à une autre tentative.')
  if(prior?.state==='running'||prior?.deposit?.committed)throw Error('Cette annonce est déjà en cours de traitement.')
  const tabs=await chrome.tabs.query({url:chatOrigin+'/*'})
  if(!path){
    const candidates=tabs.filter(tab=>tab.url&&conversation(new URL(tab.url).pathname)&&
      !Object.entries(jobs).some(([id,j])=>id!==req.id&&j.tab===tab.id&&(j.watching||j.state==='running')))
    const matches=await Promise.all(candidates.map(async tab=>{
      const target={tabId:tab.id,frameIds:[0]}
      try{
        await chrome.scripting.executeScript({target,files:['transcript.js']})
        const [proof]=await chrome.scripting.executeScript({target,func:async job=>
          await globalThis.stockPhotoTranscript.belongs(job)?location.pathname:null,args:[{sku:req.sku,reference:req.reference}]})
        return conversation(proof?.result)
      }catch{return ''}
    }))
    const paths=[...new Set(matches.filter(Boolean))]
    matchedConversation=paths.length===1
    if(!paths.length && candidatePath && !req.openExistingOnly)paths.push(candidatePath)
    if(paths.length!==1)throw Error('Recherche du chat de cette annonce dans les onglets ouverts. Le dépôt reprendra dès que le message portant son repère sera retrouvé.')
    path=paths[0]
  }
  const matching=tabs.filter(tab=>tab.url&&stockPhotoThread.id(new URL(tab.url).pathname)===stockPhotoThread.id(path))
  let tab=matching.find(t=>t.id===prior?.tab)||matching.find(t=>t.windowId===sender.tab.windowId)||matching[0]
  if(tab && Object.entries(jobs).some(([id,j])=>id!==req.id&&j.tab===tab.id&&(j.watching||j.state==='running')))throw Error('Cet onglet suit déjà une autre annonce.')
  // After a browser restart the chat of a sent robe is reopened by itself, unless the user closed that tab.
  const held=Object.values(jobs).filter(j=>Number.isInteger(j.tab)&&(j.watching||j.state==='running')).length
  if(!tab&&req.openExistingOnly&&!(receipt.path&&!receipt.closed&&held<tabLimit))throw Error('Rouvre la conversation de cette annonce pour reprendre son dépôt.')
  if(!tab)tab=await chrome.tabs.create({url:chatOrigin+path,active:false,windowId:sender.tab.windowId})
  const following=prior?.watching && prior.tab===tab.id && prior.attemptId===receipt.attemptId
  const next={...prior,dry:true,sourceLost:false,state:following?prior.state:'sent',text:following?prior.text:'Reprise du dépôt depuis le chat enregistré.',attemptId:receipt.attemptId,path,
    tab:tab.id,windowId:tab.windowId,sourceTab:sender.tab.id,sourceDocument:sender.documentId,sku:req.sku,watching:true,verified:matchedConversation,
    deposit:prior?.deposit||{reference:req.reference,minimum:req.minimum,sku:req.sku,token:req.token,photos:{}}}
  await save(req.id,next)
  // A tab already open during the extension update has no current content script.
  // A newly opened conversation resumes via its document_idle content script.
  if(matching.length)await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},files:observerFiles})
  return publicStatus(next)
}

// Runs on every status read and once a minute, even when Stock Vinted shows another screen.
async function expireStale() {
  let changed = false
  for (const [id, job] of Object.entries(jobs)) {
    if (job.watching && !job.watchSince) {await save(id, {...job, watchSince: Date.now()}); continue}
    const late = job.watching && !job.deposited && Date.now() - job.watchSince > resultTimeout
    // Envoyée depuis 30 minutes, aucune photo : comptée une seule fois. La deuxième de suite arrête la file.
    if (job.watching && !job.dry && !job.deposited && !job.deposit?.committed && (late || ['sent','submitted'].includes(job.state) && stalled(job))) {
      const count=dry.count+1, halt=count>=dryLimit&&!dry.halted
      changed = true
      await save(id, {...job, dry: true})
      await trace(job, 'generation', 'blocked', {reason: halt?'queue_halted':'no_result'}, job.state)
      await setDry({...dry, count, halted: dry.halted||halt, probeAt: halt?Date.now()+dryProbe:dry.probeAt})
      if (!late) continue
    }
    if (late) {
      changed = true
      // Photos déjà enregistrées sur Stock Vinted, il ne manquait que la fin : la robe est terminée.
      if (job.deposit?.committed) {
        await writeReceipt(id, 'generated', job.path, job.attemptId, job.deposit.committed)
        await trace(job, 'generation', 'ok', {reason: 'deposit_confirmed', observed: job.deposit.committed}, 'generated')
        await save(id, {state: 'generated', text: receiptText.generated, attemptId: job.attemptId, ...(job.path ? {path: job.path} : {}), deposited: job.deposit.committed})
        continue
      }
      await trace(job, 'generation', 'timeout', {reason: 'result_timeout'}, 'error')
      // Des images existent dans ce chat : les redemander en dépenserait deux de plus. La robe attend « à vérifier »,
      // reçu gardé : ni un rechargement de Stock Vinted ni un redémarrage de Chrome ne la renvoient.
      if (job.seen || Object.keys(job.deposit?.photos || {}).length) {
        await chrome.storage.local.set({[receiptKey(id)]: {state: 'check', at: Date.now(), timedOut: true, ...(job.path ? {path: job.path} : {}), ...(job.attemptId ? {attemptId: job.attemptId} : {})}})
        await save(id, {state: 'check', text: seenText, attemptId: job.attemptId, ...(job.path ? {path: job.path} : {}), timedOut: true})
        continue
      }
      // Without its receipt the robe can really be launched again, and no automatic recovery brings it back here.
      await forgetReceipt(id)
      await save(id, {state: 'error', text: 'ChatGPT n’a pas livré les photos de cette robe en 45 minutes (photos manquantes, en trop ou collage). Vérifie ce chat puis relance la robe.',
        attemptId: job.attemptId, ...(job.path ? {path: job.path} : {}), timedOut: true})
      continue
    }
    if (job.watching) await showSlowChat(id, job)
    if (job.state !== 'running') continue
    if (Number.isInteger(job.tab) && !job.claimedBy && job.tabOpened) {
      if (await wakeEditor(id, job)) changed = true
    } else if (job.claimedBy && job.activity && Date.now() - job.activity > 240000) {
      changed = true
      await interrupt(id, job, 'Le chat ne répond plus. Vérifie le brouillon de cette robe.', 'chat_stalled', false)
    }
  }
  return changed
}
chrome.alarms?.create('photo-watchdog', {periodInMinutes: 1})
chrome.alarms?.onAlarm.addListener(alarm => {
  if (alarm.name !== 'photo-watchdog') return
  // Always advance: a chat turning stalled frees a slot without changing any job.
  transaction(async () => {await expireStale(); await advanceQueues()}).catch(() => {})
})

async function stockRequest(req, sender) {
  if (req?.action === 'diagnostics') return stockPhotoDiagnostics.list(req, jobs)
  if (req?.action === 'ack-diagnostics') return stockPhotoDiagnostics.acknowledge(req.receipts, jobs)
  // « Reprendre la file » : l'utilisateur a vérifié ChatGPT, la file repart à plein régime.
  if (req?.action === 'resume-queue') {
    const was=dry.halted
    await clearDry()
    if(was)await trace(Object.values(jobs).find(j=>j.attemptId),'generation','ok',{reason:'queue_resumed'})
    await advanceQueues()
    return {resumed:was}
  }
  if (req?.action === 'status') {
    if (!Array.isArray(req.ids) || req.ids.length > 100 || !req.ids.every(uuid)) throw Error('Sélection incorrecte.')
    const windows = new Set()
    const probe=Date.now()>=nextProbe
    if(probe)nextProbe=Date.now()+3500
    await expireStale()
    for (const [id, job] of Object.entries(jobs)) {
      if(probe && job.watching)void wakeWatcher(job)
      if (job.state === 'running') windows.add(job.windowId)
      if (job.watching && !job.sourceLost && job.sourceTab === sender.tab.id && job.sourceDocument !== sender.documentId) {
        // Stock Vinted was refreshed while the chat generates. Its grants are kept by the browser.
        await save(id, {...job, sourceDocument: sender.documentId})
      } else if (job.state === 'running' && job.sourceTab === sender.tab.id && job.sourceDocument !== sender.documentId) {
        if (job.authorized) await save(id, {...job, sourceDocument: sender.documentId})
        else await sourceGone(id, job, 'source_reloaded')
      }
    }
    for (const windowId of windows) await advanceWindow(windowId)
    const receipts = await chrome.storage.local.get(req.ids.map(receiptKey))
    const result = {}
    for (const id of req.ids) result[id] = publicStatus(await reconcile(id, receipts[receiptKey(id)]))
    return result
  }
  if (!uuid(req?.id)) throw Error('Identifiant de robe incorrect.')
  if (req.action === 'recover-deposit')return recoverDeposit(req,sender)
  if (req.action === 'run' && req.autoSend !== true) throw Error('Actualise Stock Vinted pour autoriser l’envoi automatique.')
  const job = await reconcile(req.id, await readReceipt(req.id))
  if (req.action === 'confirm-generated') {
    if (!job || !['check','sent','submitted','generated'].includes(job.state)) throw Error('Aucun envoi à confirmer.')
    const last=job.attemptId || (await stockPhotoDiagnostics.list({taskId:req.id,limit:1},jobs)).attempts[0]?.attemptId
    if(job.deposit&&!job.deposit.committed)throw Error('Le dépôt automatique attend encore les fichiers dans ChatGPT.')
    const next={state:'generated',text:receiptText.generated,path:job.path,attemptId:last}
    await writeReceipt(req.id,'generated',next.path,last)
    await trace({...job,attemptId:last},'generation','ok',{reason:'operator_confirmed'},'generated')
    await save(req.id,next)
    await advanceQueues()
    return publicStatus(next)
  }
  if (req.action === 'reset') {
    if (job?.state === 'running' && job.authorized || job?.state==='submitted') throw Error('Le message de cette robe est en train de partir. Réessaie dans un instant.')
    if (job?.state === 'running') await trace(job, 'finish', 'closed', {reason: 'operator_stopped'}, 'error')
    await save(req.id, null)
    if (job?.state === 'running') {release(job); await closeTab(job.tab)}
    await chrome.storage.local.remove(receiptKey(req.id))
    await advanceQueues()
    return idle
  }
  if (req.action !== 'run' || !uuid(req.token) || !['high', 'extra', 'medium'].includes(req.mode) ||
      !Number.isInteger(req.count) || req.count < 2 || req.count > 200 ||
      typeof req.prompt !== 'string' || !req.prompt.trim() || req.prompt.length > 100000) throw Error('Données de préparation incorrectes.')
  if(req.deposit&&(!Number.isInteger(req.deposit.minimum)||req.deposit.minimum<0||req.deposit.minimum>20||!uuid(req.deposit.reference)||typeof req.deposit.sku!=='string'||!req.deposit.sku||
      !req.prompt.includes('Référence de suivi : '+req.deposit.sku+'.')||!req.prompt.includes('Repère de génération : '+req.deposit.reference+'.')))throw Error('Attribution du dépôt incorrecte.')
  const source = {sourceTab: sender.tab.id, sourceDocument: sender.documentId, token: req.token}
  if (job && !['error', 'blocked'].includes(job.state)) {
    if (job.token !== req.token) release(source)
    return publicStatus(job)
  }
  const limit=req.tabLimit===undefined?4:req.tabLimit
  if(!validTabLimit(limit))throw Error('Choisis entre 1 et 10 onglets ChatGPT.')
  // Older sites submit a batch of four without a limit. New sites may queue
  // a batch while the previous chats are generating in another window.
  if(req.tabLimit===undefined&&Object.values(jobs).filter(j=>j.state==='running').length>=4)
    throw Error('Quatre chats sont déjà en préparation.')
  if(limit!==tabLimit){
    await chrome.storage.session.set({photoTabLimit:limit})
    tabLimit=limit
  }
  // Even a claim received during tabs.create waits for this transaction to persist the association.
  const attemptId = await stockPhotoDiagnostics.start(req.id, req, jobs).catch(() => null)
  const assigned = {...source,...(req.deposit?{deposit:{reference:req.deposit.reference,sku:req.deposit.sku,minimum:req.deposit.minimum,token:req.token,photos:{}}}:{}), windowId: sender.tab.windowId, attemptId, autoSend: true, mode: req.mode, count: req.count, prompt: req.prompt,
    state: 'running', queued: Date.now(), text: 'En attente du prochain envoi.'}
  await save(req.id, assigned)
  await advanceWindow(assigned.windowId)
  return publicStatus(jobs[req.id])
}

function assignedTo(tab) {
  return Object.entries(jobs).find(([, job]) => job.state === 'running' && job.tab === tab)
}

const conversation = stockPhotoThread.path
const pauseMessages = {
  wrong_finish_marker:'Le FINI affiché correspond à une autre tentative. Dépôt suspendu.',
  other_sku:'Une autre référence est affichée. Le suivi reprend si cette robe réapparaît.',
  other_thread:'Une autre conversation est affichée. Le suivi reste ouvert pour cette robe.',
  route_pending:'En attente de la conversation de cette robe.',
  generation_error:'ChatGPT signale une erreur. Le suivi reste ouvert si les images apparaissent.',
}
function tracking(id, job) {
  return {id, attemptId:job.attemptId,messageId:job.messageId,...(job.deposit?{reference:job.deposit.reference,minimum:job.deposit.minimum}:{}), sku:job.sku || job.prompt?.match(/Référence de suivi\s*:\s*([\w-]+)\./i)?.[1], state:job.state, path:job.path || '', verified:!!job.verified, generationActive:!!job.generationActive}
}
async function resultRequest(req, sender, path) {
  const match=Object.entries(jobs).find(([,j])=>j.tab===sender.tab.id && (j.watching || (j.state==='running' && j.authorized)))
  if (!match) {
    if (req.action==='resume-result') return null
    throw Error('Aucun envoi à suivre dans cet onglet.')
  }
  const [id,job]=match
  const info=tracking(id,job),sameDoc=job.claimedBy===sender.documentId
  if(req.action==='resume-result'){
    if(job.watching && job.deposit && path && job.verified && stockPhotoThread.id(path)===stockPhotoThread.id(job.path) && !sameDoc)
      await save(id,{...job,claimedBy:sender.documentId})
    return job.watching || path ? info : null
  }
  if(req.action==='photo-observation'){
    if(req.id!==id||req.attemptId!==job.attemptId||!job.watching||!sameDoc||!job.deposit)return null
    const messages={route_pending:'En attente du lien de la conversation ChatGPT.',prompt_identity_pending:'Recherche du message de cette annonce dans ChatGPT.',
      result_files_pending:'En attente des images dans la réponse de cette annonce.',result_verify_pending:'Images repérées. Vérification de la fin de génération.',completion_marker:'FINI reconnu pour cette annonce.',series_visible:'Série de photos repérée dans ChatGPT.',result_read_error:'Lecture de la réponse interrompue. Reprise automatique en cours.'}
    if(!Object.hasOwn(messages,req.reason))return null
    // Des images ont été vues dans ce chat : retenu pour ne jamais les redemander toutes seules.
    const sees=['result_verify_pending','series_visible','completion_marker'].includes(req.reason)||Number(req.observed)>0
    if(job.text!==messages[req.reason]||sees&&!job.seen){
      await save(id,{...job,text:messages[req.reason],...(sees?{seen:true}:{})})
    }
    await trace(job,'generation','start',{reason:req.reason,present:req.present,match:req.match,observed:req.observed,expected:req.expected,busy:req.busy,
      replyCount:req.replyCount,candidates:req.candidates,userSeen:req.userSeen,foreground:req.foreground,
      imageNodes:req.imageNodes,canvasNodes:req.canvasNodes,frameNodes:req.frameNodes,viewButtons:req.viewButtons},job.state)
    return true
  }
  if (req.action==='photo-clicked' && !sameDoc) throw Error('Ce document ne peut pas déclarer ce clic.')
  if (req.action==='photo-result' && (req.id!==id || req.attemptId!==job.attemptId || !['sent','generated','check','paused','stopped','failed'].includes(req.stage) ||
    (!sameDoc && req.stage!=='paused' && !(path && (stockPhotoThread.id(job.path)===stockPhotoThread.id(path) || req.matched===true))))) throw Error('Résultat sans envoi correspondant.')
  if(req.stage==='paused' || req.stage==='stopped') {
    const stopped=req.stage==='stopped'
    const reason=stopped?'operator_stopped':req.reason
    if(!stopped&&!Object.hasOwn(pauseMessages,reason))throw Error('Motif de suivi inconnu.')
    const text=stopped?'Génération arrêtée dans cet onglet.':pauseMessages[reason]
    if(job.state==='check' && job.text===text)return info
    await writeReceipt(id,'check',job.path,job.attemptId)
    await trace(job,'generation','check',{reason},'check')
    const next={state:'check',text,attemptId:job.attemptId,path:job.path}
    if(!stopped)Object.assign(next,{...(job.deposit?{deposit:job.deposit}:{}),...(job.sourceLost?{sourceLost:true}:{}),...(job.watchSince?{watchSince:job.watchSince}:{}),...(job.shown?{shown:job.shown,back:job.back}:{}),watching:true,tab:job.tab,windowId:job.windowId,claimedBy:job.claimedBy,
      sourceTab:job.sourceTab,sourceDocument:job.sourceDocument,sku:info.sku,verified:job.verified,messageId:job.messageId,generationActive:job.generationActive})
    await save(id,next)
    if(!job.watching)release(job)
    if(stopped||!job.watching)await advanceQueues()
    return tracking(id,next)
  }
  if(req.stage==='failed'){
    // ChatGPT itself gave up on this message: no image will come, the slot and the robe are released.
    const limited=req.reason==='usage_limit'
    if(req.reason==='no_image'){
      // Réponse en texte seul : la renvoyer toute seule donnerait la même réponse. Le reçu est gardé, la robe attend
      // « à vérifier ». Deux de suite arrêtent la file comme deux robes sans photo (page ChatGPT changée ?).
      await trace(job,'generation','error',{reason:'no_image'},'check')
      await chrome.storage.local.set({[receiptKey(id)]:{state:'check',at:Date.now(),timedOut:true,note:'no_image',...(job.path?{path:job.path}:{}),...(job.attemptId?{attemptId:job.attemptId}:{})}})
      if(!job.dry){
        const count=dry.count+1,halt=count>=dryLimit&&!dry.halted
        await setDry({...dry,count,halted:dry.halted||halt,probeAt:halt?Date.now()+dryProbe:dry.probeAt})
      }
      await save(id,{state:'check',text:noImageText,attemptId:job.attemptId,...(job.path?{path:job.path}:{}),timedOut:true})
      if(!job.watching)release(job)
      await closeTab(job.tab)
      await advanceQueues()
      return null
    }
    if(!limited&&req.reason!=='generation_error')throw Error('Motif d’échec inconnu.')
    await trace(job,'generation','error',{reason:req.reason},'error')
    await forgetReceipt(id)
    if(limited){
      pausedUntil=Date.now()+limitPause*2**Math.min(dry.limits,2)
      await chrome.storage.session.set({photoPausedUntil:pausedUntil})
      await setDry({...dry,limits:dry.limits+1})
    }else{
      const errors=dry.errors+1,halt=errors>=errorLimit&&!dry.halted
      await setDry({...dry,errors,halted:dry.halted||halt,probeAt:halt?Date.now()+errorProbe:dry.probeAt})
      if(halt)await trace(job,'generation','blocked',{reason:'queue_halted'},'error')
    }
    await save(id,{state:'error',again:true,attemptId:job.attemptId,...(job.path?{path:job.path}:{}),
      text:limited?'Limite ChatGPT atteinte : aucune photo produite pour cette robe.':'ChatGPT a signalé une erreur et n’a produit aucune photo.'})
    if(!job.watching)release(job)
    await closeTab(job.tab)
    await advanceQueues()
    return null
  }
  if(job.verified && job.path && stockPhotoThread.id(job.path)!==stockPhotoThread.id(path))throw Error('La conversation a changé.')
  const stage=req.action==='photo-clicked'?'submitted':req.stage
  if ((stage==='submitted' && job.watching) || (stage==='check' && job.state==='sent')) return info
  const next={...(stage==='submitted'&&Number.isInteger(job.back)?{back:job.back}:{}),...(job.candidatePath?{candidatePath:job.candidatePath}:{}),...(job.deposit?{deposit:job.deposit}:{}),...(job.sourceLost?{sourceLost:true}:{}),...(job.watchSince?{watchSince:job.watchSince}:{}),...(job.shown?{shown:job.shown,back:job.back}:{}),state:stage,text:receiptText[stage],watching:true,tab:job.tab,windowId:job.windowId,claimedBy:sender.documentId,
    messageId:req.matched&&path&&uuid(req.messageId)?req.messageId:job.messageId,
    sourceTab:job.sourceTab,sourceDocument:job.sourceDocument,attemptId:job.attemptId,sku:info.sku,path:(stage==='submitted'?'':path)||job.path,generationActive:!!job.generationActive || (sameDoc && req.generationActive===true),
    verified:!!job.verified || (stage!=='submitted' && !!path && (req.matched===true || (sameDoc && req.generationActive===true)))}
  const final=stage==='generated'
  if(final&&job.deposit&&!job.deposit.committed)throw Error('Le dépôt des images reste à confirmer par Stock Vinted.')
  // Persist completion and the conversation link before closing the original tab.
  await writeReceipt(id,stage,next.path,job.attemptId,final&&job.deposit?.committed)
  const reason=final?(['voice_returned','image_ready'].includes(req.reason)?req.reason:null):stage==='sent'?(req.matched?'user_message':'generation_started'):stage==='check'?'no_ack':null
  await trace(job,stage==='submitted'?'send':final?'generation':'ack',stage==='submitted'?'clicked':stage==='check'?'timeout':'ok',reason?{reason}:{},stage)
  await save(id,final?{state:stage,text:next.text,path:next.path,attemptId:job.attemptId,deposited:job.deposit?.committed}:next)
  // Des images sont arrivées : ChatGPT livre, le coupe-circuit se remet à zéro.
  if (final) await clearDry()
  if (!job.watching) release(job)
  if (stage==='sent') await giveBack(job)
  if (final && req.close===true && path && next.verified) {
    const ready=await chrome.tabs.sendMessage(sender.tab.id,{type:'photo-close-ready',attemptId:job.attemptId,path},{frameId:0,documentId:sender.documentId}).catch(()=>false)
    if (ready===true) {
      await chrome.tabs.remove(sender.tab.id).catch(()=>{})
      await trace(job,'finish','closed',{},stage)
    } else await trace(job,'finish','check',{present:true,match:false},stage)
  } else if (final) await trace(job,'finish','check',{present:req.close===true,match:false},stage)
  if(final||!job.watching)await advanceQueues()
  return tracking(id,next)
}

async function chatRequest(req, sender, afterClick) {
  const assignment = assignedTo(sender.tab.id)
  if (!assignment) {
    if (req.action === 'claim' || req.action === 'waiting') return null
    throw Error('Ce chat n’a plus de préparation en cours.')
  }
  const [id, job] = assignment
  if (afterClick && !job.authorized) throw Error('Aucun envoi autorisé dans ce document.')
  if (req.action === 'waiting') {
    if (job.claimedBy || !Object.hasOwn(waitingText, req.kind)) return null
    if (job.waiting !== req.kind) await save(id, {...job, waiting: req.kind, text: waitingText[req.kind]})
    return true
  }
  if (req.action === 'claim') {
    if (job.claimedBy) {
      if (job.claimedBy !== sender.documentId) {
        await interrupt(id, job, 'Le chat a été rechargé. Vérifie les éléments déjà ajoutés avant de reprendre.', 'chat_reloaded')
      }
      return null
    }
    await chrome.tabs.update(job.tab, {active: true})
    const {waiting, ...claimed} = job
    await save(id, {...claimed, claimedBy: sender.documentId, activity: Date.now(), text: 'Préparation du brouillon ChatGPT.'})
    await trace(job, 'editor', 'ok', {present: true})
    return {id, autoSend: job.autoSend === true, mode: job.mode, count: job.count, prompt: job.prompt}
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
  if (req.state === 'error' && req.unsent === true) {
    // The chat's own script never reached its click: the reservation protects nothing and is given back.
    if (job.authorized) await forgetReceipt(id)
    if (req.retry === true) return retry(id, job, req.text)
    return finish(id, job, 'error', req.text)
  }
  if (job.authorized && !['sent', 'check'].includes(req.state)) return finish(id, job, 'check', receiptText.check)
  if (req.state !== 'running') return finish(id, job, req.state, req.text)
  const next = {...job, activity: Date.now(), text: req.text}
  await save(id, next)
  return publicStatus(next)
}

async function depositRequest(req,sender,pathname){
  const get=()=>{
    const job=jobs[req.id],actual=conversation(pathname),path=conversation(req.path)
    if(actual&&stockPhotoThread.id(actual)!==stockPhotoThread.id(path))throw Error('La conversation a changé.')
    if(!job?.watching||!job.deposit||!path||!job.verified||job.tab!==sender.tab.id||
        job.claimedBy!==sender.documentId||job.attemptId!==req.attemptId||job.deposit.reference!==req.reference||
        stockPhotoThread.id(path)!==stockPhotoThread.id(job.path))throw Error('Cet onglet ne correspond plus à la préparation.')
    return job
  }
  const job=await transaction(get)
  if(req.action==='deposit-progress'){
    const text=String(req.text||'Dépôt des photos en cours.').slice(0,200)
    return transaction(async()=>{
      const current=get()
      if(current.text!==text){
        await save(req.id,{...current,state:'depositing',text,seen:true})
        await trace(current,'deposit',req.issue===true?'check':'start',{reason:req.reason,view:req.view,observed:req.observed,expected:req.expected},'depositing')
      }
      return true
    })
  }
  if(req.action==='deposit-cdn'){
    const url=new URL(req.url)
    if(url.protocol!=='https:'||url.port||url.username||url.password||!/(^|\.)oaiusercontent\.com$/.test(url.hostname))throw Error('Adresse de photo incorrecte.')
    const response=await fetch(url.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(30000)})
    if(!response.ok||Number(response.headers.get('content-length'))>32000000)throw Error('Fichier ChatGPT inaccessible.')
    const blob=await response.blob()
    if(!blob.size||blob.size>32000000)throw Error('Fichier ChatGPT trop volumineux.')
    const bytes=new Uint8Array(await blob.arrayBuffer())
    let raw=''
    for(let i=0;i<bytes.length;i+=32768)raw+=String.fromCharCode(...bytes.subarray(i,i+32768))
    return {base64:btoa(raw),mime:blob.type}
  }
  const send=async(operation,fields)=>{
    const data={type:'deposit',operation,token:job.deposit.token,id:req.id,reference:job.deposit.reference,...fields}
    const result=await chrome.tabs.sendMessage(job.sourceTab,data,{frameId:0})
    if(!result?.ok)throw Error(result?.error||'Rouvre Articles à préparer dans Stock Vinted pour reprendre le dépôt.')
    return result.value
  }
  if(req.action==='deposit-upload'){
    if(typeof req.digest!=='string'||!/^[a-f0-9]{64}$/.test(req.digest))throw Error('Empreinte de photo incorrecte.')
    if(job.deposit.photos[req.digest])return true
    if(Object.keys(job.deposit.photos).length>=20||!['image/png','image/webp','image/jpeg'].includes(req.mime)||
        typeof req.base64!=='string'||!req.base64.length||req.base64.length>4*Math.ceil(8000000/3))throw Error('Fichier photo incorrect.')
    const photo=await send('upload',{mime:req.mime,base64:req.base64})
    if(!photo?.path||!photo.size)throw Error('Enregistrement de la photo non confirmé.')
    return transaction(async()=>{
      const current=get(),photos={...current.deposit.photos,[req.digest]:photo}
      const count=Object.keys(photos).length
      await save(req.id,{...current,text:'Photos enregistrées sur Stock Vinted · '+count+(current.deposit.minimum?' / '+current.deposit.minimum:''),deposit:{...current.deposit,photos}})
      await trace(current,'deposit','ok',{reason:'view_saved',observed:count,expected:current.deposit.minimum||undefined},'depositing')
      return true
    })
  }
  const keys=req.digests
  // Fewer views than requested are accepted only after ChatGPT's FINI marker. Stock Vinted keeps any mismatch aside.
  if(!Array.isArray(keys)||!keys.length||(keys.length<(job.deposit.minimum||1)&&req.finished!==true)||keys.length>20||new Set(keys).size!==keys.length||
      keys.some(k=>typeof k!=='string'||!/^[a-f0-9]{64}$/.test(k)||!job.deposit.photos[k]))throw Error('La série de photos est incomplète.')
  if(job.deposit.committed)return job.deposit.committed
  const ack=await send('submit',{photos:keys.map(k=>job.deposit.photos[k])})
  if(!ack?.deposited||ack.count!==keys.length)throw Error('Les photos sont en attente de confirmation sur Stock Vinted.')
  // Un dépôt réussi prouve que ChatGPT livre : le coupe-circuit se remet à zéro et la file repart.
  return transaction(async()=>{const current=get();await save(req.id,{...current,deposit:{...current.deposit,committed:ack.count}});await trace(current,'deposit','ok',{reason:'deposit_confirmed',observed:ack.count},'depositing');
    const halted=dry.halted;await clearDry();if(halted)await advanceQueues();return ack.count})
}

async function handle(req, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
      !sender.documentId || !sender.url) throw Error('Document non autorisé.')
  const {origin, pathname} = new URL(sender.url)
  if (stockOrigins.includes(origin) && req?.type === 'stock') return transaction(() => stockRequest(req.request, sender))
  if (origin !== chatOrigin || req?.type !== 'chat') throw Error('Origine non autorisée.')
  if(['deposit-upload','deposit-submit','deposit-cdn','deposit-progress'].includes(req.action))return depositRequest(req,sender,pathname)
  const home = stockPhotoThread.home(pathname)
  // A submitted message may change the URL of the same ChatGPT document before its confirmation reaches us.
  const afterClick = conversation(pathname) &&
    (req.action === 'progress' && ['sent', 'check'].includes(req.state) ||
     req.action === 'diagnostic' && ['send', 'ack'].includes(req.step))
  if (['resume-result','photo-clicked','photo-result','photo-observation'].includes(req.action)) return transaction(()=>resultRequest(req,sender,conversation(req.path)||conversation(pathname)))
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

// Chrome can assign the conversation URL after the content document sent its first acknowledgement.
chrome.tabs.onUpdated?.addListener((tabId,change)=>{
  if(!change.url)return
  const url=new URL(change.url)
  const candidatePath=url.origin===chatOrigin&&conversation(url.pathname)
  if(!candidatePath)return
  transaction(async()=>{
    const match=Object.entries(jobs).find(([,j])=>j.tab===tabId && j.deposit && (j.watching||j.authorized) && !j.path && !j.candidatePath)
    if(!match)return
    const [id,job]=match
    await save(id,{...job,candidatePath})
    const receipt=await readReceipt(id)
    if(receipt&&!receipt.path)await chrome.storage.local.set({[receiptKey(id)]:{...receipt,candidatePath}})
  }).catch(()=>{})
})
chrome.tabs.onRemoved.addListener((tab, info) => {
  probeRetries.delete(tab)
  transaction(async () => {
    let changed=false
    for (const [id, job] of Object.entries(jobs)) {
      if (job.watching && job.sourceTab===tab && job.tab!==tab) {
        // The chat keeps its images. Any Stock Vinted tab of this browser resumes the deposit.
        changed=true
        await save(id,{...job,sourceLost:true,text:'Stock Vinted a été fermé. Le dépôt reprendra à la réouverture d’Articles à préparer.'})
        continue
      }
      if (job.watching && job.tab===tab) {
        changed=true
        await writeReceipt(id,'check',job.path,job.attemptId)
        if(!info?.isWindowClosing){
          const receipt=await readReceipt(id)
          await chrome.storage.local.set({[receiptKey(id)]:{...receipt,closed:true}})
        }
        await trace(job,'generation','check',{reason:'chat_closed'},'check')
        await save(id,{state:'check',text:'Onglet fermé avant la confirmation des images.',path:job.path,attemptId:job.attemptId})
        continue
      }
      if (job.state !== 'running' || (job.tab !== tab && job.sourceTab !== tab)) continue
      changed=true
      if (job.tab === tab) await finish(id, job, job.authorized ? 'check' : 'error', job.authorized ? 'L’onglet ChatGPT a été fermé pendant l’envoi.' : 'L’onglet ChatGPT a été fermé avant l’envoi. Rien n’est parti : relance la robe quand tu veux.', 'chat_closed', false)
      else await sourceGone(id, job, 'source_closed')
    }
    if(changed)await advanceQueues()
  }).catch(console.error)
})
