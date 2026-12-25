import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')

const classicBody='<meta charset="utf-8"><main hidden>Autre conversation</main><main><section id="user"><h3>Vous avez dit :</h3><p></p></section><section id="answer"><h3>ChatGPT a dit :</h3><div id="photos"></div><p id="end"></p></section></main>'
// Page ChatGPT du 11/12/2026 : plus aucun attribut de rôle, question et réponse dans le même bloc, la barre des vues
// à côté de la galerie (hors de son bloc) et le texte final dans un bloc voisin.
const shellBody='<meta charset="utf-8"><style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden}</style><main><div data-turn-key="k"><div data-content-search-turn-key="k"><div class="group" data-talvt-turn-state="complete">'+
  '<div data-spacing="activity"><h4 class="sr-only" data-conversation-role="user"><span>Vous avez dit :</span><span aria-hidden="true">Vous</span></h4>'+
  '<div class="group/user-message" id="user"><div><button aria-label="Pièce jointe utilisateur"><img alt="Pièce jointe utilisateur" id="input"></button></div>'+
  '<div><div data-user-message-bubble="true"><div><div class="whitespace-pre-wrap"><p></p></div></div><button><span>Afficher plus</span></button></div></div></div>'+
  '<span hidden data-chatgpt-agent-turn-start></span>'+
  '<div data-response-body="a"><div><div data-testid="generated-image-gallery"><div><div data-web-image-tile="true" id="photos"></div></div></div>'+
  '<div role="group" aria-label="Images générées" id="rail"></div></div></div>'+
  '<div data-final-response data-chatgpt-assistant-response><h4 class="sr-only" data-conversation-role="assistant"><span>ChatGPT a dit :</span><span aria-hidden="true">ChatGPT</span></h4>'+
  '<div data-response-body="b"><div><p id="end"></p></div></div></div></div>'+
  '<div><button aria-label="Copier l’image"></button><button aria-label="Réessayer"></button></div></div></div></div></main>'
async function openTranscript(t,{body=classicBody,colors=['red','blue'],clock=false}={}){
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body}))
  await page.goto('http://localhost/c/local-test')
  if(clock)await page.clock.install()
  const reference=randomUUID()
  await page.evaluate(([reference,colors])=>{
    const job={id:crypto.randomUUID(),attemptId:crypto.randomUUID(),reference,sku:'TEST',minimum:colors.length,state:'sent',path:location.pathname,verified:true}
    document.querySelector('#user p').textContent='Génère les photos demandées ci-dessous. Référence de suivi : TEST. Repère de génération : '+reference+'.'
    window.events=[]
    window.chrome.runtime={onMessage:{addListener(){}},sendMessage:async msg=>{
      window.events.push(msg)
      return {ok:true,value:msg.action==='resume-result'||msg.action==='photo-result'?job:true}
    }}
    window.pictures=colors.map(color=>{
      const canvas=document.createElement('canvas')
      canvas.width=300;canvas.height=400
      const g=canvas.getContext('2d');g.fillStyle=color;g.fillRect(0,0,300,400)
      return canvas.toDataURL()
    })
  },[reference,colors])
  for(const name of ['thread','transcript','deposit','result']){
    await page.addScriptTag({path:fileURLToPath(new URL('../extensions/chat-photo/'+name+'.js',import.meta.url))})
  }
  return {page,reference}
}

async function assertOriginals(page){
  await page.waitForFunction(()=>window.events.some(e=>e.action==='deposit-submit'),null,{timeout:10000})
  const result=await page.evaluate(async()=>{
    const expected=await Promise.all(window.pictures.map(async url=>{
      const bytes=await (await fetch(url)).arrayBuffer()
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
    }))
    return {expected,submissions:window.events.filter(e=>e.action==='deposit-submit').map(e=>e.digests)}
  })
  assert.deepEqual(result.submissions,[result.expected])
}

