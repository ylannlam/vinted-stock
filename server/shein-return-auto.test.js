import test from 'node:test'
import assert from 'node:assert/strict'
import {runAutoReturn,setAuto} from './shein-return-auto.js'
import {autoKey} from './shein-returns.js'
import {lotFacts,lotPrefix} from './shein-return-lots.js'
import {autoPlan} from '../src/lib/sheinReturns.js'
import {todayLines} from '../src/lib/today.js'

const today='2026-12-28',id=n=>'GTEST0000'+n+':'+'a'.repeat(64)
const row=(n,more={})=>({id:id(n),ref:'GTEST0000'+n,order_date:'2026-12-01',sku:'SK'+n,size:'M',color:'Noir',title:'Robe '+n,quantity:1,linked:0,maybe:[],group:'decide',lot:null,expected:12.5,
  deadline:'2026-12-31',daysLeft:3,certainty:'shein',refused:false,expired:false,...more})
const on={enabled:true},ok={proven:true}

test('retour automatique : éteint ou dans le doute, rien n’est préparé ; sans preuve, rien ne part seul',()=>{
  assert.equal(autoPlan([row(1)],{enabled:false},today,ok).state,'off')
  assert.equal(autoPlan([row(1)],undefined,today,ok).state,'off')
  // Par défaut le robot prépare et s'arrête avant l'envoi. L'envoi seul demande le réglage à part ET un premier retour réussi.
  const mode=(settings,proven)=>{const p=autoPlan([row(1)],settings,today,{proven});return [p.state,p.mode,p.waits]}
  assert.deepEqual(mode(on,false),['due','check',false])
  assert.deepEqual(mode(on,true),['due','check',false],'un retour réussi ne suffit pas : il faut l’avoir demandé')
  assert.deepEqual(mode({enabled:true,send:true},false),['due','check',true],'demandé, mais aucun retour du robot n’a encore abouti')
  assert.deepEqual(mode({enabled:true,send:true},true),['due','submit',false])
  assert.deepEqual([autoPlan([row(1)],on,today,{...ok,nameless:2}).state,autoPlan([row(1)],on,today,{...ok,nameless:2}).why],['blocked','nameless'])
  assert.equal(autoPlan([row(1)],on,today,{...ok,unavailable:true}).why,'sales')
  assert.equal(autoPlan([row(1)],on,today,{...ok,busy:true}).why,'busy')
  assert.equal(autoPlan([],on,today,ok).state,'none')
})
test('retour automatique : jamais une robe vendue, peut-être vendue, gardée, écartée, sans prix ou hors délai',()=>{
  const never=[row(1,{linked:1}),row(2,{maybe:[{login:'lola'}]}),row(3,{group:'kept'}),row(4,{group:'sold'}),row(5,{refused:true}),row(6,{daysLeft:-1}),row(7,{group:'lot'}),row(8,{expected:null}),row(9,{deadline:'',daysLeft:null})]
  assert.equal(autoPlan(never,on,today,ok).state,'none')
  assert.equal(autoPlan([row(1)],{enabled:true,skip:[id(1)]},today,ok).state,'none','« Pas ce colis »')
  const plan=autoPlan([...never,row(0)],on,today,ok)
  assert.deepEqual([plan.state,plan.mode,plan.ids,plan.units,plan.value],['due','check',[id(0)],1,12.5])
})
test('retour automatique : trois jours avant la date limite, annoncé avant, marge d’une semaine si le délai est supposé',()=>{
  const later=autoPlan([row(1,{deadline:'2027-01-05',daysLeft:8})],on,today,ok)
  assert.deepEqual([later.state,later.on,later.deadline],['planned','2027-01-02','2027-01-05'])
  assert.equal(autoPlan([row(1,{deadline:'2026-12-31',daysLeft:3})],on,today,ok).state,'due')
  assert.equal(autoPlan([row(1,{deadline:'2026-12-28',daysLeft:0})],on,today,ok).on,today,'dernier jour : aujourd’hui, jamais une date passée')
  const guessed=autoPlan([row(1,{deadline:'2027-01-12',daysLeft:15,certainty:'estimated'})],on,today,ok)
  assert.deepEqual([guessed.state,guessed.on,guessed.deadline],['planned','2027-01-02','2027-01-05'])
  assert.equal(autoPlan([row(1,{deadline:'2027-01-01',daysLeft:4,certainty:'estimated'})],on,today,ok).state,'due','délai supposé presque fini : tout de suite')
  // Les robes des mêmes commandes partent ensemble (un deuxième retour est payant), une autre commande plus lointaine attend.
  const plan=autoPlan([row(1),{...row(2,{deadline:'2027-01-20',daysLeft:23}),ref:'GTEST00001'},row(3,{deadline:'2027-01-25',daysLeft:28})],on,today,ok)
  assert.deepEqual(plan.ids,[id(1),id(2)])
})
test('un lot réussi prouve le parcours ; un lot en cours ou arrêté retient le suivant',()=>{
  assert.deepEqual(lotFacts([]),{proven:false,busy:false})
  assert.deepEqual(lotFacts([{state:'cancelled'},{state:'checked'}]),{proven:false,busy:true},'un essai sans envoi ne prouve rien')
  assert.deepEqual(lotFacts([{state:'deposited'}]),{proven:true,busy:false})
  assert.deepEqual(lotFacts([{state:'ready'},{state:'review'}]),{proven:true,busy:true})
})

