import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createContext, runInContext} from 'node:vm'
import {webcrypto} from 'node:crypto'

const script = await readFile(new URL('../extensions/chat-photo/background.js', import.meta.url), 'utf8')
const diagnostics = await readFile(new URL('../extensions/chat-photo/diagnostics.js', import.meta.url), 'utf8')
const thread = await readFile(new URL('../extensions/chat-photo/thread.js', import.meta.url), 'utf8')
const uid = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const run = n => ({type: 'stock', request: {action: 'run', autoSend: true, id: uid(n), token: uid(n + 50), count: 3, mode: 'extra', prompt: 'Fond et robe ' + n}})
const status = ids => ({type: 'stock', request: {action: 'status', ids: ids.map(uid)}})
const chat = (action, fields) => ({type: 'chat', action, ...fields})
const source = {url: 'https://vinted-stock.vercel.app/#alicia/preparations', id: 'installed', frameId: 0, documentId: 'site-a', tab: {id: 12, windowId: 9}}
const dest = (id, doc = 'chat-' + id) => ({...source, url: 'https://chatgpt.com/', documentId: doc, tab: {id, windowId: 9}})

function browser(onCreate, confirm = async () => ({ok: true, value: true})) {
  const state = {}, local = {}, opened = [], routed = [], closed = [], reloaded = [], pages = {}
  let listen, removed, activeTab
  const api = {
    runtime: {id: 'installed', getManifest: () => ({version:'1.0.4'}), onMessage: {addListener: fn => {listen = fn}}},
    storage: {session: {
      get: async () => structuredClone(state),
      set: async v => Object.assign(state, structuredClone(v)),
    }, local: {
      get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => k in local).map(k => [k, structuredClone(local[k])])),
      set: async v => Object.assign(local, structuredClone(v)),
      remove: async k => {delete local[k]},
    }},
    tabs: {
      onRemoved: {addListener: fn => {removed = fn}},
      create: async options => {
        assert.equal(options.url, 'https://chatgpt.com/')
        assert.equal(options.windowId, 9)
        const id = 100 + opened.length
        opened.push(id)
        if(options.active)activeTab=id
        onCreate?.(id, send)
        return {id}
      },
      update: async (tab, {active}) => {assert.ok(opened.includes(tab)||tab===source.tab.id);assert.equal(active,true);activeTab=tab;return {id:tab,active}},
      remove: async id => {closed.push(id);delete pages[id];removed(id,{isWindowClosing:false})},
      get: async id => ({id,windowId:9,status:'complete',url:'https://chatgpt.com/',active:activeTab===id,...pages[id]}),
      query: async () => activeTab===undefined?[]:[{id:activeTab}],
      reload: async id => {reloaded.push(id)},
      sendMessage: async (tab, message, options) => {
        routed.push({tab, message, options})
        if (message.type === 'confirm-send') return confirm(message.token)
        return {ok: true, value: {ext: 'jpg', base64: 'Zg=='}}
      },
    },
  }
  const restart = () => {
    const context = createContext({chrome: api, URL, console, crypto: webcrypto, importScripts(name) {
      assert.ok(['diagnostics.js','thread.js'].includes(name))
      runInContext(name==='thread.js'?thread:diagnostics, context)
    }})
    runInContext(script, context)
  }
  restart()
  const send = (req, sender = source) => new Promise(resolve => listen(req, sender, result => resolve(structuredClone(result))))
  const restartBrowser = () => {delete state.stockVintedPhotoJobs; restart()}
  return {state, local, opened, routed, closed, reloaded, pages, send, active:()=>activeTab, look: id => {activeTab=id}, close: (id,info={isWindowClosing:false}) => removed(id,info), restart, restartBrowser}
}

test('four stock jobs keep distinct photos; duplicate runs and unrelated documents cannot take or reset a slot', async () => {
  let earlyClaim
  const app = browser((id, send) => {
    if (id === 100) earlyClaim = send(chat('claim'), dest(id))
  })
  const results = await Promise.all([1, 2, 3, 4, 1, 5].map(n => app.send(run(n))))
  assert.deepEqual(results.map(r => r.ok), [true, true, true, true, true, false])
  assert.deepEqual(app.opened, [100])
  assert.equal((await app.send(run(6), {...source, url: 'https://example.com/'})).ok, false)
  assert.equal((await app.send(run(6), {...source, frameId: 1})).ok, false)
  assert.equal((await app.send(chat('claim'), dest(451))).value, null)
  assert.equal((await app.send(chat('claim'), {...dest(100), url: 'https://chatgpt.com/c/previous'})).value, null)
  const claim = await earlyClaim
  assert.equal(app.active(),100)
  assert.equal((await app.send(chat('claim'), dest(101))).value, null)
  assert.deepEqual(claim.value, {id: uid(1), autoSend: true, mode: 'extra', count: 3, prompt: 'Fond et robe 1'})
  assert.deepEqual((await app.send(chat('claim'), dest(100))).value, null)
  assert.equal((await app.send(chat('photo', {index: 0}), dest(101))).ok, false)
  assert.equal((await app.send(chat('photo', {index: 0}), dest(100, 'other'))).ok, false)
  assert.equal((await app.send(chat('photo', {index: 3}), dest(100))).ok, false)
  const payload = await app.send(chat('photo', {index: 0}), dest(100))
  assert.deepEqual(payload.value, {ext: 'jpg', base64: 'Zg=='})
  const read = app.routed.find(x => x.message.type === 'read-photo')
  assert.equal(read.tab, source.tab.id)
  assert.equal(read.options.documentId, source.documentId)
  assert.equal(read.message.token, uid(51))
  app.restart()
  assert.equal((await app.send(chat('photo', {index: 1}), dest(100))).ok, true)
  await app.send(chat('progress', {state: 'prepared', text: 'Prêt à envoyer.'}), dest(100))
  assert.ok(app.routed.some(r=>r.message.type==='end-photo'))
  assert.equal(app.active(),101)
  assert.equal((await app.send(chat('claim'),dest(101))).value.id,uid(2))
  assert.equal((await app.send(run(1))).value.state, 'prepared')
  assert.deepEqual(app.opened, [100, 101])
  assert.equal((await app.send(status([1, 2]))).value[uid(1)].state, 'prepared')
  assert.ok(!JSON.stringify(app.state.stockVintedPhotoJobs[uid(1)]).includes('Fond et robe'))
  assert.equal((await app.send(chat('photo', {index: 0}), dest(100))).ok, false)
})

