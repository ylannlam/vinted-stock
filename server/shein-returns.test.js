import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'
import {readSheinOrders} from '../extensions/shein/orders-dom.js'
import {validateSheinOrder,importSheinOrder} from './shein-orders.js'
import {readSheinReturns,saveReturnChoice,noteReturnStages} from './shein-returns.js'
import {returnDeadline,returnGroups,returnRow,returnStage,receivedDay} from '../src/lib/sheinReturns.js'
import {returnInfo} from '../src/lib/parcelLogistics.js'

// Commande réelle anonymisée, complétée des champs de retour relevés sur une vraie page SHEIN.
const real={effect:{title:'Délai de retour',desc:'\u200bDélai de retour : dans les 30 jours suivant la livraison',descFillTime:null,style:'normal'},
  tag:{tag_type:1,text:'Retour uniquement par rétractation',bubble_text:'Ce produit est remboursable dans un délai de 14 jours, mais non pendant la période de retour prolongée.'}}
function read(change){
  const old={document:globalThis.document,location:globalThis.location,DOMParser:globalThis.DOMParser}
  const html=readFileSync(new URL('../tests/fixtures/shein-order-json.html',import.meta.url),'utf8').replace(/var gbRawData = (\{[^\n]+\});/,(_all,json)=>{
    const data=JSON.parse(json),info=data.orderInfo
    info.subOrderStatus=[{reference_number:'E26110100225803',returnEffect:structuredClone(real.effect),goodsList:info.orderGoodsList.map(g=>({id:g.id}))}]
    change?.(info);return 'var gbRawData = '+JSON.stringify(data)+';'})
  globalThis.document=parseHTML(html).document;globalThis.location={href:'https://fr.shein.com/user/orders/detail/GTESTJSON0001'}
  globalThis.DOMParser=class{parseFromString(s){return parseHTML(`<html><body>${s}</body></html>`).document}}
  try{const r=readSheinOrders();assert.ok(!r.error,r.error);return {...r,observed_at:new Date().toISOString()}}finally{Object.assign(globalThis,old)}
}
const terms=change=>read(change).items[0].return_terms

test('le délai du colis est lu, et un article limité à 14 jours garde son propre délai',()=>{
  const r=read(info=>{info.subOrderStatus[0].goodsList[1].non_returnable_tag=real.tag})
  assert.deepEqual({...r.items[0].return_terms},{eligible:true,deadline:null,days:30,basis:'delivery',text:'Délai de retour : dans les 30 jours suivant la livraison'})
  assert.equal(r.items[1].return_terms.days,14);assert.equal(r.items[1].return_terms.eligible,true)
  const saved=validateSheinOrder(r).items
  assert.equal(saved[0].return_observation.days,30);assert.equal(saved[1].return_observation.days,14)
})
test('date limite, délai expiré, départ à l’achat et article exclu sont distingués ; un texte inconnu ne prouve rien',()=>{
  const effect=e=>terms(info=>{info.subOrderStatus[0].returnEffect=e})
  assert.equal(effect({desc:'Délai de retour : avant {0}',descFillTime:'1797338400'}).deadline,'2026-12-15')
  assert.equal(effect({desc:'Délai de retour : avant {0}',descFillTime:'1797338400000'}).deadline,'2026-12-15')
  assert.equal(effect({desc:'Délai de retour : avant {0}',descFillTime:'20/12/2026'}).deadline,'2026-12-20')
  const expired=effect({desc:'Le délai de retour est expiré'});assert.equal(expired.eligible,false);assert.equal(expired.expired,true)
  assert.equal(effect({desc:'Délai de retour : dans les 30 jours suivant l’achat'}).basis,'order')
  assert.equal(effect({desc:'Consulte la politique de retour'}),undefined)
  assert.equal(terms(info=>{info.subOrderStatus[0].goodsList[0].non_returnable_tag={bubble_text:'Ce produit est exclu du retour et du remboursement.'}}).eligible,false)
})
test('une photo écrite sans « https: » par SHEIN est gardée',()=>{
  const r=read(info=>{info.orderGoodsList[0].product.goods_img='//img.ltwebstatic.com/v4/j/pi/a_thumbnail_220x293.jpg';info.orderGoodsList[1].product.goods_img='';info.orderGoodsList[1].goodsImgWithBlindBox='//img.ltwebstatic.com/b.jpg';info.orderGoodsList[2].product.goods_img='//exemple.com/c.jpg'})
  assert.equal(r.items[0].photo,'https://img.ltwebstatic.com/v4/j/pi/a_thumbnail_220x293.jpg')
  assert.equal(r.items[1].photo,'https://img.ltwebstatic.com/b.jpg')
  assert.equal(r.items[2].photo,null,'une image hors de SHEIN reste refusée')
  assert.equal(validateSheinOrder(r).items.find(i=>i.sku===r.items[0].sku).photo,'https://img.ltwebstatic.com/v4/j/pi/a_thumbnail_220x293.jpg')
})
test('les codes de statut SHEIN 7, 18, 126, 127 et 220 ont leur sens officiel',()=>{
  const status=code=>{const r=read(info=>{info.orderGoodsList[0].status=code});return [r.items[0].status_text,validateSheinOrder(r).items.find(i=>i.sku===r.items[0].sku).status]}
  assert.deepEqual(status('18'),['Expédiés','shipped'])
  assert.deepEqual(status('7'),['Remboursé','exception'])
  assert.deepEqual(status('126'),['Retour en cours','exception'])
  assert.deepEqual(status('127'),['Retour en cours (reçu par Shein)','exception'])
  assert.deepEqual(status('220'),['Annulé','exception'])
})
test('étape de retour : une ligne encore livrée en partie reste à décider',()=>{
  assert.equal(returnStage('Remboursé'),'refunded');assert.equal(returnStage('Retour en cours (remboursement attendu)'),'returning')
  assert.equal(returnStage('Retour en cours · Remboursé'),'returning');assert.equal(returnStage('Livré · Remboursé'),null)
  assert.equal(returnStage('Annulé'),'cancelled');assert.equal(returnStage('Livré'),null)
})

