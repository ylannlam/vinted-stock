import test from 'node:test'
import assert from 'node:assert/strict'
import {createECDH} from 'node:crypto'
import {composeMorning,cronAllowed,morningText,pushHandler,pushKeys,readDevices,removeDevice,saveDevice,sendMorning} from './morning-summary.js'

const b64=value=>Buffer.from(value).toString('base64url')
// scalency_settings en mémoire : lignes {id,value}, avec le compte des écritures.
function settings(start={}){
  const rows=new Map(Object.entries(start)),log=[]
  const from=table=>{
    assert.equal(table,'scalency_settings')
    const q={op:'select',filters:[]}
    const hit=id=>q.filters.every(([kind,v])=>kind==='eq'?id===v:id.startsWith(v.replace(/%$/,'')))
    const run=()=>{
      if(q.op!=='select')log.push(q.op+' '+(q.row?.id||q.filters.map(f=>f[1]).join()))
      if(q.op==='select'){const found=[...rows].filter(([id])=>hit(id)).map(([id,value])=>({id,value}));return {data:q.single?found[0]||null:found,error:null}}
      if(q.op==='insert'){if(rows.has(q.row.id))return {data:null,error:{code:'23505',message:'déjà là'}};rows.set(q.row.id,q.row.value);return {data:null,error:null}}
      if(q.op==='upsert'){rows.set(q.row.id,q.row.value);return {data:null,error:null}}
      assert.ok(q.filters.length,'jamais de suppression sans filtre')
      for(const [id] of [...rows])if(hit(id))rows.delete(id)
      return {data:null,error:null}
    }
    const api={select:()=>api,eq:(c,v)=>{assert.equal(c,'id');q.filters.push(['eq',v]);return api},like:(c,v)=>{assert.equal(c,'id');q.filters.push(['like',v]);return api},
      maybeSingle:()=>{q.single=true;return api},insert:row=>{q.op='insert';q.row=row;return api},upsert:row=>{q.op='upsert';q.row=row;return api},delete:()=>{q.op='delete';return api},
      then:(ok,ko)=>Promise.resolve().then(run).then(ok,ko)}
    return api
  }
  return {from,rows,log}
}
let n=0
function phone(host='fcm.googleapis.com'){
  const pair=createECDH('prime256v1');pair.generateKeys()
  return {endpoint:'https://'+host+'/send/appareil-'+(++n),keys:{p256dh:b64(pair.getPublicKey()),auth:b64(Buffer.alloc(16,n))}}
}
const ana={id:'ana'},bob={id:'bob'}
const at=Date.parse('2026-12-25T06:10:00Z')
const text={title:'2 choses à faire ce matin',body:'1 colis à emballer\n9 messages non lus'}

test('l’appel du matin : le secret quand il existe, sinon la signature de Vercel autour de l’heure prévue',()=>{
  const cron={headers:{'user-agent':'vercel-cron/1.0'}}
  assert.equal(cronAllowed(cron,{},at),true)
  assert.equal(cronAllowed({headers:{'user-agent':'Mozilla/5.0'}},{},at),false)
  assert.equal(cronAllowed({headers:{}},{},at),false)
  assert.equal(cronAllowed(cron,{},Date.parse('2026-12-25T15:00:00Z')),false,'hors de l’heure prévue : refusé sans lecture')
  assert.equal(cronAllowed(cron,{},Date.parse('2026-12-25T04:59:00Z')),false)
  assert.equal(cronAllowed(cron,{CRON_SECRET:'s3'},at),false,'avec un secret, la signature seule ne suffit plus')
  assert.equal(cronAllowed({headers:{authorization:'Bearer s3'}},{CRON_SECRET:'s3'},Date.parse('2026-12-25T15:00:00Z')),true)
  assert.equal(cronAllowed({headers:{authorization:'Bearer autre'}},{CRON_SECRET:'s3'},at),false)
})

test('la clé du serveur est créée une seule fois et ne change plus',async()=>{
  const db=settings()
  assert.equal(await pushKeys(db),null,'rien n’est créé tant que personne n’active le résumé')
  assert.equal(db.rows.size,0)
  const keys=await pushKeys(db,true)
  assert.equal(Buffer.from(keys.publicKey,'base64url').length,65)
  assert.deepEqual(await pushKeys(db,true),keys)
  assert.deepEqual(await pushKeys(db),keys)
  assert.deepEqual(db.log,['insert push-keys-v1'])
  // Deux téléphones activent en même temps : le second relit la clé du premier au lieu de la remplacer.
  const late=settings(),first={publicKey:'P',privateKey:'D'},lateFrom=late.from
  late.from=table=>{const api=lateFrom(table),put=api.insert;api.insert=row=>{late.rows.set('push-keys-v1',first);return put(row)};return api}
  assert.deepEqual(await pushKeys(late,true),first)
  assert.deepEqual(late.rows.get('push-keys-v1'),first)
})

