import test from 'node:test'
import assert from 'node:assert/strict'
import {changeLot,claimLot,createLot,heldByLot,lotLabel,lotPrefix,publicLot,readLots,reportLot,saveLotLabel} from './shein-return-lots.js'
import {returnRow} from '../src/lib/sheinReturns.js'

// Petite base en mémoire : verrou value->>rev respecté comme en production.
function fake(){
  const rows=new Map(),files=new Map()
  const from=()=>{let patch=null,where=[]
    const match=()=>[...rows].filter(([id,v])=>where.every(([k,x])=>k==='id'?id===x:String(v.rev)===x)).map(([id,value])=>({id,value:structuredClone(value)}))
    const q={select:()=>patch?(()=>{const found=match();found.forEach(r=>rows.set(r.id,structuredClone(patch)));return Promise.resolve({data:found})})():q,
      like:()=>q,order:()=>q,eq:(k,x)=>{where.push([k,x]);return q},update:v=>{patch=v.value;return q},
      range:(a,b)=>{const all=match();return Promise.resolve({data:all.slice(a,b+1),count:all.length})},
      maybeSingle:async()=>({data:match()[0]||null}),insert:async v=>{rows.set(v.id,structuredClone(v.value));return {}}}
    return q}
  return {rows,files,from,storage:{from:()=>({upload:async(p,b)=>{files.set(p,b);return {}},createSignedUrl:async p=>({data:{signedUrl:'https://prive.test/'+p}})})}}
}
const row={id:'a',ref:'G1',sku:'sz1',size:'38(M)',color:'Noir',title:'Robe',quantity:2,linked:1,group:'toReturn',lot:null,expected:20}
const rows=list=>async()=>({rows:list})
const choice={id:'a',units:1,reason:'L’article est trop petit',detail:'Poitrine',comment:' trop  petit '}
const device={id:'pc',enabled:true},t0=Date.parse('2026-12-16T10:00:00Z'),min=60000
const make=(db,mode='submit',now=t0)=>createLot(db,{mode,items:[choice]},{id:'u'},{readRows:rows([row]),now})

