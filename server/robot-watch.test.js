import test from 'node:test'
import assert from 'node:assert/strict'
import {createECDH} from 'node:crypto'
import {readRobots,silenceText,tellPhones,watchPace,watchRobots} from './robot-watch.js'

// Fausse base : les robots associés (catalog_collectors) et les réglages (scalency_settings).
function base(devices,settings={}){
  const rows=new Map(Object.entries(settings))
  return {rows,devices,from(name){
    let list=name==='catalog_collectors'?devices.map(d=>({...d})):[...rows].map(([id,value])=>({id,value})),single=false,gone=false
    const q={select:()=>q,is(k,v){list=list.filter(r=>(r[k]??null)===v);return q},eq(k,v){list=list.filter(r=>r[k]===v);return q},in(k,v){list=list.filter(r=>v.includes(r[k]));return q},like(k,v){list=list.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},
      maybeSingle(){single=true;return q},delete(){gone=true;return q},upsert(row){rows.set(row.id,structuredClone(row.value));list=[];return q},
      then(ok,ko){if(gone)for(const r of list)rows.delete(r.id);return Promise.resolve({error:null,data:single?list[0]??null:list}).then(ok,ko)}}
    return q
  }}
}
const b64=v=>Buffer.from(v).toString('base64url')
let n=0
function phone(user='ana'){
  const pair=createECDH('prime256v1');pair.generateKeys()
  return {endpoint:'https://fcm.googleapis.com/send/appareil-'+(++n),keys:{p256dh:b64(pair.getPublicKey()),auth:b64(Buffer.alloc(16,n))},user,role:'admin'}
}
const keys={'push-keys-v1':{publicKey:'pub',privateKey:'priv'}}
// 30 décembre 2026, 14 h à Paris.
const noon=Date.parse('2026-12-30T13:00:00Z'),min=60000,ago=(now,minutes)=>new Date(now-minutes*min).toISOString()
const robot=(name,seen,more={})=>({id:name,name,last_seen_at:seen,enabled:true,revoked_at:null,expires_at:'2027-06-01T00:00:00Z',...more})

