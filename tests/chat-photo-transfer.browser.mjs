import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {createCanvas} from '@napi-rs/canvas'
import {sheetLayout} from '../src/lib/referenceSheet.js'

const {chromium}=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))('playwright-core')
const project=fileURLToPath(new URL('../',import.meta.url))

test('toutes les vues tiennent dans une planche bornée',()=>{
  for(const n of [2,3,7,18,40,103]){
    const layout=sheetLayout(n)
    assert.ok(layout.width*layout.height<=4000000)
    assert.ok(layout.columns*(layout.height/layout.tileHeight)>=n)
  }
})

test('la carte transfère le vrai prompt et une planche ordonnée, et propose une reprise si une image manque',async()=>{
  const bundle=await build({stdin:{resolveDir:project,loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client'
    import Folder from './src/components/PreparationPhotoFolder.jsx'
    const get=async id=>({background:'/fond',front:'Vue de face du compte '+id,back:'Vue de dos du compte '+id})
    const root=createRoot(document.querySelector('main'))
    window.show=(id,photos)=>root.render(<Folder id={id} sku={'SKU'+id} size="L" login={id} photos={photos} getResources={get}/>)
    window.show('Alicia',['/face','/dos'])
  `},bundle:true,write:false,jsx:'automatic',plugins:[{name:'fixture-api',setup(b){
    b.onResolve({filter:/\.\.\/lib\/api$/},()=>({path:'api',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const authenticatedFetch=async()=>new Response(JSON.stringify({error:"Photo indisponible"}),{status:404})'}))
  }}]})
  const colors={'/fond':'#e12222','/face':'#1166cc','/dos':'#00cc66'}
  const images=Object.fromEntries(Object.entries(colors).map(([path,color])=>{
    const canvas=createCanvas(60,80),ctx=canvas.getContext('2d')
    ctx.fillStyle=color;ctx.fillRect(0,0,60,80)
    return [path,canvas.toBuffer('image/png')]
  }))
  const receive=`<div contenteditable="true" aria-label="Message" style="border:1px solid;height:100px"></div>
    <script>document.onpaste=async e=>{const f=[...e.clipboardData.files][0];if(!f)return;e.preventDefault()
      const bmp=await createImageBitmap(f),canvas=document.createElement('canvas')
      canvas.width=bmp.width;canvas.height=bmp.height
      const g=canvas.getContext('2d');g.drawImage(bmp,0,0)
      const pixel=(x,y)=>Array.from(g.getImageData(Math.floor(x*bmp.width),Math.floor(y*bmp.height),1,1).data).slice(0,3)
      window.pasted={type:f.type,pixels:[pixel(.25,.25),pixel(.75,.25),pixel(.25,.75)]}
    }</script>`
  let repair=false,browser
  const server=http.createServer((req,res)=>{
    const image=images[req.url]||(repair&&req.url==='/absente'?images['/dos']:null)
    if(image){res.setHeader('content-type','image/png');return res.end(image)}
    if(req.url==='/app.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].contents)}
    if(req.url==='/absente'){res.statusCode=404;return res.end()}
    res.setHeader('content-type','text/html;charset=utf-8')
    res.end(req.url==='/receiver'?receive:'<main></main>'+receive+'<script src="/app.js"></script>')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    browser=await chromium.launch({channel:process.env.TEST_PACKET_BROWSER||'chrome',headless:true})
    const context=await browser.newContext({permissions:['clipboard-write']})
    const receiver=await context.newPage(),source=await context.newPage()
    const base='http://127.0.0.1:'+server.address().port
    await receiver.goto(base.replace('127.0.0.1','localhost')+'/receiver')
    await source.goto(base)
    const card=source.getByRole('button',{name:'Glisser vers ChatGPT'})
    await source.bringToFront()
    await card.dragTo(source.getByLabel('Message'))
    const prompt=await source.getByLabel('Message').innerText()
    assert.match(prompt,/Fond du compte/);assert.match(prompt,/Vue de face du compte Alicia/);assert.match(prompt,/Vue de dos du compte Alicia/)
    assert.doesNotMatch(prompt,/-robe|-fond/)
    await source.getByText('Planche copiée.',{exact:true}).waitFor()
    await receiver.bringToFront();await receiver.getByLabel('Message').click();await receiver.keyboard.press('Control+v')
    await receiver.waitForFunction(()=>window.pasted)
    assert.deepEqual(await receiver.evaluate(()=>window.pasted),{type:'image/png',pixels:[[225,34,34],[17,102,204],[0,204,102]]})
    await source.bringToFront()
    await source.evaluate(()=>window.show('Autre',['/face','/absente']))
    await source.getByRole('alert').filter({hasText:'vue 2'}).waitFor()
    assert.equal(await card.count(),0)
    repair=true;await source.getByRole('button',{name:'Réessayer'}).click();await card.waitFor()
    await source.locator('summary').filter({hasText:'Voir le prompt et la planche'}).click()
    const next=await source.getByLabel('Prompt du compte à copier').inputValue()
    assert.match(next,/compte Autre/);assert.doesNotMatch(next,/Alicia/)
    await source.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{write:async()=>{throw Error('refus')}}}))
    await source.getByRole('button',{name:'Copier la planche'}).click()
    await source.getByRole('alert').filter({hasText:'La copie automatique a échoué'}).waitFor()
  }finally{if(browser)await browser.close();server.close()}
})