test('un téléphone s’abonne, se réabonne sans doublon, et seul son propriétaire le désabonne',async()=>{
  const db=settings(),a=phone(),b=phone('web.push.apple.com')
  assert.deepEqual(await saveDevice(db,ana,'admin',a,'2026-12-25T06:00:00.000Z'),{on:true,devices:1})
  assert.deepEqual(await saveDevice(db,ana,'admin',a),{on:true,devices:1},'le même téléphone ne compte qu’une fois')
  assert.deepEqual(await saveDevice(db,ana,'admin',b),{on:true,devices:2})
  assert.deepEqual(await saveDevice(db,bob,'stock',phone()),{on:true,devices:1})
  const [id,value]=[...db.rows][0]
  assert.match(id,/^push-device:[0-9a-f]{40}$/)
  assert.deepEqual(Object.keys(value).sort(),['at','endpoint','keys','role','user'])
  assert.equal(value.user,'ana');assert.equal(value.role,'admin')
  assert.equal((await readDevices(db)).length,3)
  await assert.rejects(saveDevice(db,ana,'admin',{...a,endpoint:'https://exemple.test/x'}),/abonnement valable/)
  await assert.rejects(saveDevice(db,ana,'admin',{endpoint:a.endpoint}),/abonnement valable/)
  assert.deepEqual(await removeDevice(db,bob,a.endpoint),{on:false})
  assert.equal((await readDevices(db)).length,3,'l’adresse du téléphone d’un autre ne suffit pas à le désabonner')
  await removeDevice(db,ana,a.endpoint)
  assert.deepEqual((await readDevices(db)).map(r=>r.value.user).sort(),['ana','bob'])
  for(let i=0;i<9;i++)await saveDevice(db,ana,'admin',phone())
  await assert.rejects(saveDevice(db,ana,'admin',phone()),/Trop d’appareils/)
  // Une ligne abîmée n'est jamais prise pour un téléphone.
  db.rows.set('push-device:abime',{endpoint:'https://exemple.test/x',keys:{},user:'ana'})
  assert.equal((await readDevices(db)).some(r=>r.id==='push-device:abime'),false)
})

test('le texte du matin reprend les lignes de l’accueil, court',()=>{
  const line=(n,title)=>({n,title})
  assert.deepEqual(morningText({now:[line(1,'colis à emballer'),line(4,'robes que le robot ne peut pas acheter'),line(9,'messages non lus')],later:[]},at),
    {title:'3 choses à faire ce matin',body:'1 colis à emballer\n4 robes que le robot ne peut pas acheter\n9 messages non lus'})
  assert.equal(morningText({now:[line(2,'colis en retard')],later:[]},at).title,'1 chose à faire ce matin')
  const many=morningText({now:[1,2,3,4,5,6,7].map(i=>line(i,'chose '+i)),later:[]},at)
  assert.equal(many.title,'7 choses à faire ce matin')
  assert.deepEqual(many.body.split('\n'),['1 chose 1','2 chose 2','3 chose 3','4 chose 4','5 chose 5','et 2 autres'])
  assert.match(morningText({now:[1,2,3,4,5,6].map(i=>line(i,'x')),later:[]},at).body,/\net 1 autre$/)
  assert.deepEqual(morningText({now:[],later:[]},at),{title:'Rien d’urgent ce matin',body:'Rien à envoyer, rien en attente.\nvendredi 25 décembre'})
  assert.equal(morningText({now:[],later:[line(2,'comptes en pause')]},at).body,'En attente : 2 comptes en pause\nvendredi 25 décembre')
})

