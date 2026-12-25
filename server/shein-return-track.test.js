import test from 'node:test'
import assert from 'node:assert/strict'
import {changeLot,claimLot,createLot,lotPrefix,readLots,reportLot} from './shein-return-lots.js'
import {readTracks,refsToRead,saveReturnTrack} from './shein-return-track.js'
import {nextParcel,returnGroups,returnParcels,returnRow,trackDropped} from '../src/lib/sheinReturns.js'

const now=Date.parse('2026-12-24T12:00:00Z'),hour=3600000,today='2026-12-24'
// Base en mémoire : assez de PostgREST pour les réglages, les commandes et les articles.
function fake(tables={}){
  const T={scalency_settings:[],shein_orders:[],shein_order_items:[],...tables}
  const from=name=>{
    let rows=T[name],patch=null
    const deep=(r,k)=>k==='value->>rev'?String(r.value.rev):r[k]
    const q={select:()=>{if(patch){const hit=rows;hit.forEach(r=>{r.value=structuredClone(patch)});return Promise.resolve({data:hit.map(r=>({id:r.id}))})}return q},order:()=>q,limit:()=>q,
      like:(k,v)=>{rows=rows.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},eq:(k,v)=>{rows=rows.filter(r=>deep(r,k)===v);return q},
      or:()=>{rows=rows.filter(r=>/retour|rembours/i.test(r.status_text));return q},update:v=>{patch=v.value;return q},
      insert:async v=>{T[name].push(structuredClone(v));return {}},
      upsert:async list=>{for(const v of [list].flat()){const old=T[name].find(r=>r.id===v.id);old?old.value=structuredClone(v.value):T[name].push(structuredClone(v))}return {}},
      range:async(a,b)=>({data:structuredClone(rows.slice(a,b+1)),count:rows.length}),maybeSingle:async()=>({data:structuredClone(rows[0]||null)}),then:(ok,ko)=>Promise.resolve({data:structuredClone(rows)}).then(ok,ko)}
    return q}
  return {T,from}
}
const device={id:'pc',enabled:true}
// Relevé réel (numéros raccourcis) : un seul colis pour deux commandes, demandé le 16/12, reçu puis remboursé le 23/12.
const real={id:'R017N2',parcel:'U0N5PW',tracking:'TRK12285',code:'signed',shipping:6,asked:1797433518000,seen:1798007550000,arrived:1798007550000,refunded:1798012453000,fee:0}
const goods=(sku,size='M')=>({sku,size,color:'Noir',quantity:1})
const order=(ref,patch={})=>({ref,order_date:'2026-12-05',observed_at:'2026-12-24T11:00:00Z',shipment_observations:[{skus:[],delivered:true,last_event_at:'2026-12-12T10:00:00Z',events:[{at:'2026-12-12T10:00:00Z',text:'Livré'}]}],...patch})
const item=(ref,sku,price,patch={})=>({id:ref+':'+sku,sku,title:'Robe '+sku,size:'38(M)',color:'Noir',quantity:1,unit_price:price,status:'delivered',status_text:'Livré',return_observation:{eligible:true,days:30,basis:'delivery'},...patch})
const row=(ref,sku,price,patch={},{order:known,...more}={})=>returnRow({order:order(ref,known),item:item(ref,sku,price,patch),...more},today)

