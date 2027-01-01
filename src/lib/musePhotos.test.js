import test from 'node:test'
import assert from 'node:assert/strict'
import {museChain,museReset,museRobe,museRun,museStop,museStore} from './musePhotos.js'

const row=(n,more={})=>({id:'robe-'+n,sku:'SKU'+n,size_label:'M',account:'acc',...more})
function api(more={}){
  const calls=[],deposits=[]
  return {calls,deposits,
    getTask:async id=>({sku:'SKU'+id.split('-')[1],size:'M',product:{id:'p'+id.split('-')[1]},price:'25'}),
    getViews:async()=>({front:'face',back:'dos',by:'gemini'}),
    generate:async request=>{calls.push(request);return {mime:'image/webp',base64:request.view}},
    deposit:async(target,images)=>{deposits.push({target,images})},...more}
}
test('une robe : la face puis le dos sont demandés avec la robe attendue, et déposés dans cet ordre',async()=>{
  const a=api(),result=await museRobe(row(1),a)
  assert.deepEqual([result.state,result.paid],['done',2])
  assert.deepEqual(a.calls.map(c=>c.view),['front','back'])
  assert.deepEqual(a.calls[0].expected,{sku:'SKU1',size:'M',account:'acc',productId:'p1'})
  assert.deepEqual(a.deposits[0].images.map(i=>i.base64),['front','back']);assert.equal(a.deposits[0].target.id,'robe-1')
})
test('deux onglets ouverts : la même robe n’est payée qu’une fois ; l’onglet suivant la reprend si le premier a échoué',async()=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'navigator'),held=new Set()
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{async request(name,options,work){
    if(held.has(name)){assert.equal(options.ifAvailable,true);return work(null)}
    held.add(name);try{return await work({name})}finally{held.delete(name)}
  }}}})
  try{
    const other=await import('./musePhotos.js?onglet=2'),a=api(),slow=a.generate
    a.generate=async request=>{const image=await slow(request);await new Promise(r=>setTimeout(r,20));return image}
    const [one,two]=await Promise.all([museRobe(row(1),a),other.museRobe(row(1),a)])
    assert.equal(a.calls.length,2);assert.equal(a.deposits.length,1)
    assert.equal(one.state,'done');assert.equal(two.state,'skipped');assert.match(two.text,/autre onglet/)
    await assert.rejects(museRobe(row(2),{...a,generate:async()=>{throw Object.assign(Error('refusée'),{status:422})}}),/refusée/)
    assert.equal((await other.museRobe(row(2),a)).state,'done')
  }finally{if(before)Object.defineProperty(globalThis,'navigator',before);else delete globalThis.navigator}
})
test('robe sans photo de dos : générée quand même, et signalée comme dos déduit',async()=>{
  const a=api({getViews:async()=>({front:'face',back:null})}),result=await museRobe(row(1),a)
  assert.deepEqual([result.state,result.paid,result.guessed],['done',2,true]);assert.equal(a.deposits.length,1)
  assert.equal((await museRobe(row(2),api())).guessed,false)
})
test('aucune dépense pour une robe sans photo SHEIN, déjà traitée, changée ou hors règles',async()=>{
  for(const [more,r,text] of [
    [{getViews:async()=>({front:null,back:null})},row(1),/Aucune photo SHEIN/],
    [{getTask:async()=>({sku:'SKU1',size:'M',draft:{status:'ready'},product:{id:'p1'}})},row(1),/Déjà traitée/],
    [{getTask:async()=>({sku:'SKU1',size:'L',product:{id:'p1'}})},row(1),/taille a changé/],
    [{getTask:async()=>({sku:'SKU1',size:'M',product:{id:'p1'},rule_reason:'x',rule_warning:'Prix trop haut.'})},row(1),/Prix trop haut/],
    [{},row(1,{account:''}),/Fiche incomplète/],
  ]){
    const a=api(more),result=await museRobe(r,a)
    assert.equal(result.state,'skipped');assert.match(result.text,text);assert.equal(a.calls.length,0);assert.equal(a.deposits.length,0)
  }
})
test('coupure : une seule seconde demande ; une image refusée n’est pas redemandée et rien n’est déposé',async()=>{
  let fails=1
  const flaky=api();flaky.generate=async request=>{flaky.calls.push(request);if(request.view==='back'&&fails-->0)throw Object.assign(Error('coupure'),{transient:true});return {mime:'image/webp',base64:request.view}}
  assert.equal((await museRobe(row(1),flaky)).state,'done');assert.equal(flaky.calls.length,3)
  const refused=api();refused.generate=async request=>{refused.calls.push(request);if(request.view==='back')throw Object.assign(Error('refusée deux fois'),{status:422});return {mime:'image/webp',base64:'front'}}
  await assert.rejects(museRobe(row(1),refused),e=>e.paid===1&&/refusée/.test(e.message))
  assert.equal(refused.calls.length,2);assert.equal(refused.deposits.length,0)
})
test('lot : trois robes à la fois, les problèmes n’arrêtent pas les autres, le compte des images payées suit',async()=>{
  museReset()
  let running=0,most=0
  const a=api({getViews:async id=>id==='robe-2'?{front:null,back:null}:{front:'face',back:'dos'}})
  a.generate=async request=>{running++;most=Math.max(most,running);await new Promise(r=>setTimeout(r,5));running--;a.calls.push(request)
    if(request.id==='robe-4')throw Object.assign(Error('Muse a refusé cette image deux fois.'),{status:422});return {mime:'image/webp',base64:request.view}}
  const end=await museRun([1,2,3,4,5,6,7].map(n=>row(n)),a,{skipped:[{row:row(9),text:'Déjà en cours avec ChatGPT.'}]})
  assert.ok(most<=6&&most>2,'trois robes, deux images chacune : '+most)
  const states=Object.fromEntries(end.order.map(id=>[id,end.robes[id].state]))
  assert.deepEqual(states,{'robe-1':'done','robe-2':'skipped','robe-3':'done','robe-4':'error','robe-5':'done','robe-6':'done','robe-7':'done','robe-9':'skipped'})
  assert.equal(end.images,10);assert.equal(end.busy,false);assert.equal(end.runs,1);assert.equal(end.robes['robe-4'].sku,'SKU4')
})
test('plafond ou crédit épuisé : le lot s’arrête, les robes suivantes ne partent pas et rien n’est payé pour elles',async()=>{
  museReset()
  const a=api()
  a.generate=async request=>{a.calls.push(request);if(request.id!=='robe-1')throw Object.assign(Error('Plafond du jour atteint (3 $).'),{status:429});return {mime:'image/webp',base64:request.view}}
  const end=await museRun([1,2,3,4,5].map(n=>row(n)),a,{parallel:1})
  assert.equal(end.halted,'Plafond du jour atteint (3 $).')
  assert.deepEqual(end.order.map(id=>end.robes[id].state),['done','left','left','left','left'])
  assert.deepEqual([...new Set(a.calls.map(c=>c.id))],['robe-1','robe-2'],'la robe 3 n’est jamais demandée')
})
test('arrêt demandé : les robes en cours se terminent et sont déposées, les suivantes ne partent pas',async()=>{
  museReset()
  const a=api(),seen=[]
  const off=museStore.subscribe(()=>seen.push(museStore.get().stopping))
  a.generate=async request=>{a.calls.push(request);if(request.id==='robe-1'&&request.view==='front')museStop();await new Promise(r=>setTimeout(r,5));return {mime:'image/webp',base64:request.view}}
  const end=await museRun([1,2,3].map(n=>row(n)),a,{parallel:1})
  off()
  assert.deepEqual(end.order.map(id=>end.robes[id].state),['done','left','left']);assert.equal(a.deposits.length,1)
  assert.ok(seen.includes(true));assert.equal(end.stopping,false)
})