test('le résumé lit la journée comme l’accueil, et se tait si rien n’est lisible',async()=>{
  const day=async(db,user)=>{assert.equal(user.id,'ana');return {sales:{late:0,pack:1,risk:0},cart:{pay:2,sku:0,lost:0,decide:0,failed:0}}}
  const home=async()=>({groups:{orders:{total:7,pack:7},conversations:{total:9,rows:[]},items:{total:0,rows:[]},jobs:{total:0,rows:[]}}})
  const none=async()=>({checkedAt:new Date(at).toISOString(),accounts:[]})
  assert.deepEqual(await composeMorning({},ana,'admin',{now:at,day,home,health:none}),{title:'3 choses à faire ce matin',body:'1 colis à emballer\n2 robes à payer sur SHEIN\n9 messages non lus'})
  // Un compte banni cette nuit est dans le message du matin, comme sur l'accueil.
  const banned=async()=>({checkedAt:new Date(at).toISOString(),accounts:[{id:'1',login:'compte-a',linked:true,block:{kind:'banned',observedAt:new Date(at-3600000).toISOString()}},{id:'2',login:'compte-b',linked:true}]})
  assert.deepEqual((await composeMorning({},ana,'admin',{now:at,day,home,health:banned})).body.split('\n'),['1 colis à emballer','2 robes à payer sur SHEIN','9 messages non lus','1 compte vient d’être banni'])
  // Les comptes ne regardent que l'administrateur ; leur lecture en panne n'empêche pas le reste.
  let asked=0
  const stock=await composeMorning({},ana,'stock',{now:at,day:async()=>({sales:{late:0,pack:1,risk:0}}),home:async()=>({groups:{}}),health:async()=>{asked++;return banned()}})
  assert.equal(stock.body,'1 colis à emballer');assert.equal(asked,0)
  assert.equal((await composeMorning({},ana,'admin',{now:at,day,home,health:async()=>{throw new Error('panne')}})).title,'3 choses à faire ce matin')
  // Journée illisible : l'ancien décompte des ventes sert, comme sur l'accueil.
  const fallback=await composeMorning({},ana,'admin',{now:at,day:async()=>{throw new Error('panne')},home,health:none})
  assert.deepEqual(fallback.body.split('\n'),['7 colis à emballer','9 messages non lus'])
  assert.equal(await composeMorning({},ana,'admin',{now:at,day:async()=>{throw new Error('panne')},home:async()=>{throw new Error('panne')},health:banned}),null,'base éteinte : aucun « rien à faire » inventé')
  assert.equal((await composeMorning({},ana,'admin',{now:at,day:async()=>({sales:{late:0,pack:0,risk:0}}),home:async()=>({groups:{}}),health:none})).title,'Rien d’urgent ce matin')
})

test('l’envoi du matin part une fois par jour, à chaque téléphone abonné',async()=>{
  const db=settings()
  const sent=[],send=async(device,payload,keys,options)=>{sent.push({device,payload,keys,options});return {ok:true,gone:false,status:201}}
  const compose=async(d,user,role)=>({title:user.id+' '+role,body:'1 colis à emballer'})
  assert.deepEqual(await sendMorning(db,{now:at,send,compose}),{sent:0,failed:0,devices:0})
  assert.deepEqual(db.log,[],'personne d’abonné : rien n’est lu ni écrit de plus')
  const keys=await pushKeys(db,true),a=phone(),b=phone(),c=phone()
  await saveDevice(db,ana,'admin',a);await saveDevice(db,ana,'admin',b);await saveDevice(db,bob,'stock',c)
  let composed=0
  const counted=async(...args)=>{composed++;return compose(...args)}
  assert.deepEqual(await sendMorning(db,{now:at,send,compose:counted}),{sent:3,failed:0,devices:3})
  assert.equal(composed,2,'un seul texte par personne, même avec deux téléphones')
  assert.deepEqual(sent.map(s=>s.payload.title).sort(),['ana admin','ana admin','bob stock'])
  assert.deepEqual(sent[0].payload,{title:'ana admin',body:'1 colis à emballer',url:'/#accueil',tag:'matin'})
  assert.deepEqual(sent[0].keys,keys)
  assert.equal(sent[0].options.subject,'https://vinted-stock.vercel.app','le serveur se présente par l’adresse du site, jamais par un e-mail')
  assert.deepEqual(db.rows.get('morning-summary-v1'),{day:'2026-12-25',at:'2026-12-25T06:10:00.000Z',sent:3,failed:0})
  // Second appel le même jour (Vercel peut rappeler) : rien ne repart.
  assert.deepEqual(await sendMorning(db,{now:at+3600000,send,compose}),{sent:0,failed:0,devices:3,already:true})
  assert.equal(sent.length,3)
  // Le lendemain, ça repart.
  assert.equal((await sendMorning(db,{now:at+86400000,send,compose})).sent,3)
  assert.equal(db.rows.get('morning-summary-v1').day,'2026-12-26')
})

