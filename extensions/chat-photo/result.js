// Observe only the response to the message sent by the assigned extension tab.
(() => {
  if(globalThis.stockPhotoResult?.resume){globalThis.stockPhotoResult.resume();return}
  const expanded=new WeakSet()
  function expandPrompt(root){
    if(!root)return
    const button=[...root.querySelectorAll('button,[role="button"],summary,a,[tabindex],.cursor-pointer')].find(el=>
      !expanded.has(el)&&visible(el)&&!el.closest(ignored)&&[text(el),el.getAttribute('aria-label')||''].some(label=>
        /^(?:afficher plus|voir plus|lire la suite|show more|read more|expand message)$/iu.test(label.trim())))
    if(button){expanded.add(button);button.click()}
  }
  const thread = () => stockPhotoThread.path(location.pathname)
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
      const root = el.closest('[data-testid^="conversation-turn-"]') || el.closest('[data-turn]') || el.closest(turn) || el
      if (result.some(entry => entry.root.contains(root))) continue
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
  let canClose = () => false, probe = () => {}
  chrome.runtime.onMessage.addListener((req,sender,respond) => {
    if(sender.id!==chrome.runtime.id || sender.tab)return
    if(req?.type==='photo-close-ready')respond(canClose(req.attemptId,req.path))
    if(req?.type==='photo-result-probe'){probe(req.attemptId);respond(true)}
  })

  let currentWatch=null
  function watch(job, fromClick) {
    if(currentWatch && currentWatch.id===job.id && currentWatch.attemptId===job.attemptId)return
    currentWatch={id:job.id,attemptId:job.attemptId}
    const started = Date.now()
    let path = job.path || '', verified = !!job.verified, accepted = job.state==='sent'
    let sawGeneration = !!job.generationActive, recordedGeneration = sawGeneration
    let needsIdentity = job.state==='check', uncertain = job.state==='check'
    const uploaded=new Map()
    let retryAfter=0,lastNotice='',depositSignature='',depositSince=0
    let keepOpen = false, cancelled = false
    let pauseReason = '', pausedSince = 0, reportedPause = ''
    let voiceSince = 0, stable = '', since = 0
    let checking = false, again = false, stopped = false, timer

    const userInput = event => {
      if(event.isTrusted && event.inputType?.startsWith('insert') && event.target.closest?.(editor))keepOpen=true
    }
    const manualStop = event => {
      const button=event.target.closest?.('button')
      if(event.isTrusted && button && (button.matches(stop)||stopLabel.test(button.getAttribute('aria-label')||''))){
        cancelled=true
        wake()
      }
    }
    function inspect() {
      const currentPath = thread()
      const sameThread = !!path && !!currentPath && stockPhotoThread.id(path)===stockPhotoThread.id(currentPath)
      if(verified && !sameThread)return {pause:currentPath?'other_thread':'route_pending'}
      if(!currentPath && !stockPhotoThread.home(location.pathname))return {pause:'route_pending'}

      const list=turns(), users=list.filter(entry=>entry.role==='user')
      const lastUser=users.at(-1)?.root
      const matchesRun=root=>!!job.reference&&[text(root),root?.textContent||''].some(value=>
        [...value.matchAll(/Repère\s+de\s+génération\s*:\s*([\da-f-]{36})\./giu)].some(m=>m[1]===job.reference))
      if(lastUser && job.reference && !matchesRun(lastUser))expandPrompt(lastUser)
      const tagged=users.map(entry=>({entry,sku:skuOf(text(entry.root)) || skuOf(entry.root.textContent||'')})).filter(item=>item.sku)
      const latest=tagged.at(-1)
      if(latest && latest.sku!==job.sku)return {pause:'other_sku'}
      const transcriptMatch=!users.length && [...document.querySelectorAll('main p,main .whitespace-pre-wrap')].some(el=>
        !el.closest(ignored+','+assistant) && skuOf(text(el))===job.sku)
      const marker=latest && matchesRun(latest.entry.root)
      const matched=job.reference ? !!(latest?.sku===job.sku && marker) : latest?.sku===job.sku || transcriptMatch
      if(matched)needsIdentity=false
      const following=latest?list.slice(list.indexOf(latest.entry)+1):list
      const nextUser=latest ? following.findIndex(entry=>entry.role==='user') : -1
      const replies=(nextUser<0?following:following.slice(0,nextUser)).filter(entry=>entry.role==='assistant').map(entry=>entry.root)
      const last=replies.at(-1)
      const box=[...document.querySelectorAll(editor)].find(visible)
      const empty=box ? !(box.value || text(box)).trim() : false
      const control=controls(box)
      const bound=matched || (verified && sameThread && (!needsIdentity || replies.length>0)) || (fromClick && !needsIdentity && nextUser<0)
      const pendingResponse=replies.some(root=>root.matches(pending) || active(root,pending))
      if(bound && nextUser<0 && (control.generating || pendingResponse))sawGeneration=true
      const busy=control.generating || pendingResponse
      const failed=last && (last.matches('[data-testid="generation-error"],[data-testid="conversation-turn-error"]') ||
        active(last,'[data-testid="generation-error"],[data-testid="conversation-turn-error"]') ||
        [...last.querySelectorAll('[role="alert"]')].some(el=>visible(el) && /something went wrong|failed to generate|unable to generate|une erreur est survenue|impossible de générer/i.test(text(el))))
      if(failed)return {pause:'generation_error'}

      const ownReply=!!(job.reference&&latest?.sku===job.sku&&marker&&nextUser<0)
      const files=ownReply?stockGeneratedPhotos.collect(replies,latest.entry.root):[]
      const assets=matched || (verified && sameThread) ? replies.flatMap(outputs) : []
      const finished=last && (last.matches(done) || !!last.querySelector(done))
      const downloadReady=last && !!last.querySelector('button[aria-label*="download" i],button[aria-label*="télécharger" i],a[download]')
      const loading=last && [...last.querySelectorAll('img')].some(img=>visible(img) && !img.closest(ignored) && !img.complete)
      const voiceReady=bound && sawGeneration && nextUser<0 && control.voice && !busy
      const outputReady=assets.length>0 && !busy && !loading && (finished || downloadReady)
      return {path:currentPath, matched, bound, empty, voiceReady, outputReady, files, ownReply, filesReady:files.length>0&&!busy&&!loading&&(finished||downloadReady||voiceReady||(ownReply&&control.voice)),
        signature:outputReady?JSON.stringify(assets):'', accepted:matched || (bound && (sawGeneration || (verified && sameThread))),
        pin:!!currentPath && (matched || (!job.reference && bound && sawGeneration)),
        mayClose:!!currentPath && bound && nextUser<0 && !keepOpen && (voiceReady || empty || !box)}
    }
    const report=(stage,fields={})=>ask('photo-result',{id:job.id,attemptId:job.attemptId,stage,...fields})
    function clean(){
      stopped=true;clearTimeout(timer);observer.disconnect()
      document.removeEventListener('beforeinput',userInput,true)
      document.removeEventListener('click',manualStop,true)
    }
    function wake(){
      if(stopped)return
      if(checking){again=true;return}
      clearTimeout(timer)
      void check()
    }
    async function check(){
      checking=true
      try{
        if(cancelled){
          await report('stopped',{path})
          clean();return
        }
        const obs=inspect(),now=Date.now()
        if(obs.pause){
          if(obs.pause!=='generation_error')needsIdentity=true
          stable='';voiceSince=0
          if(pauseReason!==obs.pause){pauseReason=obs.pause;pausedSince=now}
          // Keep the tab/attempt association, even if a different transcript is shown for several seconds.
          if(now-pausedSince>=10000 && reportedPause!==pauseReason){
            await report('paused',{path,reason:pauseReason})
            reportedPause=pauseReason;uncertain=true;accepted=false
          }
          return
        }
        pauseReason=''
        if(obs.accepted && (!accepted || (obs.pin && (!verified || !path)) || (sawGeneration && !recordedGeneration))){
          const response=await report('sent',{path:obs.pin?obs.path:path,matched:obs.matched,generationActive:sawGeneration})
          accepted=true;uncertain=false;reportedPause=''
          recordedGeneration=sawGeneration
          if(response?.path){path=response.path;verified=response.verified}
        }
        if(obs.signature!==stable){stable=obs.signature;since=now}
        voiceSince=obs.voiceReady ? voiceSince || now : 0
        const returnedToVoice=voiceSince && now-voiceSince>=(obs.path?650:3000)
        // If a background tab missed the busy button, a completed assistant output for this SKU is independent evidence.
        const finishedOutput=obs.path && stable && obs.outputReady && now-since>=2500
        const fileSignature=obs.files.map(a=>a.key).join('\n')
        if(fileSignature!==depositSignature){depositSignature=fileSignature;depositSince=now}
        const filesReady=obs.filesReady&&obs.files.length>=(job.minimum||1)&&now-depositSince>=(job.minimum?2500:5000)
        if(accepted && (returnedToVoice || finishedOutput || (job.reference&&filesReady))){
          if(job.reference){
            const send=(action,data={})=>ask(action,{id:job.id,reference:job.reference,attemptId:job.attemptId,path:obs.path,...data})
            const notice=async (text,issue=false)=>{if(lastNotice!==text){await send('deposit-progress',{text,issue});lastNotice=text}}
            if(!obs.path||!verified||!obs.ownReply||!filesReady){
              if(obs.path&&verified&&now>=retryAfter){
                retryAfter=now+8000
                await notice(!obs.ownReply?'En attente du repère de cette annonce dans le message ChatGPT.':job.minimum?'En attente des images de cette annonce · '+obs.files.length+' / '+job.minimum:'Génération terminée. En attente des fichiers de cette annonce dans ChatGPT.')
              }
              return
            }
            if(now<retryAfter)return
            try{
              if(obs.files.length>20)throw Error('Plus de 20 images détectées. Vérifie la conversation.')
              await notice('Dépôt des photos sur Stock Vinted en cours…')
              const hashes=[],galleryDigests=new Set()
              for(const asset of obs.files){
                if(!uploaded.has(asset.key)){
                  const file=await stockGeneratedPhotos.load(asset,url=>send('deposit-cdn',{url}),()=>{
                    const current=inspect()
                    return !cancelled && current.ownReply && current.path===obs.path
                  })
                  if(asset.group && galleryDigests.has(file.digest))throw Error('Deux vues de la galerie affichent encore le même fichier.')
                  await send('deposit-upload',file)
                  uploaded.set(asset.key,file.digest)
                }
                const digest=uploaded.get(asset.key)
                if(asset.group)galleryDigests.add(digest)
                hashes.push(digest)
              }
              const current=inspect()
              if(cancelled||current.path!==obs.path||!current.ownReply||!current.filesReady||
                  current.files.map(a=>a.key).join('\n')!==fileSignature)return
              await send('deposit-submit',{digests:[...new Set(hashes)]})
            }catch(error){
              retryAfter=Date.now()+15000
              await notice('Dépôt en attente · '+(error.message||'Transfert interrompu.'),true)
              return
            }
          }
          canClose=(attemptId,expectedPath)=>{
            const latest=inspect()
            return !cancelled && attemptId===job.attemptId && !!expectedPath &&
              stockPhotoThread.id(expectedPath)===stockPhotoThread.id(latest.path) && latest.mayClose &&
              (job.reference?latest.ownReply && latest.filesReady:returnedToVoice?latest.voiceReady:latest.outputReady && stable===latest.signature)
          }
          await report('generated',{path:obs.path,matched:obs.matched,generationActive:sawGeneration,close:obs.mayClose,
            reason:returnedToVoice?'voice_returned':'image_ready'})
          clean();return
        }
        if(!accepted && !uncertain && now-started>(obs.empty?120000:25000)){
          await report('check',{path,matched:false});uncertain=true
        }
      }catch{ /* The next observation retries without sending a second prompt. */ }
      finally{
        checking=false
        if(!stopped){
          if(again){again=false;queueMicrotask(wake)}
          else timer=setTimeout(wake,1100)
        }
      }
    }
    const observer=new MutationObserver(wake)
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true})
    document.addEventListener('beforeinput',userInput,true)
    document.addEventListener('click',manualStop,true)
    probe=attemptId=>{if(attemptId===job.attemptId)wake()}
    wake()
  }
  const resume=()=>{ask('resume-result').then(job=>{if(job)watch(job,false)}).catch(()=>{})}
  globalThis.stockPhotoResult = {watch,resume, generating:()=>controls([...document.querySelectorAll(editor)].find(visible)).generating}
  resume()
})()