test('FINI doit correspondre à la tentative et la série doit être complète',async t=>{
  const {page,reference}=await openTranscript(t)
  await page.evaluate(()=>{
    document.querySelector('#end').textContent='FINI '+crypto.randomUUID()
    for(const src of window.pictures){
      const img=new Image();img.alt='Image générée';img.src=src;document.querySelector('#photos').append(img)
    }
  })
  await page.waitForFunction(()=>window.events.some(e=>e.reason==='wrong_finish_marker'),null,{timeout:16000})
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.action==='deposit-upload').length),0)
  await page.evaluate(reference=>{
    document.querySelector('#user').remove()
    document.querySelector('#photos img:last-child').remove()
    document.querySelector('#end').textContent='FINI '+reference
  },reference)
  await page.waitForFunction(()=>window.events.some(e=>e.reason==='completion_marker'&&e.observed===1))
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.action==='deposit-upload').length),0)
  await page.evaluate(()=>{
    const img=new Image();img.alt='Image générée';img.src=window.pictures[1];document.querySelector('#photos').append(img)
  })
  await assertOriginals(page)
})

test('les originaux de la galerie numérotée sont déposés dans l’ordre sans FINI',async t=>{
  const {page}=await openTranscript(t)
  await page.evaluate(()=>{
    const box=document.querySelector('#photos'),hero=new Image();box.append(hero)
    function show(n){hero.alt='Image générée '+n;hero.src=window.pictures[n-1]}
    show(2)
    for(const n of [2,1]){
      const button=document.createElement('button');button.ariaLabel='Afficher l’image générée '+n
      button.textContent=String(n);button.onclick=()=>show(n);box.append(button)
    }
  })
  await assertOriginals(page)
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.reason==='completion_marker').length),0)
})

async function shellReply(page,reference,{dropQuestion=false}={}){
  await page.evaluate(([reference,dropQuestion])=>{
    document.querySelector('#input').src=window.pictures[0].replace('image/png','image/png;x=1')
    if(dropQuestion){document.querySelector('#user').remove();document.querySelector('h4[data-conversation-role="user"]').remove()}
    const box=document.querySelector('#photos'),rail=document.querySelector('#rail')
    const preview=document.createElement('button');preview.dataset.testid='generated-image-preview'
    const hero=new Image();preview.append(hero);box.append(preview)
    const edit=document.createElement('button');edit.ariaLabel='Modifier l’image générée 1';edit.textContent='Modifier';box.append(edit)
    const buttons=[]
    function show(n){
      hero.alt=preview.ariaLabel='Image générée '+n;hero.src=window.pictures[n-1]
      buttons.forEach((b,i)=>b.ariaPressed=String(i===n-1))
    }
    for(const n of [1,2,3]){
      const button=document.createElement('button');button.ariaLabel='Afficher l’image générée '+n
      // Onglet en arrière-plan : les vignettes paresseuses ne sont pas encore chargées.
      const thumb=new Image();thumb.width=53;thumb.height=53;thumb.loading='lazy';thumb.style.display='block';button.append(thumb)
      button.onclick=()=>show(n);buttons.push(button);rail.append(button)
    }
    show(1)
    document.querySelector('#end').textContent='FINI '+reference
  },[reference,dropQuestion])
}

test('nouvelle page ChatGPT sans rôles : la barre des vues hors de la galerie et le FINI voisin sont reconnus',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green']})
  await shellReply(page,reference)
  await assertOriginals(page)
  const seen=await page.evaluate(()=>window.events.filter(e=>e.reason).map(e=>e.reason+':'+e.observed))
  assert.ok(seen.some(s=>s.startsWith('completion_marker:'))&&seen.includes('series_visible:3'),seen.join(' '))
})

test('nouvelle page ChatGPT : la question retirée de la page après vérification, la galerie voisine du FINI est quand même déposée',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green']})
  await shellReply(page,reference,{dropQuestion:true})
  await assertOriginals(page)
})

