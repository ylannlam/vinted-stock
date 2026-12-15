const levelLabels = {
  high: /^(?:high|[eé]lev[eé]e?)$/i,
  extra: /^(?:extra[\s-]*high|tr[eè]s [eé]lev[eé]e?)$/i,
  medium: /^(?:medium|moyen(?:ne)?)$/i,
}
const anyLevel = /^(?:extra[\s-]*high|tr[eè]s [eé]lev[eé]e?|high|[eé]lev[eé]e?|low|faible|medium|moyen(?:ne)?|standard|light|extended|thinking|r[eé]flexion)$/i
const composerSelector = '#prompt-textarea, main [contenteditable="true"][role="textbox"], main form textarea'
const sendSelector = 'button[data-testid="send-button"], button#composer-submit-button:not([data-testid="stop-button"]), button[aria-label="Envoyer"], button[aria-label="Send prompt"], button[aria-label="Envoyer le prompt"]'

async function visible(locator) {
  for (const element of await locator.all()) if (await element.isVisible()) return element
}

async function selectLevel(page, composer, mode) {
  const match = levelLabels[mode]
  if (!match) throw Error('Niveau de réflexion inconnu.')
  const region = composer.locator('xpath=ancestor::form[1]')
  const controls = await region.count() ? region : page.locator('main')
  const byLevel = (scope, pattern) => scope.getByRole('button', {name:pattern})
    .or(scope.getByRole('button').filter({has:page.getByText(pattern).filter({visible:true})}))
  if (await visible(byLevel(controls, match))) return
  const opener = await visible(byLevel(controls, anyLevel))
    || await visible(controls.getByRole('button',{name:/thinking (?:time|effort)|temps de r[eé]flexion|niveau de r[eé]flexion/i}))
  const error = 'Sélectionne '+({extra:'Très élevé / Extra High',high:'Élevé / High',medium:'Moyen / Medium'}[mode])+' dans le chat, puis réessaie cet article.'
  if (!opener) throw Error(error)
  await opener.click()
  const options = page.getByRole('menuitemradio',{name:match}).or(page.getByRole('radio',{name:match})).or(page.getByRole('option',{name:match})).or(page.getByRole('menuitem',{name:match})).or(page.getByText(match))
  let chosen = false
  for (let i=0; i<10 && !chosen; i++) {
    const option = await visible(options)
    if (option) { await option.click(); chosen=true; break }
    const slider = await visible(page.getByRole('slider'))
    if (slider) {
      // Only accept a position whose displayed label identifies the requested effort.
      await slider.press('Home')
      for (let step=0;step<8;step++) {
        const label = await slider.getAttribute('aria-valuetext') || ''
        if (match.test(label) || await visible(page.getByText(match,{exact:true}))) { chosen=true; break }
        await slider.press('ArrowRight')
      }
      await page.keyboard.press('Escape')
      break
    }
    await new Promise(resolve=>setTimeout(resolve,150))
  }
  if (!chosen) throw Error(error)
  await byLevel(controls,match).first().waitFor({state:'visible',timeout:4500}).catch(()=>{throw Error(error)})
}

function attachmentsState({composerSelector,name}) {
  const editor=document.querySelector(composerSelector)
  const root=editor?.closest('form') || editor?.closest('[data-type="unified-composer"]') || editor?.closest('main')
  if(!root) return {count:0,named:false,busy:true}
  const visible=e=>e.getClientRects().length>0
  const removers=[...root.querySelectorAll('button')].filter(e=> visible(e) && /remove (?:file|image|attachment)|supprimer (?:le fichier|l.image|la pièce|la photo)|retirer (?:le fichier|l.image|la pièce|la photo)/i.test([e.title,e.getAttribute('aria-label'),e.getAttribute('data-testid')?.replaceAll('-',' ')].join(' ')))
  const previews=[...root.querySelectorAll('[data-testid*="file-thumbnail"],[data-testid*="attachment-thumbnail"], img[src^="blob:"], img[alt]')].filter(e=>visible(e) && (e.tagName!=='IMG' || e.src.startsWith('blob:') || /\d{2,}-(fond|robe)/.test(e.alt)))
  const named=[...root.querySelectorAll('[title],[alt],[aria-label]')].some(e=>visible(e)&&[e.title,e.alt,e.getAttribute('aria-label')].some(s=>s?.includes(name))) || root.innerText.includes(name)
  return {count: Math.max(removers.length,previews.filter(e=>!previews.some(other=>other!==e && other.contains(e))).length),named,
    busy:[...root.querySelectorAll('[role="progressbar"],[aria-busy="true"],[data-testid*="uploading"]')].some(visible)}
}