test('un colis combiné réunit ses commandes : montant attendu, montant remboursé, étapes datées',()=>{
  const refunded={status:'exception',status_text:'Remboursé'}
  const rows=[row('GTPU0001','a',17.5,refunded),row('GNMP0001','b',11.77,refunded),row('GNMP0001','c',21.99,refunded),row('GNMP0001','d',24.74,refunded)]
  const tracks=[{...real,ref:'GTPU0001',amount:17.5,goods:[goods('A')]},{...real,id:'R9',ref:'GNMP0001',amount:58.5,goods:[goods('b'),goods('c'),goods('d')]}]
  const [parcel,...rest]=returnParcels(tracks,rows,today)
  assert.equal(rest.length,0);assert.deepEqual([parcel.step,parcel.expected,parcel.amount,parcel.short,parcel.refs],['refunded',76,76,0,['GTPU0001','GNMP0001']])
  assert.deepEqual(parcel.dates,{asked:'2026-12-16',dropped:'',arrived:'2026-12-23',refunded:'2026-12-23'})
  assert.equal(returnParcels([{...tracks[0],amount:13}],rows,today)[0].short,4.5,'frais retenus : la différence est montrée')
})
test('retard : colis jamais déposé, bloqué en route, ou reçu sans remboursement',()=>{
  const rows=[row('GTPU0001','a',17.5,{status:'exception',status_text:'Retour en cours'})],ago=n=>now-n*24*hour
  const late=t=>returnParcels([{...real,ref:'GTPU0001',refunded:null,arrived:null,shipping:0,code:'',seen:null,goods:[goods('a')],...t}],rows,today)[0]
  assert.deepEqual([late({asked:ago(5)}).late,late({asked:ago(6)}).late],['','drop'])
  assert.deepEqual([late({asked:ago(20),shipping:4,seen:ago(3)}).late,late({asked:ago(20),shipping:4,seen:ago(13)}).late],['','move'])
  assert.deepEqual([late({asked:ago(20),shipping:6,arrived:ago(10)}).late,late({asked:ago(20),shipping:6,arrived:ago(11)}).late],['','pay'])
  // Demande annulée sur SHEIN : la robe est de nouveau « Livré », le colis fantôme disparaît.
  assert.equal(returnParcels([{...real,ref:'GTPU0001',refunded:null,arrived:null,shipping:0,code:'',goods:[goods('a')]}],[row('GTPU0001','a',17.5)],today).length,0)
})
test('l’historique des retours l’emporte sur une page de commande plus ancienne, jamais l’inverse',()=>{
  const track={...real,ref:'GTPU0001',goods:[goods('a')]},group=(t,text,at)=>row('GTPU0001','a',17.5,{status_text:text},{tracks:[t],order:{observed_at:at}}).group
  assert.equal(group(track,'Retour en cours','2026-12-24T11:00:00Z'),'refunded')
  const open={...track,refunded:null,arrived:null}
  assert.equal(group(open,'Livré','2026-12-15T00:00:00Z'),'returning','retour demandé après la dernière lecture de la commande')
  assert.equal(group(open,'Livré','2026-12-24T11:00:00Z'),'decide','commande relue depuis : le retour a été annulé')
  assert.equal(row('GTPU0001','a',17.5,{quantity:2},{tracks:[track]}).group,'decide','un seul exemplaire sur deux est rendu')
})
test('hors délai et pas vendue : la robe reste visible, séparée des vendues et des gardées',()=>{
  const old={order:{shipment_observations:[{delivered:true,last_event_at:'2026-11-01T10:00:00Z',events:[]}]}}
  const groups=returnGroups([row('GAAA0001','a',10,{},old),row('GAAA0001','b',10,{},{...old,linked:1}),row('GAAA0001','c',10,{},{...old,choice:'keep'}),row('GAAA0001','d',10,{return_observation:{eligible:false}}),row('GAAA0001','e',10,{},{...old,choice:'return'})])
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.map(r=>r.sku).join('')])),{toReturn:'',decide:'',returning:'',refunded:'',sold:'b',kept:'c',missed:'ade'})
})
test('colis conseillé : la plus pressée, celles des dix jours suivants, et toutes celles des mêmes commandes',()=>{
  const at=(ref,sku,delivered,more)=>row(ref,sku,10,{},{order:{shipment_observations:[{delivered:true,last_event_at:delivered+'T10:00:00Z',events:[]}]},...more})
  const rows=[at('GAAA0001','a','2026-12-03'),at('GBBB0001','b','2026-12-13'),at('GBBB0001','c','2026-12-20'),at('GCCC0001','d','2026-12-14')]
  const next=nextParcel(rows,today)
  assert.deepEqual([next.ids.map(i=>i.split(':')[1]).join(''),next.units,next.value,next.deadline,next.wait],['abc',3,30,'2027-01-02','2026-12-30'])
  assert.equal(nextParcel([at('GAAA0001','a','2026-11-25')],today).wait,'','échéance dans moins de trois jours : tout de suite')
  assert.equal(nextParcel([],today),null)
})