test('a stalled chat releases the next tab without granting the old draft another send', async () => {
  const app = browser()
  await app.send(run(1))
  await app.send(run(2))
  await app.send(chat('claim'), dest(100))
  assert.equal((await app.send(chat('claim'), dest(101))).value, null)
  app.state.stockVintedPhotoJobs[uid(1)].activity = Date.now() - 241000
  app.restart()
  const poll = await app.send(status([1, 2]))
  // Nothing had been sent: the robe waits for its second try behind the next one, without « À vérifier ».
  assert.equal(poll.value[uid(1)].state, 'running')
  assert.match(poll.value[uid(1)].text, /2 sur 3/)
  assert.deepEqual(app.closed, [100])
  assert.equal(poll.value[uid(2)].state, 'running')
  assert.equal(app.active(), 101)
  assert.equal((await app.send(chat('before-send'), dest(100))).ok, false)
  assert.equal((await app.send(chat('claim'), dest(101))).value.id, uid(2))
})

test('a size and price validation grants a single persisted send, including a final ChatGPT conversation address', async () => {
  const app = browser()
  const oldSite = run(1)
  delete oldSite.request.autoSend
  assert.match((await app.send(oldSite)).error, /Actualise Stock Vinted/)
  assert.equal(app.opened.length, 0)
  await app.send(run(1))
  const start = {...dest(100), url: 'https://chatgpt.com/fr/'}
  const sentChat = {...start, url: 'https://chatgpt.com/fr/c/abcd-1234'}
  const delivered = chat('progress', {state: 'sent', text: 'Envoyé à ChatGPT.'})
  assert.ok((await app.send(chat('claim'), start)).value.autoSend)
  assert.equal((await app.send(delivered, start)).ok, false)
  assert.equal((await app.send(chat('before-send'), sentChat)).ok, false)
  assert.equal((await app.send(chat('progress', {state: 'check', text: 'Contrôle.'}), sentChat)).ok, false)
  const grants = await Promise.all([app.send(chat('before-send'), start), app.send(chat('before-send'), start)])
  assert.deepEqual(grants.filter(r => r.ok), [{ok: true, value: true}])
  const receipt = app.local['photo-send:' + uid(1)]
  assert.equal(receipt.state, 'sending')
  assert.deepEqual(Object.keys(receipt).sort(), ['at', 'state'])
  assert.equal(app.routed.find(x => x.message.type === 'confirm-send').options.documentId, source.documentId)
  app.restart()
  assert.equal((await app.send(chat('before-send'), start)).ok, false)
  assert.equal((await app.send(delivered, {...sentChat, documentId: 'unrelated'})).ok, false)
  assert.equal((await app.send(delivered, sentChat)).value.state, 'sent')
  assert.equal(app.local['photo-send:' + uid(1)].state, 'sent')
  app.restartBrowser()
  assert.equal((await app.send(status([1]))).value[uid(1)].state, 'sent')
  assert.equal((await app.send(run(1))).value.state, 'sent')
  assert.equal(app.opened.length, 1)
  await app.send({type: 'stock', request: {action: 'reset', id: uid(1)}})
  assert.equal((await app.send(run(1))).value.state, 'running')
})

test('failed or late price checks cannot authorize a click and an interrupted authorized send needs manual reset', async () => {
  let deny = true, finishValidation, started
  const waiting = new Promise(resolve => {started = resolve})
  const app = browser(undefined, async token => {
    if (deny) return {ok: false, error: 'Cette taille coûte 26 €.'}
    if (token === uid(51)) {started(); await new Promise(resolve => {finishValidation = resolve})}
    return {ok: true, value: true}
  })
  await app.send(run(1))
  await app.send(chat('claim'), dest(100))
  assert.match((await app.send(chat('before-send'), dest(100))).error, /26 €/)
  assert.equal(app.local['photo-send:' + uid(1)], undefined)
  deny = false
  const grant = app.send(chat('before-send'), dest(100))
  await waiting
  app.close(100)
  assert.equal((await app.send(status([1]))).value[uid(1)].state, 'error')
  finishValidation()
  assert.equal((await grant).ok, false)
  await app.send(run(2))
  await app.send(chat('claim'), dest(101))
  assert.equal((await app.send(chat('before-send'), dest(101))).value, true)
  app.restartBrowser()
  assert.equal((await app.send(run(2))).value.state, 'check')
  assert.equal((await app.send(status([1, 2]))).value[uid(1)].state, 'ready')
  assert.equal(app.opened.length, 2)
})

test('un chat rechargé ou une page Stock Vinted rechargée avant l’envoi ne laisse ni erreur ni robe à vérifier', async () => {
  const app = browser()
  await Promise.all([1, 2, 3, 4].map(n => app.send(run(n))))
  assert.deepEqual(app.opened,[100])
  await app.send(chat('claim'), dest(100))
  // The reloaded document gets nothing: the robe goes behind the others, in a new tab.
  assert.equal((await app.send(chat('claim'), dest(100, 'reloaded'))).value, null)
  assert.deepEqual(app.opened,[100,101]);assert.deepEqual(app.closed,[100])
  assert.equal((await app.send(chat('claim'), dest(101))).value.id, uid(2))
  // Refreshing Stock Vinted gives every unsent robe back to « À préparer ».
  const refreshed = {...source, documentId: 'site-new'}
  const s = await app.send(status([1, 2, 3, 4]), refreshed)
  assert.deepEqual(Object.values(s.value).map(j => j.state), ['ready', 'ready', 'ready', 'ready'])
  assert.deepEqual(app.closed,[100,101])
  assert.deepEqual(Object.keys(app.local).filter(k => k.startsWith('photo-send:')), [])
  assert.equal((await app.send(run(1), refreshed)).value.state, 'running')
  app.close(source.tab.id)
  assert.equal((await app.send(status([1]))).value[uid(1)].state, 'ready')
  assert.deepEqual(app.closed,[100,101,102])
})

