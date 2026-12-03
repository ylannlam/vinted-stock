import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'

const script = await readFile(new URL('../extensions/chat-photo/background.js', import.meta.url), 'utf8')
const uid = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const run = n => ({type: 'stock', request: {action: 'run', id: uid(n), token: uid(n + 50), count: 3, mode: 'extra', prompt: 'Fond et robe ' + n}})
const status = ids => ({type: 'stock', request: {action: 'status', ids: ids.map(uid)}})
const chat = (action, fields) => ({type: 'chat', action, ...fields})
const source = {url: 'https://vinted-stock.vercel.app/#alicia/preparations', id: 'installed', frameId: 0, documentId: 'site-a', tab: {id: 12, windowId: 9}}
const dest = (id, doc = 'chat-' + id) => ({...source, url: 'https://chatgpt.com/', documentId: doc, tab: {id, windowId: 9}})

function browser() {
  const state = {}, opened = [], routed = []
  let listen, removed
  const api = {
    runtime: {id: 'installed', onMessage: {addListener: fn => {listen = fn}}},
    storage: {session: {
      get: async () => structuredClone(state),
      set: async v => Object.assign(state, structuredClone(v)),
    }},
    tabs: {
      onRemoved: {addListener: fn => {removed = fn}},
      create: async options => {
        assert.equal(options.url, 'about:blank')
        assert.equal(options.windowId, 9)
        const id = 100 + opened.length
        opened.push(id)
        return {id}
      },
      update: async (id, options) => {
        assert.equal(options.url, 'https://chatgpt.com/')
        assert.ok(Object.values(state.stockVintedPhotoJobs).some(job => job.tab === id))
      },
      sendMessage: async (tab, message, options) => {
        routed.push({tab, message, options})
        return {ok: true, value: {ext: 'jpg', base64: 'Zg=='}}
      },
    },
  }
  const restart = () => runInNewContext(script, {chrome: api, URL, console})
  restart()
  const send = (req, sender = source) => new Promise(resolve => listen(req, sender, result => resolve(structuredClone(result))))
  return {state, opened, routed, send, close: id => removed(id), restart}
}

test('four stock jobs keep distinct photos; duplicate runs and unrelated documents cannot take or reset a slot', async () => {
  const app = browser()
  const results = await Promise.all([1, 2, 3, 4, 1, 5].map(n => app.send(run(n))))
  assert.deepEqual(results.map(r => r.ok), [true, true, true, true, true, false])
  assert.deepEqual(app.opened, [100, 101, 102, 103])
  assert.equal((await app.send(run(6), {...source, url: 'https://example.com/'})).ok, false)
  assert.equal((await app.send(run(6), {...source, frameId: 1})).ok, false)
  assert.equal((await app.send(chat('claim'), dest(451))).value, null)
  assert.equal((await app.send(chat('claim'), {...dest(100), url: 'https://chatgpt.com/c/previous'})).value, null)
  const claim = await app.send(chat('claim'), dest(100))
  assert.deepEqual(claim.value, {id: uid(1), mode: 'extra', count: 3, prompt: 'Fond et robe 1'})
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
