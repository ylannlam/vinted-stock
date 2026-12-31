import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')
const api=`
  const request=async data=>{
    const response=await fetch('/fixture',{method:'POST',body:JSON.stringify(data)})
    const result=await response.json()
    if(!response.ok)throw Error(result.error)
    return result
  }
  export const catalogRequest=(method,body,query)=>request({method,body,query})
  export const authenticatedFetch=()=>{throw Error('Unexpected image proxy')}
  export async function uploadListingPhoto(file,ticket){
    const target=await ticket({type:file.type,size:file.size})
    return request({upload:target.path,name:file.name})
  }`
test('un dépôt ouvre la robe suivante pendant le transfert, conserve chaque lot et reprend après actualisation',async()=>{
  const base='https://preparation.test'
  const {outputFiles}=await build({
    stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client'
      import Screen from './src/components/SheinPreparations'
      createRoot(document.querySelector('main')).render(<Screen owner="operator-1" initialAccount="account-1"/>)`,
      resolveDir:fileURLToPath(new URL('../',import.meta.url)),loader:'jsx'},
    bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:api}))
    }}],
  })
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  const page=await browser.newPage()
  const rows=[1,2,3].map(n=>({id:'id-'+n,account:'account-1',size_label:'L',sku:'SKU-'+n,product:{title:'Robe '+n,photos:[]}}))
  const saved=new Set(),removed=new Set(),uploads=[],submits=[]
  let resumeFirst,failSecond=true,attempt=0
  const gate=new Promise(resolve=>{resumeFirst=resolve})
  await page.route(base+'/**',async route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><main></main><script src="/bundle.js"></script>'})
    if(path==='/bundle.js')return route.fulfill({contentType:'application/javascript',body:outputFiles[0].text})
    const data=route.request().postDataJSON()
    const reply=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)})
    if(data.upload){
      if(data.upload.startsWith('id-2/')&&failSecond){failSecond=false;return reply({error:'Coupure de test'},503)}
      uploads.push({path:data.upload,name:data.name});return reply({path:data.upload})
    }
    const body=data.body,q=new URLSearchParams(data.query)
    if(body?.action==='clear-preparations'){
      assert.deepEqual(body.ids,['id-3'])
      for(const id of body.ids)removed.add(id)
      return reply({removed:body.ids.length})
    }
    if(body?.action==='task-upload')return reply({path:body.id+'/'+(++attempt)})
    if(body?.action==='task-submit'){
      submits.push(body)
      if(body.id==='id-1')await gate
      saved.add(body.id);return reply({status:'ready'})
    }
    if(q.get('view')==='tasks'){
      const visible=rows.filter(row=>q.get('stage')==='submitted'?saved.has(row.id):!saved.has(row.id)&&!removed.has(row.id))
      return reply({account:'account-1',groups:[{remote_id:'account-1',login:'Test',count:3-saved.size-removed.size}],rows:visible,pendingIds:visible.map(r=>r.id),
        total:visible.length,submitted:saved.size,blocked:0})
    }
    if(q.get('view')==='task'){
      const row=rows.find(r=>r.id===q.get('id'))
      return reply({...row,size:row.size_label,price:45,draft:saved.has(row.id)?{status:'ready'}:null})
    }
    return reply({attempts:[]})
  })
  try{
    await page.goto(base)
    async function drop(n,names){
      await page.locator('.sh-product').getByRole('heading',{name:'Robe '+n}).waitFor()
      await page.evaluate(names=>{
        const dt=new DataTransfer()
        for(const name of names)dt.items.add(new File(['fixture'],name,{type:'image/png'}))
        window.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))
      },names)
      // A drop fills the fiche; only the save button sends the series and opens the next robe.
      await page.getByText(names.length+' / 20').waitFor()
      await page.getByRole('button',{name:'Enregistrer et passer au suivant'}).click()
    }
    await drop(1,['face-1.png','dos-1.png'])
    await page.locator('.sh-product').getByText('Robe 2').waitFor()
    assert.equal(saved.size,0)
    await drop(2,['face-2.png'])
    await page.locator('.sh-product').getByText('Robe 3').waitFor()
    const failed=page.getByRole('region',{name:'Dépôts en arrière-plan'}).getByText(/Coupure de test/)
    await failed.waitFor()
    // Refonte épurée : « Tout supprimer » est dans le menu « ⋯ » de la page, qui se referme après chaque choix.
    const menu=page.getByTitle('Autres actions de la page')
    const clear=page.getByRole('button',{name:'Tout supprimer'})
    page.once('dialog',dialog=>{assert.match(dialog.message(),/1 article.*compte Test/);return dialog.dismiss()})
    await menu.click()
    await clear.click()
    assert.equal(removed.size,0)
    resumeFirst()
    await page.waitForFunction(()=>!document.querySelector('[aria-label="Dépôts en arrière-plan"]')?.textContent.includes('SKU-1'))
    await page.reload()
    await failed.waitFor()
    await page.getByRole('button',{name:'Réessayer',exact:true}).click()
    await page.waitForFunction(()=>!document.querySelector('[aria-label="Dépôts en arrière-plan"]'))
    await page.locator('.sh-product').getByText('Robe 3').waitFor()
    assert.deepEqual([...saved].sort(),['id-1','id-2'])
    page.once('dialog',dialog=>dialog.accept())
    await menu.click()
    await clear.click()
    await page.getByText('1 article supprimé de la file de Test.').waitFor()
    assert.deepEqual([...removed],['id-3'])
    await menu.click()
    assert.equal(await clear.isDisabled(),true)
    assert.equal(submits.length,2)
    for(const submission of submits){
      assert.equal(submission.price,'45')
      const names=submission.photos.map(p=>uploads.find(u=>u.path===p.path)?.name)
      assert.deepEqual(names,submission.id==='id-1'?['face-1.png','dos-1.png']:['face-2.png'])
    }
  }finally{resumeFirst();await browser.close()}
})
