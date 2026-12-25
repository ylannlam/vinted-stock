// Observe only the response to the message sent by the assigned extension tab.
(() => {
  if(globalThis.stockPhotoResult?.resume){globalThis.stockPhotoResult.resume();return}
  const {turns,expand,identity,skuOf}=stockPhotoTranscript
  const thread = () => stockPhotoThread.path(location.pathname)
  const user = '[data-message-author-role="user"],[data-turn="user"]'
  const assistant = '[data-message-author-role="assistant"],[data-turn="assistant"]'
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
  const limitText = /(?:atteint|dépassé|épuisé)[^.]{0,60}\blimite|\blimite[^.]{0,60}(?:atteinte|dépassée|réinitialis)|(?:reached|hit|exceeded) (?:your|the|our)[^.]{0,60}\blimit|\blimit[^.]{0,40}(?:resets|reached)/iu
  const text = el => (el?.innerText || el?.textContent || '').replace(/\s+/gu, ' ').trim()
  function finishReference(reply){
    if(!reply||!reply.textContent.includes('FINI'))return ''
    const walker=document.createTreeWalker(reply,NodeFilter.SHOW_TEXT)
    let node,last
    while(node=walker.nextNode()){
      const el=node.parentElement
      if(node.textContent.trim()&&el&&!el.closest(ignored+',button,[role="button"],[role="toolbar"],[data-message-author-role="user"],[data-turn="user"]')&&visible(el))last=el
    }
    if(!last||last.closest('pre,code,blockquote'))return false
    const block=last.closest('p,li,div,section,article')
    const tail=(block&&reply.contains(block)?block:reply).innerText?.trimEnd().split(/\r?\n/).at(-1)?.trim()
    return tail?.match(/^FINI\s+([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/iu)?.[1].toLowerCase()||''
  }
  function userMessageId(root){
    const node=root?.closest('[data-message-id]')||root?.querySelector('[data-message-id]')
    const id=node?.getAttribute('data-message-id')||root?.closest('[data-turn-id]')?.getAttribute('data-turn-id')
    return /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id||'')?id:''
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
    if(req?.type==='photo-result-probe'){if(currentWatch?.attemptId===req.attemptId)probe(req.attemptId);else resume();respond(true)}
  })

  let currentWatch=null
  function watch(job, fromClick) {
    if(currentWatch && currentWatch.id===job.id && currentWatch.attemptId===job.attemptId)return
    currentWatch={id:job.id,attemptId:job.attemptId}
    const started = Date.now()
    let path = job.path || '', verified = !!job.verified, accepted = job.state==='sent'
    let sawGeneration = !!job.generationActive, recordedGeneration = sawGeneration
    let needsIdentity = job.state==='check', uncertain = job.state==='check'
    let confirmedMessageId=job.messageId||'', recordedMessageId=confirmedMessageId
    const uploaded=new Map()
    let retryAfter=0,lastNotice='',depositSignature='',depositSince=0
    const shortSeriesWait=180000,failedWait=120000
    // Réponse terminée faite de texte seul (refus, question en retour) : aucune image ne viendra de ce message.
    const noImageWait=240000
    let textOnlyKey='',textOnlySince=0
    // Work mode (13/12/2026): a series without FINI, and a « busy » state that never ends after FINI,
    // kept robes waiting for hours and blocked every tab. After FINI, 4 minutes of « busy » with no new
    // image counts as finished; without FINI, 10 idle minutes with no new image close a short series.
    const staleBusyWait=240000,silentSeriesWait=600000
    let idleFinishSince=0,idleSince=0,finishBusySince=0,staleBusy=false
    let lastObservation='',lastObserved=0,lastSample=0,seriesSeen=false,finishSeen=false
    const observe=async(reason,details={})=>{
      const signature=JSON.stringify([reason,details]),now=Date.now()
      if(!job.reference||now-lastObserved<(signature===lastObservation?30000:4000))return
      lastObservation=signature;lastObserved=now
      await ask('photo-observation',{id:job.id,attemptId:job.attemptId,reason,...details}).catch(()=>{})
    }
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

      const list=turns(job), users=list.filter(entry=>entry.role==='user')
      const lastUser=users.at(-1)?.root
      const matchesRun=root=>identity(root,job)
      if(lastUser && job.reference && !matchesRun(lastUser))expand(lastUser)
      const tagged=users.map(entry=>({entry,sku:skuOf(text(entry.root)) || skuOf(entry.root.textContent||'')})).filter(item=>item.sku)
      const latest=tagged.at(-1)
      if(latest && latest.sku!==job.sku)return {pause:'other_sku'}
      const transcriptMatch=!users.length && [...document.querySelectorAll('main p,main .whitespace-pre-wrap')].some(el=>
        !el.closest(ignored+','+assistant) && skuOf(text(el))===job.sku)
      const marker=latest && matchesRun(latest.entry.root)
      const lastMessageId=userMessageId(lastUser)
      const exact=!!(job.reference&&latest?.entry.root===lastUser&&marker)
      if(exact&&lastMessageId)confirmedMessageId=lastMessageId
      // ChatGPT can collapse or remount the already verified prompt once images arrive.
      // Only a previously authenticated message ID in the same pinned chat
      // survives that change. Reject a conflicting SKU or generation tag.
      const retained=!!(job.reference&&!exact&&verified&&sameThread&&lastUser&&
        (!latest||latest.entry.root===lastUser)&&
        confirmedMessageId&&confirmedMessageId===lastMessageId&&
        !/repère\s+de\s+génération\s*[:：]\s*[a-f\d]{8}-/iu.test(lastUser.textContent))
      const matched=job.reference ? exact||retained : latest?.sku===job.sku || transcriptMatch
      if(matched)needsIdentity=false
      const source=retained?lastUser:latest?.entry.root
      const following=source?list.slice(list.findIndex(entry=>entry.root===source)+1):list
      const nextUser=latest ? following.findIndex(entry=>entry.role==='user') : -1
      const replies=(nextUser<0?following:following.slice(0,nextUser)).filter(entry=>entry.role==='assistant').map(entry=>entry.root)
      const last=replies.at(-1)
      const box=[...document.querySelectorAll(editor)].find(visible)
      const empty=box ? !(box.value || text(box)).trim() : false
      const control=controls(box)
      const bound=matched || (verified && sameThread && (!needsIdentity || replies.length>0)) || (fromClick && !needsIdentity && nextUser<0)
      const pendingResponse=replies.some(root=>root.matches(pending) || active(root,pending))
      if(bound && nextUser<0 && (control.generating || pendingResponse))sawGeneration=true
      const rawBusy=control.generating || pendingResponse
      const busy=rawBusy&&!staleBusy
      const failed=last && (last.matches('[data-testid="generation-error"],[data-testid="conversation-turn-error"]') ||
        active(last,'[data-testid="generation-error"],[data-testid="conversation-turn-error"]') ||
        [...last.querySelectorAll('[role="alert"]')].some(el=>visible(el) && /something went wrong|failed to generate|unable to generate|une erreur est survenue|impossible de générer/i.test(text(el))))
      // ChatGPT says that the plan's limit is reached: no image will come for this message, nor for the next ones.
      const notices=[last,...document.querySelectorAll('main [role="alert"],[role="status"]')].filter(el=>el&&visible(el)&&!el.closest('form'))
      if((matched||verified&&sameThread)&&!busy&&!replies.some(root=>outputs(root).length)&&notices.some(el=>limitText.test(text(el).slice(0,600))))return {pause:'usage_limit'}
      if(failed)return {pause:'generation_error',empty:!replies.some(root=>outputs(root).length)}

      let ownReply=!!(job.reference&&matched&&nextUser<0)
      const finalReply=list.at(-1)?.role==='assistant'?list.at(-1).root:null
      const conflictingUser=lastUser&&!exact&&(
        (confirmedMessageId&&lastMessageId&&lastMessageId!==confirmedMessageId)||
        /repère\s+de\s+génération\s*[:：]\s*[a-f\d]{8}-/iu.test(lastUser.textContent))
      const readMarker=job.reference&&!conflictingUser&&(ownReply||(verified&&sameThread&&(!latest||latest.entry.root===lastUser)))
      const endReference=readMarker?finishReference(finalReply):''
      if(endReference&&endReference!==job.reference.toLowerCase())return {pause:'wrong_finish_marker'}
      const finishLine=!!endReference
      let files=ownReply?stockGeneratedPhotos.collect(replies,source,job):[]
      if(!ownReply&&finishLine){
        // New ChatGPT page: the gallery and the FINI text are two neighbouring reply blocks after the last question.
        const own=list.slice(list.findLastIndex(entry=>entry.role==='user')+1).filter(entry=>entry.role==='assistant').map(entry=>entry.root)
        files=stockGeneratedPhotos.collect(own,null,job)
        ownReply=true
      }
      // A folded prompt may omit its tags after a re-render. In its already
      // verified conversation the complete set of uniquely named output links
      // identifies this attempt independently. Never read past a later user turn.
      if(!ownReply && job.reference && verified && sameThread && lastUser &&
          (!latest || latest.entry.root===lastUser) &&
          !/repère\s+de\s+génération\s*[:：]\s*[a-f\d]{8}-/iu.test(lastUser.textContent)){
        const afterLastUser=list.slice(list.findLastIndex(entry=>entry.role==='user')+1)
        files=stockGeneratedPhotos.namedDownloads(afterLastUser.filter(entry=>entry.role==='assistant').map(entry=>entry.root),job)
        ownReply=files.length>0
      }
      const assets=matched || (verified && sameThread) ? replies.flatMap(outputs) : []
      const finished=replies.some(root=>root.matches(done)||root.querySelector(done))
      const downloadReady=last && !!last.querySelector('button[aria-label*="download" i],button[aria-label*="télécharger" i],a[download]')
      const loading=files.some(asset=>asset.img && !asset.img.complete)
      const voiceReady=bound && sawGeneration && nextUser<0 && control.voice && !busy
      const completedGallery=ownReply && files.length>1 && files.every(a=>a.group?.editor && a.group===files[0].group) &&
        !busy && !active(files[0].group.box,pending)
      const completeDownloads=ownReply && !busy && files.length>0 && files.every(file=>file.named||file.generated)
      const completedMedia=ownReply && job.minimum>0 && files.length>=job.minimum && files.every(a=>a.group || a.url || a.downloadLink || a.img?.complete) &&
        replies.some(root=>root.matches('.markdown,.agent-turn,[data-message-author-role="assistant"],[data-turn="assistant"],[data-chatgpt-assistant-response]')||
          root.querySelector('.markdown,.agent-turn,[data-message-author-role="assistant"],[data-turn="assistant"],[data-chatgpt-assistant-response]'))
      const outputReady=assets.length>0 && !busy && !loading && (finished || downloadReady)
      const markedSeries=finishLine&&!busy&&job.minimum>0&&files.length===job.minimum
      const completeSet=!!(job.minimum&&files.length===job.minimum&&!loading&&(completedGallery||completeDownloads||markedSeries))
      const said=last?text(last).trim():''
      const textOnly=ownReply&&nextUser<0&&!rawBusy&&!files.length&&!assets.length&&!finishLine&&said.length>=40&&
        !replies.some(root=>root.querySelector('img,canvas,iframe,video,picture'))?said.length+':'+said.slice(0,80):''
      return {path:currentPath, matched, messageId:exact?lastMessageId:'', bound, empty, voiceReady, outputReady, files, ownReply, busy, rawBusy, finishLine,completeSet,textOnly,filesReady:!loading && (completeDownloads || completedGallery || markedSeries || (files.length>0&&!busy&&(finished||downloadReady||voiceReady||(ownReply&&control.voice)||completedMedia))),
        userSeen:!!lastUser,replyCount:replies.length,candidates:new Set(assets).size,diagnosticSource:matched?source:null,
        signature:outputReady?JSON.stringify(assets):'', accepted:matched || (bound && (sawGeneration || (verified && sameThread))),
        pin:!!currentPath && (matched || (!job.reference && bound && sawGeneration)),
        mayClose:!!currentPath && bound && nextUser<0 && !keepOpen && (voiceReady || empty || !box),
        // 15/12/2026: once its images are saved on Stock Vinted, the tab of a listing closes, even if ChatGPT Work
        // still shows a busy control or text in the composer. Only a user's own typing or later message keeps it.
        closeAfterDeposit:!!currentPath && bound && nextUser<0 && !keepOpen}
    }
    const report=(stage,fields={})=>ask('photo-result',{id:job.id,attemptId:job.attemptId,stage,...fields})
    function clean(){
      stopped=true;clearTimeout(timer);observer.disconnect()
      document.removeEventListener('beforeinput',userInput,true)
      document.removeEventListener('click',manualStop,true)
      document.removeEventListener('load',mediaLoaded,true)
      document.removeEventListener('visibilitychange',wake)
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
          if(!['generation_error','usage_limit'].includes(obs.pause))needsIdentity=true
          stable='';voiceSince=0
          if(pauseReason!==obs.pause){pauseReason=obs.pause;pausedSince=now}
          // Keep the tab/attempt association, even if a different transcript is shown for several seconds.
          // An error or a limit that stays, with no image at all, frees the slot instead of holding it for 45 minutes.
          if(obs.pause==='usage_limit'&&now-pausedSince>=10000 || obs.pause==='generation_error'&&obs.empty&&now-pausedSince>=failedWait){
            await report('failed',{path,reason:obs.pause})
            clean();return
          }
          if(obs.pause!=='usage_limit' && now-pausedSince>=10000 && reportedPause!==pauseReason){
            await report('paused',{path,reason:pauseReason})
            reportedPause=pauseReason;uncertain=true;accepted=false
          }
          return
        }
        pauseReason=''
        if(obs.accepted && (!accepted || (obs.pin && (!verified || !path || (obs.messageId&&obs.messageId!==recordedMessageId))) || (sawGeneration && !recordedGeneration))){
          const response=await report('sent',{path:obs.pin?obs.path:path,matched:obs.matched,messageId:obs.messageId,generationActive:sawGeneration})
          accepted=true;uncertain=false;reportedPause=''
          recordedGeneration=sawGeneration
          if(response?.path){path=response.path;verified=response.verified;recordedMessageId=response.messageId||recordedMessageId}
        }
        // Quatre minutes sans changement sur une réponse sans image : la place est rendue et la robe attend l'utilisateur,
        // au lieu de garder un onglet 45 minutes.
        if(obs.textOnly&&accepted){
          if(textOnlyKey!==obs.textOnly){textOnlyKey=obs.textOnly;textOnlySince=now}
          else if(now-textOnlySince>=noImageWait){await report('failed',{path:obs.path||path,reason:'no_image'});clean();return}
        }else{textOnlyKey='';textOnlySince=0}
        if(job.reference && now-started>12000 && now-lastSample>=4000 && !obs.pause){
          lastSample=now
          const reason=!obs.path?'route_pending':!obs.ownReply?'prompt_identity_pending':obs.files.length<(job.minimum||1)?'result_files_pending':!obs.filesReady?'result_verify_pending':''
          if(reason){
            let elements
            try{if(obs.diagnosticSource)elements=stockGeneratedPhotos.visibleResultElements(obs.diagnosticSource)}catch{/* An unavailable layout must not interrupt the transfer. */}
            await observe(reason,{present:!!obs.path,match:!!obs.ownReply,userSeen:obs.userSeen,busy:obs.busy,foreground:!document.hidden,
              replyCount:obs.ownReply?obs.replyCount:undefined,candidates:obs.ownReply?obs.candidates:undefined,observed:obs.files.length,expected:job.minimum||undefined,...elements})
          }
        }
        if(!finishSeen&&verified&&obs.finishLine){
          await ask('photo-observation',{id:job.id,attemptId:job.attemptId,reason:'completion_marker',observed:obs.files.length,expected:job.minimum||undefined,busy:obs.busy}).catch(()=>{})
          finishSeen=true
        }
        if(!seriesSeen && verified && obs.ownReply && job.minimum>0 && obs.files.length===job.minimum){
          await ask('photo-observation',{id:job.id,attemptId:job.attemptId,reason:'series_visible',observed:obs.files.length,expected:job.minimum,busy:obs.busy})
          seriesSeen=true
        }
        if(obs.signature!==stable){stable=obs.signature;since=now}
        voiceSince=obs.voiceReady ? voiceSince || now : 0
        const returnedToVoice=voiceSince && now-voiceSince>=(obs.path?650:3000)
        // If a background tab missed the busy button, a completed assistant output for this SKU is independent evidence.
        const finishedOutput=obs.path && stable && obs.outputReady && now-since>=2500
        const fileSignature=obs.files.map(a=>a.key).join('\n')
        if(fileSignature!==depositSignature){depositSignature=fileSignature;depositSince=now}
        // After its own FINI marker, a shorter series is imported too. Stock Vinted keeps it aside for sorting.
        // ChatGPT writes FINI and leaves its busy state while the next images are still being drawn (about 30 s later):
        // a short series is imported only after 3 minutes without any new image (12/12/2026: 34 robes left with 1 photo).
        // The wait runs both from the last new image and from the moment FINI is shown with ChatGPT idle.
        idleFinishSince=obs.finishLine&&!obs.busy?idleFinishSince||now:0
        idleSince=!obs.busy?idleSince||now:0
        finishBusySince=obs.finishLine&&obs.rawBusy?finishBusySince||now:0
        if(!staleBusy&&finishBusySince&&now-finishBusySince>=staleBusyWait&&now-depositSince>=staleBusyWait){staleBusy=true;again=true}
        const shortFinished=!!job.reference&&!obs.busy&&obs.files.length>0&&now-depositSince>=shortSeriesWait&&
          (obs.finishLine?now-idleFinishSince>=shortSeriesWait:now-depositSince>=silentSeriesWait&&now-idleSince>=silentSeriesWait)
        // A short series closed by the long idle wait needs no other sign that the page is finished.
        const filesReady=(obs.filesReady||shortFinished)&&(obs.files.length>=(job.minimum||1)||shortFinished)&&(obs.completeSet||now-depositSince>=(job.minimum?2500:5000))
        if(accepted && (returnedToVoice || finishedOutput || (job.reference&&filesReady))){
          if(job.reference){
            const send=(action,data={})=>ask(action,{id:job.id,reference:job.reference,attemptId:job.attemptId,path:obs.path,...data})
            const notice=async(text,reason,view,issue=false)=>{
              if(lastNotice===text)return
              await send('deposit-progress',{text,reason,view,issue,observed:obs.files.length,expected:job.minimum||undefined}).catch(()=>{})
              lastNotice=text
            }
            if(!obs.path||!verified||!obs.ownReply||!filesReady)return
            if(now<retryAfter)return
            let operation='view_read',view
            try{
              if(obs.files.length>20)throw Error('Plus de 20 images détectées. Vérifie la conversation.')
              const hashes=[],galleryDigests=new Set()
              for(const asset of obs.files){
                view=hashes.length+1
                if(!uploaded.has(asset.key)){
                  operation='view_read'
                  await notice('Lecture de la photo '+view+' dans ChatGPT.',operation,view)
                  const file=await stockGeneratedPhotos.load(asset,url=>send('deposit-cdn',{url}),()=>{
                    const current=inspect()
                    return !cancelled && current.ownReply && current.path===obs.path && current
                  })
                  if(asset.group && galleryDigests.has(file.digest))throw Error('Deux vues de la galerie affichent encore le même fichier.')
                  operation='view_upload'
                  await notice('Transfert de la photo '+view+' vers Stock Vinted.',operation,view)
                  await send('deposit-upload',file)
                  uploaded.set(asset.key,file.digest)
                }
                const digest=uploaded.get(asset.key)
                if(asset.group)galleryDigests.add(digest)
                hashes.push(digest)
              }
              const current=inspect()
              if(cancelled||current.path!==obs.path||!current.ownReply||!(current.filesReady||shortFinished)||
                  current.files.map(a=>a.key).join('\n')!==fileSignature)return
              operation='commit_start';view=undefined
              await notice('Confirmation du dépôt sur l’annonce en attente.',operation)
              await send('deposit-submit',{digests:[...new Set(hashes)],finished:shortFinished})
            }catch(error){
              retryAfter=Date.now()+15000
              await notice('Dépôt en attente · '+(error.message||'Transfert interrompu.'),operation,view,true)
              return
            }
          }
          canClose=(attemptId,expectedPath)=>{
            const latest=inspect()
            return !cancelled && attemptId===job.attemptId && !!expectedPath &&
              stockPhotoThread.id(expectedPath)===stockPhotoThread.id(latest.path) &&
              (job.reference?latest.closeAfterDeposit && latest.ownReply:
                latest.mayClose && (returnedToVoice?latest.voiceReady:latest.outputReady && stable===latest.signature))
          }
          await report('generated',{path:obs.path,matched:obs.matched,generationActive:sawGeneration,close:job.reference?obs.closeAfterDeposit:obs.mayClose,
            reason:returnedToVoice?'voice_returned':'image_ready'})
          clean();return
        }
        if(!accepted && !uncertain && now-started>(obs.empty?120000:25000)){
          await report('check',{path,matched:false});uncertain=true
        }
      }catch{
        await observe('result_read_error').catch(()=>{})
      }
      finally{
        checking=false
        if(!stopped){
          if(again){again=false;queueMicrotask(wake)}
          else timer=setTimeout(wake,1100)
        }
      }
    }
    const observer=new MutationObserver(wake)
    const mediaLoaded=event=>{if(event.target?.matches?.('img,image,iframe'))wake()}
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true})
    document.addEventListener('load',mediaLoaded,true)
    document.addEventListener('visibilitychange',wake)
    document.addEventListener('beforeinput',userInput,true)
    document.addEventListener('click',manualStop,true)
    probe=attemptId=>{if(attemptId===job.attemptId)wake()}
    wake()
  }
  const resume=()=>{ask('resume-result').then(job=>{if(job)watch(job,false)}).catch(()=>{})}
  globalThis.stockPhotoResult = {watch,resume, generating:()=>controls([...document.querySelectorAll(editor)].find(visible)).generating}
  resume()
})()