test('une robe non envoyée repart seule, trois essais en tout, puis attend une nouvelle relance', async () => {
  const app = browser(), id = uid(1)
  const failed = chat('progress', {state:'error', unsent:true, retry:true, text:'ChatGPT n’a pas confirmé le chargement.'})
  await app.send(run(1))
  for (const tab of [100, 101, 102]) {
    assert.equal((await app.send(chat('claim'), dest(tab))).value.id, id)
    // Even after the reservation: the chat itself certifies that it has not clicked.
    assert.equal((await app.send(chat('before-send'), dest(tab))).value, true)
    await app.send(failed, dest(tab))
    assert.equal(app.local['photo-send:' + id], undefined)
    if (tab < 102) {
      app.state.stockVintedPhotoJobs[id].notBefore = 0
      app.restart()
      await app.send(status([1]))
    }
  }
  const end = (await app.send(status([1]))).value[id]
  assert.equal(end.state, 'error'); assert.equal(end.again, true)
  assert.deepEqual(app.opened, [100, 101, 102]); assert.deepEqual(app.closed, [100, 101])
  // A refused price is final: no second try.
  await app.send(run(2))
  await app.send(chat('claim'), dest(103))
  await app.send(chat('progress', {state:'error', unsent:true, retry:false, text:'Prix révisé à 27 €'}), dest(103))
  const refused = (await app.send(status([2]))).value[uid(2)]
  assert.equal(refused.state, 'error'); assert.equal(refused.again, undefined)
  assert.equal(app.opened.length, 4)
})

test('un clic déjà parti n’est jamais refait', async () => {
  const app = browser()
  await app.send(run(1))
  await app.send(chat('claim'), dest(100))
  await app.send(chat('before-send'), dest(100))
  assert.equal((await app.send({type:'stock',request:{action:'reset',id:uid(1)}})).ok, false)
  await app.send(chat('progress', {state:'check', unsent:false, retry:false, text:'Vérifie ce chat.'}), dest(100))
  assert.equal((await app.send(run(1))).value.state, 'check')
  assert.deepEqual(app.opened, [100])
})

test('connexion à ChatGPT : la file attend l’utilisateur au lieu d’échouer robe après robe', async () => {
  const app = browser()
  await app.send(run(1)); await app.send(run(2))
  assert.equal((await app.send(chat('waiting', {kind:'login'}), dest(451))).value, null)
  assert.equal((await app.send(chat('waiting', {kind:'login'}), dest(100))).value, true)
  app.state.stockVintedPhotoJobs[uid(1)].tabOpened = Date.now() - 3600000
  app.restart()
  const poll = (await app.send(status([1, 2]))).value
  assert.equal(poll[uid(1)].state, 'running'); assert.equal(poll[uid(1)].attention, true)
  assert.match(poll[uid(1)].text, /Connecte-toi/)
  assert.deepEqual(app.opened, [100]); assert.deepEqual(app.reloaded, [])
  assert.equal((await app.send(chat('claim'), dest(100, 'signed-in'))).value.id, uid(1))
  assert.equal((await app.send(status([1]))).value[uid(1)].attention, undefined)
  // The sign-in page of another site has no readable address.
  const other = browser()
  await other.send(run(1))
  other.pages[100] = {url: undefined}
  other.state.stockVintedPhotoJobs[uid(1)].tabOpened = Date.now() - 21000
  other.restart()
  assert.equal((await other.send(status([1]))).value[uid(1)].attention, true)
})

test('limite ChatGPT : la file se met en pause, la robe pourra repartir et rien ne reste « en cours »', async () => {
  const app = browser(), id = uid(1), launch = run(1)
  launch.request.prompt = 'Référence de suivi : DRESS-1.'
  await app.send(launch); await app.send(run(2))
  await app.send(chat('claim'), dest(100)); await app.send(chat('before-send'), dest(100))
  app.pages[100] = {}
  const {attemptId} = (await app.send(chat('photo-clicked', {generationActive:true}), dest(100))).value
  await app.send(chat('photo-result', {id, attemptId, stage:'sent', path:'/c/one', matched:true}), dest(100))
  app.look(101)
  await app.send(chat('photo-result', {id, attemptId, stage:'failed', path:'/c/one', reason:'usage_limit'}), dest(100))
  app.restart()
  const poll = (await app.send(status([1, 2]))).value
  assert.equal(poll[id].state, 'error'); assert.equal(poll[id].again, true)
  assert.equal(app.local['photo-send:' + id], undefined)
  assert.ok(app.closed.includes(100))
  const opened = app.opened.length
  await app.send(chat('progress', {state:'error', unsent:true, retry:true, text:'x'}), {...dest(101), documentId:'chat-101'})
  await app.send(run(3))
  assert.equal(app.opened.length, opened, 'aucun nouveau chat pendant la pause')
  assert.match((await app.send(status([3]))).value[uid(3)].text, /Limite ChatGPT atteinte/)
})

test('l’écran est rendu à l’utilisateur dès que le message est parti', async () => {
  const app = browser(), id = uid(1), launch = run(1)
  launch.request.prompt = 'Référence de suivi : DRESS-1.'
  app.look(source.tab.id)
  await app.send(launch)
  assert.equal(app.active(), 100)
  await app.send(chat('claim'), dest(100)); await app.send(chat('before-send'), dest(100))
  const {attemptId} = (await app.send(chat('photo-clicked', {generationActive:true}), dest(100))).value
  assert.equal(app.active(), 100)
  await app.send(chat('photo-result', {id, attemptId, stage:'sent', path:'/c/one', matched:true}), dest(100))
  assert.equal(app.active(), source.tab.id)
})

test('un chat sans image depuis 5 minutes est montré une fois 20 secondes, puis l’écran est rendu', async () => {
  const app = browser(), id = uid(1)
  await app.send(run(1)); await app.send(chat('claim'), dest(100)); await app.send(chat('before-send'), dest(100))
  await app.send(chat('photo-clicked', {generationActive:true}), dest(100))
  app.look(source.tab.id)
  const at = async change => {Object.assign(app.state.stockVintedPhotoJobs[id], change); app.restart(); await app.send(status([1]))}
  await at({watchSince: Date.now() - 200000})
  assert.equal(app.active(), source.tab.id)
  await at({watchSince: Date.now() - 301000})
  assert.equal(app.active(), 100)
  await at({shown: Date.now() - 21000})
  assert.equal(app.active(), source.tab.id)
  await at({watchSince: Date.now() - 900000})
  assert.equal(app.active(), source.tab.id, 'une seule fois')
})