test('création : motif exact exigé, article vendu confirmé, article déjà en lot ou expiré refusé',async()=>{
  const db=fake(),lot=await make(db)
  assert.deepEqual([lot.state,lot.mode,lot.items[0].comment,lot.items[0].units],['queued','submit','trop petit',1])
  const refuse=(patch,item,message)=>assert.rejects(createLot(db,{items:[{...choice,...item}]},{},{readRows:rows([{...row,...patch}]),now:t0}),message)
  await refuse({},{detail:'Autre'},/motif/);await refuse({},{reason:'Inconnu'},/motif/);await refuse({},{units:3},/quantité/);await refuse({},{units:2},/vendu/)
  await refuse({lot:{id:'x'}},{},/déjà dans un lot/);await refuse({group:'expired'},{},/plus possible/);await refuse({refused:true},{},/plus possible/);await refuse({},{id:'zz'},/plus dans/)
  await assert.rejects(createLot(db,{items:[choice]},{},{readRows:async()=>({rows:[row],sales_unavailable:true})}),/ventes sont illisibles/)
  assert.equal((await createLot(db,{items:[{...choice,units:2,confirm_sold:true}]},{},{readRows:rows([row])})).items[0].units,2)
})
test('parcours complet : un seul PC, reçu avant envoi, bon d’envoi privé',async()=>{
  const db=fake(),{id}=await make(db),{lot}=await claimLot(db,device,t0)
  assert.deepEqual([lot.phase,lot.mode,lot.items[0].ref],['fill','submit','G1'])
  assert.equal((await claimLot(db,{id:'pc2',enabled:true},t0)).lot,null,'déjà pris par l’autre PC')
  assert.equal((await claimLot(db,{id:'pc',enabled:false},t0)).lot,null)
  const say=(event,more={})=>reportLot(db,device,{id,lease:lot.lease,event,...more},t0)
  await assert.rejects(reportLot(db,{id:'pc2'},{id,lease:lot.lease,event:'step'},t0),/plus attribué/)
  await assert.rejects(say('submitted',{returns:[{ref:'G1',return_order_id:'R900'}]}),/refusée/,'jamais accepté sans reçu d’envoi')
  await say('submitting',{baseline:['R100']})
  await assert.rejects(say('review'),/refusée/,'après l’envoi, plus de retour en arrière');await assert.rejects(changeLot(db,'return_lot_cancel',{id},t0),/plus possible/)
  await assert.rejects(say('submitted',{returns:[{ref:'AUTRE',return_order_id:'R900'}]}),/non confirmé/)
  await say('submitted',{returns:[{ref:'G1',return_order_id:'R900',tracking:'12345678',address:'secret'}]})
  const send=file=>saveLotLabel(db,device,{id,lease:lot.lease,file:Buffer.from(file).toString('base64')},t0)
  await assert.rejects(send('<html>'),/ni un PDF/);assert.equal((await send('%PDF-1.4')).state,'ready')
  assert.match((await lotLabel(db,id)).url,/retours-shein\/.*\.pdf$/)
  const shown=publicLot((await readLots(db))[0]);assert.equal(shown.has_label,true)
  for(const key of ['lease','label_path','baseline','collector'])assert.equal(key in shown,false);assert.doesNotMatch(JSON.stringify(shown),/secret/)
  assert.equal((await changeLot(db,'return_lot_deposited',{id},t0)).state,'deposited')
})
test('étiquette SHEIN en image JPG : elle est rangée en PDF prêt à imprimer',async()=>{
  const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/wAALCAAMAAgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AOmor//Z'
  const db=fake(),{id}=await make(db),{lot}=await claimLot(db,device,t0),say=(event,more)=>reportLot(db,device,{id,lease:lot.lease,event,...more},t0)
  await say('submitting',{baseline:[]});await say('submitted',{returns:[{ref:'G1',return_order_id:'R900'}]})
  const send=bytes=>saveLotLabel(db,device,{id,lease:lot.lease,file:bytes.toString('base64')},t0)
  await assert.rejects(send(Buffer.from('ffd8ff00112233','hex')),/illisible/);assert.equal(db.files.size,0)
  assert.equal((await send(Buffer.from(jpeg,'base64'))).state,'ready')
  const [[path,file]]=[...db.files];assert.match(path,/retours-shein\/.*\.pdf$/);assert.equal(Buffer.from(file).subarray(0,5).toString(),'%PDF-')
  // Image 8 × 12 : la page fait 100 mm de large (283 points) et garde la proportion.
  const {PDFDocument}=await import('pdf-lib'),size=(await PDFDocument.load(file)).getPage(0).getSize()
  assert.deepEqual([Math.round(size.width),Math.round(size.height)],[283,425])
})
test('coupure pendant l’envoi : le lot est vérifié, jamais rempli à nouveau ; après 4 échecs, c’est à l’utilisateur',async()=>{
  const db=fake(),{id}=await make(db);let now=t0,{lot}=await claimLot(db,device,now)
  await reportLot(db,device,{id,lease:lot.lease,event:'submitting',baseline:['R100']},now)
  for(let i=1;i<=4;i++){now+=11*min;({lot}=await claimLot(db,device,now));assert.equal(lot.phase,'verify');assert.deepEqual(lot.baseline,['R100']);await reportLot(db,device,{id,lease:lot.lease,event:'retry'},now)}
  assert.equal((await readLots(db))[0].state,'uncertain');assert.equal((await claimLot(db,device,now+60*min)).lot,null)
  await assert.rejects(changeLot(db,'return_lot_submit',{id},now),/plus possible/)
  await changeLot(db,'return_lot_recheck',{id},now);assert.equal((await claimLot(db,device,now)).lot.phase,'verify')
})
test('avant l’envoi : 4 échecs arrêtent le lot, l’attente de connexion n’use pas les essais, l’essai peut devenir un vrai retour',async()=>{
  const db=fake(),{id}=await make(db,'check');let now=t0
  for(let i=0;i<6;i++){const {lot}=await claimLot(db,device,now);await reportLot(db,device,{id,lease:lot.lease,event:'retry',waiting:true,message:'Connecte-toi'},now);assert.equal((await claimLot(db,device,now)).lot,null);now+=6*min}
  assert.equal((await readLots(db))[0].state,'queued')
  let {lot}=await claimLot(db,device,now)
  await assert.rejects(reportLot(db,device,{id,lease:lot.lease,event:'submitting'},now),/refusée/,'un essai ne peut jamais être envoyé')
  await reportLot(db,device,{id,lease:lot.lease,event:'checked'},now);await changeLot(db,'return_lot_submit',{id},now)
  for(let i=0;i<4;i++){({lot}=await claimLot(db,device,now));assert.equal(lot.mode,'submit');await reportLot(db,device,{id,lease:lot.lease,event:'retry'},now);now+=3*min}
  assert.equal((await readLots(db))[0].state,'review')
})
test('deux écritures simultanées : la seconde est refusée',async()=>{
  const db=fake(),{id}=await make(db),key=lotPrefix+id,old=structuredClone(db.rows.get(key)),from=db.from
  db.from=()=>{const q=from();q.maybeSingle=async()=>({data:{id:key,value:old}});return q}
  await changeLot(db,'return_lot_cancel',{id},t0);await assert.rejects(changeLot(db,'return_lot_cancel',{id},t0),/vient de changer/)
})
test('un article en lot quitte « à renvoyer », revient si le lot est annulé, et suit SHEIN dès que le retour s’affiche',()=>{
  const order={ref:'G1',order_date:'2026-12-01',status:'delivered',parcels:[]},item={id:'a',sku:'sz1',quantity:1,status:'delivered',unit_price:10}
  const group=(lot,patch={})=>returnRow({order,item:{...item,...patch},choice:{choice:'return'},lot},'2026-12-16').group
  const without=group(null);assert.notEqual(without,'lot')
  assert.equal(group({id:'l',state:'ready'}),'lot')
  assert.equal(heldByLot([{id:'l',state:'cancelled',items:[{id:'a'}]}]).size,0);assert.equal(heldByLot([{id:'l',state:'ready',items:[{id:'a'}]}]).get('a').id,'l')
})
