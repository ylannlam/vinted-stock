import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtemp,mkdir,readdir,rm,utimes,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createOrderEngine,orderState} from './orders-engine.js'
import {pickRows,sameSize} from './returns.mjs'
import {purgeOld} from './diagnostics.mjs'
import {keepDelivered} from '../../server/shein-orders.js'

const {pruneVersions,recentlyFailed}=createRequire(import.meta.url)('./launcher.cjs')
const ref='GAAAAAAA1'
// Faux SHEIN : une commande, sa page « Suivre », et le relevé envoyé au site.
function world({track,items=[{sku:'robeA',status_text:'Expédiés'},{sku:'robeB',status_text:'Expédiés'}],parcels=[{tracking_number:'TN000001',package_no:'P1',skus:['robeA','robeB'],delivered:false}]}){
  let clock=Date.parse('2026-12-25T08:00:00Z'),state={...orderState(),enabled:true},url='';const calls=[]
  const port={interval:3600000,now:()=>clock,load:async()=>state,save:async s=>{state={...s}},uuid:()=>'11111111-1111-4111-8111-111111111111',
    api:async body=>{calls.push(body);if(body.action==='orders_context')return {enabled:true,since_date:'2026-10-01',until_date:'2026-12-25',known:{},pending_refs:[]};if(body.action==='orders_finish')return {linked:0};return {saved:true}},
    tab:async()=>({status:'complete'}),createTab:async()=>1,navigate:async(_i,t)=>{url=t},
    read:async()=>{
      const observed_at=new Date(clock).toISOString()
      if(/orders\/list/.test(url))return {kind:'list',orders:[{ref,order_date:'2026-12-01'}],has_next:false,observed_at}
      if(/orders\/track/.test(url))return {kind:'track',ref,packages:track,expected:track.length,observed_at}
      return {kind:'detail',source:'json',ref,order_date:'2026-12-01',observed_at,items,parcels}
    }}
  return {calls,get state(){return state},engine:createOrderEngine(port)}
}
async function sent(options){
  const w=world(options)
  for(let k=0;k<50;k++){await w.engine.tick();if(['done','partial'].includes(w.state.phase))break}
  const order=w.calls.find(c=>c.action==='orders_import').order
  return {status:order.items.map(i=>i.status_text),parcels:order.parcels.map(p=>[p.tracking_number,p.skus])}
}
const pkg=(tracking_number,package_no,delivered)=>({tracking_number,package_no,delivered})