test('les anciennes robes « à vérifier » jamais envoyées sont libérées, les autres restent protégées', async () => {
  const app = browser()
  await app.send(run(1)); await app.send(chat('claim'), dest(100)); app.close(100)
  await app.send(run(2)); await app.send(chat('claim'), dest(101)); await app.send(chat('before-send'), dest(101)); app.close(101)
  for (const n of [1, 2, 3]) app.local['photo-send:' + uid(n)] = {state:'check', at: Date.now()}
  app.restartBrowser()
  const poll = (await app.send(status([1, 2, 3]))).value
  assert.equal(poll[uid(1)].state, 'ready')
  assert.equal(poll[uid(2)].state, 'check')
  assert.equal(poll[uid(3)].state, 'check', 'sans journal, rien ne prouve que rien n’est parti')
})

test('l’ordre de la file est gardé quand le stockage trie ses clés', async () => {
  const app = browser()
  for (const n of [3, 1, 2]) {await app.send(run(n)); await new Promise(resolve => setTimeout(resolve, 3))}
  const jobs = app.state.stockVintedPhotoJobs
  app.state.stockVintedPhotoJobs = Object.fromEntries(Object.keys(jobs).sort().map(k => [k, jobs[k]]))
  app.restart()
  await app.send(chat('claim'), dest(100))
  app.close(100)
  await app.send(status([1]))
  assert.equal((await app.send(chat('claim'), dest(101))).value.id, uid(1))
})

test('diagnostic snapshots are isolated to the assigned chat, bounded and replayed until the specific revision is acknowledged', async () => {
  const app = browser()
  const report = (step, outcome, details) => chat('diagnostic', {step, outcome, details})
  const request = (action, data = {}) => ({type:'stock', request:{action, ...data}})
  const read = async opts => (await app.send(request('diagnostics', opts))).value.attempts
  await app.send(run(1))
  const [unclaimed] = await read({taskId:uid(1)})
  assert.deepEqual(unclaimed.events.map(e => e.step), ['run', 'tab'])
  assert.equal(unclaimed.expected, 3)
  assert.equal(unclaimed.state, 'running')
  assert.ok(app.routed.some(x => x.message.type === 'diagnostics-dirty'))
  assert.equal((await app.send(request('diagnostics'), {...source, url:'https://example.com/'})).ok, false)
  assert.equal((await app.send(request('diagnostics'), {...source, frameId:1})).ok, false)
  await app.send(chat('claim'), dest(100))
  const unsafe = {requested:'extra',actual:'medium',control:'slider',reason:'value_unchanged',observed:2,
    present:'true', token:uid(51),href:'https://private.test/',prompt:'my private prompt',image:'private image bytes'}
  assert.equal((await app.send(report('level', 'changed', unsafe), dest(100, 'other'))).ok, false)
  assert.equal((await app.send(report('unknown', 'ok', unsafe), dest(100))).ok, false)
  await app.send(report('level', 'changed', unsafe), dest(100))
  const [first] = await read({pendingOnly:true})
  assert.deepEqual(first.events.at(-1).details, {requested:'extra',actual:'medium',control:'slider',reason:'value_unchanged',observed:2})
  const ack = async (id, seq) => app.send(request('ack-diagnostics',{receipts:[{attemptId:id,seq}]}))
  await ack(first.attemptId, first.events.at(-1).seq)
  assert.deepEqual(await read({pendingOnly:true}), [])
  // An old ACK cannot discard subsequent checkpoints.
  for (let i=0;i<80;i++) {
    await app.send(report('attachments', 'ok', {observed:i,expected:3}), dest(100))
  }
  await ack(first.attemptId, first.events.at(-1).seq)
  const [later] = await read({pendingOnly:true})
  assert.equal(later.events.length, 64)
  assert.equal(later.events[0].seq, 1)
  assert.equal(later.events.at(-1).details.observed, 79)
  assert.equal(JSON.stringify(later).includes('private'), false)
  assert.equal(JSON.stringify(later).includes(uid(51)), false)
  assert.equal(JSON.stringify(later).includes('Fond et robe'), false)
  app.close(100)
  const [closed] = await read()
  assert.deepEqual(closed.events.at(-1).details, {reason:'chat_closed'})
  await app.send(request('reset',{id:uid(1)}))
  await app.send(run(1))
  const recent = await read({taskId:uid(1)})
  assert.equal(recent.length, 2)
  assert.notEqual(recent[0].attemptId, recent[1].attemptId)
  assert.equal(recent[1].attemptId, closed.attemptId)
  app.restartBrowser()
  const afterRestart = await read({pendingOnly:true})
  assert.equal(afterRestart.length, 2)
  assert.equal(afterRestart[1].state, 'error')
  assert.equal(afterRestart[1].events.at(-1).details.reason, 'browser_restart')
  assert.equal(app.opened.length, 2)
})

test('un suivi suspendu survit au redémarrage du worker et reste lié à la même conversation',async()=>{
  const app=browser(),id=uid(1),launch=run(1)
  launch.request.prompt='Référence de suivi : DRESS-1.'
  const original=dest(100)
  await app.send(launch)
  await app.send(chat('claim'),original)
  await app.send(chat('before-send'),original)
  const {attemptId}= (await app.send(chat('photo-clicked',{generationActive:true}),original)).value
  const report=(stage,fields={})=>chat('photo-result',{id,attemptId,stage,...fields})
  const firstPath='/fr/c/first'
  assert.equal((await app.send(report('sent',{path:firstPath,matched:true}),original)).value.verified,true)
  const other={...dest(100,'new-document'),url:'https://chatgpt.com/c/other'}
  assert.equal((await app.send(report('paused',{reason:'other_thread'}),other)).ok,true)
  app.restart()
  assert.equal((await app.send(chat('resume-result'),other)).value.state,'check')
  assert.equal((await app.send(report('generated',{path:'/c/other',matched:true}),other)).ok,false)
  assert.equal((await app.send(report('generated',{path:firstPath,matched:true}),dest(101))).ok,false)
  const restored={...dest(100,'restored'),url:'https://chatgpt.com/g/g-test/c/first'}
  const path='/g/g-test/c/first'
  assert.equal((await app.send(report('sent',{path,matched:true}),restored)).value.state,'sent')
  assert.equal((await app.send(report('generated',{path,matched:true,reason:'image_ready'}),restored)).value.state,'generated')
  assert.equal((await app.send(status([1]))).value[id].url,'https://chatgpt.com'+path)
  assert.equal((await app.send(chat('before-send'),original)).ok,false)
  assert.equal(app.opened.length,1)
})