test('minuit se compte à Paris, pas en temps universel',async()=>{
  const db=settings()
  await pushKeys(db,true);await saveDevice(db,ana,'admin',phone())
  const send=async()=>({ok:true,gone:false,status:201}),compose=async()=>text
  // 23 h 30 en temps universel le 25 = 0 h 30 à Paris le 26.
  await sendMorning(db,{now:Date.parse('2026-12-25T23:30:00Z'),send,compose})
  assert.equal(db.rows.get('morning-summary-v1').day,'2026-12-26')
})

test('téléphone désabonné oublié, panne tolérée, texte illisible jamais envoyé',async()=>{
  const db=settings()
  await pushKeys(db,true)
  const gone=phone(),down=phone(),fine=phone()
  await saveDevice(db,ana,'admin',gone);await saveDevice(db,ana,'admin',down);await saveDevice(db,ana,'admin',fine)
  const send=async device=>device.endpoint===gone.endpoint?{ok:false,gone:true,status:410}:device.endpoint===down.endpoint?(()=>{throw new Error('coupure')})():{ok:true,gone:false,status:201}
  assert.deepEqual(await sendMorning(db,{now:at,send,compose:async()=>text}),{sent:1,failed:2,devices:3})
  assert.deepEqual((await readDevices(db)).map(r=>r.value.endpoint).sort(),[down.endpoint,fine.endpoint].sort(),'seul le téléphone désabonné est oublié')
  // Rien de lisible ce matin-là : aucun message, mais le jour est compté (pas de rafale d'essais).
  const calls=[]
  assert.deepEqual(await sendMorning(db,{now:at+86400000,send:async d=>{calls.push(d);return {ok:true}},compose:async()=>null}),{sent:0,failed:2,devices:2})
  assert.equal(calls.length,0)
  assert.deepEqual(await sendMorning(db,{now:at+2*86400000,send:async d=>{calls.push(d);return {ok:true}},compose:async()=>{throw new Error('panne')}}),{sent:0,failed:2,devices:2})
  assert.equal(calls.length,0)
  // Clé du serveur perdue : rien ne part, rien ne casse.
  db.rows.delete('push-keys-v1')
  assert.deepEqual(await sendMorning(db,{now:at+3*86400000,send:async d=>{calls.push(d);return {ok:true}},compose:async()=>text}),{sent:0,failed:2,devices:2})
  assert.equal(calls.length,0)
})

test('l’essai ne va qu’aux téléphones de la personne et ne compte pas comme le résumé du jour',async()=>{
  const db=settings()
  await pushKeys(db,true)
  const mine=phone(),other=phone()
  await saveDevice(db,ana,'admin',mine);await saveDevice(db,bob,'stock',other)
  const sent=[],send=async device=>{sent.push(device.endpoint);return {ok:true,gone:false,status:201}}
  assert.deepEqual(await sendMorning(db,{now:at,force:true,only:'ana',send,compose:async()=>text}),{sent:1,failed:0,devices:1,preview:text})
  assert.deepEqual(sent,[mine.endpoint])
  assert.equal(db.rows.has('morning-summary-v1'),false)
  // Le vrai résumé part ensuite normalement, et un essai reste possible après lui.
  assert.equal((await sendMorning(db,{now:at,send,compose:async()=>text})).sent,2)
  assert.equal((await sendMorning(db,{now:at,force:true,only:'ana',send,compose:async()=>text})).sent,1)
  assert.equal(db.rows.get('morning-summary-v1').sent,2)
  assert.equal((await sendMorning(db,{now:at,send,compose:async()=>text})).already,true)
})

