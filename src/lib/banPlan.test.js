import test from 'node:test'
import assert from 'node:assert/strict'
import {banPlanKey,banPlans,banProducts,saveBanSelection,takeBanSelection} from './banPlan.js'

const now=Date.parse('2026-12-25T12:00:00Z'),ago=d=>new Date(now-d*86400000).toISOString()
const account=(id,login,more={})=>({id,login,linked:true,block:{kind:'banned',observedAt:ago(1)},...more})
const sale=(id,account,more={})=>({id,accountId:account,account:'lola',status:null,state:'to_ship',hasLabel:true,amount:20,deadline:ago(-2),...more})
const ad=(id,accountId,status='en ligne')=>({id,accountId,account:'lola',status})
const board={sales:[sale('s1','a'),sale('s2','a',{deadline:ago(-1)}),sale('s3','a',{status:'shipped',amount:25.5}),sale('s4','a',{status:'completed'}),sale('s5','b',{account:'mia'})],
  groups:[{sku:'SK1',listings:[ad('1','a'),ad('2','a'),{...ad('3','b'),account:'mia'}]},{sku:'sk2',listings:[ad('4','a'),ad('5','a','vendue')]},{sku:'',listings:[ad('6','a')]}]}
const health=accounts=>({report:{accounts}})

test('plan de secours : ventes à envoyer, colis en chemin et annonces perdues du seul compte banni',()=>{
  const [plan,...rest]=banPlans(health([account('a','lola'),{id:'b',login:'mia',linked:true,block:null}]),board,now)
  assert.equal(rest.length,0)
  assert.deepEqual(plan,{id:'a',key:'a@'+ago(1),login:'lola',since:ago(1),toSend:2,deadline:ago(-1),transit:1,transitAmount:25.5,live:4,skus:['sk1','sk2'],nameless:1})
})
test('plan de secours : un vieux ban ne remonte que pour un colis à envoyer ; « c’est réglé » le range',()=>{
  const old=account('a','lola',{block:{kind:'banned',observedAt:ago(45)}}),undated=account('a','lola',{block:{kind:'banned'}})
  for(const a of [old,undated]){
    const [plan]=banPlans(health([a]),board,now)
    assert.deepEqual([plan.toSend,plan.live,plan.skus],[2,0,[]],'annonces d’un vieux ban : plus proposées')
    assert.deepEqual(banPlans(health([a]),{...board,sales:[]},now),[])
  }
  assert.deepEqual(banPlans(health([account('a','lola')]),board,now,[banPlanKey(account('a','lola'))]),[])
  assert.equal(banPlans(health([account('a','lola',{block:{kind:'banned',observedAt:ago(0)}})]),board,now,[banPlanKey(account('a','lola'))]).length,1,'nouveau ban du même compte')
  assert.deepEqual(banPlans(health([account('a','lola',{block:{kind:'restricted'}})]),board,now),[])
  assert.deepEqual(banPlans(null,board,now),[]);assert.deepEqual(banPlans(health([account('a','lola')]),null,now),[])
  // Vente connue seulement par le pseudo (ancien identifiant de compte) : rattachée quand même.
  assert.equal(banPlans(health([account('z','lola')]),{sales:[sale('s1','ancien')],groups:[]},now)[0].toSend,1)
})
test('robes à remettre ailleurs : retrouvées par le SKU de la fiche ou par un SKU relié',()=>{
  const products=[{id:'p1',supplier_sku:'SK1'},{id:'p2',supplier_sku:'autre'},{id:'p3',supplier_sku:null}]
  assert.deepEqual(banProducts(['sk1','sk2','sk9'],products,[{sku:'SK2',product_id:'p3'},{sku:'sk2',product_id:'absent'}]),['p1','p3'])
  assert.deepEqual(banProducts([],products,[]),[])
})
test('sélection transmise au catalogue : lue une seule fois, et jamais une vieille',()=>{
  const map=new Map(),storage={setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k)}
  saveBanSelection(storage,{skus:['sk1'],login:'lola'})
  assert.deepEqual((({skus,login})=>[skus,login])(takeBanSelection(storage)),[['sk1'],'lola'])
  assert.equal(takeBanSelection(storage),null)
  saveBanSelection(storage,{skus:['sk1'],login:'lola'})
  assert.equal(takeBanSelection(storage,Date.now()+700000),null)
  map.set('ban-plan-selection','{cassé');assert.equal(takeBanSelection(storage),null)
})
test('carte du plan de secours : chaque étape n’apparaît que s’il y a quelque chose à faire',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../components/BanPlans.jsx',import.meta.url)),stubs=['./useShopBoard']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',external:stubs})
  const mod=new Module(source);mod.require=name=>stubs.includes(name)?()=>({board:null}):require(name);mod._compile(compiled.outputFiles[0].text,source)
  const html=plans=>renderToStaticMarkup(React.createElement(mod.exports.BanPlanCards,{plans,onRelist(){},onDone(){}}))
  const [plan]=banPlans(health([account('a','lola')]),board,now)
  const full=html([plan])
  for(const text of [/Plan de secours · lola/,/banni le 24\/12/,/2 ventes à envoyer/,/première date limite le 26\/12/,/href="#ventes\?login=lola"/,/1 colis en chemin · 25,50/,/4 annonces perdues · 2 robes différentes/,
    />Les remettre sur d’autres comptes</,/1 annonce sans SKU : à refaire à la main/,/href="#dressing\?login=lola"/,/C’est réglé, ne plus afficher/])assert.match(full,text)
  const only=html([{...plan,transit:0,live:0,skus:[],nameless:0}])
  assert.doesNotMatch(only,/colis en chemin|annonces? perdues?|remettre/)
  assert.doesNotMatch(html([{...plan,toSend:0,deadline:null,skus:[],live:1,nameless:1}]),/à envoyer|>Les remettre/)
  // Aucun compte banni : le tableau des ventes n'est même pas lu.
  assert.equal(renderToStaticMarkup(React.createElement(mod.exports.default,{health:health([{id:'b',login:'mia',block:null}])})),'')
  assert.equal(renderToStaticMarkup(React.createElement(mod.exports.default,{health:health([account('a','lola')])})),'','tableau pas encore lu : rien')
})