// La file de tous les comptes, lue par paquets : les robes déposées en sortent, les autres y restent.
function queue(robes,a,size=2){
  const reads=[]
  return {reads,load:async accept=>{
    const waiting=robes.filter(r=>!a.deposits.some(d=>d.target.id===r.id)),ready=waiting.filter(accept).slice(0,size)
    reads.push(ready.map(r=>r.id));return ready
  }}
}
test('tous les comptes : les paquets s’enchaînent jusqu’au bout, une robe refusée ou prise ailleurs n’est tentée qu’une fois, et l’écran garde le total',async()=>{
  museReset()
  const robes=[1,2,3,4,5].map(n=>row(n,{account:'acc'+(n%2)})),released=[]
  const a=api({claim:async ids=>ids.filter(id=>id==='robe-5'),release:async ids=>{released.push(...ids)}})
  a.generate=async request=>{a.calls.push(request);if(request.id==='robe-2')throw Object.assign(Error('Muse a refusé cette image deux fois.'),{status:422});return {mime:'image/webp',base64:request.view}}
  const q=queue(robes,a)
  assert.deepEqual(await museChain(q.load,a),{error:''})
  const end=museStore.get()
  assert.deepEqual(q.reads,[['robe-1','robe-2'],['robe-3','robe-4'],['robe-5'],[]])
  assert.deepEqual(end.order.map(id=>[id,end.robes[id].state]),[['robe-1','done'],['robe-2','error'],['robe-3','done'],['robe-4','done'],['robe-5','skipped']])
  assert.match(end.robes['robe-5'].text,/Déjà en cours avec ChatGPT/);assert.equal(a.calls.some(c=>c.id==='robe-5'),false)
  assert.deepEqual([end.images,end.runs,end.chain,end.busy],[6,3,false,false])
  await new Promise(r=>setTimeout(r,5));assert.deepEqual(released,['robe-2'],'seule la robe non déposée et réservée ici est rendue')
  // Passage automatique suivant : rien ne repart, la robe refusée n’est pas repayée.
  const before=a.calls.length
  await museChain(q.load,a,{keep:true});assert.equal(a.calls.length,before);assert.equal(museStore.get().order.length,5)
  // Clic de l’utilisateur : les robes déjà tentées repartent.
  await museChain(q.load,a,{again:true});assert.ok(a.calls.length>before);assert.deepEqual(museStore.get().order,['robe-2','robe-5'])
})
test('tous les comptes : au plafond la chaîne s’arrête sans lire la suite, et les robes pas lancées repartent au passage suivant',async()=>{
  museReset()
  let capped=true
  const a=api(),robes=[1,2,3,4].map(n=>row(n)),q=queue(robes,a)
  a.generate=async request=>{a.calls.push(request);if(capped&&request.id!=='robe-1')throw Object.assign(Error('Plafond du jour atteint (3 $).'),{status:429});return {mime:'image/webp',base64:request.view}}
  await museChain(q.load,a)
  assert.equal(museStore.get().halted,'Plafond du jour atteint (3 $).');assert.deepEqual(q.reads,[['robe-1','robe-2']]);assert.equal(museStore.get().chain,false)
  capped=false
  await museChain(q.load,a,{keep:true})
  assert.deepEqual(museStore.get().order.map(id=>museStore.get().robes[id].state),['done','done','done','done']);assert.equal(a.deposits.length,4)
})
test('tous les comptes : arrêt demandé, le paquet suivant ne part pas',async()=>{
  museReset()
  const a=api(),robes=[1,2,3,4].map(n=>row(n)),q=queue(robes,a)
  a.generate=async request=>{a.calls.push(request);if(request.id==='robe-2'&&request.view==='front')museStop();await new Promise(r=>setTimeout(r,5));return {mime:'image/webp',base64:request.view}}
  await museChain(q.load,a)
  const end=museStore.get()
  assert.deepEqual(q.reads,[['robe-1','robe-2']]);assert.equal(a.calls.some(c=>c.id==='robe-3'),false)
  assert.deepEqual([end.chain,end.busy,end.stopping],[false,false,false])
  // Lecture de la file en panne : l’erreur est rendue, rien ne reste bloqué.
  assert.deepEqual(await museChain(async()=>{throw Error('Réseau coupé.')},a),{error:'Réseau coupé.'});assert.equal(museStore.get().chain,false)
})