test('le plafond inclut les générations en cours, même après un redémarrage du worker',async()=>{
  const app=browser()
  const launch=(n,tabLimit)=>{const job=run(n);job.request.tabLimit=tabLimit;return app.send(job)}
  for(const invalid of [0,11,1.5,'10'])assert.equal((await launch(99,invalid)).ok,false)
  assert.equal(app.opened.length,0)
  async function submit(n,tab){
    const from=dest(tab)
    assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
    assert.ok((await app.send(chat('before-send'),from)).ok)
    const result=await app.send(chat('photo-clicked',{generationActive:true}),from)
    return result.value.attemptId
  }
  await launch(1,2);await launch(2,2)
  const first=await submit(1,100)
  await submit(2,101)
  await launch(3,2);await launch(4,2)
  assert.deepEqual(app.opened,[100,101])
  app.restart()
  await app.send(status([1,2,3,4]))
  assert.deepEqual(app.opened,[100,101])
  assert.ok((await app.send(chat('photo-result',{id:uid(1),attemptId:first,stage:'generated',path:'/c/one',matched:true,reason:'image_ready'}),dest(100))).ok)
  assert.deepEqual(app.opened,[100,101,102])
  await submit(3,102)
  assert.deepEqual(app.opened,[100,101,102])
  app.close(101)
  await app.send(status([2,4]))
  assert.equal(app.opened.length,4)
  assert.equal((await app.send(chat('claim'),dest(103))).value.id,uid(4))
})

test('un onglet ChatGPT sans zone de message est ramené devant, rechargé, puis remplacé',async()=>{
  const app=browser()
  await app.send(run(1));await app.send(run(2))
  const later=async ms=>{app.state.stockVintedPhotoJobs[uid(1)].tabOpened=Date.now()-ms;app.restart();return (await app.send(status([1,2]))).value}
  app.look(source.tab.id)
  await later(21000)
  assert.equal(app.active(),100);assert.deepEqual(app.reloaded,[])
  await later(61000)
  assert.deepEqual(app.reloaded,[100])
  await later(70000)
  assert.deepEqual(app.reloaded,[100],'un seul rechargement')
  const poll=await later(151000)
  assert.equal(poll[uid(1)].state,'running');assert.match(poll[uid(1)].text,/2 sur 3/)
  assert.deepEqual(app.closed,[100]);assert.deepEqual(app.opened,[100,101])
  assert.equal((await app.send(chat('claim'),dest(100))).value,null)
  assert.equal((await app.send(chat('claim'),dest(101))).value.id,uid(2))
})

test('une file de douze robes n’ouvre qu’un chat à la fois et garde les autres en attente',async()=>{
  const app=browser()
  for(let n=1;n<=12;n++){
    const job=run(n);job.request.tabLimit=2
    assert.equal((await app.send(job)).value.state,'running')
  }
  assert.deepEqual(app.opened,[100])
  const poll=await app.send(status(Array.from({length:12},(_,i)=>i+1)))
  assert.equal(Object.values(poll.value).filter(s=>s.state==='running').length,12)
})

test('un dépôt suivi reprend après la fermeture ou l’actualisation de Stock Vinted',async()=>{
  const app=browser(),id=uid(1),launch=run(1)
  launch.request.prompt='Référence de suivi : DRESS-1.'
  const chatTab=dest(100)
  await app.send(launch)
  await app.send(chat('claim'),chatTab)
  await app.send(chat('before-send'),chatTab)
  const {attemptId}=(await app.send(chat('photo-clicked',{generationActive:true}),chatTab)).value
  assert.equal((await app.send(chat('photo-result',{id,attemptId,stage:'sent',path:'/c/one',matched:true}),chatTab)).value.verified,true)
  // Refreshing the same tab rebinds the source document.
  const refreshed={...source,documentId:'site-b'}
  assert.equal((await app.send(status([1]),refreshed)).value[id].needsDepositRecovery,undefined)
  assert.equal(app.state.stockVintedPhotoJobs[id].sourceDocument,'site-b')
  // Closing it asks the next Stock Vinted tab to resume the deposit.
  app.close(source.tab.id)
  await app.send(status([1]),refreshed)
  const reopened={...source,documentId:'site-c',tab:{id:13,windowId:9}}
  const poll=await app.send(status([1]),reopened)
  assert.equal(poll.value[id].needsDepositRecovery,true)
  assert.equal(poll.value[id].state,'sent')
})

test('la reprise reste demandée si Stock Vinted ferme entre le clic et l’accusé de ChatGPT',async()=>{
  const app=browser(),id=uid(1),launch=run(1)
  launch.request.prompt='Référence de suivi : DRESS-1.'
  const chatTab=dest(100)
  await app.send(launch)
  await app.send(chat('claim'),chatTab)
  await app.send(chat('before-send'),chatTab)
  const {attemptId}=(await app.send(chat('photo-clicked',{generationActive:true}),chatTab)).value
  app.close(source.tab.id)
  await app.send(chat('photo-result',{id,attemptId,stage:'sent',path:'/c/one',matched:true}),chatTab)
  const poll=await app.send(status([1]),{...source,documentId:'site-c',tab:{id:13,windowId:9}})
  assert.equal(poll.value[id].needsDepositRecovery,true)
})