// Base en mémoire : scalency_settings avec clé unique, comme en production.
function fake(start={}){
  const rows=new Map(Object.entries(start))
  const from=()=>{let where=null,removing=false
    const q={select:()=>q,eq:(k,v)=>{where=v;if(removing)rows.delete(v);return q},delete:()=>{removing=true;return q},then:(a,b)=>Promise.resolve({data:null}).then(a,b),
      maybeSingle:async()=>({data:rows.has(where)?{id:where,value:rows.get(where)}:null}),
      upsert:async v=>{rows.set(v.id,v.value);return {data:null}},
      insert:async v=>{if(rows.has(v.id))return {error:{code:'23505'}};rows.set(v.id,v.value);return {data:null}}}
    return q}
  return {rows,from,rpc:async()=>({data:null})}
}
const lots=db=>[...db.rows].filter(([k])=>k.startsWith(lotPrefix)).map(([,v])=>v)
const reads=(plan,list=[row(1)])=>async()=>({rows:list,today,auto:plan})
const due={state:'due',mode:'check',on:today,ids:[id(1)],units:1,value:12.5,deadline:'2026-12-31'}
test('lot automatique : un seul par jour, arrêté avant l’envoi par défaut, avec le motif habituel, et seulement le jour venu',async()=>{
  const db=fake({[autoKey]:{enabled:true}}),matches=async()=>({})
  const sent=await runAutoReturn(db,{id:'u'},{matches,read:reads(due),now:Date.parse('2026-12-28T09:00:00Z')})
  assert.equal(sent.state,'sent')
  const [lot]=lots(db)
  assert.deepEqual([lot.state,lot.mode,lot.auto,lot.by,lot.items.map(i=>[i.id,i.units,i.reason,i.detail,i.comment])],['queued','check',true,null,[[id(1),1,'L’article est trop petit','Poitrine','trop petit']]])
  // Envoi seul : uniquement quand le plan le dit (réglage à part + premier retour réussi).
  const alone=fake({[autoKey]:{enabled:true,send:true}})
  await runAutoReturn(alone,{id:'u'},{matches,read:reads({...due,mode:'submit'})})
  assert.equal(lots(alone)[0].mode,'submit')
  for(const odd of [undefined,'autre'])assert.equal((await runAutoReturn(fake({[autoKey]:{enabled:true}}),{id:'u'},{matches,read:reads({...due,mode:odd})})).mode,'check')
  assert.equal(lot.max_fee,undefined,'aucun frais accepté d’avance : le robot s’arrête et demande')
  // Deuxième passage le même jour : rien de plus.
  assert.equal((await runAutoReturn(db,{id:'u'},{matches,read:reads(due,[row(2)])})).state,'planned')
  assert.equal(lots(db).length,1)
  for(const plan of [{state:'planned'},{state:'blocked',why:'nameless'},{state:'none'}]){
    const quiet=fake({[autoKey]:{enabled:true}})
    assert.equal((await runAutoReturn(quiet,{id:'u'},{matches,read:reads(plan)})).state,plan.state)
    assert.equal(lots(quiet).length,0)
  }
})
test('envoi automatique : éteint, il ne lit même pas les ventes ; une lecture en panne n’envoie rien',async()=>{
  let read=0
  assert.equal((await runAutoReturn(fake(),{id:'u'},{matches:async()=>{read++},read:reads(due)})).state,'off')
  assert.equal(read,0)
  const db=fake({[autoKey]:{enabled:true}})
  await assert.rejects(runAutoReturn(db,{id:'u'},{matches:async()=>{throw Error('panne')},read:reads(due)}),/panne/)
  assert.equal(lots(db).length,0)
  // Une robe devenue indisponible entre-temps : le lot est refusé, et un nouvel essai reste possible le même jour.
  await assert.rejects(runAutoReturn(db,{id:'u'},{matches:async()=>({}),read:reads(due,[row(1,{lot:{id:'x'}})])}),/déjà dans un lot/)
  assert.equal((await runAutoReturn(db,{id:'u'},{matches:async()=>({}),read:reads(due)})).state,'sent')
})
test('réglage : allumer, écarter un colis, tout reprendre ; valeurs invalides refusées',async()=>{
  const db=fake()
  assert.equal((await setAuto(db,{enabled:true},{id:'u'})).enabled,true)
  assert.equal((await setAuto(db,{send:true},{id:'u'})).send,true)
  assert.deepEqual((({enabled,send})=>[enabled,send])(await setAuto(db,{send:false},{id:'u'})),[true,false])
  await assert.rejects(setAuto(db,{send:1},{}),/invalide/)
  assert.deepEqual((await setAuto(db,{skip:[id(1)]},{id:'u'})).skip,[id(1)])
  assert.deepEqual((await setAuto(db,{skip:[id(2),id(1)]},{id:'u'})).skip,[id(1),id(2)])
  const all=await setAuto(db,{skip:[]},{id:'u'})
  assert.deepEqual([all.skip,all.enabled],[[],true])
  await assert.rejects(setAuto(db,{enabled:'oui'},{}),/invalide/)
  await assert.rejects(setAuto(db,{skip:['x']},{}),/invalide/)
})
test('accueil : le retour automatique est annoncé deux jours avant, et signalé quand un SKU manquant le retient',()=>{
  const base={open:3,soon:0,value:37.5,first:'2026-12-31',lateRefunds:0,stopped:0,drop:0,checked:0,today}
  const lines=auto=>todayLines({day:{returns:{...base,auto}},groups:{},health:null,admin:false,at:Date.parse('2026-12-28T09:00:00Z')}).now
  assert.deepEqual(lines({state:'planned',on:'2026-12-31',units:3,value:37.5}),[],'plus de deux jours : pas encore')
  const soon=lines({state:'planned',on:'2026-12-30',units:3,value:37.5})
  assert.deepEqual([soon[0].key,soon[0].n,soon[0].title],['returns-auto',3,'robes : retour bientôt préparé'])
  assert.equal(lines({state:'planned',sends:true,on:'2026-12-30',units:3,value:37.5})[0].title,'robes repartent seules chez SHEIN')
  // Le robot a préparé le retour et s'est arrêté : l'accueil réclame le oui.
  const ready=todayLines({day:{returns:{...base,checked:1,auto:null}},groups:{},health:null,admin:false,at:Date.parse('2026-12-28T09:00:00Z')}).now.find(l=>l.key==='returns-ok')
  assert.deepEqual([ready.n,ready.title,ready.label],[1,'retour SHEIN prêt, il attend ton oui','Envoyer'])
  assert.match(soon[0].text,/^Le 30\/12 · 38 € · clique « Garder »/)
  assert.match(lines({state:'due',on:today,units:1,value:12.5})[0].text,/^Aujourd’hui/)
  const held=lines({state:'blocked',why:'nameless',nameless:4,on:today,units:3,value:37.5})
  assert.deepEqual([held[0].key,held[0].tone],['returns-auto-stop','warn'])
  assert.match(held[0].text,/4 ventes sans SKU/)
  assert.deepEqual(lines({state:'none'}),[])
})
test('carte du retour automatique : éteinte elle explique, allumée elle dit quoi, quand, et pourquoi elle attend',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/SheinReturns.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:['../lib/logisticsRequest']})
  const mod=new Module(source);mod.require=name=>name==='../lib/logisticsRequest'?{}:require(name);mod._compile(compiled.outputFiles[0].text,source)
  const html=(auto,admin=true)=>renderToStaticMarkup(React.createElement(mod.exports.AutoReturn,{auto,rows:[row(1)],busy:false,admin,onSet(){}}))
  assert.match(html({state:'off'}),/Retour automatique · éteint.*rien ne part sans ton oui.*Jamais une robe vendue.*Allumer le retour automatique/s)
  assert.doesNotMatch(html({state:'off'}),/Envoyer sans me demander/)
  assert.match(html({state:'none',mode:'check',waits:false}),/allumé.*s’arrête avant l’envoi et attend ton oui.*Éteindre.*>Envoyer sans me demander</s)
  assert.match(html({state:'none',mode:'check',waits:true}),/Il enverra sans te demander après ton premier retour réussi.*>Me demander avant chaque envoi</s)
  assert.match(html({state:'due',mode:'submit',on:today,ids:[id(1)],units:1,value:12.5}),/Il envoie sans te demander.*Envoi aujourd’hui/s)
  const planned=html({state:'planned',mode:'check',on:'2026-12-30',ids:[id(1)],units:1,value:12.5,deadline:'2027-01-02',skipped:2})
  for(const text of [/Prochain retour préparé le 30\/12 : 1 robe, 12,50/,/Date limite le 02\/01/,/>Pas ce colis</,/Reprendre 2 robes écartées/])assert.match(planned,text)
  assert.match(html({state:'blocked',why:'nameless',nameless:4,on:'2026-12-30',ids:[id(1)],units:1,value:12.5}),/En attente.*4 ventes sans SKU.*Compléter les SKU/s)
  assert.doesNotMatch(html({state:'off'},false),/<button/,'un compte sans droit ne voit aucun bouton')
  assert.equal(html(null),'')
})

