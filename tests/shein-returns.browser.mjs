import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')
const article=(id,patch)=>({id,ref:'GTEST1',sku:'sz'+id,title:'Robe '+id,size:'38(M)',color:'Noir',photo:null,quantity:1,expected:19.5,linked:0,sales:[],maybe:[],lot:null,choice:null,group:'decide',ordered:'2026-12-05',order_date:'2026-12-05',since:'',delivered:'2026-12-10',deadline:'2026-12-20',certainty:'exact',daysLeft:4,refused:false,expired:false,...patch})
const lot=(id,state,patch={})=>({id,state,mode:'submit',rev:1,message:'',returns:[],created_at:'2026-12-15T10:00:00Z',has_label:false,items:[{id:'z',ref:'GTEST9',title:'Robe lot',color:'Vert',size:'L',units:1}],...patch})
test('choisir des articles, confirmer, puis suivre les lots et imprimer le bon d’envoi',async()=>{
  const {outputFiles}=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client'
    import Screen from './src/components/SheinReturns';import './src/components/ParcelLogistics.css'
    const request=async(q,body)=>{const r=await fetch('/fixture',{method:'POST',body:JSON.stringify(body||{})});const v=await r.json();if(!r.ok)throw Error(v.error);return v}
    createRoot(document.querySelector('main')).render(<div className="logistics"><Screen request={request}/></div>)`,resolveDir:fileURLToPath(new URL('../',import.meta.url)),loader:'jsx'},
    bundle:true,write:false,outdir:'out',jsx:'automatic',plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/lib\/logisticsRequest$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const logisticsRequest=()=>{throw Error("API")}'}))
    }}]})
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}}),posts=[],errors=[]
    page.on('pageerror',e=>{errors.push(e.message);if(process.env.SHOTS)console.log('PAGE',e.message)})
    let data={today:'2026-12-16',read_at:null,nameless:3,
      rows:[article('A',{group:'toReturn',choice:'return'}),article('B',{group:'toReturn',choice:'return',linked:1,sales:[{login:'camille',sale:'1',sale_line:'l',date:'2026-12-09',size:'M',label:'À expédier'}]}),article('C',{maybe:[{login:'lea'}]})],
      lots:[lot('l1','ready',{has_label:true,returns:[{ref:'GTEST9',return_order_id:'R9',tracking:'12345678'}]}),lot('l2','uncertain'),lot('l3','review',{message:'SHEIN affiche des frais.'})]}
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>'+outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('')+'</style><main></main><script src="/b.js"></script>'})
      if(url.pathname==='/b.js')return route.fulfill({contentType:'application/javascript',body:outputFiles.find(f=>f.path.endsWith('.js')).text})
      if(url.hostname==='prive.test')return route.fulfill({contentType:'text/html',body:'bon'})
      if(url.pathname!=='/fixture')return route.abort()
      const body=route.request().postDataJSON(),reply=v=>route.fulfill({contentType:'application/json',body:JSON.stringify(v)})
      if(!body.op)return reply(data)
      posts.push(body)
      if(body.op==='return_lot_label')return reply({url:'https://prive.test/bon.pdf'})
      if(body.op==='return_lot_create')data={...data,rows:data.rows.map(r=>body.items.some(i=>i.id===r.id)?{...r,group:'lot'}:r),lots:[lot('l4','queued'),...data.lots]}
      return reply({})
    })
    await page.goto('https://retours.test/')
    await page.getByText('Faire ces retours avec le robot').waitFor()
    assert.ok(await page.getByText(/Vente de camille/).first().isVisible());assert.ok(await page.getByText(/Même SKU vendu par lea/).isVisible())
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/retours.png',fullPage:true})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'aucun débordement sur téléphone')
    // L’article vendu est signalé ; décoché, l’avertissement disparaît.
    await page.getByText(/associé à une vente/).waitFor()
    await page.getByRole('checkbox',{name:/Robe B/}).uncheck();assert.equal(await page.getByText(/associé à une vente/).count(),0)
    await page.getByRole('button',{name:'Retourner 1 article'}).click();assert.equal(posts.length,0,'rien ne part sans confirmation')
    await page.getByRole('button',{name:'Oui, faire le retour'}).click();await page.getByText('En attente du robot').waitFor()
    assert.deepEqual(posts[0],{op:'return_lot_create',mode:'submit',items:[{id:'A',units:1,reason:'L’article est trop petit',detail:'Poitrine',comment:'trop petit'}]})
    const opened=page.context().waitForEvent('page');await page.getByRole('button',{name:'Imprimer le bon d’envoi'}).click()
    const tab=await opened;await tab.waitForURL('https://prive.test/bon.pdf');assert.deepEqual(posts[1],{op:'return_lot_label',id:'l1'})
    assert.equal(await page.getByRole('button',{name:'Le retour n’est pas parti'}).count(),1)
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