test('page ChatGPT du 12/12/2026 : les 3 vignettes de la barre des vues sont déposées même sans clic ni chargement',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green']})
  await page.evaluate(reference=>{
    document.querySelector('#input').src=window.pictures[0].replace('image/png','image/png;x=1')
    const box=document.querySelector('#photos'),rail=document.querySelector('#rail')
    const preview=document.createElement('button');preview.dataset.testid='generated-image-preview'
    // La grande image montre la dernière vue et ne change pas au clic.
    const hero=new Image();hero.alt=preview.ariaLabel='Image générée 3';hero.src=window.pictures[2];preview.append(hero);box.append(preview)
    for(const n of [1,2,3]){
      const button=document.createElement('button');button.ariaLabel='Afficher l’image générée '+n
      const thumb=new Image();thumb.width=53;thumb.height=53;thumb.loading='lazy';thumb.style.display='block';thumb.src=window.pictures[n-1]
      button.append(thumb);rail.append(button)
    }
    document.querySelector('#end').textContent='FINI '+reference
  },reference)
  await assertOriginals(page)
})

test('page ChatGPT du 12/12/2026 : de vraies miniatures dans la barre des vues ne sont jamais déposées',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green']})
  await page.evaluate(reference=>{
    const small=window.pictures.map(src=>{const c=document.createElement('canvas');c.width=c.height=40;const g=c.getContext('2d');const i=new Image();i.src=src;g.fillStyle=['red','blue','green'][window.pictures.indexOf(src)];g.fillRect(0,0,40,40);return c.toDataURL()})
    const box=document.querySelector('#photos'),rail=document.querySelector('#rail')
    const preview=document.createElement('button');preview.dataset.testid='generated-image-preview'
    const hero=new Image();hero.alt=preview.ariaLabel='Image générée 3';hero.src=window.pictures[2];preview.append(hero);box.append(preview)
    for(const n of [1,2,3]){
      const button=document.createElement('button');button.ariaLabel='Afficher l’image générée '+n
      const thumb=new Image();thumb.width=53;thumb.height=53;thumb.loading='lazy';thumb.style.display='block';thumb.src=small[n-1]
      button.append(thumb);rail.append(button)
    }
    document.querySelector('#end').textContent='FINI '+reference
  },reference)
  await page.waitForTimeout(9000)
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.action==='deposit-submit').length),0)
})

// Mode Work (13/12/2026) : la barre « Images générées » porte les vues en pleine taille.
async function workRail(page,reference,views,{busy=false}={}){
  await page.evaluate(([reference,views,busy])=>{
    document.querySelector('#input').src=window.pictures[0].replace('image/png','image/png;x=1')
    const box=document.querySelector('#photos'),rail=document.querySelector('#rail')
    const preview=document.createElement('button');preview.dataset.testid='generated-image-preview'
    const hero=new Image();hero.alt=preview.ariaLabel='Image générée 1';hero.src=window.pictures[0];preview.append(hero);box.append(preview)
    for(let n=1;n<=views;n++){
      const button=document.createElement('button');button.ariaLabel='Afficher l’image générée '+n
      const thumb=new Image();thumb.width=53;thumb.height=53;thumb.style.display='block';thumb.src=window.pictures[n-1]
      button.append(thumb);rail.append(button)
    }
    // ChatGPT laisse parfois son bouton d'arrêt affiché alors que FINI est écrit.
    if(busy){const stop=document.createElement('button');stop.dataset.testid='stop-button';stop.textContent='Arrêter';document.querySelector('main').append(stop)}
    document.querySelector('#end').textContent='FINI '+reference
  },[reference,views,busy])
}
async function digests(page,count){
  return page.evaluate(async count=>Promise.all(window.pictures.slice(0,count).map(async url=>{
    const bytes=await (await fetch(url)).arrayBuffer()
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  })),count)
}
const submits=page=>page.evaluate(()=>window.events.filter(e=>e.action==='deposit-submit').map(e=>({digests:e.digests,finished:e.finished})))

test('mode Work : 2 vues livrées sur 3 puis FINI, la série courte est déposée après 3 minutes (pour tri)',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green'],clock:true})
  await workRail(page,reference,2)
  await page.clock.runFor(60000)
  assert.deepEqual(await submits(page),[],'pas avant la fin de l’attente')
  await page.clock.runFor(200000)
  await page.clock.resume()
  await page.waitForFunction(()=>window.events.some(e=>e.action==='deposit-submit'),null,{timeout:15000})
  assert.deepEqual(await submits(page),[{digests:await digests(page,2),finished:true}])
})