test('un chat envoyé sans résultat depuis 30 minutes garde son suivi mais libère sa place, une seule série en plus',async()=>{
  const app=browser()
  const launch=n=>{const job=run(n);job.request.tabLimit=2;return app.send(job)}
  async function submit(n,tab){
    const from=dest(tab)
    assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
    assert.ok((await app.send(chat('before-send'),from)).ok)
    return (await app.send(chat('photo-clicked',{generationActive:true}),from)).value.attemptId
  }
  for(const n of [1,2,3,4,5,6])await launch(n)
  const first=await submit(1,100)
  await submit(2,101)
  let poll=await app.send(status([1,2,3,4,5,6]))
  assert.deepEqual(app.opened,[100,101],'les deux places sont prises')
  assert.equal(poll.value[uid(1)].stalled,undefined)
  assert.ok(app.state.stockVintedPhotoJobs[uid(1)].watchSince,'le suivi est daté à la première lecture')
  // 31 minutes sans résultat sur le premier chat.
  app.state.stockVintedPhotoJobs[uid(1)].watchSince=Date.now()-1860000
  app.restart()
  poll=await app.send(status([1,2,3,4,5,6]))
  assert.equal(poll.value[uid(1)].stalled,true)
  assert.equal(poll.value[uid(1)].state,'submitted','le chat reste suivi')
  assert.deepEqual(app.opened,[100,101,102],'une place libérée : la robe suivante part')
  await submit(3,102)
  // Le deuxième chat bloque à son tour : deux robes de suite sans photo, le coupe-circuit arrête la file.
  app.state.stockVintedPhotoJobs[uid(2)].watchSince=Date.now()-1860000
  app.restart()
  poll=await app.send(status([1,2,3,4,5,6]))
  assert.deepEqual(app.opened,[100,101,102],'file arrêtée : aucune nouvelle robe ne part')
  assert.equal(poll.value[uid(4)].halted,true);assert.match(poll.value[uid(4)].text,/file est arrêtée/)
  // L'utilisateur a vérifié ChatGPT et reprend la file.
  assert.deepEqual((await app.send({type:'stock',request:{action:'resume-queue'}})).value,{resumed:true})
  assert.deepEqual(app.opened,[100,101,102,103])
  await submit(4,103)
  // Les deux nouveaux chats bloquent à leur tour : pas de troisième série d'onglets.
  for(const n of [3,4])app.state.stockVintedPhotoJobs[uid(n)].watchSince=Date.now()-1860000
  app.restart()
  await app.send(status([1,2,3,4,5,6]))
  assert.deepEqual(app.opened,[100,101,102,103],'au plus une série d’onglets en plus')
  // Un résultat tardif du premier chat est encore accepté et libère une place.
  assert.ok((await app.send(chat('photo-result',{id:uid(1),attemptId:first,stage:'generated',path:'/c/one',matched:true,reason:'image_ready'}),dest(100))).ok)
  assert.equal((await app.send(status([1]))).value[uid(1)].state,'generated')
  assert.deepEqual(app.opened,[100,101,102,103,104])
})

test('13/12/2026 : un chat suivi sans photos livrées depuis 45 minutes est arrêté et rend sa place, même quand toutes les places sont prises',async()=>{
  const app=browser()
  const launch=n=>{const job=run(n);job.request.tabLimit=2;return app.send(job)}
  async function submit(n,tab){
    const from=dest(tab)
    assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
    assert.ok((await app.send(chat('before-send'),from)).ok)
    return (await app.send(chat('photo-clicked',{generationActive:true}),from)).value.attemptId
  }
  for(const n of [1,2,3,4,5])await launch(n)
  await submit(1,100);await submit(2,101)
  await app.send(status([1,2,3,4,5]))
  const resume=()=>app.send({type:'stock',request:{action:'resume-queue'}})
  for(const n of [1,2])app.state.stockVintedPhotoJobs[uid(n)].watchSince=Date.now()-1860000
  app.restart()
  await app.send(status([1,2,3,4,5]))
  // Deux robes sans photo : la file s'est arrêtée. L'utilisateur la reprend pour la suite de ce cas.
  await resume()
  await submit(3,102)
  await app.send(status([1,2,3,4,5]))
  await submit(4,103)
  for(const n of [3,4])app.state.stockVintedPhotoJobs[uid(n)].watchSince=Date.now()-1860000
  app.restart()
  await app.send(status([1,2,3,4,5]))
  assert.deepEqual(app.opened,[100,101,102,103],'les quatre chats bloqués tiennent toutes les places')
  // 46 minutes sans photos sur les deux premiers : ils sont arrêtés, la robe 5 part (file reprise par l'utilisateur).
  for(const n of [1,2])app.state.stockVintedPhotoJobs[uid(n)].watchSince=Date.now()-2760000
  app.restart()
  await resume()
  const poll=await app.send(status([1,2,3,4,5]))
  for(const n of [1,2]){assert.equal(poll.value[uid(n)].state,'error');assert.match(poll.value[uid(n)].text,/45 minutes/)}
  assert.equal(poll.value[uid(3)].state,'submitted','un chat plus récent reste suivi')
  assert.deepEqual(app.opened,[100,101,102,103,104])
  // Lue plus tard, la robe arrêtée reste en erreur : aucune reprise automatique ne reprend sa place.
  const later=(await app.send(status([1]))).value[uid(1)]
  assert.equal(later.state,'error');assert.equal(later.needsDepositRecovery,undefined)
  // Relancée, elle repart vraiment : l’ancien reçu ne refuse plus l’envoi.
  const held=app.state.stockVintedPhotoJobs
  for(const n of [3,4,5])delete held[uid(n)]
  app.restart()
  assert.equal((await launch(1)).value.state,'running')
  const tab=app.opened.at(-1)
  assert.equal((await app.send(chat('claim'),dest(tab))).value.id,uid(1))
  assert.equal((await app.send(chat('before-send'),dest(tab))).value,true)
})