test('25/12/2026 : une vente sans SKU déjà partie avant l’arrivée des robes ne retient pas leur retour',()=>{
  const robe=(n,delivered)=>row(n,{delivered})
  const plan=nameless=>autoPlan([robe(1,'2026-12-01'),robe(2,'2026-12-03')],on,today,{...ok,nameless})
  assert.equal(plan([]).state,'due')
  assert.equal(plan([{id:'vieille',until:'2026-11-27'}]).state,'due','partie avant que la première robe arrive')
  assert.deepEqual([plan([{id:'x',until:'2026-12-01'}]).state,plan([{id:'x',until:'2026-12-01'}]).nameless],['blocked',1],'partie le jour où une robe est arrivée : elle a pu la prendre')
  assert.deepEqual([plan([{id:'x',until:null}]).why,plan([{id:'x',until:null}]).nameless],['nameless',1],'encore à envoyer : elle compte toujours')
  assert.equal(plan([{id:'a',until:'2026-11-20'},{id:'b',until:null},{id:'c',until:'2026-12-20'}]).nameless,2,'seules celles qui ont pu prendre une robe sont comptées')
  // Arrivée d'une robe inconnue : le doute reste entier.
  const unknown=autoPlan([robe(1,''),robe(2,'2026-12-03')],on,today,{...ok,nameless:[{id:'vieille',until:'2026-11-27'}]})
  assert.deepEqual([unknown.state,unknown.nameless],['blocked',1])
  // Une robe hors du colis prévu (date limite trop lointaine) ne sert pas de repère.
  const far=autoPlan([robe(1,'2026-12-05'),row(2,{delivered:'2026-11-01',deadline:'2027-01-25',daysLeft:28})],on,today,{...ok,nameless:[{id:'v',until:'2026-11-20'}]})
  assert.equal(far.state,'due')
})
