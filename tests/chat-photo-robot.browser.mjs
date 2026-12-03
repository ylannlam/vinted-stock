import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {createCanvas} from '@napi-rs/canvas'
import {createHash} from 'node:crypto'
import {createController,stockOrigin} from '../tools/chat-photo-robot/robot.mjs'

const {chromium}=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))('playwright-core')
const chatFixture='<main><form><button type="button" id="level">High</button><div id="options" hidden><button type="button" role="menuitemradio">Extra High</button></div><div contenteditable="true" id="prompt-textarea"></div><input hidden type="file" multiple accept="image/*"><section></section><button type="button" data-testid="send-button">Envoyer</button></form></main>'+`<script>
  const form=document.querySelector('form'),edit=document.querySelector('[contenteditable]'),items=[]
  document.querySelector('#level').onclick=()=>document.querySelector('#options').hidden=false
  document.querySelector('[role=menuitemradio]').onclick=()=>{document.querySelector('#level').textContent='Extra High';document.querySelector('#options').hidden=true}
  form.querySelector('input').onchange=async e=>{
    const f=e.target.files[0],hash=await crypto.subtle.digest('SHA-256',await f.arrayBuffer())
    items.push({name:f.name,data:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')})
    const item=document.createElement('span');item.title=f.name;item.textContent=f.name;form.querySelector('section').append(item)
  }
  form.querySelector('[data-testid=send-button]').onclick=async()=>{await window.recordSubmission({items,level:document.querySelector('#level').textContent,text:edit.innerText});edit.innerText=''}
</script>`