test('arrêt depuis le site : la file rendue de la dernière à la première n’ouvre aucun nouvel onglet, la robe envoyée reste suivie',async()=>{
  const app=browser(),reset=n=>app.send({type:'stock',request:{action:'reset',id:uid(n)}})
  for(let n=1;n<=4;n++)await app.send({...run(n),request:{...run(n).request,tabLimit:4}})
  await app.send(chat('claim'),dest(100))
  assert.equal((await app.send(chat('before-send'),dest(100))).value,true)
  assert.equal((await reset(1)).ok,false,'message en train de partir : refus')
  await app.send(chat('photo-clicked'),dest(100));await app.send(status([1,2,3,4]))
  assert.deepEqual(app.opened,[100,101])
  for(const n of [4,3,2])assert.equal((await reset(n)).value.state,'ready')
  assert.deepEqual(app.opened,[100,101]);assert.deepEqual(app.closed,[101])
  const seen=(await app.send(status([1,2,3,4]))).value
  assert.deepEqual([1,2,3,4].map(n=>seen[uid(n)].state),['submitted','ready','ready','ready'])
})

test('25/12/2026 : coupe-circuit — deux robes de suite sans photo arrêtent la file ; une robe d’essai par heure ; un résultat la relance',async()=>{
  const app=browser(),ids=[1,2,3,4,5,6]
  const launch=n=>{const job=run(n);job.request.tabLimit=2;return app.send(job)}
  async function submit(n,tab){
    const from=dest(tab)
    assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
    assert.ok((await app.send(chat('before-send'),from)).ok)
    return (await app.send(chat('photo-clicked',{generationActive:true}),from)).value.attemptId
  }
  for(const n of ids)await launch(n)
  await submit(1,100);await submit(2,101)
  await app.send(status(ids))
  // Les deux chats envoyés n'ont rien livré en 31 minutes : ChatGPT ne produit plus rien.
  for(const n of [1,2])app.state.stockVintedPhotoJobs[uid(n)].watchSince=Date.now()-1860000
  app.restart()
  let poll=await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101],'plus aucune robe ne part : pas d’images dépensées pour toute la liste')
  assert.equal(poll.value[uid(3)].halted,true);assert.equal(poll.value[uid(3)].attention,true)
  assert.match(poll.value[uid(3)].text,/aucune photo.*file est arrêtée/)
  assert.equal(poll.value[uid(1)].state,'submitted','les chats envoyés restent suivis : un résultat tardif est encore déposé')
  // L'arrêt survit au redémarrage de Chrome : les robes relancées par Stock Vinted attendent aussi.
  app.restartBrowser()
  for(const n of [3,4,5,6])await launch(n)
  poll=await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101]);assert.equal(poll.value[uid(4)].halted,true)
  // Une heure plus tard : une seule robe d'essai part.
  app.local.photoDry.probeAt=Date.now()-1
  app.restart()
  await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101,102])
  assert.ok(app.local.photoDry.probeAt>Date.now()+3500000,'la robe d’essai suivante attend une heure')
  const third=await submit(3,102)
  // Même l'heure passée, rien d'autre ne part tant que la robe d'essai est attendue.
  app.local.photoDry.probeAt=Date.now()-1
  app.restart()
  await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101,102],'une seule robe d’essai à la fois')
  // La robe d'essai est livrée : ChatGPT fonctionne de nouveau, la file repart seule.
  assert.ok((await app.send(chat('photo-result',{id:uid(3),attemptId:third,stage:'generated',path:'/c/three',matched:true,reason:'image_ready'}),dest(102))).ok)
  poll=await app.send(status(ids))
  assert.equal(poll.value[uid(5)].halted,undefined)
  assert.deepEqual(app.opened,[100,101,102,103])
  assert.deepEqual(app.local.photoDry,{count:0,errors:0,limits:0,halted:false,probeAt:0})
})

test('coupe-circuit : une seule robe sans photo entre deux robes livrées n’arrête rien',async()=>{
  const app=browser(),ids=[1,2,3,4]
  const launch=n=>{const job=run(n);job.request.tabLimit=2;return app.send(job)}
  async function submit(n,tab){
    const from=dest(tab)
    assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
    assert.ok((await app.send(chat('before-send'),from)).ok)
    return (await app.send(chat('photo-clicked',{generationActive:true}),from)).value.attemptId
  }
  for(const n of ids)await launch(n)
  await submit(1,100);const second=await submit(2,101)
  await app.send(status(ids))
  app.state.stockVintedPhotoJobs[uid(1)].watchSince=Date.now()-1860000
  app.restart()
  await app.send(status(ids))
  assert.equal(app.local.photoDry.count,1);assert.equal(app.local.photoDry.halted,false)
  // Relire ne recompte pas la même robe.
  await app.send(status(ids));await app.send(status(ids))
  assert.equal(app.local.photoDry.count,1)
  // La robe 2 est livrée : le compteur repart de zéro.
  assert.ok((await app.send(chat('photo-result',{id:uid(2),attemptId:second,stage:'generated',path:'/c/two',matched:true,reason:'image_ready'}),dest(101))).ok)
  assert.deepEqual(app.local.photoDry,{count:0,errors:0,limits:0,halted:false,probeAt:0})
  // « Reprendre la file » sans arrêt en cours ne fait rien de spécial.
  assert.deepEqual((await app.send({type:'stock',request:{action:'resume-queue'}})).value,{resumed:false})
})

async function failing(app,n,tab,reason){
  const from=dest(tab)
  assert.equal((await app.send(chat('claim'),from)).value.id,uid(n))
  assert.ok((await app.send(chat('before-send'),from)).ok)
  const {attemptId}=(await app.send(chat('photo-clicked',{generationActive:true}),from)).value
  await app.send(chat('photo-result',{id:uid(n),attemptId,stage:'sent',path:'/c/r'+n,matched:true}),from)
  await app.send(chat('photo-result',{id:uid(n),attemptId,stage:'failed',path:'/c/r'+n,reason}),from)
}

test('coupe-circuit : trois erreurs ChatGPT de suite arrêtent la file, essai au bout de 15 minutes',async()=>{
  const app=browser(),ids=[1,2,3,4,5,6]
  for(const n of ids){const job=run(n);job.request.tabLimit=4;await app.send(job)}
  await failing(app,1,100,'generation_error')
  await failing(app,2,101,'generation_error')
  assert.equal(app.local.photoDry.halted,false,'deux erreurs : la file continue')
  // Le chat de la robe 4 s'est ouvert dès l'envoi de la robe 3, avant son erreur : il termine, rien d'autre ne part.
  await failing(app,3,102,'generation_error')
  assert.equal(app.local.photoDry.halted,true,'trois erreurs de suite : file arrêtée')
  assert.ok(app.local.photoDry.probeAt<Date.now()+901000&&app.local.photoDry.probeAt>Date.now()+800000,'essai dans 15 minutes')
  await failing(app,4,103,'generation_error')
  let poll=await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101,102,103],'plus aucune robe ne part')
  assert.equal(poll.value[uid(5)].halted,true)
  assert.equal(poll.value[uid(3)].again,true,'la robe pourra repartir')
  app.local.photoDry.probeAt=Date.now()-1
  app.restart()
  await app.send(status(ids))
  assert.deepEqual(app.opened,[100,101,102,103,104])
  assert.ok(app.local.photoDry.probeAt<Date.now()+901000,'essai suivant 15 minutes plus tard, pas une heure')
})

