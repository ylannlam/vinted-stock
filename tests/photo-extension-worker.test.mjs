import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'

const script = await readFile(new URL('../extensions/chat-photo/background.js', import.meta.url), 'utf8')
const uid = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const run = n => ({type: 'stock', request: {action: 'run', autoSend: true, id: uid(n), token: uid(n + 50), count: 3, mode: 'extra', prompt: 'Fond et robe ' + n}})
const status = ids => ({type: 'stock', request: {action: 'status', ids: ids.map(uid)}})
const chat = (action, fields) => ({type: 'chat', action, ...fields})
const source = {url: 'https://vinted-stock.vercel.app/#alicia/preparations', id: 'installed', frameId: 0, documentId: 'site-a', tab: {id: 12, windowId: 9}}
const dest = (id, doc = 'chat-' + id) => ({...source, url: 'https://chatgpt.com/', documentId: doc, tab: {id, windowId: 9}})

function browser(onCreate, confirm = async () => ({ok: true, value: true})) {
  const state = {}, local = {}, opened = [], routed = []
  let listen, removed
  const api = {
    runtime: {id: 'installed', onMessage: {addListener: fn => {listen = fn}}},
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
        onCreate?.(id, send)
        return {id}
      },
      sendMessage: async (tab, message, options) => {
        routed.push({tab, message, options})
        if (message.type === 'confirm-send') return confirm(message.token)
        return {ok: true, value: {ext: 'jpg', base64: 'Zg=='}}
      },
    },
  }
  const restart = () => runInNewContext(script, {chrome: api, URL, console})
  restart()
  const send = (req, sender = source) => new Promise(resolve => listen(req, sender, result => resolve(structuredClone(result))))
  const restartBrowser = () => {delete state.stockVintedPhotoJobs; restart()}
  return {state, local, opened, routed, send, close: id => removed(id), restart, restartBrowser}
}

test('four stock jobs keep distinct photos; duplicate runs and unrelated documents cannot take or reset a slot', async () => {
  let earlyClaim
  const app = browser((id, send) => {
    if (id === 100) earlyClaim = send(chat('claim'), dest(id))
  })
  const results = await Promise.all([1, 2, 3, 4, 1, 5].map(n => app.send(run(n))))
  assert.deepEqual(results.map(r => r.ok), [true, true, true, true, true, false])
  assert.deepEqual(app.opened, [100, 101, 102, 103])
  assert.equal((await app.send(run(6), {...source, url: 'https://example.com/'})).ok, false)
  assert.equal((await app.send(run(6), {...source, frameId: 1})).ok, false)
  assert.equal((await app.send(chat('claim'), dest(451))).value, null)
  assert.equal((await app.send(chat('claim'), {...dest(100), url: 'https://chatgpt.com/c/previous'})).value, null)
  const claim = await earlyClaim
  assert.deepEqual(claim.value, {id: uid(1), autoSend: true, mode: 'extra', count: 3, prompt: 'Fond et robe 1'})
  assert.deepEqual((await app.send(chat('claim'), dest(100))).value, null)
  assert.equal((await app.send(chat('photo', {index: 0}), dest(101))).ok, false)
  assert.equal((await app.send(chat('photo', {index: 0}), dest(100, 'other'))).ok, false)
  assert.equal((await app.send(chat('photo', {index: 3}), dest(100))).ok, false)
  const payload = await app.send(chat('photo', {index: 0}), dest(100))
  assert.deepEqual(payload.value, {ext: 'jpg', base64: 'Zg=='})
  assert.equal(app.routed[0].tab, source.tab.id)
  assert.equal(app.routed[0].options.documentId, source.documentId)
  assert.equal(app.routed[0].message.token, uid(51))
  assert.equal((await app.send({type: 'stock', request: {action: 'reset', id: uid(1)}})).ok, false)
  app.restart()
  assert.equal((await app.send(chat('photo', {index: 1}), dest(100))).ok, true)
  await app.send(chat('progress', {state: 'prepared', text: 'Prêt à envoyer.'}), dest(100))
  assert.equal(app.routed.at(-1).message.type, 'end-photo')
  assert.equal((await app.send(run(1))).value.state, 'prepared')
  assert.equal(app.opened.length, 4)
  assert.equal((await app.send(status([1, 2]))).value[uid(1)].state, 'prepared')
  assert.ok(!JSON.stringify(app.state.stockVintedPhotoJobs[uid(1)]).includes('Fond et robe'))
  assert.equal((await app.send(chat('photo', {index: 0}), dest(100))).ok, false)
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
  assert.deepEqual(app.local, {})
  deny = false
  const grant = app.send(chat('before-send'), dest(100))
  await waiting
  app.close(100)
  assert.equal((await app.send(status([1]))).value[uid(1)].state, 'check')
  finishValidation()
  assert.equal((await grant).ok, false)
  await app.send(run(2))
  await app.send(chat('claim'), dest(101))
  assert.equal((await app.send(chat('before-send'), dest(101))).value, true)
  app.restartBrowser()
  assert.equal((await app.send(run(2))).value.state, 'check')
  assert.equal((await app.send(status([1, 2]))).value[uid(1)].state, 'check')
  assert.equal(app.opened.length, 2)
})

test('manual login precedes the claim; closure and reload preserve ambiguous drafts and free available slots', async () => {
  const app = browser()
  await Promise.all([1, 2, 3, 4].map(n => app.send(run(n))))
  app.close(102)
  assert.equal((await app.send(status([3]))).value[uid(3)].state, 'error')
  assert.ok((await app.send(run(3))).ok)
  for (const i of [100, 101]) await app.send(chat('claim'), dest(i))
  assert.equal((await app.send(chat('claim'), dest(100, 'reloaded'))).value, null)
  app.close(101)
  const s = await app.send(status([1, 2, 3, 4]), {...source, documentId: 'site-new'})
  assert.deepEqual(Object.values(s.value).map(j => j.state), ['check', 'check', 'error', 'error'])
  assert.equal((await app.send(chat('claim'), dest(103))).value, null)
  assert.equal((await app.send(run(1))).value.state, 'check')
  await app.send({type: 'stock', request: {action: 'reset', id: uid(1)}})
  assert.equal((await app.send(run(1))).value.state, 'running')
  app.close(source.tab.id)
  assert.equal((await app.send(status([1]))).value[uid(1)].state, 'error')
})