const today='2026-12-15',id='GTEST00000:'+'a'.repeat(64)
const parcel=(at,skus=['sz1'])=>({skus,delivered:true,events:[{at,text:'Livré'}],last_event_at:at})
const order=(patch={})=>({ref:'GTEST00000',order_date:'2026-11-20',shipment_observations:[parcel('2026-12-01T10:00:00Z')],...patch})
const item=(patch={})=>({id,sku:'SZ1',title:'Robe',quantity:1,unit_price:12.5,paid_amounts:[12.5],status:'delivered',status_text:'Livré',return_observation:{eligible:true,deadline:null,days:30,basis:'delivery'},present:true,...patch})
const row=(i={},more={})=>returnRow({order:order(more.order),item:item(i),...more},today)

test('les jours restants partent de la livraison réelle et du délai de l’article',()=>{
  assert.deepEqual([row().delivered,row().deadline,row().daysLeft,row().certainty,row().group],['2026-12-01','2026-12-31',16,'computed','decide'])
  const short=row({return_observation:{eligible:true,days:14,basis:'delivery'}})
  assert.equal(short.deadline,'2026-12-15');assert.equal(short.daysLeft,0);assert.equal(short.group,'decide','le dernier jour compte encore')
  assert.equal(returnRow({order:order(),item:item({return_observation:{eligible:true,days:14,basis:'delivery'}})},'2026-12-16').group,'missed')
  assert.equal(row({return_observation:null}).certainty,'estimated')
  const unknown=row({},{order:{shipment_observations:[]}});assert.equal(unknown.daysLeft,null);assert.equal(unknown.group,'decide','sans date, l’article reste visible')
  assert.deepEqual(returnDeadline({days:30,basis:'order'},'2026-12-01','2026-11-20'),{deadline:'2026-12-20',certainty:'computed'})
  assert.equal(receivedDay(item(),[parcel('2026-12-05T10:00:00Z',['autre']),parcel('2026-12-02T10:00:00Z')]),'2026-12-02')
})
test('vendu, gardé, à renvoyer, en retour et remboursé sont rangés séparément ; un remboursement tardif est signalé',()=>{
  assert.equal(row({},{linked:1}).group,'sold');assert.equal(row({quantity:2},{linked:1}).group,'decide')
  assert.equal(row({},{choice:'keep'}).group,'kept');assert.equal(row({},{choice:'return',linked:1}).group,'toReturn')
  assert.equal(row({status:'shipped',status_text:'Expédiés'}).group,null);assert.equal(row({status:'exception',status_text:'Annulé'}).group,null)
  const returning=since=>row({status:'exception',status_text:'Retour en cours'},{seen:{returning:since}})
  assert.equal(returning('2026-12-01T10:00:00Z').late,false);assert.equal(returning('2026-11-30T10:00:00Z').late,true)
  assert.equal(row({status:'exception',status_text:'Remboursé'}).group,'refunded')
  const sorted=returnGroups([row(),row({id:'b',return_observation:{eligible:true,days:14}}),row({id:'c'},{order:{shipment_observations:[]}})])
  assert.deepEqual(sorted.decide.map(r=>r.daysLeft),[null,0,16])
})
test('les pièces réceptionnées utilisent aussi le délai de 14 jours lu sur SHEIN',()=>{
  const info=returnInfo({delivered_on:'2026-12-01',article:{return_observation:{eligible:true,days:14,basis:'delivery'}}},'2026-12-08')
  assert.deepEqual(info,{deadline:'2026-12-15',actionDay:'2026-12-08',eligible:true,due:true,estimated:false})
})

