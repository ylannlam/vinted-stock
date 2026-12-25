// Worker-only snapshots. The task ID lets Stock Vinted resolve the product on its own server.
// Never persist prompt text, photo contents, tab addresses, errors or transfer credentials here.
const stockPhotoDiagnostics = (() => {
  const indexKey = 'stock-photo-diagnostic-index-v1'
  const keyOf = id => 'photo-diag:' + id
  const maxAttempts = 160, maxEvents = 64
  const steps = new Set('run tab editor price level prompt attachments button reservation send ack generation deposit finish'.split(' '))
  const chatSteps = new Set('editor price level prompt attachments button reservation send ack'.split(' '))
  const outcomes = new Set('start ok blocked timeout changed clicked error check closed'.split(' '))
  const reasons = new Set(('control_missing menu_missing choice_missing value_unchanged level_unknown editor_missing existing_draft ' +
    'prompt_changed prompt_missing files_changed upload_timeout button_missing button_disabled button_covered generation_active ' +
    'price_unavailable reservation_denied draft_changed no_ack user_message generation_started tab_open_failed source_closed ' +
    'chat_closed chat_stalled other_sku other_thread route_pending operator_stopped generation_error voice_returned image_ready operator_confirmed prompt_identity_pending result_files_pending result_verify_pending view_read view_upload commit_start deposit_confirmed completion_marker wrong_finish_marker series_visible view_saved result_read_error source_reloaded chat_reloaded browser_restart editor_timeout result_timeout first_resource_unavailable photo_unavailable auto_retry usage_limit no_result no_image queue_halted queue_resumed').split(' '))
  const states = new Set(['running', 'prepared', 'error', 'blocked', 'check', 'sent', 'submitted', 'depositing', 'generated'])
  let cache

  function safeDetails(raw = {}) {
    const safe = {}
    if (!raw || typeof raw !== 'object') return safe
    for (const name of ['present','enabled','covered','busy','match','ordered','foreground','userSeen']) if (typeof raw[name] === 'boolean') safe[name] = raw[name]
    for (const name of ['expected','observed','replyCount','candidates','view','imageNodes','canvasNodes','frameNodes','viewButtons']) if (Number.isInteger(raw[name]) && raw[name] >= 0 && raw[name] <= 200) safe[name] = raw[name]
    if (['extra', 'high', 'medium'].includes(raw.requested)) safe.requested = raw.requested
    if (['extra', 'high', 'medium', 'low', 'other', 'unknown'].includes(raw.actual)) safe.actual = raw.actual
    if (['slider', 'choice', 'none'].includes(raw.control)) safe.control = raw.control
    if (['empty', 'matching', 'same_sku', 'other_stock', 'custom', 'saved_custom'].includes(raw.draftKind)) safe.draftKind = raw.draftKind
    if (reasons.has(raw.reason)) safe.reason = raw.reason
    return safe
  }
  function extend(record, step, outcome, details, state) {
    const prev = record.events.at(-1), at = Math.max(Date.now(), record.updatedAt)
    const same=prev?.step===step && prev.outcome===outcome && record.state===state && JSON.stringify(prev.details)===JSON.stringify(details)
    if(same && (step!=='generation'||outcome!=='start'||at-prev.at<30000))return record
    // A repeated observation advances the sync revision without consuming the history of the attempt.
    const event={seq:(prev?.seq||0)+1,at,step,outcome,details}
    if(same)event.firstCheckAt=prev.firstCheckAt||prev.at
    const events=(same?record.events.slice(0,-1):record.events).concat(event)
    return {...record, updatedAt: at, state, events: events.length > maxEvents ? [...events.slice(0, 4), ...events.slice(-(maxEvents - 4))] : events}
  }
  // The reservation is recorded before any click: without it, or anything that follows it, no message left.
  const mayHaveSent = r => r.events.some(e => e.step === 'reservation' && e.outcome === 'ok' || ['send', 'ack', 'generation', 'deposit'].includes(e.step) && e.outcome !== 'blocked')
  // A « changed » step means the user acted in that chat: only the user knows whether they sent it.
  async function neverSent(taskId, jobs) {
    const records = [...(await load(jobs)).values()].filter(r => r.taskId === taskId)
    return records.length > 0 && !records.some(r => mayHaveSent(r) || r.events.some(e => e.step === 'prompt' && e.outcome === 'changed'))
  }
  async function load(jobs) {
    if (cache) return cache
    const ids = (await chrome.storage.local.get(indexKey))[indexKey] || []
    const stored = ids.length ? await chrome.storage.local.get(ids.map(keyOf)) : {}
    const records = new Map(), repairs = {}
    for (const id of ids) {
      let r = stored[keyOf(id)]
      if (!r) continue
      // Session storage is reset by a browser restart. The trace still explains exactly
      // how far the interrupted job got without claiming that a click happened.
      const current = jobs[r.taskId]
      if (r.state === 'running' && (current?.attemptId !== id || current.state !== 'running')) {
        const state = current?.attemptId === id && states.has(current.state) ? current.state :
          mayHaveSent(r) ? 'check' : 'error'
        const outcome = ['sent','submitted','generated','prepared'].includes(state) ? 'ok' : state
        r = extend(r, 'finish', outcome, {reason: 'browser_restart'}, state)
        repairs[keyOf(id)] = r
      }
      records.set(id, r)
    }
    if (Object.keys(repairs).length) await chrome.storage.local.set(repairs)
    cache = records
    return cache
  }
  async function start(taskId, request, jobs) {
    const records = await load(jobs), attemptId = crypto.randomUUID(), at = Date.now()
    const version = chrome.runtime.getManifest().version
    const base = {attemptId, taskId, version, mode: request.mode, expected: request.count,
      startedAt: at, updatedAt: at, state: 'running', events: [], acknowledged: 0}
    const record = extend(base, 'run', 'start', {requested: request.mode, expected: request.count}, 'running')
    if (records.size >= maxAttempts) {
      const history = [...records.values()]
      const victim = history.find(r => r.state !== 'running' && r.acknowledged === revision(r)) ||
        history.find(r => r.state !== 'running') || history[0]
      await chrome.storage.local.remove(keyOf(victim.attemptId))
      records.delete(victim.attemptId)
    }
    await chrome.storage.local.set({[indexKey]: [...records.keys(), attemptId], [keyOf(attemptId)]: record})
    records.set(attemptId, record)
    return attemptId
  }
  async function append(id, step, outcome, raw, nextState, jobs) {
    if (!id || !steps.has(step) || !outcomes.has(outcome)) return false
    const records = await load(jobs), record = records.get(id)
    if (!record) return false
    const tracking = ['submitted','sent','check','depositing'].includes(record.state) && ['ack','generation','deposit'].includes(step)
    if (record.state !== 'running' && !tracking) return false
    const state = states.has(nextState) ? nextState : record.state
    const next = extend(record, step, outcome, safeDetails(raw), state)
    if (record === next) return false
    await chrome.storage.local.set({[keyOf(id)]: next})
    records.set(id, next)
    return true
  }
  const revision = r => r.events.at(-1)?.seq || 0
  async function list(request, jobs) {
    if (request.taskId != null && !uuid(request.taskId)) throw Error('Tâche de diagnostic incorrecte.')
    if (request.limit != null && (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 12)) throw Error('Nombre de tentatives incorrect.')
    const records = [...(await load(jobs)).values()].filter(r =>
      (!request.taskId || r.taskId === request.taskId) && (!request.pendingOnly || r.acknowledged < revision(r)))
    if (!request.pendingOnly) records.reverse()
    return {attempts: records.slice(0, request.limit || 12).map(({acknowledged, ...snapshot}) => snapshot)}
  }
  async function acknowledge(receipts, jobs) {
    if (!Array.isArray(receipts) || receipts.length > 12 ||
        receipts.some(r => !uuid(r?.attemptId) || !Number.isSafeInteger(r?.seq) || r.seq < 1)) throw Error('Accusé de diagnostic incorrect.')
    const records = await load(jobs), updates = new Map()
    for (const {attemptId, seq} of receipts) {
      const r = updates.get(attemptId) || records.get(attemptId)
      if (r && seq <= revision(r) && seq > r.acknowledged) updates.set(attemptId, {...r, acknowledged: seq})
    }
    if (updates.size) {
      await chrome.storage.local.set(Object.fromEntries([...updates].map(([id, r]) => [keyOf(id), r])))
      for (const [id, r] of updates) records.set(id, r)
    }
    return true
  }
  return {start, neverSent, append, list, acknowledge, chatStep: s => chatSteps.has(s), outcome: s => outcomes.has(s)}
})()