test('limite d’images : la pause s’allonge (30 min, 1 h, 2 h) tant que la limite revient',async()=>{
  const app=browser(),ids=[1,2,3,4,5]
  for(const n of ids){const job=run(n);job.request.tabLimit=4;await app.send(job)}
  const pause=()=>Math.round((app.state.photoPausedUntil-Date.now())/60000)
  const again=async()=>{app.state.photoPausedUntil=Date.now()-1;app.restart();await app.send(status(ids))}
  await failing(app,1,100,'usage_limit');assert.equal(pause(),30)
  await again();await failing(app,2,101,'usage_limit');assert.equal(pause(),60)
  await again();await failing(app,3,102,'usage_limit');assert.equal(pause(),120)
  await again();await failing(app,4,103,'usage_limit');assert.equal(pause(),120,'plafond à deux heures')
  assert.equal(app.local.photoDry.halted,false,'une limite n’est pas une panne : la file reprend seule à l’heure dite')
})

test('45 minutes sans dépôt alors que des images existent : la robe attend « à vérifier », jamais renvoyée seule',async()=>{
  const app=browser()
  await app.send(run(1));await app.send(run(2))
  const from=dest(100)
  assert.equal((await app.send(chat('claim'),from)).value.id,uid(1))
  assert.ok((await app.send(chat('before-send'),from)).ok)
  const {attemptId}=(await app.send(chat('photo-clicked',{generationActive:true}),from)).value
  await app.send(chat('photo-result',{id:uid(1),attemptId,stage:'sent',path:'/c/one',matched:true}),from)
  await app.send(status([1,2]))
  // Le chat signale qu'une série d'images est visible (collage ou photo en trop : le dépôt n'aboutit pas).
  const job=app.state.stockVintedPhotoJobs[uid(1)]
  job.deposit={reference:uid(900),minimum:2,sku:'DRESS-1',token:uid(51),photos:{}}
  app.restart()
  assert.equal((await app.send(chat('photo-observation',{id:uid(1),attemptId,reason:'series_visible',path:'/c/one',observed:2,expected:2}),from)).value,true)
  assert.equal(app.state.stockVintedPhotoJobs[uid(1)].seen,true)
  app.state.stockVintedPhotoJobs[uid(1)].watchSince=Date.now()-2760000
  app.restart()
  let seen=(await app.send(status([1]))).value[uid(1)]
  assert.equal(seen.state,'check');assert.match(seen.text,/a produit des images/);assert.match(seen.url,/\/c\/one$/)
  assert.equal(app.local['photo-send:'+uid(1)].state,'check','le reçu est gardé : aucun nouvel envoi sans accord')
  // Ni un redémarrage de Chrome ni une relance automatique ne la renvoient.
  app.restartBrowser()
  seen=(await app.send(status([1]))).value[uid(1)]
  assert.equal(seen.state,'check');assert.equal(seen.needsDepositRecovery,undefined,'pas de reprise automatique sans fin')
  const opened=app.opened.length
  const retry=await app.send(run(1))
  assert.notEqual(retry.value?.state,'running');assert.equal(app.opened.length,opened)
})

test('45 minutes : des photos déjà enregistrées sur Stock Vinted terminent la robe au lieu d’une erreur',async()=>{
  const app=browser()
  await app.send(run(1))
  const from=dest(100)
  await app.send(chat('claim'),from);await app.send(chat('before-send'),from)
  const {attemptId}=(await app.send(chat('photo-clicked',{generationActive:true}),from)).value
  await app.send(chat('photo-result',{id:uid(1),attemptId,stage:'sent',path:'/c/one',matched:true}),from)
  await app.send(status([1]))
  const job=app.state.stockVintedPhotoJobs[uid(1)]
  job.deposit={reference:uid(900),minimum:2,sku:'DRESS-1',token:uid(51),photos:{},committed:2}
  job.watchSince=Date.now()-2760000
  app.restart()
  const done=(await app.send(status([1]))).value[uid(1)]
  assert.equal(done.state,'generated');assert.equal(done.deposited,2)
  assert.equal(app.local['photo-send:'+uid(1)].state,'generated')
})

test('réponse sans image : la robe attend « à vérifier », reçu gardé ; deux de suite arrêtent la file',async()=>{
  const app=browser(),ids=[1,2,3,4,5]
  for(const n of ids){const job=run(n);job.request.tabLimit=4;await app.send(job)}
  await failing(app,1,100,'no_image')
  let poll=(await app.send(status(ids))).value
  assert.equal(poll[uid(1)].state,'check');assert.match(poll[uid(1)].text,/répondu sans image/);assert.equal(poll[uid(1)].again,undefined)
  assert.equal(app.local['photo-send:'+uid(1)].note,'no_image')
  assert.ok(app.closed.includes(100),'la place est rendue')
  assert.equal(app.local.photoDry.halted,false)
  // Après un redémarrage de Chrome : toujours « à vérifier », sans reprise automatique.
  app.restartBrowser()
  for(const n of [2,3,4,5]){const job=run(n);job.request.tabLimit=4;await app.send(job)}
  poll=(await app.send(status(ids))).value
  assert.equal(poll[uid(1)].state,'check');assert.match(poll[uid(1)].text,/répondu sans image/);assert.equal(poll[uid(1)].needsDepositRecovery,undefined)
  const tab=app.opened.at(-1)
  await failing(app,2,tab,'no_image')
  assert.equal(app.local.photoDry.halted,true,'deux réponses sans image de suite : file arrêtée')
})
