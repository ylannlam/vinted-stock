import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')

async function openTranscript(t){
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body:
    '<meta charset="utf-8"><main hidden>Autre conversation</main><main><section id="user"><h3>Vous avez dit :</h3><p></p></section><section id="answer"><h3>ChatGPT a dit :</h3><div id="photos"></div><p id="end"></p></section></main>'}))
  await page.goto('http://localhost/c/local-test')
  const reference=randomUUID()
  await page.evaluate(reference=>{
    const job={id:crypto.randomUUID(),attemptId:crypto.randomUUID(),reference,sku:'TEST',minimum:2,state:'sent',path:location.pathname,verified:true}
    document.querySelector('#user p').textContent='Référence de suivi : TEST. Repère de génération : '+reference+'.'
    window.events=[]
    window.chrome.runtime={onMessage:{addListener(){}},sendMessage:async msg=>{
      window.events.push(msg)
      return {ok:true,value:msg.action==='resume-result'||msg.action==='photo-result'?job:true}
    }}
    window.pictures=['red','blue'].map(color=>{
      const canvas=document.createElement('canvas')
      canvas.width=300;canvas.height=400
      const g=canvas.getContext('2d');g.fillStyle=color;g.fillRect(0,0,300,400)
      return canvas.toDataURL()
    })
  },reference)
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