const down=()=>Object.assign(Error('Le catalogue est indisponible. Réessayez.'),{down:true})
test('site redémarré pendant un lot : chaque robe attend puis reprend, aucune ne passe en erreur',async()=>{
  museReset()
  let off=false,waits=0,seen=false
  const a=api({wait:async()=>{waits++;seen||=museStore.get().cut;await new Promise(r=>setTimeout(r,1));if(waits>6)off=false}})
  const {getTask,getViews}=a,guard=work=>async(...args)=>{if(off)throw down();return work(...args)}
  Object.assign(a,{getTask:guard(getTask),getViews:guard(getViews),generate:guard(async request=>{
    if(request.id==='robe-2'&&request.view==='back'&&!waits){off=true;throw Object.assign(down(),{status:503})}
    a.calls.push(request);return {mime:'image/webp',base64:request.view}})})
  const end=await museRun([1,2,3,4,5,6,7,8].map(n=>row(n)),a)
  assert.ok(waits>6&&seen);assert.equal(end.halted,'');assert.equal(end.cut,false)
  assert.ok(end.order.every(id=>end.robes[id].state==='done'));assert.equal(a.deposits.length,8);assert.equal(end.images,16)
})
test('site absent trop longtemps : le lot s’arrête et garde les robes, au lieu de toutes les compter en erreur',async()=>{
  museReset()
  const asked=[],a=api({wait:async()=>{},getTask:async id=>{asked.push(id);throw down()}})
  const end=await museRun([1,2,3,4,5,6].map(n=>row(n)),a)
  assert.match(end.halted,/ne répond plus/);assert.ok(end.order.every(id=>end.robes[id].state==='left'));assert.equal(end.images,0)
  assert.deepEqual([...new Set(asked)],['robe-1','robe-2','robe-3'],'la suite n’est pas tentée')
  // Un vrai refus du site n'attend pas.
  let waits=0
  await assert.rejects(museRobe(row(1),api({wait:async()=>{waits++},getTask:async()=>{throw Error('Tâche introuvable.')}})),/introuvable/);assert.equal(waits,0)
})