test('les appels de l’écran : clé publique seulement, activer, désactiver, action inconnue refusée',async()=>{
  const db=settings(),mine=phone()
  let compose=async(d,user,role)=>{assert.equal(user.id,'ana');assert.equal(role,'admin');return text}
  const call=async(method,body)=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v},json(value){this.body=value;return value}}
    await pushHandler({method,body,query:method==='GET'?{view:'push'}:{}},res,{db,user:ana,role:'admin'},{compose})
    return res
  }
  const first=await call('GET')
  assert.equal(first.headers['Cache-Control'],'private, no-store')
  assert.deepEqual(Object.keys(first.body).sort(),['devices','publicKey'])
  assert.equal(first.body.publicKey,db.rows.get('push-keys-v1').publicKey)
  assert.equal(JSON.stringify(first.body).includes(db.rows.get('push-keys-v1').privateKey),false,'la clé privée ne sort jamais du serveur')
  assert.equal(first.body.devices,0)
  assert.deepEqual((await call('POST',{action:'push-on',subscription:mine})).body,{on:true,devices:1})
  assert.equal((await call('GET')).body.devices,1)
  assert.deepEqual((await call('POST',{action:'push-off',endpoint:mine.endpoint})).body,{on:false})
  assert.equal((await readDevices(db)).length,0)
  await assert.rejects(call('POST',{action:'push-on',subscription:{endpoint:'https://exemple.test/x',keys:mine.keys}}),/abonnement valable/)
  // Essai sans téléphone abonné : rien ne part, mais le texte du jour est rendu ; une journée illisible ne casse rien.
  assert.deepEqual((await call('POST',{action:'push-test'})).body,{sent:0,failed:0,devices:0,preview:text})
  compose=async()=>{throw new Error('panne')}
  assert.deepEqual((await call('POST',{action:'push-test'})).body,{sent:0,failed:0,devices:0,preview:null})
  await assert.rejects(call('POST',{action:'on',subscription:mine}),/Action inconnue/)
  await assert.rejects(call('POST',{action:'autre'}),/Action inconnue/)
  await assert.rejects(call('PATCH',{}),/Action inconnue/)
})

test('l’adresse du matin refuse tout appel qui ne vient pas de Vercel, sans rien lire',async()=>{
  const {default:handler}=await import('../api/sales.js')
  const fetched=[],real=globalThis.fetch
  globalThis.fetch=async(...args)=>{fetched.push(String(args[0]));throw new Error('aucun appel attendu')}
  const call=async req=>{
    const res={headers:{},ended:false,setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(body){this.body=body;return this},end(){this.ended=true;return this}}
    await handler({query:{scope:'morning'},headers:{},...req},res)
    return res
  }
  const secret=process.env.CRON_SECRET
  delete process.env.CRON_SECRET
  try{
    for(const req of [{method:'GET'},{method:'GET',headers:{'user-agent':'Mozilla/5.0'}},{method:'POST',headers:{'user-agent':'vercel-cron/1.0'},body:{}},{method:'GET',headers:{authorization:'Bearer devine'}}]){
      const res=await call(req)
      assert.equal(res.code,403);assert.equal(res.ended,true);assert.equal(res.body,undefined)
      assert.equal(res.headers['Cache-Control'],'no-store')
    }
    process.env.CRON_SECRET='secret-de-test'
    assert.equal((await call({method:'GET',headers:{'user-agent':'vercel-cron/1.0'}})).code,403,'avec un secret, la signature seule est refusée')
    assert.deepEqual(fetched,[])
  }finally{
    globalThis.fetch=real
    if(secret===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=secret
  }
})

test('Vercel appelle le résumé une fois par jour, par une adresse qui mène bien au serveur',async()=>{
  const {readFileSync,readdirSync}=await import('node:fs')
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'))
  assert.deepEqual(config.crons,[{path:'/api/morning',schedule:'0 6 * * *'}])
  const sources=config.rewrites.map(r=>r.source),at=sources.indexOf('/api/morning')
  assert.equal(config.rewrites[at].destination,'/api/sales?scope=morning')
  assert.ok(at>=0&&at<sources.indexOf('/(.*)'),'avant la règle générale, sinon l’appel tomberait sur la page d’accueil')
  assert.ok(readdirSync(new URL('../api/',import.meta.url)).filter(f=>f.endsWith('.js')).length<=12,'pas de fonction de plus : l’offre gratuite en permet douze')
})

test('chaque personne du site peut abonner son téléphone, pas seulement l’administrateur',async()=>{
  const {scalencyHandler}=await import('./scalency-workspace.js')
  const db=settings(),mine=phone()
  const call=async(req,role)=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(value){this.body=value;return value}}
    await scalencyHandler({query:{},...req},res,{db,user:bob,role})
    return res.body
  }
  assert.equal((await call({method:'GET',query:{view:'push'}},'stock')).devices,0)
  assert.deepEqual(await call({method:'POST',body:{action:'push-on',subscription:mine}},'stock'),{on:true,devices:1})
  assert.equal([...db.rows.values()].find(v=>v.endpoint)?.role,'stock')
  assert.deepEqual(await call({method:'POST',body:{action:'push-off',endpoint:mine.endpoint}},'stock'),{on:false})
  // Le reste de l'espace de travail garde ses règles.
  await assert.rejects(call({method:'GET',query:{view:'server-status'}},'stock'),/Réservé à l’administrat/)
})
