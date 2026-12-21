import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')
const later=new Date(Date.now()+9e9).toISOString(),ago=ms=>new Date(Date.now()-ms).toISOString()
const pc=(id,name,seen,patch={})=>({id,name,enabled:true,created_at:'2026-12-10T10:00:00Z',last_seen_at:ago(seen),expires_at:later,robot:null,...patch})
async function open(devices){
  const {outputFiles}=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client'
    import Robot from './src/components/SheinRobot'
    const request=async(method='GET',body)=>{const r=await fetch('/fixture',{method:'POST',body:JSON.stringify({method,body})});const v=await r.json();if(!r.ok)throw Error(v.error);return v}
    createRoot(document.querySelector('main')).render(<Robot request={request}/>)`,resolveDir:fileURLToPath(new URL('../',import.meta.url)),loader:'jsx'},bundle:true,write:false,outdir:'out',jsx:'automatic'})
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  const page=await browser.newPage({viewport:{width:390,height:844}}),posts=[],errors=[],state={devices,pending:2,refuse:''}
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><main></main><script src="/b.js"></script>'})
    if(url.pathname==='/b.js')return route.fulfill({contentType:'application/javascript',body:outputFiles[0].text})
    if(url.pathname!=='/fixture')return route.abort()
    const {method,body}=route.request().postDataJSON(),reply=(v,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(v)})
    if(method==='GET')return reply(state)
    posts.push(body)
    if(state.refuse)return reply({error:state.refuse},409)
    if(body.action==='revoke_device')state.devices=state.devices.filter(d=>d.id!==body.id)
    if(body.action==='create_device')state.devices=[...state.devices,pc('neuf',body.name,0,{last_seen_at:null})]
    return reply(body.action==='create_device'?{id:'neuf',token:'secret-test'}:{saved:true})
  })
  await page.goto('https://robot.test/')
  return {browser,page,posts,errors,state}
}
test('un robot éteint : état lisible, dissociation en deux clics, code nommé pour un autre PC',async()=>{
  const {browser,page,posts,errors}=await open([pc('nav','Mon navigateur',9e8),pc('r1','Robot Windows SHEIN',6e5,{robot:{version:'1.7.0',last_failure:{code:'sku_mismatch',sku:'sz123',at:ago(9e6)}}})])
  try{
    await page.getByText('Robot éteint').waitFor();await page.getByText('2 fiches à lire').waitFor()
    const rows=page.getByRole('list',{name:'PC associés'}).getByRole('listitem')
    assert.match(await rows.first().innerText(),/Robot Windows[\s\S]*Éteint[\s\S]*SKU différent sur la fiche/,'le robot passe avant le navigateur')
    await page.getByRole('button',{name:'Dissocier Mon navigateur'}).click();assert.equal(posts.length,0,'rien ne part au premier clic')
    await page.getByRole('button',{name:'Annuler'}).click();await page.getByRole('button',{name:'Dissocier Mon navigateur'}).click()
    await page.getByRole('button',{name:'Oui, dissocier'}).click();await page.getByText('Mon navigateur').waitFor({state:'detached'})
    assert.deepEqual(posts.shift(),{action:'revoke_device',id:'nav'})
    assert.equal(await page.getByRole('button',{name:'Créer le code'}).count(),0,'l’installation reste repliée')
    await page.getByRole('button',{name:'Installer le robot sur un autre PC'}).click()
    await page.getByLabel('Nom de ce PC').fill(' PC portable ');await page.getByRole('button',{name:'Créer le code'}).click()
    assert.equal(await page.getByLabel('Code d’association').inputValue(),'secret-test')
    assert.deepEqual(posts.shift(),{action:'create_device',name:'Robot Windows SHEIN · PC portable'})
    await page.getByRole('list',{name:'PC associés'}).getByText('PC portable',{exact:true}).waitFor()
    await page.getByText('code pas encore utilisé',{exact:false}).waitFor();assert.equal(await page.getByText('Robot ancien',{exact:false}).count(),0)
    assert.equal(await page.getByLabel('Code d’association').count(),1,'le code reste affiché après l’actualisation')
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
test('sans robot, l’installation s’ouvre seule ; un refus du site est affiché ; deux robots en marche sont signalés',async()=>{
  const {browser,page,state,errors}=await open([])
  try{
    await page.getByText('Robot à installer').waitFor();state.refuse='Cinq PC sont déjà associés.'
    await page.getByRole('button',{name:'Créer le code'}).click();await page.getByRole('alert').getByText('Cinq PC sont déjà associés.').waitFor()
    assert.equal(await page.getByLabel('Code d’association').count(),0)
    state.devices=[pc('a','Robot Windows SHEIN',1000),pc('b','Robot Windows SHEIN · PC portable',1000)];await page.reload()
    await page.getByText('2 robots tournent en même temps',{exact:false}).waitFor();await page.getByText('Robot en marche').waitFor()
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