// Base simulée : tables en mémoire, avec le même enchaînement que PostgREST.
function fakeDb(tables){
  const writes=[]
  const from=name=>{
    let rows=[...(tables[name]||[])]
    const q={select:()=>q,order:()=>q,is:()=>q,limit:n=>{rows=rows.slice(0,n);return q},like:(k,v)=>{rows=rows.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},
      eq:(k,v)=>{rows=rows.filter(r=>r[k]===v);if(q.removing)tables[name]=tables[name].filter(r=>r[k]!==v);return q},delete:()=>{q.removing=true;return q},
      range:(a,b)=>Promise.resolve({data:rows.slice(a,b+1),count:rows.length}),maybeSingle:()=>Promise.resolve({data:rows[0]||null}),
      upsert:(value,options)=>{for(const v of [value].flat()){const old=tables[name].find(r=>r.id===v.id);if(!old)tables[name].push(v);else if(!options.ignoreDuplicates)Object.assign(old,v)}writes.push(name);return Promise.resolve({data:null})},
      then:(ok,ko)=>Promise.resolve({data:rows}).then(ok,ko)}
    return q
  }
  return {from,writes,tables,rpc:async()=>({error:null})}
}
test('choix Garder / Retourner : enregistré, annulable, et refusé pour un article inconnu',async()=>{
  const db=fakeDb({shein_orders:[{...order({ref:'GTEST00001',observed_at:'2026-12-05T15:00:00Z'}),shein_order_items:[]},{...order({observed_at:'2026-12-15T22:01:00Z'}),shein_order_items:[item(),item({id:'x',present:false})]}],shein_order_items:[{id}],shein_order_links:[],scalency_settings:[],shein_sync_runs:[{state:'blocked'}]})
  const first=await readSheinReturns(db,today)
  assert.equal(first.rows.length,1);assert.equal(first.rows[0].group,'decide');assert.deepEqual(first.sync,{read_at:'2026-12-15T22:01:00Z',tracked_at:null,seen_at:null,blocked:true})
  await saveReturnChoice(db,{item:id,choice:'return'},{id:'u'})
  assert.equal((await readSheinReturns(db,today)).rows[0].group,'toReturn')
  await saveReturnChoice(db,{item:id,choice:null},{id:'u'})
  assert.equal((await readSheinReturns(db,today)).rows[0].group,'decide')
  await assert.rejects(saveReturnChoice(db,{item:id,choice:'autre'},{}),/invalide/)
  await assert.rejects(saveReturnChoice(db,{item:'GTEST00000:'+'b'.repeat(64),choice:'keep'},{}),e=>e.status===409)
})
test('la première date d’un retour est gardée d’un relevé à l’autre, et une panne n’empêche pas l’enregistrement',async()=>{
  const db=fakeDb({scalency_settings:[]}),items=[{id,status_text:'Retour en cours'},{id:'y',status_text:'Livré'}]
  await noteReturnStages(db,items,'2026-12-01T10:00:00Z');await noteReturnStages(db,items,'2026-12-10T10:00:00Z')
  assert.deepEqual(db.tables.scalency_settings,[{id:'shein-return-seen:'+id+':returning',value:{at:'2026-12-01T10:00:00Z'}}])
  const input=read(info=>{info.orderGoodsList[0].status='126'}),warn=console.warn;console.warn=()=>{}
  try{assert.deepEqual(await importSheinOrder({rpc:async()=>({error:null}),from(name){if(name==='shein_orders')return {select:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})};throw Error('panne')}},{enabled:true,id:'d'},input),{saved:true})}
  finally{console.warn=warn}
})
test('une relecture sans la page « Suivre » garde livrés les articles d’un colis déjà livré',async()=>{
  const input=read(),items=validateSheinOrder(input).items,shipped=items.filter(i=>i.status==='shipped').map(i=>i.sku)
  assert.ok(shipped.length>=1)
  input.parcels=[{tracking_number:'GOFO12345678',skus:shipped,events:[]}]
  const saved=[],previous=[{tracking_number:'GOFO12345678',delivered:true,skus:shipped,tracked:true,events:[{at:'2026-12-01T10:00:00Z',text:'Livré'}],steps:[]}]
  const db=delivered=>({rpc:async(name,args)=>{if(name==='import_shein_order_v2')saved.push(args.p_order);return {error:null}},
    from:name=>name==='shein_orders'?{select:()=>({eq:()=>({maybeSingle:async()=>({data:{shipment_observations:delivered}})})})}:{upsert:async()=>({error:null})}})
  await importSheinOrder(db(previous),{enabled:true,id:'d'},input)
  for(const sku of shipped)assert.deepEqual((({status,status_text})=>({status,status_text}))(saved[0].items.find(i=>i.sku===sku)),{status:'delivered',status_text:'Livré'})
  await importSheinOrder(db([{...previous[0],delivered:false}]),{enabled:true,id:'d'},input)
  assert.equal(saved[1].items.find(i=>i.sku===shipped[0]).status,'shipped','un colis pas encore livré ne change rien')
})
test('une lecture refusée nomme l’article manquant et celui lu à la place',async()=>{
  const input=read(),first=validateSheinOrder(input).items[0]
  const known=validateSheinOrder(input).items.map(i=>i.id===first.id?{...i,id:'ancien',size:'16Y'}:i)
  const items={select:()=>items,eq:(k)=>k==='present'?Promise.resolve({data:known}):items}
  const db={rpc:async()=>({error:{message:'shein_items_missing'}}),from:name=>name==='shein_order_items'?items:{select:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})}}
  await assert.rejects(importSheinOrder(db,{enabled:true,id:'d'},input),e=>e.status===409&&e.message.includes('Manquant : '+first.sku+' / '+first.color+' / 16Y. Lu à la place : '+first.sku))
})
test('la page montre l’urgence, le retard de remboursement et le blocage du robot',async()=>{
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/SheinReturns.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:['../lib/logisticsRequest']})
  const rows=[row({return_observation:{eligible:true,days:14,basis:'delivery',text:'14 jours'}}),row({id:'r',status:'exception',status_text:'Retour en cours'},{seen:{returning:'2026-11-20T10:00:00Z'}}),row({id:'s'},{linked:1})]
  const mod=new Module(source);let first=true
  mod.require=name=>name==='../lib/logisticsRequest'?{}:name==='react'?{...React,useState:v=>v===null&&first?(first=false,[{rows,today,sync:{blocked:true,read_at:'2026-12-15T10:00:00Z'}},()=>{}]):[v,()=>{}]}:require(name)
  mod._compile(compiled.outputFiles[0].text,source)
  const html=renderToStaticMarkup(React.createElement(mod.exports.default))
  for(const text of [/connecte-toi à SHEIN/,/Dernier jour/,/Remboursement en retard/,/À renvoyer ou à garder · 1/,/<summary>Vendues · 1 robe/,/12,50/,/Prochain colis : 1 robe/,/type="checkbox"/,/>Garder</])assert.match(html,text)
})
test('le robot et l’extension lisent les commandes avec le même code',()=>{
  for(const name of ['orders-dom.js','orders-engine.js'])
    assert.equal(readFileSync(new URL('../tools/shein-collector/'+name,import.meta.url),'utf8'),readFileSync(new URL('../extensions/shein/'+name,import.meta.url),'utf8'),name)
})