test('présence : un état par rôle, celui du robot vu le plus récemment ; un ancien PC, un PC coupé ou dissocié ne compte pas',async()=>{
  const db=base([robot('Robot Windows SHEIN',ago(noon,1)),robot('Robot Windows 1.7.0',ago(noon,60)),robot('Robot vêtements',ago(noon,45)),robot('Robot vêtements · ancien',ago(noon,9*24*60)),
    robot('Robot coupé',ago(noon,0),{enabled:false}),robot('Robot dissocié',ago(noon,0),{revoked_at:'2026-12-01T00:00:00Z'}),robot('Robot périmé',ago(noon,0),{expires_at:'2026-12-01T00:00:00Z'}),robot('Jamais vu',null)])
  assert.deepEqual(await readRobots(db,noon),[{role:'articles',name:'Robot des articles',seen_at:ago(noon,1),online:true},{role:'clothes',name:'Robot des vêtements',seen_at:ago(noon,45),online:false}])
  // Dix minutes sans nouvelles : la page dit « muet ». Une semaine : le robot est oublié.
  assert.equal((await readRobots(base([robot('PC',ago(noon,9))]),noon))[0].online,true)
  assert.equal((await readRobots(base([robot('PC',ago(noon,11))]),noon))[0].online,false)
  assert.deepEqual(await readRobots(base([robot('PC',ago(noon,7*24*60+1))]),noon),[])
})
test('présence : le contrôle de démarrage du robot et sa fenêtre fermée suivent son état ; une fiche illisible ne casse rien',async()=>{
  const seen=ago(noon,45),check={at:ago(noon,300),ok:false,steps:[{k:'site',s:'ok',t:'Le site répond.'},{k:'vinted',s:'fail',t:'Vinted refuse les pages de ce PC.'},{k:'phone',s:'warn',t:'Pas de téléphone.'},{k:'x',s:'fail',t:42}]}
  const db=base([robot('Robot Windows SHEIN',ago(noon,1)),robot('Robot vêtements',seen)],{'collector-status:Robot vêtements':{version:'1.19.0',check,bye:{why:'closed',at:seen}},'collector-status:Robot Windows SHEIN':{version:'1.19.0'}})
  const [articles,clothes]=await readRobots(db,noon)
  assert.deepEqual(articles,{role:'articles',name:'Robot des articles',seen_at:ago(noon,1),online:true},'pas de contrôle connu : rien de plus')
  assert.deepEqual(clothes,{role:'clothes',name:'Robot des vêtements',seen_at:seen,online:false,check:{at:check.at,ok:false,fails:['Vinted refuse les pages de ce PC.'],notes:['Pas de téléphone.']},closed:true})
  assert.match(silenceText(clothes).body,/^Sa fenêtre noire a été fermée le 30 déc\. à 13:15\. Sur le VPS, relance « run\.bat »\.$/)
  // Un « fermée » plus ancien que le dernier signe de vie ne compte pas ; la base qui refuse la lecture non plus.
  db.rows.set('collector-status:Robot vêtements',{check,bye:{why:'closed',at:ago(noon,200)}})
  assert.equal((await readRobots(db,noon))[1].closed,undefined)
  const broken={from:name=>name==='catalog_collectors'?db.from(name):{select:()=>({in:()=>Promise.resolve({error:{message:'panne'},data:null})})}}
  assert.deepEqual(await readRobots(broken,noon),[{role:'articles',name:'Robot des articles',seen_at:ago(noon,1),online:true},{role:'clothes',name:'Robot des vêtements',seen_at:seen,online:false}])
})
test('vêtements lus par la seconde fenêtre du portable : son état suit celui du portable, et une seule alerte part',async()=>{
  const devices=[robot('Robot Windows SHEIN',ago(noon,1)),robot('Robot vêtements',ago(noon,170))],lane=minutes=>({'rival-state':{clothes_by:'Robot Windows SHEIN',clothes_at:ago(noon,minutes)}})
  assert.deepEqual((await readRobots(base(devices,lane(4)),noon))[1],{role:'clothes',name:'Robot des vêtements',seen_at:ago(noon,1),online:true,window:true},'le VPS éteint ne compte plus')
  // Fenêtre qui ne demande plus rien depuis une heure : dite à l'arrêt, sans alerte sur le téléphone.
  const stuck=base(devices,{...lane(90),...keys,'push-device:1':phone()})
  assert.deepEqual([(await readRobots(stuck,noon))[1].online,(await readRobots(stuck,noon))[1].seen_at],[false,ago(noon,90)])
  assert.deepEqual(await watchRobots(stuck,{now:noon,send:async()=>({ok:true})}),[])
  // Portable éteint : une alerte, celle du robot des articles.
  const off=[robot('Robot Windows SHEIN',ago(noon,40)),robot('Robot vêtements',ago(noon,170))]
  assert.deepEqual((await readRobots(base(off,lane(41)),noon)).map(r=>r.online),[false,false])
  assert.deepEqual(await watchRobots(base(off,{...lane(41),...keys,'push-device:1':phone()}),{now:noon,send:async()=>({ok:true})}),['articles'])
  // Le VPS a repris les vêtements : c'est de nouveau lui.
  assert.equal((await readRobots(base(devices,{'rival-state':{clothes_by:'Robot vêtements',clothes_at:ago(noon,1)}}),noon))[1].window,undefined)
})
test('robot muet depuis une demi-heure : une notification sur chaque téléphone, une seule fois par silence',async()=>{
  const a=phone(),b=phone('lea'),sent=[]
  const db=base([robot('Robot Windows SHEIN',ago(noon,2)),robot('Robot vêtements',ago(noon,31))],{...keys,'push-device:a':a,'push-device:b':b})
  const send=async(device,payload)=>{sent.push([device.endpoint,payload]);return {ok:true}}
  assert.deepEqual(await watchRobots(db,{now:noon,send}),['clothes'])
  assert.deepEqual(sent.map(s=>s[0]).sort(),[a.endpoint,b.endpoint].sort())
  assert.deepEqual([sent[0][1].title,sent[0][1].url,sent[0][1].tag],['Robot des vêtements muet','/#concurrents','robot-clothes'])
  assert.match(sent[0][1].body,/Il ne répond plus depuis le 30 déc\. à 13:29\. Sur le VPS, vérifie que sa fenêtre noire est ouverte/)
  assert.match(silenceText({role:'articles',name:'Robot des articles',seen_at:ago(noon,31)}).body,/Sur le PC portable/)
  // Cinq minutes plus tard, toujours muet : rien de plus.
  assert.deepEqual(await watchRobots(db,{now:noon+5*min,send}),[]);assert.equal(sent.length,2)
  // Il revient, puis se tait de nouveau : un nouveau silence, une nouvelle notification.
  db.devices[1].last_seen_at=ago(noon+60*min,0);db.devices[0].last_seen_at=ago(noon+69*min,0)
  assert.deepEqual(await watchRobots(db,{now:noon+70*min,send}),[]);assert.equal(sent.length,2)
  assert.deepEqual(await watchRobots(db,{now:noon+91*min,send}),['clothes']);assert.equal(sent.length,4)
  // Moins d'une demi-heure : jamais signalé.
  const calm=base([robot('Robot vêtements',ago(noon,29))],{...keys,'push-device:a':a})
  assert.deepEqual(await watchRobots(calm,{now:noon,send}),[]);assert.equal(sent.length,4);assert.equal(watchPace.quiet,30*min)
})
test('la nuit rien ne part : l’alerte attend 8 h, et ne part alors qu’une fois',async()=>{
  const a=phone(),sent=[],send=async(_d,p)=>{sent.push(p);return {ok:true}}
  // 23 h 30 à Paris : le robot s'est tu à 22 h 40.
  const night=Date.parse('2026-12-30T22:30:00Z'),db=base([robot('Robot Windows SHEIN',ago(night,50))],{...keys,'push-device:a':a})
  assert.deepEqual(await watchRobots(db,{now:night,send}),[])
  assert.deepEqual(await watchRobots(db,{now:Date.parse('2026-12-31T06:59:00Z'),send}),[]);assert.equal(sent.length,0)
  assert.deepEqual(await watchRobots(db,{now:Date.parse('2026-12-31T07:01:00Z'),send}),['articles'])
  assert.deepEqual(await watchRobots(db,{now:Date.parse('2026-12-31T07:06:00Z'),send}),[]);assert.equal(sent.length,1)
  // 22 h passées à Paris : plus rien jusqu'au matin.
  db.devices[0].last_seen_at='2026-12-31T19:00:00Z'
  assert.deepEqual(await watchRobots(db,{now:Date.parse('2026-12-31T21:00:00Z'),send}),[])
})
test('aucun téléphone abonné, ou envoi raté partout : l’alerte reste à faire ; un téléphone désabonné est retiré',async()=>{
  const sent=[],send=async(_d,p)=>{sent.push(p);return {ok:true}}
  const db=base([robot('Robot vêtements',ago(noon,40))],{...keys})
  assert.deepEqual(await watchRobots(db,{now:noon,send}),[]);assert.equal(db.rows.has('robot-alert-v1'),false)
  // Le téléphone s'abonne ensuite : l'alerte part.
  const a=phone();db.rows.set('push-device:a',a)
  assert.deepEqual(await watchRobots(db,{now:noon+5*min,send}),['clothes'])
  // Panne du service de notification : rien n'est noté, le tour suivant réessaie.
  const down=base([robot('Robot vêtements',ago(noon,40))],{...keys,'push-device:a':a})
  assert.deepEqual(await watchRobots(down,{now:noon,send:async()=>{throw Error('panne')}}),[]);assert.equal(down.rows.has('robot-alert-v1'),false)
  assert.deepEqual(await watchRobots(down,{now:noon+5*min,send}),['clothes'])
  // Un téléphone qui n'est plus abonné : retiré ; l'autre reçoit quand même.
  const b=phone(),two=base([robot('Robot vêtements',ago(noon,40))],{...keys,'push-device:a':a,'push-device:b':b})
  assert.deepEqual(await watchRobots(two,{now:noon,send:async d=>d.endpoint===a.endpoint?{ok:false,gone:true}:{ok:true}}),['clothes'])
  assert.deepEqual([two.rows.has('push-device:a'),two.rows.has('push-device:b')],[false,true])
  // Sans clé de notification (personne ne s'est jamais abonné) : rien, sans erreur.
  assert.deepEqual(await watchRobots(base([robot('Robot vêtements',ago(noon,40))],{'push-device:a':a}),{now:noon,send}),[])
})

test('une notification : chaque téléphone abonné la reçoit, jamais la nuit, et le robot sait si elle est arrivée',async()=>{
  const db=base([],{...keys,'push-device:a':phone(),'push-device:b':phone()}),sent=[],note={title:'SHEIN demande une vérification',url:'/#suggestions',tag:'shein-check'}
  const send=async(device,payload)=>{sent.push(payload);return {ok:sent.length===1}}
  const night=Date.parse('2026-12-30T22:00:00Z')
  assert.equal(await tellPhones(db,note,{now:night,send}),false);assert.equal(sent.length,0)
  assert.equal(await tellPhones(db,note,{now:noon,send}),true);assert.deepEqual(sent,[note,note])
  assert.equal(await tellPhones(db,note,{now:noon,send}),false,'aucun téléphone ne l’a reçue')
  assert.equal(await tellPhones(base([]),note,{now:noon,send}),false,'aucun téléphone abonné')
})
