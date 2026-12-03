// Observe only the response to the message sent by the assigned extension tab.
(() => {
  const thread = () => location.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?c\/[\w-]+\/?$/i)?.[0]
  const user = '[data-message-author-role="user"],[data-turn="user"]'
  const assistant = '[data-message-author-role="assistant"],[data-turn="assistant"]'
  const turn = 'article,[data-testid^="conversation-turn-"],[data-turn-id]'
  const editor = '#prompt-textarea,[contenteditable="true"].ProseMirror,main form textarea'
  const ignored = 'form,[contenteditable="true"],nav,aside,[role="dialog"],[hidden],[aria-hidden="true"]'
  const stop = 'button[data-testid*="stop" i],button[aria-label*="stop generating" i],button[aria-label*="stop streaming" i],button[aria-label*="arrêter" i],button[aria-label*="interrompre" i]'
  const voiceLabel = /\bvoice\b|\bvocal(?:e)?\b|\bvoix\b|waveform|audio[- ]wave/i
  const stopLabel = /\bstop\b|arr[êe]ter|interrompre/i
  function controls(box) {
    const composer = box?.closest('form,[data-type="unified-composer"],[data-testid="composer"]') ||
      document.querySelector('form:has(#prompt-textarea),[data-testid="composer"]')
    const candidates = composer ? composer.querySelectorAll('button') : document.querySelectorAll(
      '#composer-submit-button,button[data-testid^="composer-voice"],button[data-testid="composer-speech-button"]')
    const buttons = [...candidates].filter(visible)
    const label = button => [button.dataset.testid,button.getAttribute('aria-label'),button.title].filter(Boolean).join(' ')
    const voice = buttons.some(button => {
      if (button.disabled || button.getAttribute('aria-disabled') === 'true') return false
      const name = label(button)
      if (/dictat|dict[ée]e|microphon|mute|désactiver/i.test(name)) return false
      if (voiceLabel.test(name) || voiceLabel.test(button.querySelector('use')?.getAttribute('href') || '')) return true
      // The unlabelled submit control can display the vertical bars of the voice waveform.
      if (button.id !== 'composer-submit-button' && button.dataset.testid !== 'composer-speech-button') return false
      const bars = [...button.querySelectorAll('svg rect,svg line')].filter(el =>
        el.tagName.toLowerCase()==='rect' ? Number(el.getAttribute('height'))>Number(el.getAttribute('width')) :
          el.getAttribute('x1')===el.getAttribute('x2') && el.getAttribute('y1')!==el.getAttribute('y2'))
      return bars.length>=3
    })
    return {generating:active(document,stop)||buttons.some(b=>stopLabel.test(label(b))),voice}
  }
  const pending = '[aria-busy="true"],[role="progressbar"],[data-is-streaming="true"],[data-testid*="imagegen-loading"],[data-testid*="image-generation-progress"]'
  const done = '[data-testid="copy-turn-action-button"],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"],[data-is-streaming="false"],[data-testid="imagegen-complete"],[data-generation-status="completed"]'
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0'
  const active = (root, selector) => [...root.querySelectorAll(selector)].some(visible)
  const text = el => (el?.innerText || el?.textContent || '').replace(/\s+/gu, ' ').trim()
  const skuOf = value => value.match(/Référence\s+de\s+suivi\s*:\s*([\w-]+)\./iu)?.[1]
  function turns() {
    const all = [...document.querySelectorAll(user + ',' + assistant + ',' + turn)]
    const result = []
    for (const el of all) {
      if (el.closest(ignored)) continue
      const root = el.closest(turn) || el
      if (result.some(entry => entry.root === root)) continue
      const heading = text(root.querySelector('h5,h6,.sr-only')).toLowerCase()
      const role = root.matches(user) || root.querySelector(user) || /^(you said|vous avez dit|tu as dit)/.test(heading) ? 'user'
        : root.matches(assistant) || root.querySelector(assistant) || /^(chatgpt|l.assistant) (said|a dit)/.test(heading) || root.querySelector(done) ? 'assistant' : null
      if (role) result.push({root,role})
    }
    return result
  }
  function outputs(root) {
    const results = new Set()
    for (const img of root.querySelectorAll('img')) {
      if (img.closest(ignored + ',' + user) || !img.complete || !img.naturalWidth || !visible(img)) continue
      const src = img.currentSrc || img.src
      if (/avatar|profile picture|photo de profil/i.test(img.alt + ' ' + src)) continue
      const marked = /generated image|image générée|image créée|image generated/i.test(img.alt) || img.closest('[data-testid*="imagegen"],[data-testid*="generated-image"]')
      if (marked || (Math.min(img.naturalWidth,img.naturalHeight) >= 128 && /\/estuary\/content|\/backend-api\/files\/|\.oaiusercontent\.com\/|^blob:/i.test(src))) results.add(src)
    }
    for (const link of root.querySelectorAll('a[href]')) {
      if (link.closest(ignored + ',' + user) || !visible(link)) continue
      const href = link.getAttribute('href')
      const asset = /^(?:sandbox:\/mnt\/data\/|(?:https:\/\/chatgpt\.com)?\/(?:backend-api\/(?:estuary\/content|files)|mnt\/data)(?:[/?]|$))/i.test(href)
      if (asset && /\.(png|jpe?g|webp|gif|avif)(?:\b|$)/i.test([href,link.download,text(link)].join(' '))) results.add(href)
    }
    return [...results].sort()
  }
  const ask = async (action, data={}) => {
    const reply = await chrome.runtime.sendMessage({type:'chat',action,...data})
    if (!reply?.ok) throw Error(reply?.error || 'Suivi interrompu.')
    return reply.value
  }
  let canClose = () => false
  chrome.runtime.onMessage.addListener((req,sender,respond) => {
    if (sender.id === chrome.runtime.id && !sender.tab && req?.type === 'photo-close-ready') respond(canClose(req.attemptId,req.path))
  })

  function watch(job, fromClick) {
    const started = Date.now()
    let path = job.path || '', accepted = job.state === 'sent', uncertain = job.state === 'check'
    let sawGeneration = !!job.generationActive, recordedGeneration = sawGeneration, voiceSince = 0
    let stable = '', since = 0, checking = false, stopped = false, timer
    let interacted = false, verifiedPath = job.verified ? path : ''
    const userInput = e => {
      if(e.isTrusted && e.inputType?.startsWith('insert') && e.target.closest?.(editor)) interacted=true
    }
    const manualStop = e => {
      const button=e.target.closest?.('button')
      if(e.isTrusted && button && (button.matches(stop)||stopLabel.test(button.getAttribute('aria-label')||''))) interacted=true
    }
    const observer = new MutationObserver(() => schedule(250))
    function inspect() {
      const currentPath = thread() || ''
      const list = turns(), users = list.filter(entry => entry.role === 'user')
      const matches = users.filter(entry => skuOf(text(entry.root)) === job.sku)
      const transcriptMatch = users.length===0 && [...document.querySelectorAll('main p,main .whitespace-pre-wrap')].some(el=>
        !el.closest(ignored+','+assistant) && skuOf(text(el))===job.sku)
      const matched = matches.length > 0 || transcriptMatch
      const foreign = users.some(entry => {const sku=skuOf(text(entry.root));return sku && sku!==job.sku})
      const moved = (path && currentPath && path.replace(/\/$/,'') !== currentPath.replace(/\/$/,'')) || (!currentPath && !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(location.pathname))
      if (moved || (foreign && !matched) || interacted) return {detached:true}
      const box = [...document.querySelectorAll(editor)].find(visible)
      const empty = box ? !(box.value || text(box)).trim() : false
      const relevant = matches.length ? list.slice(list.indexOf(matches[0])+1) : list
      const replies = relevant.filter(entry=>entry.role==='assistant').map(entry=>entry.root)
      const owned = matched || (currentPath && (fromClick || path === currentPath) && (empty || replies.length))
      const control = controls(box)
      if (control.generating && (fromClick || matched || (verifiedPath && verifiedPath===currentPath))) sawGeneration=true
      const busy = control.generating || replies.some(root=>root.matches(pending) || active(root,pending))
      const bound = matched || (!!currentPath && verifiedPath===currentPath) || (fromClick && sawGeneration && (!path || currentPath===path))
      const failed = replies.some(root=>active(root,'[data-testid="conversation-turn-error"],[data-testid="generation-error"],[role="alert"]'))
      if(failed)return {detached:true,failed:true}
      const voiceReady = sawGeneration && control.voice && !control.generating && bound
      const assets = matched || (verifiedPath && verifiedPath === currentPath) ? replies.flatMap(outputs) : []
      const last = replies.at(-1)
      const finished = last && (last.matches(done) || !!last.querySelector(done))
      const downloadReady = last && !!last.querySelector('button[aria-label*="download" i],button[aria-label*="télécharger" i],a[download]')
      const loadingImage = last && [...last.querySelectorAll('img')].some(img=>visible(img) && !img.closest(ignored) && !img.complete)
      return {path:currentPath, matched, bound, voiceReady, hasComposer:!!box, accepted:sawGeneration || matched || owned || (fromClick && empty && busy),
        empty, signature:assets.length && !busy && !loadingImage ? JSON.stringify(assets) : '', finished, fallbackReady:downloadReady || (sawGeneration && !busy),
        mayClose:!!currentPath && bound && (voiceReady || !box || empty)}
    }
    function clean() {
      stopped=true;clearTimeout(timer);observer.disconnect()
      document.removeEventListener('beforeinput',userInput,true)
      document.removeEventListener('click',manualStop,true)
    }
    function schedule(delay) {
      if (stopped || checking || timer) return
      timer=setTimeout(()=>{timer=null;void check()},delay)
    }
    async function check() {
      checking=true
      try {
        const obs=inspect()
        if (obs.detached) {
          await ask('photo-result',{id:job.id,attemptId:job.attemptId,stage:'detached',path,matched:false,failed:!!obs.failed})
          clean();return
        }
        if (obs.accepted && (!accepted || (!path && obs.path) || (obs.bound && obs.path && !verifiedPath) || (sawGeneration && !recordedGeneration))) {
          await ask('photo-result',{id:job.id,attemptId:job.attemptId,stage:'sent',path:obs.path,matched:obs.matched,generationActive:sawGeneration})
          accepted=true;recordedGeneration=sawGeneration
          if(obs.path)path=obs.path
          if(obs.path&&obs.bound)verifiedPath=obs.path
        }
        if (obs.signature!==stable) {stable=obs.signature;since=Date.now()}
        // Wait for the response controls as well as a loaded output. A preview during streaming is not final.
        voiceSince=obs.voiceReady ? voiceSince || Date.now() : 0
        const returnedToVoice=voiceSince && Date.now()-voiceSince>=650
        const finishedOutput=!fromClick && !obs.hasComposer && stable && ((obs.finished && Date.now()-since>=2200) || (obs.fallbackReady && Date.now()-since>=12000))
        // A new chat can finish before its permanent URL is assigned. Keep its tab available in that case.
        if (accepted && ((returnedToVoice && (obs.path || (!path && Date.now()-voiceSince>=3000))) || (obs.path && finishedOutput))) {
          canClose=(attemptId,expectedPath)=>{
            const now=inspect()
            return attemptId===job.attemptId && !!expectedPath && expectedPath===now.path && now.mayClose && (returnedToVoice ? now.voiceReady : (now.finished || now.fallbackReady) && now.signature===stable)
          }
          await ask('photo-result',{id:job.id,attemptId:job.attemptId,stage:'generated',path:obs.path,matched:obs.matched,generationActive:sawGeneration,close:obs.mayClose})
          clean();return
        }
        if (!accepted && !uncertain && Date.now()-started>(obs.empty?120000:25000)) {
          await ask('photo-result',{id:job.id,attemptId:job.attemptId,stage:'check',path:obs.path,matched:false})
          uncertain=true
        }
      } catch { /* Retry after a worker wake. No request in this observer sends a prompt. */ }
      finally {checking=false;schedule(1100)}
    }
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true})
    document.addEventListener('beforeinput',userInput,true)
    document.addEventListener('click',manualStop,true)
    void check()
  }
  globalThis.stockPhotoResult = {watch, generating:()=>controls([...document.querySelectorAll(editor)].find(visible)).generating}
  if (thread()) ask('resume-result').then(job=>{if(job)watch(job,false)}).catch(()=>{})
})()