test('quatre transferts du site au chat, avec ordre, réglage, isolation et déduplication', {timeout:110000},async()=>{
  const bundle=await build({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client'
    import PhotoRobot from './src/components/PhotoRobot.jsx'
    const rows=[1,2,3,4,5,6,7,8].map(n=>({id:'job-'+n,sku:'SKU-'+n,product:{title:'Robe '+n},size_label:'L'}))
    window.checks=[];window.completePrices=false;window.cancelCase=false
    const getTask=async id=>{const n=Number(id.split('-')[1]),stale=(n<=4&&!window.completePrices)||n===7||window.cancelCase
      return {sku:'SKU-'+n,size:'L',rule_reason:stale?'unverified':n===5?'history':null,
        rule_warning:stale?(n===1?'Prix ou fiche à revérifier':'Prix de la taille à confirmer'):n===5?'18 € → 26 €':null,
        verified_purchase_price:stale||n===5||n===8?null:18,product:{
      photo_url:'https://img.ltwebstatic.com/'+n+'-face.png',photos:['https://img.ltwebstatic.com/'+n+'-face.png','https://img.ltwebstatic.com/'+n+'-dos.png']}}}
    const getResources=async id=>({background:'/fond.png',front:'Face '+id,back:'Dos '+id})
    const requestPriceCheck=async id=>{window.checks.push(id);return {reference:id}}
    const readPriceCheck=async id=>({job:window.cancelCase?{status:'queued'}:id==='job-7'?{status:'failed',message:'Le prix est illisible sur SHEIN.'}:{status:window.completePrices?'completed':'queued'}})
    createRoot(document.querySelector('main')).render(<PhotoRobot rows={rows} getTask={getTask} getResources={getResources} requestPriceCheck={requestPriceCheck} readPriceCheck={readPriceCheck}/>)
  `},bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture-api',setup(b){
    b.onResolve({filter:/\.\.\/lib\/api$/},()=>({path:'api',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const authenticatedFetch=()=>{throw Error("unexpected proxy call")};export const catalogRequest=()=>{throw Error("unexpected journal call")}'}))
  }}]})
  const browser=await chromium.launch({channel:process.env.TEST_PACKET_BROWSER||'chrome',headless:true})
  const dir=await mkdtemp(path.join(os.tmpdir(),'stock-vinted-photo-test-'))
  try {
    const context=await browser.newContext()
    const submissions=[],images=new Map()
    function image(name) {
      if(!images.has(name)){
        const canvas=createCanvas(8,12),g=canvas.getContext('2d')
        g.fillStyle='#'+createHash('sha256').update(name).digest('hex').slice(0,6)
        g.fillRect(0,0,8,12)
        images.set(name,canvas.toBuffer('image/png'))
      }
      return images.get(name)
    }
    await context.exposeBinding('recordSubmission',({page},value)=>{submissions.push({page,...value})})
    const handle=createController(context,dir)
    await context.exposeBinding('stockVintedPhotoRobot',handle)
    await context.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin==='https://chatgpt.com') return route.fulfill({contentType:'text/html',body:chatFixture})
      if(url.pathname.endsWith('.png')) return route.fulfill({contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'},body:image(url.pathname)})
      if(url.origin===stockOrigin&&url.pathname==='/bundle.js') return route.fulfill({contentType:'text/javascript',body:Buffer.from(bundle.outputFiles[0].contents)})
      if(url.origin===stockOrigin) return route.fulfill({contentType:'text/html',body:'<main></main><script src="/bundle.js"></script>'})
      return route.abort()
    })
    const page=await context.newPage()
    await page.goto(stockOrigin,{waitUntil:'domcontentloaded'})
    await page.getByRole('button',{name:'Lancer 4 chats'}).click()
    await page.getByText(/4 en attente du prix SHEIN/).waitFor()
    assert.deepEqual((await page.evaluate(()=>window.checks)).sort(),['job-1','job-2','job-3','job-4'])
    assert.equal(context.pages().length,1)
    await page.evaluate(()=>{window.completePrices=true})
    await page.getByText('Envoyé à ChatGPT',{exact:true}).nth(3).waitFor({timeout:45000})
    assert.equal(submissions.length,4)
    assert.equal(new Set(submissions.map(s=>s.page)).size,4)
    for(const job of submissions) {
      const n=job.text.match(/SKU-(\d+)/)[1]
      assert.equal(job.level,'Extra High')
      assert.ok(job.text.includes('Face job-'+n) && job.text.includes('Dos job-'+n))
      assert.deepEqual(job.items.map(i=>i.name),['01-fond.png','02-robe.png','03-robe.png'])
      assert.deepEqual(job.items.map(i=>i.data),['/fond.png','/'+n+'-face.png','/'+n+'-dos.png'].map(p=>createHash('sha256').update(image(p)).digest('hex')))
      assert.equal(JSON.parse(await readFile(path.join(dir,'article-job-'+n+'.json'),'utf8')).state,'sent')
    }
    const source={page,frame:page.mainFrame()}
    const restarted=createController(context,dir)
    const req={action:'run',id:'job-1',token:'token',prompt:'test',count:2,mode:'high'}
    assert.equal((await restarted(source,req)).state,'sent')
    assert.equal(submissions.length,4)
    await writeFile(path.join(dir,'article-uncertain.json'),'{"state":"pending"}')
    assert.equal((await restarted(source,{...req,id:'uncertain'})).state,'check')
    await assert.rejects(submissions[0].page.evaluate(()=>window.stockVintedPhotoRobot({action:'status',ids:[]})),/Stock Vinted/)
    await page.getByRole('combobox').selectOption('high')
    await page.getByRole('button',{name:'Lancer 4 chats'}).click()
    await page.getByText(/Hausse supérieure à 5 € · 18 € → 26 €/).waitFor()
    await page.getByText('Le prix est illisible sur SHEIN.',{exact:true}).waitFor()
    await page.getByText('Le prix SHEIN de cette taille reste à confirmer.',{exact:true}).waitFor()
    await page.getByText('Envoyé à ChatGPT',{exact:true}).nth(4).waitFor({timeout:25000})
    assert.equal(submissions.length,5)
    assert.equal(submissions[4].level,'High')
    assert.ok(submissions[4].text.includes('SKU-6'))
    assert.deepEqual((await page.evaluate(()=>window.checks)).sort(),['job-1','job-2','job-3','job-4','job-7'])
    await page.evaluate(()=>{window.cancelCase=true})
    await page.getByRole('button',{name:'Lancer 3 chats'}).click()
    await page.getByText(/3 en attente du prix SHEIN/).waitFor()
    await page.getByRole('button',{name:'Arrêter l’attente'}).click()
    await page.getByText(/3 attente\(s\) arrêtée\(s\)/).waitFor()
    assert.equal(submissions.length,5)
    await page.evaluate(()=>window.postMessage({
      channel:'stock-vinted-photo-v1',from:'extension',type:'available',version:'1.0.1'
    },location.origin))
    await page.getByRole('link',{name:/Télécharger la mise à jour/}).waitFor()
    assert.equal(await page.getByRole('button',{name:/Lancer \d+ générations?/}).isDisabled(),true)
    assert.equal(submissions.length,5)
  } finally {await browser.close();await rm(dir,{recursive:true,force:true})}
})