test('mode Work : 3 vues et FINI mais ChatGPT reste « occupé », la série est déposée après 4 minutes',async t=>{
  const {page,reference}=await openTranscript(t,{body:shellBody,colors:['red','blue','green'],clock:true})
  await workRail(page,reference,3,{busy:true})
  await page.clock.runFor(120000)
  assert.deepEqual(await submits(page),[],'tant que l’attente n’est pas passée, rien ne part')
  await page.clock.runFor(180000)
  await page.clock.resume()
  await page.waitForFunction(()=>window.events.some(e=>e.action==='deposit-submit'),null,{timeout:15000})
  assert.deepEqual((await submits(page)).map(s=>s.digests),[await digests(page,3)])
})

const failures=page=>page.evaluate(()=>window.events.filter(e=>e.stage==='failed').map(e=>e.reason))
test('16/12/2026 : limite du forfait annoncée par ChatGPT, la robe est rendue sans attendre 45 minutes',async t=>{
  const {page}=await openTranscript(t,{clock:true})
  await page.evaluate(()=>{document.querySelector('#end').textContent='Vous avez atteint votre limite de création d’images. Réessayez plus tard.'})
  await page.clock.runFor(5000)
  assert.deepEqual(await failures(page),[],'un message fugitif ne suffit pas')
  await page.clock.runFor(15000)
  assert.deepEqual(await failures(page),['usage_limit'])
})

test('16/12/2026 : erreur ChatGPT sans aucune image, la place est rendue après 2 minutes ; avec une image, le suivi continue',async t=>{
  const fail=page=>page.evaluate(()=>{const p=document.createElement('p');p.setAttribute('role','alert');p.textContent='Something went wrong.';document.querySelector('#answer').append(p)})
  const {page}=await openTranscript(t,{clock:true})
  await fail(page)
  await page.clock.runFor(60000)
  assert.deepEqual(await failures(page),[])
  await page.clock.runFor(80000)
  assert.deepEqual(await failures(page),['generation_error'])
  const other=(await openTranscript(t,{clock:true})).page
  await other.evaluate(()=>{const img=new Image();img.alt='Image générée';img.src=window.pictures[0];document.querySelector('#photos').append(img)})
  await fail(other)
  await other.clock.runFor(180000)
  assert.deepEqual(await failures(other),[])
})

test('25/12/2026 : réponse en texte seul (refus), la place est rendue après 4 minutes ; avec une image ou « occupé », le suivi continue',async t=>{
  const refuse=page=>page.evaluate(()=>{document.querySelector('#end').textContent='Je ne peux pas créer cette image car elle ne respecte pas nos règles de contenu. Peux-tu préciser ta demande ?'})
  const {page}=await openTranscript(t,{clock:true})
  await refuse(page)
  await page.clock.runFor(200000)
  assert.deepEqual(await failures(page),[],'moins de quatre minutes : on attend encore')
  await page.clock.runFor(60000)
  assert.deepEqual(await failures(page),['no_image'])
  // Une image dans la réponse : ce n'est pas un refus.
  const withImage=await openTranscript(t,{clock:true})
  await refuse(withImage.page)
  await withImage.page.evaluate(()=>{const img=document.createElement('img');img.src=window.pictures[0];document.querySelector('#photos').append(img)})
  await withImage.page.clock.runFor(300000)
  assert.deepEqual(await failures(withImage.page),[])
  // Un texte qui change encore (ChatGPT écrit) remet le délai à zéro.
  const typing=await openTranscript(t,{clock:true})
  await refuse(typing.page)
  await typing.page.clock.runFor(200000)
  await typing.page.evaluate(()=>{document.querySelector('#end').textContent+=' Je prépare maintenant les deux vues demandées, un instant.'})
  await typing.page.clock.runFor(100000)
  assert.deepEqual(await failures(typing.page),[])
})