test('25/12/2026 : les retours lisent leurs listes sans attendre le rapprochement des achats',async()=>{
  const base=fakeDb({shein_orders:[{...order({observed_at:'2026-12-15T22:01:00Z'}),shein_order_items:[item()]}],shein_order_items:[{id}],shein_order_links:[],scalency_settings:[],shein_sync_runs:[]})
  const seen=[],db={...base,from:name=>{seen.push('lecture');return base.from(name)}}
  const matches=new Promise(done=>setTimeout(()=>{seen.push('achats');done(null)},30))
  const out=await readSheinReturns(db,today,{matches})
  assert.equal(seen[0],'lecture');assert.equal(seen.at(-1),'achats','les lectures sont parties avant la fin des achats')
  assert.equal(out.sales_unavailable,true,'achats illisibles : l’écran le dit toujours');assert.equal(out.rows.length,1)
})

// 25/12/2026 : dans un colis de plusieurs robes, SHEIN fusionne la cellule de statut. Avec un code de statut inconnu,
// la deuxième robe recevait le texte d'une autre colonne, ou « Statut Shein N » : achat non compté, robe absente des retours.
function readWithTable(rows,change){
  const old={document:globalThis.document,location:globalThis.location,DOMParser:globalThis.DOMParser}
  const cell=(label,value)=>`<td${label?` aria-label="${label}"`:''}>${value}</td>`
  const table='<table class="new-order-table"><tbody>'+rows.map(r=>'<tr>'+cell('',`<a class="ga-order-goods">Robe</a><span class="size-info">${r.variant}</span>`)+cell('Quantité1','1')+cell('SKU'+r.sku,'SKU: '+r.sku)+cell('','9,00€')+
    (r.status===undefined?'':`<td rowspan="${r.span||1}">${r.status}</td>`)+cell('',r.action||'')+'</tr>').join('')+'</tbody></table>'
  const html=readFileSync(new URL('../tests/fixtures/shein-order-json.html',import.meta.url),'utf8').replace(/var gbRawData = (\{[^\n]+\});/,(_all,json)=>{
    const data=JSON.parse(json);change(data.orderInfo);return 'var gbRawData = '+JSON.stringify(data)+';'}).replace('</body>',table+'</body>')
  globalThis.document=parseHTML(html).document;globalThis.location={href:'https://fr.shein.com/user/orders/detail/GTESTJSON0001'}
  globalThis.DOMParser=class{parseFromString(s){return parseHTML(`<html><body>${s}</body></html>`).document}}
  try{const r=readSheinOrders();assert.ok(!r.error,r.error);return r}finally{Object.assign(globalThis,old)}
}
test('colis de plusieurs robes, code de statut inconnu : la deuxième robe hérite du statut fusionné',()=>{
  const unknown=info=>{info.orderGoodsList[0].status='999';info.orderGoodsList[1].status='999'}
  const a={sku:'sz25092721773738883',variant:'Bleu ciel / 36(S)'},b={sku:'sz2410092319181622',variant:'Noir / 38(M)'}
  const merged=readWithTable([{...a,status:'Livré',span:2},{...b,action:'Retourner l’article'}],unknown)
  assert.equal(merged.items[0].status_text,'Livré')
  assert.equal(merged.items[1].status_text,'Livré','statut du colis, pas le texte de la colonne suivante')
  // Deux colis dans le même tableau : chaque robe garde le statut de sa propre ligne.
  const apart=readWithTable([{...a,status:'Livré'},{...b,status:'En transit'}],unknown)
  assert.deepEqual(apart.items.slice(0,2).map(i=>i.status_text),['Livré','En transit'])
  // Un code connu garde son sens officiel, quel que soit le tableau.
  const known=readWithTable([{...a,status:'Texte du tableau',span:2},{...b}],info=>{info.orderGoodsList[0].status='18';info.orderGoodsList[1].status='220'})
  assert.deepEqual(known.items.slice(0,2).map(i=>i.status_text),['Expédiés','Annulé'])
  // Même robe en deux exemplaires dans un colis fusionné : le statut reste lu (il n'est plus effacé par la ligne suivante).
  const twice=readWithTable([{...a,status:'Livré',span:2},{...a}],info=>{info.orderGoodsList[0].status='999'})
  assert.equal(twice.items[0].status_text,'Livré')
  // Deux statuts différents pour la même robe (deux colis) : aucun n'est choisi à sa place.
  const clash=readWithTable([{...a,status:'Livré'},{...a,status:'En transit'}],info=>{info.orderGoodsList[0].status='999'})
  assert.equal(clash.items[0].status_text,'Statut Shein 999')
  // Sans aucune cellule de statut lisible, rien n'est inventé.
  const none=readWithTable([{...a,status:undefined},{...b,status:undefined}],unknown)
  assert.deepEqual(none.items.slice(0,2).map(i=>i.status_text),['Statut Shein 999','Statut Shein 999'])
})