async function attach(page,composer,file) {
  const inputs=page.locator('input[type="file"]:not([capture])')
  const candidates=await inputs.all()
  const imageInputs=[]
  for(const picker of candidates) {
    const accept=await picker.getAttribute('accept') || ''
    if(!accept || /image|\.png|\.jpg|\.webp/i.test(accept)) imageInputs.push(picker)
  }
  if(imageInputs.length) {
    let target=imageInputs[0]
    for(const input of imageInputs) {
      if(await input.getAttribute('multiple')!==null) {target=input;break}
    }
    await target.setInputFiles(file)
  }
  else {
    await composer.evaluate((target,payload)=>{
      const bytes=Uint8Array.from(atob(payload.base64),c=>c.charCodeAt(0))
      const transfer=new DataTransfer()
      transfer.items.add(new File([bytes],payload.name,{type:payload.mimeType}))
      for(const type of ['dragenter','dragover','drop']) target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer}))
    },{name:file.name,mimeType:file.mimeType,base64:file.buffer.toString('base64')})
  }
}

export async function prepareAndSend({page,mode,prompt,count,readFile,beforeSend,onStage=()=>{}}) {
  const normalChat=await visible(page.getByRole('tab',{name:/^Chat$/}).or(page.getByRole('button',{name:/^Chat$/})))
  if(normalChat) await normalChat.click()
  const composer=page.locator(composerSelector).filter({visible:true}).first()
  await composer.waitFor({state:'visible',timeout:30000}).catch(()=>{throw Error('Ouvre ta session ChatGPT dans la fenêtre du robot puis réessaie.')})
  if(new URL(page.url()).origin!=='https://chatgpt.com' || !/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/?)?$/.test(new URL(page.url()).pathname)) throw Error('Un nouveau chat normal est nécessaire.')
  if((await composer.evaluate(e=>e.value??e.innerText)).trim()) throw Error('Le chat contient déjà un brouillon.')
  await selectLevel(page,composer,mode)
  const fileTypes={jpg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'}
  const names=[]
  for(let i=0;i<count;i++) {
    onStage('Photo '+(i+1)+' / '+count)
    const photo=await readFile(i)
    if(new URL(page.url()).origin!=='https://chatgpt.com') throw Error('Le chat a changé pendant le transfert.')
    if(!Object.hasOwn(fileTypes,photo?.ext)||typeof photo.base64!=='string'||photo.base64.length>28_000_000) throw Error('Format ou taille du fichier incompatible avec le transfert.')
    const buffer=Buffer.from(photo.base64,'base64')
    if(!buffer.length) throw Error('Photo vide.')
    const name=String(i+1).padStart(2,'0')+'-'+(i===0?'fond':'robe')+'.'+photo.ext
    await attach(page,composer,{name,mimeType:fileTypes[photo.ext],buffer})
    names.push(name)
    const args={composerSelector,name}
    const until=Date.now()+35000
    while(true) {
      const state=await page.evaluate(attachmentsState,args)
      if((state.named || state.count===i+1) && !state.busy) break
      if(Date.now()>until) throw Error('ChatGPT n’a pas confirmé la pièce jointe '+name+'.')
      await new Promise(resolve=>setTimeout(resolve,250))
    }
  }
  await composer.fill(prompt)
  const send=page.locator(sendSelector).filter({visible:true}).first()
  await send.waitFor({timeout:10000})
  const until=Date.now()+30000
  while(!await send.isEnabled()){
    if(Date.now()>until) throw Error('ChatGPT ne permet pas encore l’envoi. Vérifie les pièces jointes et les limites dans cet onglet.')
    await new Promise(resolve=>setTimeout(resolve,250))
  }
  if(new URL(page.url()).origin!=='https://chatgpt.com') throw Error('Le chat a changé pendant le transfert.')
  const final=await page.evaluate(attachmentsState,{composerSelector,name:names[0]})
  if(final.busy) throw Error('Un fichier est encore en cours de chargement.')
  if(final.count>count) throw Error('Des pièces jointes supplémentaires ont été ajoutées dans le chat.')
  if(final.count<count) {
    const present=await Promise.all(names.map(name=>page.evaluate(attachmentsState,{composerSelector,name})))
    if(!present.every(s=>s.named)) throw Error('Le nombre de photos dans le chat ne correspond plus à la fiche.')
  }
  await beforeSend()
  await send.click({timeout:5000})
  await page.waitForFunction(selector=>{
    const editor=document.querySelector(selector)
    return !!document.querySelector('[data-testid="stop-button"]') || (!!editor && !(editor.value??editor.innerText).trim()) || location.pathname.startsWith('/c/')
  },composerSelector,{timeout:15000})
}