test('« Livré » : un numéro de suivi sans liste d’articles n’empêche plus la commande d’être livrée',async()=>{
  assert.deepEqual((await sent({track:[pkg('TN000001','P1',true)]})).status,['Livré','Livré'])
  // Deuxième numéro inconnu de la page commande, livré ou non : chaque robe n'existe qu'en un exemplaire, elle est dans le colis livré.
  assert.deepEqual((await sent({track:[pkg('TN000001','P1',true),pkg('ZZ999999','',true)]})).status,['Livré','Livré'])
  assert.deepEqual((await sent({track:[pkg('TN000001','P1',true),pkg('ZZ999999','',false)]})).status,['Livré','Livré'])
  // Colis pas encore livré : rien ne change.
  assert.deepEqual((await sent({track:[pkg('TN000001','P1',false)]})).status,['Expédiés','Expédiés'])
})
test('« Livré » : une robe en plusieurs exemplaires attend tant qu’un colis sans liste n’est pas livré',async()=>{
  const items=[{sku:'robeA',quantity:2,status_text:'Expédiés'},{sku:'robeB',status_text:'Expédiés'}]
  assert.deepEqual((await sent({items,track:[pkg('TN000001','P1',true),pkg('ZZ999999','',false)]})).status,['Expédiés','Livré'],'le second exemplaire est peut-être dans l’autre colis')
  assert.deepEqual((await sent({items,track:[pkg('TN000001','P1',true),pkg('ZZ999999','',true)]})).status,['Livré','Livré'])
  // Même fiche en deux tailles (deux lignes, même SKU) : même prudence.
  const sizes=[{sku:'robeA',size:'M',status_text:'Expédiés'},{sku:'robeA',size:'L',status_text:'Expédiés'}]
  assert.deepEqual((await sent({items:sizes,track:[pkg('TN000001','P1',true),pkg('ZZ999999','',false)]})).status,['Expédiés','Expédiés'])
})
test('colis renuméroté : les nouveaux numéros portent ses robes, l’ancien numéro disparaît',async()=>{
  const both=await sent({track:[pkg('YY888888','P1',true),pkg('XX777777','P1',true)]})
  assert.deepEqual(both.status,['Livré','Livré']);assert.deepEqual(both.parcels,[['YY888888',['robeA','robeB']],['XX777777',['robeA','robeB']]])
  assert.deepEqual((await sent({track:[pkg('YY888888','P1',true),pkg('XX777777','P1',false)]})).status,['Expédiés','Expédiés'],'un des deux numéros n’est pas livré')
  // L'ancien numéro reste affiché à côté du nouveau : les deux portent les robes.
  assert.deepEqual((await sent({track:[pkg('TN000001','P1',true),pkg('YY888888','P1',true)]})).status,['Livré','Livré'])
})
test('même règle côté site : la robe d’un colis livré reste livrée malgré un colis sans liste',()=>{
  const items=[{sku:'a',quantity:1,status:'shipped',status_text:'Expédiés'},{sku:'b',quantity:2,status:'shipped',status_text:'Expédiés'}]
  const parcels=[{skus:['a','b'],delivered:true},{skus:[],delivered:false}]
  assert.deepEqual(keepDelivered(items,parcels).map(i=>i.status),['delivered','shipped'])
  assert.deepEqual(keepDelivered(items,[parcels[0],{skus:[],delivered:true}]).map(i=>i.status),['delivered','delivered'])
  assert.deepEqual(keepDelivered(items,[{skus:['a','b'],delivered:false}]).map(i=>i.status),['shipped','shipped'])
  assert.deepEqual(keepDelivered(items,[]),items)
})
test('une commande illisible ne fait plus relire toutes les commandes chaque heure',async()=>{
  let clock=Date.parse('2026-12-25T08:00:00Z'),state={...orderState(),enabled:true},url='';const calls=[],opened=[],list=['GAAAAAAA1','GBBBBBBB2','GCCCCCCC3']
  const port={interval:3600000,now:()=>clock,load:async()=>state,save:async s=>{state={...s}},uuid:()=>'11111111-1111-4111-8111-111111111111',
    api:async body=>{calls.push(body)
      // La commande B n'a jamais pu être lue : le site ne la connaît pas.
      if(body.action==='orders_context')return {enabled:true,since_date:'2026-10-01',until_date:'2026-12-25',pending_refs:[],known:body.mode==='incremental'?Object.fromEntries(list.filter(r=>r!=='GBBBBBBB2').map(r=>[r,{observed_at:new Date(clock).toISOString(),stable:true}])):{}}
      if(body.action==='orders_finish')return {linked:0}
      return {saved:true}},
    tab:async()=>({status:'complete'}),createTab:async()=>1,navigate:async(_id,target)=>{url=target;opened.push(target)},
    read:async()=>{
      const observed_at=new Date(clock).toISOString()
      if(/status_type=4/.test(url))return {kind:'returns',orders:[],observed_at}
      if(/orders\/list/.test(url))return {kind:'list',orders:list.map(r=>({ref:r,order_date:'2026-12-01'})),has_next:false,observed_at}
      const found=url.match(/detail\/([A-Z0-9]+)/)?.[1]
      if(found==='GBBBBBBB2'){clock+=50000;return {error:'order_unreadable'}}
      return {kind:'detail',source:'json',ref:found,order_date:'2026-12-01',items:[{sku:'x',status_text:'Livré'}],parcels:[],observed_at}
    }}
  const engine=createOrderEngine(port),modes=[],details=[]
  for(let hour=0;hour<4;hour++){
    const before=opened.length
    for(let k=0;k<200;k++){await engine.tick();if(['done','partial'].includes(state.phase)&&state.nextAt>clock)break}
    modes.push(calls.filter(c=>c.action==='orders_context').at(-1).mode);details.push(opened.slice(before).filter(u=>/detail/.test(u)).length)
    clock+=3600000+1000
  }
  assert.deepEqual(modes,['full','incremental','incremental','incremental'])
  assert.deepEqual(details,[3,1,1,1],'ensuite, seule la commande illisible est rouverte')
  assert.ok(state.lastFullAt>0)
})
test('retours : une robe en taille unique se retrouve ; une taille d’un seul côté ne suffit jamais',()=>{
  assert.ok(sameSize('one-size','Taille unique'));assert.ok(sameSize('Taille Unique','one size'));assert.equal(sameSize('one-size','M'),false)
  const row=(variant,goods='g1')=>({goods,ref:'G1',sku:'sz1',variant,quantity:1}),item=size=>({id:'a',ref:'G1',sku:'sz1',size,color:'',units:1,title:'Robe'})
  assert.deepEqual(pickRows([row('Noir')],[item('')]).map(p=>p.goods),['g1'],'aucune taille des deux côtés')
  assert.deepEqual(pickRows([row('Noir / one-size')],[item('Taille unique')]).map(p=>p.goods),['g1'])
  assert.throws(()=>pickRows([row('Noir / M')],[item('')]),/introuvable/)
  assert.throws(()=>pickRows([row('Noir')],[item('M')]),/introuvable/)
  assert.throws(()=>pickRows([row('Noir / L')],[item('M')]),/introuvable/)
})
test('lanceur : une installation ratée attend six heures ; seules deux versions restent sur le disque',async()=>{
  const at=Date.parse('2026-12-25T08:00:00Z'),failed={version:'1.10.1',at}
  assert.equal(recentlyFailed(failed,'1.10.1',at+30*60000),true,'pas de redémarrage toutes les trente minutes')
  assert.equal(recentlyFailed(failed,'1.10.1',at+6*3600000+1),false);assert.equal(recentlyFailed(failed,'1.10.2',at+60000),false,'une version plus récente est essayée');assert.equal(recentlyFailed(null,'1.10.1',at),false)
  const root=await mkdtemp(path.join(tmpdir(),'robot-'))
  try{
    for(const name of ['1.8.0','1.9.0','1.10.0','stage-abc','notes'])await mkdir(path.join(root,'.updates',name),{recursive:true})
    await writeFile(path.join(root,'.updates','active'),'1.10.0')
    assert.equal(await pruneVersions(root,['1.10.0','1.9.0']),1)
    assert.deepEqual((await readdir(path.join(root,'.updates'))).sort(),['1.10.0','1.9.0','active','notes','stage-abc'])
    assert.equal(await pruneVersions(path.join(root,'absent'),[]),0)
    // Plans de page des retours (.txt) : effacés avec les captures quand on le demande, gardés sinon.
    const dir=path.join(root,'retours');await mkdir(dir)
    const old=new Date(Date.now()-31*86400000)
    for(const name of ['vieux.txt','vieux.png','recent.txt'])await writeFile(path.join(dir,name),'x')
    for(const name of ['vieux.txt','vieux.png'])await utimes(path.join(dir,name),old,old)
    assert.equal(await purgeOld(dir,30,Date.now(),/\.(png|json|pdf|html|txt)$/i),2);assert.deepEqual(await readdir(dir),['recent.txt'])
  }finally{await rm(root,{recursive:true,force:true})}
})