const track=(patch={})=>({...real,amount:17.5,goods:[goods('a')],...patch})
test('suivi enregistré sans aucune donnée personnelle ; un retour annulé disparaît',async()=>{
  const db=fake({shein_orders:[{ref:'GTPU0001'}]}),save=(returns,at=now)=>saveReturnTrack(db,device,{ref:'GTPU0001',returns},at)
  await save([{...track(),address:'12 rue secrète',buyer:'secret',goods:[{...goods('a'),note:'secret'}]},{id:'../x'}])
  assert.doesNotMatch(JSON.stringify(db.T.scalency_settings),/secr/);assert.equal((await readTracks(db)).tracks.length,1)
  await save([]);assert.equal((await readTracks(db)).tracks.length,0)
  await assert.rejects(saveReturnTrack(db,device,{ref:'GAUTRE00',returns:[]},now),/inconnue/)
  await assert.rejects(saveReturnTrack(db,{enabled:false},{ref:'GTPU0001',returns:[]},now),/désactivé/)
})
test('commandes à relire : retours en cours toutes les trois heures, anciens remboursements une seule fois',async()=>{
  const items=[{id:'GOPEN001:a',status_text:'Retour en cours'},{id:'GPAID001:a',status_text:'Remboursé'},{id:'GCALM001:a',status_text:'Livré'}].map(i=>({...i,present:true}))
  const db=fake({shein_orders:[{ref:'GOPEN001'},{ref:'GPAID001'}],shein_order_items:items})
  assert.deepEqual(await refsToRead(db,now),['GOPEN001','GPAID001'],'les retours ouverts d’abord')
  await saveReturnTrack(db,device,{ref:'GOPEN001',returns:[track({id:'R100',refunded:null})]},now);await saveReturnTrack(db,device,{ref:'GPAID001',returns:[track({id:'R200'})]},now)
  assert.deepEqual(await refsToRead(db,now+2*hour),[]);assert.deepEqual(await refsToRead(db,now+4*hour),['GOPEN001'])
  assert.deepEqual(await refsToRead(db,now+100*24*hour),[],'un retour oublié depuis trois mois n’est plus relu')
})

