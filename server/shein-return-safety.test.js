import test from 'node:test'
import assert from 'node:assert/strict'
import {changeLot,claimLot,closeVanished,createLot,lotPrefix,readLots} from './shein-return-lots.js'
import {refsToRead,saveReturnTrack} from './shein-return-track.js'
import {autoReturnTick,resetAutoTick} from './shein-return-auto.js'
import {withoutLots} from './parcel-logistics.js'
import {todayLines} from '../src/lib/today.js'

const now=Date.parse('2026-12-25T10:00:00Z'),min=60000,hour=3600000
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
const row=(id,more={})=>({id,ref:'GTPU0001',sku:id,size:'M',color:'Noir',title:'Robe '+id,quantity:1,linked:0,maybe:[],group:'decide',lot:null,expected:17.5,...more})
const make=(db,ids=['a','b'],{mode='check',auto=false,items}={})=>createLot(db,{mode,items:items||ids.map(id=>({id,reason:'Plus besoin'}))},{id:'u'},{readRows:async()=>({rows:ids.map(id=>row(id))}),now,auto})
const stored=(db,id)=>db.T.scalency_settings.find(r=>r.id===lotPrefix+id).value
const set=(db,id,patch)=>Object.assign(stored(db,id),patch)

test('une robe ne quitte le stock que lorsque son retour est parti : un lot seulement préparé la laisse sur l’étagère',()=>{
  const p=(stock_id,sale)=>({stock_id,sale,article:{id:'i'}}),lot=state=>[{state,items:[{id:'i',units:1}]}]
  // Préparé, en attente, arrêté ou annulé : la robe est encore là, elle sert une vente au lieu d'être rachetée.
  for(const state of ['queued','running','checked','review','cancelled'])assert.deepEqual(withoutLots([p('1'),p('2')],lot(state)).map(x=>x.stock_id),['1','2'],state)
  // Parti ou peut-être parti : elle n'est plus comptée.
  for(const state of ['submitting','submitted','ready','deposited','uncertain'])assert.deepEqual(withoutLots([p('1'),p('2'),p('3','v')],lot(state)).map(x=>x.stock_id),['2','3'],state)
})
test('avant de remplir la demande, le lot revérifie les ventes : une robe vendue entre-temps en sort',async()=>{
  const db=fake(),{id}=await make(db),read=list=>({readRows:async()=>({rows:list})})
  // « b » a été vendue depuis la préparation du lot.
  const {lot}=await claimLot(db,device,now,read([row('a'),row('b',{linked:1})]))
  assert.deepEqual([lot.phase,lot.items.map(i=>i.id)],['fill',['a']],'le robot ne reçoit que la robe encore libre')
  const saved=stored(db,id)
  assert.deepEqual([saved.state,saved.items.map(i=>i.id),saved.left.map(i=>[i.id,i.why])],['running',['a'],[['b','sold']]])
  // Toutes vendues : le retour est annulé, rien n'est remis au robot.
  const db2=fake(),{id:id2}=await make(db2)
  assert.equal((await claimLot(db2,device,now,read([row('a',{linked:1}),row('b',{linked:1})]))).lot,null)
  assert.deepEqual([stored(db2,id2).state,!!stored(db2,id2).gone_at],['cancelled',true]);assert.match(stored(db2,id2).message,/vendues entre-temps/)
  // Ventes illisibles : le lot attend cinq minutes au lieu de partir à l'aveugle.
  const db3=fake(),{id:id3}=await make(db3)
  assert.equal((await claimLot(db3,device,now,{readRows:async()=>({rows:[],sales_unavailable:true})})).lot,null)
  assert.deepEqual([stored(db3,id3).state,stored(db3,id3).next_at,stored(db3,id3).items.length],['queued',new Date(now+5*min).toISOString(),2]);assert.match(stored(db3,id3).message,/ventes sont illisibles/)
  assert.equal((await claimLot(db3,device,now+min,read([row('a'),row('b')]))).lot,null,'pas avant l’heure de reprise')
  assert.equal((await claimLot(db3,device,now+6*min,read([row('a'),row('b')]))).lot.items.length,2)
  // Une lecture qui plante vaut « illisible ».
  const db4=fake();await make(db4)
  assert.equal((await claimLot(db4,device,now,{readRows:async()=>{throw Error('panne')}})).lot,null)
})
test('revérification : une vente incertaine écarte la robe d’un lot automatique, pas d’un lot choisi à la main ; un article vendu confirmé part',async()=>{
  const read=list=>({readRows:async()=>({rows:list})}),unsure=[row('a',{maybe:[{sale:'v'}]}),row('b')]
  const auto=fake();await make(auto,['a','b'],{auto:true})
  assert.deepEqual((await claimLot(auto,device,now,read(unsure))).lot.items.map(i=>i.id),['b'])
  const manual=fake();await make(manual)
  assert.deepEqual((await claimLot(manual,device,now,read(unsure))).lot.items.map(i=>i.id),['a','b'])
  // L'utilisateur a confirmé le retour d'une robe vendue : elle reste dans le lot.
  const db=fake()
  await createLot(db,{mode:'submit',items:[{id:'a',reason:'Plus besoin',confirm_sold:true}]},{id:'u'},{readRows:async()=>({rows:[row('a',{linked:1,group:'sold'})]}),now})
  assert.deepEqual((await claimLot(db,device,now,read([row('a',{linked:1})]))).lot.items.map(i=>i.id),['a'])
  // Les étapes après l'envoi ne relisent pas les ventes : rien ne doit retarder la vérification d'un envoi.
  const sent=fake(),{id}=await make(sent);set(sent,id,{state:'submitting'})
  assert.equal((await claimLot(sent,device,now,{readRows:async()=>{throw Error('ne doit pas être lu')}})).lot.phase,'verify')
})
test('retour annulé chez SHEIN : bouton pour fermer le lot, et fermeture seule après deux lectures sans lui',async()=>{
  const db=fake({shein_orders:[{ref:'GTPU0001'}]}),{id}=await make(db)
  await assert.rejects(changeLot(db,'return_lot_gone',{id},now),/plus possible/,'un lot pas encore envoyé s’annule avec « Annuler »')
  set(db,id,{state:'ready',submitted_at:new Date(now-2*hour).toISOString(),returns:[{ref:'GTPU0001',return_order_id:'R1'}]})
  const seen=(ids,at)=>closeVanished(db,'GTPU0001',new Set(ids),at),state=()=>[stored(db,id).state,Object.keys(stored(db,id).missing||{})]
  await seen(['R1'],now);assert.deepEqual(state(),['ready',[]])
  await seen([],now);assert.deepEqual(state(),['ready',['GTPU0001']],'première lecture sans le retour : seulement noté')
  await seen([],now+20*min);assert.deepEqual(state(),['ready',['GTPU0001']],'trop tôt pour conclure')
  await seen(['R1'],now+40*min);assert.deepEqual(state(),['ready',[]],'le retour réapparaît : fausse alerte effacée')
  await seen([],now+hour);await seen([],now+2*hour+min)
  assert.deepEqual(state()[0],'cancelled');assert.match(stored(db,id).message,/annulé là-bas/)
  assert.equal((await readLots(db))[0].gone_at,new Date(now+2*hour+min).toISOString())
  // Lot tout juste envoyé (l'historique SHEIN peut tarder) ou déjà déposé : jamais fermé seul.
  for(const patch of [{state:'submitted',submitted_at:new Date(now-10*min).toISOString()},{state:'deposited',submitted_at:new Date(now-9*hour).toISOString()}]){
    const other=fake(),{id:x}=await make(other);set(other,x,{...patch,returns:[{ref:'GTPU0001',return_order_id:'R1'}]})
    await closeVanished(other,'GTPU0001',new Set(),now);await closeVanished(other,'GTPU0001',new Set(),now+2*hour)
    assert.equal(stored(other,x).state,patch.state)
  }
  // Le bouton : possible une fois le retour envoyé, colis déposé compris.
  const manual=fake(),{id:m}=await make(manual);set(manual,m,{state:'deposited'})
  assert.equal((await changeLot(manual,'return_lot_gone',{id:m},now)).state,'cancelled')
  // La lecture du suivi appelle la fermeture.
  const live=fake({shein_orders:[{ref:'GTPU0001'}]}),{id:l}=await make(live);set(live,l,{state:'ready',submitted_at:new Date(now-5*hour).toISOString(),returns:[{ref:'GTPU0001',return_order_id:'R1'}]})
  await saveReturnTrack(live,device,{ref:'GTPU0001',returns:[]},now);await saveReturnTrack(live,device,{ref:'GTPU0001',returns:[]},now+3*hour)
  assert.equal(stored(live,l).state,'cancelled')
})
test('suivi : une commande illisible passe en fin de file et s’espace, sans effacer ce qui est connu ; un lot non déposé est relu',async()=>{
  const items=[{id:'GBAD0001:a',status_text:'Remboursé'},{id:'GGOOD001:a',status_text:'Retour en cours'}].map(i=>({...i,present:true}))
  const db=fake({shein_orders:[{ref:'GBAD0001'},{ref:'GGOOD001'}],shein_order_items:items})
  assert.deepEqual(await refsToRead(db,now),['GGOOD001','GBAD0001'])
  await saveReturnTrack(db,device,{ref:'GBAD0001',failed:true},now)
  const mark=()=>db.T.scalency_settings.find(r=>r.id==='shein-return-read:GBAD0001').value
  assert.deepEqual([mark().fails,mark().never,mark().ids],[1,true,[]])
  assert.deepEqual(await refsToRead(db,now+hour),['GGOOD001'],'elle ne repasse pas devant les autres')
  assert.deepEqual(await refsToRead(db,now+4*hour),['GGOOD001','GBAD0001'],'nouvel essai trois heures plus tard')
  await saveReturnTrack(db,device,{ref:'GBAD0001',failed:true},now+4*hour)
  assert.deepEqual(await refsToRead(db,now+8*hour),['GGOOD001'],'deuxième échec : six heures d’attente')
  // Un échec après une lecture réussie garde les retours connus.
  await saveReturnTrack(db,device,{ref:'GGOOD001',returns:[{id:'R100',asked:1797433518000,goods:[{sku:'a',quantity:1}]}]},now)
  await saveReturnTrack(db,device,{ref:'GGOOD001',failed:true},now+hour)
  const good=db.T.scalency_settings.find(r=>r.id==='shein-return-read:GGOOD001').value
  assert.deepEqual([good.ids,good.open,good.fails,good.never],[['R100'],1,1,undefined])
  // Une lecture réussie remet le compteur à zéro.
  await saveReturnTrack(db,device,{ref:'GBAD0001',returns:[]},now+20*hour);assert.equal(mark().fails,undefined)
  // Lot au bon d'envoi prêt, commande sans retour ouvert : relu quand même, c'est ce qui révèle une annulation.
  const lots=fake({shein_orders:[{ref:'GTPU0001'}]}),{id}=await make(lots);set(lots,id,{state:'ready',returns:[{ref:'GTPU0001',return_order_id:'R1'}]})
  await saveReturnTrack(lots,device,{ref:'GTPU0001',returns:[]},now-10*hour)
  assert.deepEqual(await refsToRead(lots,now),['GTPU0001']);set(lots,id,{state:'deposited'});assert.deepEqual(await refsToRead(lots,now),[])
})
test('retour automatique : l’heure du dernier calcul est gardée en base, un serveur qui redémarre ne recalcule pas tout',async()=>{
  const db=fake({scalency_settings:[{id:'shein-return-auto',value:{enabled:true}}]});let runs=0
  const tick=at=>{resetAutoTick();return autoReturnTick(db,{id:'u'},at,async()=>{runs++;return {state:'none'}})}
  await tick(now);assert.equal(runs,1)
  await tick(now+10*min);assert.equal(runs,1,'démarrage à froid dix minutes après : pas de nouveau calcul')
  await tick(now+31*min);assert.equal(runs,2)
  // Éteint : aucune lecture lourde, aucune marque écrite.
  const off=fake({scalency_settings:[{id:'shein-return-auto',value:{enabled:false}}]})
  resetAutoTick();await autoReturnTick(off,{id:'u'},now,async()=>{runs++});assert.equal(runs,2);assert.equal(off.T.scalency_settings.length,1)
})
test('accueil : retour accepté sans bon d’envoi signalé ; écran : robe vendue entre-temps, bouton « Retour annulé sur SHEIN »',async()=>{
  const lines=todayLines({day:{returns:{soon:0,open:0,noLabel:1,drop:0,stopped:0,checked:0,lateRefunds:0}},groups:{},health:null,admin:true,at:now}).now
  assert.deepEqual(lines.map(l=>[l.key,l.n]),[['returns-label',1]]);assert.match(lines[0].title,/retour accepté sans bon d’envoi/)
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/ReturnLots.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',external:['../lib/api'],loader:{'.css':'empty'}})
  const mod=new Module(source);mod.require=name=>name==='../lib/api'?{}:require(name);mod._compile(compiled.outputFiles[0].text,source)
  const html=lot=>renderToStaticMarkup(React.createElement('ul',null,React.createElement(mod.exports.ReturnCard,{lot,parcel:null,busy:false,onAction(){},onLabel(){}})))
  const base={id:'l',created_at:'2026-12-24T10:00:00Z',mode:'submit',items:[{id:'a',title:'Robe a',size:'M',units:1,ref:'GTPU0001'}],returns:[{ref:'GTPU0001',return_order_id:'R1'}]}
  const ready=html({...base,state:'ready',has_label:true,missing:{GTPU0001:'2026-12-25T10:00:00Z'},left:[{id:'b',title:'Robe b',size:'L',why:'sold'},{id:'c',title:'Robe c',size:'S',message:'Article introuvable'}]})
  assert.match(ready,/Retour annulé sur SHEIN<\/button>/);assert.match(ready,/SHEIN ne montre plus ce retour/)
  // « Voir sur SHEIN » ouvre l'historique des retours de la commande : l'ancienne adresse directe de l'étiquette renvoie à la liste des commandes.
  assert.match(ready,/href="https:\/\/fr\.shein\.com\/user\/order_return\/return_refund_list\/GTPU0001"[^>]*>Voir sur SHEIN/);assert.doesNotMatch(ready,/returnLabelNew/)
  assert.match(ready,/1 robe laissée de côté, elle est revenue dans la liste : Robe b L\. Vendue entre-temps : garde-la pour sa vente\./)
  assert.match(ready,/1 robe laissée de côté, elle est revenue dans la liste : Robe c S\. SHEIN ne la propose pas au retour\./)
  assert.doesNotMatch(html({...base,state:'checked'}),/Retour annulé sur SHEIN/,'pas avant l’envoi')
  const gone=html({...base,state:'cancelled',gone_at:'2026-12-25T10:00:00Z',message:'SHEIN ne montre plus ce retour : il a été annulé là-bas. Les robes sont revenues dans la liste.'})
  assert.match(gone,/Retour annulé/);assert.match(gone,/annulé là-bas/);assert.doesNotMatch(gone,/<button/)
})