const lotRow={id:'a',ref:'GTPU0001',sku:'a',size:'M',color:'Noir',title:'Robe',quantity:1,linked:0,group:'decide',lot:null,expected:17.5}
const make=async(db,ids=['a','b'])=>createLot(db,{mode:'submit',items:ids.map(id=>({id,reason:'Plus besoin'}))},{id:'u'},{readRows:async()=>({rows:ids.map(id=>({...lotRow,id}))}),now})
test('colis scanné par le transporteur : le lot passe tout seul à « déposé »',async()=>{
  const db=fake({shein_orders:[{ref:'GTPU0001'}]}),{id}=await make(db)
  Object.assign(db.T.scalency_settings.find(r=>r.id===lotPrefix+id).value,{state:'ready',returns:[{ref:'GTPU0001',return_order_id:'R017N2'}]})
  assert.deepEqual(await refsToRead(db,now),['GTPU0001'])
  await saveReturnTrack(db,device,{ref:'GTPU0001',returns:[track({refunded:null,arrived:null,shipping:0,code:''})]},now);assert.equal((await readLots(db))[0].state,'ready')
  await saveReturnTrack(db,device,{ref:'GTPU0001',returns:[track({refunded:null,arrived:null,shipping:4})]},now);assert.equal((await readLots(db))[0].state,'deposited')
})
test('SHEIN écrit « en route » dès la création : pas de faux « déposé », et un lot noté à tort repart chercher son bon d’envoi',async()=>{
  // Relevé réel du 25/12/2026 : statut 3, « on_the_way » daté deux secondes après la demande.
  const fresh={refunded:null,arrived:null,shipping:3,code:'on_the_way',asked:real.asked,seen:real.asked+2000}
  assert.equal(trackDropped(fresh),false);assert.equal(trackDropped({...fresh,seen:real.asked+3*hour}),true,'un vrai passage, des heures après')
  assert.equal(trackDropped({...fresh,code:'',shipping:4}),true);assert.equal(trackDropped({...fresh,code:'signed'}),true)
  const db=fake({shein_orders:[{ref:'GTPU0001'}]}),{id}=await make(db),lot=()=>db.T.scalency_settings.find(r=>r.id===lotPrefix+id).value
  const read=()=>saveReturnTrack(db,device,{ref:'GTPU0001',returns:[track(fresh)]},now),at=ms=>new Date(now-ms).toISOString()
  Object.assign(lot(),{state:'submitted',returns:[{ref:'GTPU0001',return_order_id:'R017N2'}]})
  await read();assert.equal(lot().state,'submitted')
  // Le lot du 25/12 : noté déposé 26 secondes après l'envoi, sans bon d'envoi.
  Object.assign(lot(),{state:'deposited',submitted_at:at(60000),deposited_at:at(34000)})
  await read();assert.equal(lot().state,'submitted');assert.equal(lot().deposited_at,null)
  // Un « Colis déposé » cliqué plus tard, ou un lot qui a déjà son bon d'envoi, n'est jamais défait.
  Object.assign(lot(),{state:'deposited',submitted_at:at(3*hour),deposited_at:at(hour)})
  await read();assert.equal(lot().state,'deposited')
  Object.assign(lot(),{label_path:'retours-shein/x.pdf',submitted_at:at(60000),deposited_at:at(34000)})
  await read();assert.equal(lot().state,'deposited')
})
test('article absent chez SHEIN : il sort du lot, les autres continuent',async()=>{
  const db=fake(),{id}=await make(db),{lot}=await claimLot(db,device,now),say=(event,more)=>reportLot(db,device,{id,lease:lot.lease,event,...more},now)
  await assert.rejects(say('left',{items:[{id:'a'},{id:'b'}]}),/refusée/,'un lot vidé doit s’arrêter, pas partir vide')
  await say('left',{items:[{id:'b',message:'Article introuvable'}]})
  const [saved]=await readLots(db);assert.deepEqual([saved.state,saved.items.map(i=>i.id),saved.left.map(i=>[i.id,i.message])],['running',['a'],[['b','Article introuvable']]])
})
test('frais demandés : rien ne part sans l’accord sur le montant exact',async()=>{
  const db=fake(),{id}=await make(db),{lot}=await claimLot(db,device,now);assert.equal(lot.max_fee,0)
  await reportLot(db,device,{id,lease:lot.lease,event:'review',message:'SHEIN demande 4,50 €',fee:4.5},now)
  await assert.rejects(changeLot(db,'return_lot_submit',{id,accept_fee:3},now),/montant des frais/)
  await changeLot(db,'return_lot_submit',{id,accept_fee:4.5},now)
  const again=(await claimLot(db,device,now)).lot;assert.equal(again.max_fee,4.5)
  await reportLot(db,device,{id,lease:again.lease,event:'review',message:'Autre arrêt'},now);await changeLot(db,'return_lot_submit',{id},now)
  assert.equal((await claimLot(db,device,now)).lot.max_fee,0,'un nouvel essai sans accord ne garde pas l’ancien')
})
