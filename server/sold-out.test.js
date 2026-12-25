import test from 'node:test'
import assert from 'node:assert/strict'
import {readSoldOut,soldOutKey,soldOutListings,soldOutReason} from './sold-out.js'

const now=Date.parse('2026-12-25T12:00:00Z'),ago=h=>new Date(now-h*3600000).toISOString()
const product=(more={})=>({id:'p1',collection_status:'completed',last_checked_at:ago(3),supplier_url:'https://fr.shein.com/robe-p-1.html',
  sizes:[{size:'S',availability:'available'},{size:'M',availability:'unavailable'},{size:'L',availability:'unknown'}],...more})
const ad=(more={},payload={})=>({account:'vt-1',remote_id:'100',product_id:'p1',listed_size:'M',item_id:null,physical_status:null,payload:{status:'active',sold:false,title:'Robe noire taille M',...payload},...more})

test('taille épuisée : seulement sur une lecture réussie et récente',()=>{
  assert.deepEqual(soldOutReason('M',product(),now),{why:'size',size:'M',seen:ago(3)})
  assert.equal(soldOutReason('S',product(),now),null)
  assert.equal(soldOutReason('L',product(),now),null,'disponibilité inconnue : pas de signalement')
  assert.equal(soldOutReason('XL',product(),now),null,'taille absente de la fiche : pas une preuve')
  assert.equal(soldOutReason('M',product({last_checked_at:ago(49)}),now),null,'lecture de plus de deux jours')
  assert.equal(soldOutReason('M',product({last_checked_at:null}),now),null)
  assert.equal(soldOutReason('M',product({collection_status:'failed'}),now),null,'dernière lecture en échec')
  assert.equal(soldOutReason('',product(),now),null)
  assert.equal(soldOutReason('M',null,now),null)
  const all=product({sizes:[{size:'S',availability:'unavailable'},{size:'M',availability:'unavailable'}]})
  assert.equal(soldOutReason('XL',all,now).why,'all','fiche entièrement épuisée')
  assert.equal(soldOutReason('M',product({sizes:[]}),now),null)
})
test('annonces signalées : en ligne, non vendues, sans pièce à la maison',()=>{
  const list=(rows,units)=>[...soldOutListings(rows,[product()],units,now).keys()]
  assert.deepEqual(list([ad()]),[soldOutKey('vt-1','100')])
  assert.deepEqual(soldOutListings([ad()],[product()],[],now).get(soldOutKey('vt-1','100')),{why:'size',size:'M',seen:ago(3),url:'https://fr.shein.com/robe-p-1.html'})
  assert.deepEqual(list([ad({},{status:'inactive'})]),[])
  assert.deepEqual(list([ad({},{sold:true})]),[])
  assert.deepEqual(list([ad({product_id:null})]),[])
  assert.deepEqual(list([ad({item_id:'i1',physical_status:'en_stock'})]),[],'pièce reliée en stock')
  assert.deepEqual(list([ad({item_id:'i1',physical_status:'envoye'})]),[soldOutKey('vt-1','100')],'pièce reliée déjà partie')
  assert.deepEqual(list([ad()],[{product_id:'p1',size:'M'}]),[],'la même taille attend à la maison')
  assert.deepEqual(list([ad()],[{product_id:'p1',size:'S'}]),[soldOutKey('vt-1','100')])
  assert.deepEqual(list([ad({listed_size:null})]),[soldOutKey('vt-1','100')],'taille lue dans le titre')
  assert.deepEqual(list([ad({listed_size:null},{title:'Robe noire'})]),[])
})
test('lecture : une seule requête par lot de fiches, rien sans annonce en ligne',async()=>{
  const calls=[]
  const db={from:table=>{const q={select:()=>q,eq:()=>q,in:(k,ids)=>{calls.push([table,ids.length]);return Promise.resolve({data:table==='catalog_products'?[product()]:[]})}};return q}}
  assert.equal((await readSoldOut(db,[ad(),ad({remote_id:'101',listed_size:'S'})],now)).size,1)
  assert.deepEqual(calls,[['catalog_products',1],['scalency_physical_catalog',1]])
  calls.length=0
  assert.equal((await readSoldOut(db,[ad({},{status:'inactive'})],now)).size,0)
  assert.deepEqual(calls,[])
  await assert.rejects(readSoldOut({from:()=>{const q={select:()=>q,eq:()=>q,in:()=>Promise.resolve({error:Error('panne')})};return q}},[ad()],now),/panne/)
})

test('dressing : seule une annonce vue « en ligne » porte le signal, et l’accueil la compte',async()=>{
  const {markSoldOut,shopBoard}=await import('./shop-board.js'),{readDay}=await import('./day-board.js'),{todayLines}=await import('../src/lib/today.js')
  const record=(id,payload={})=>({account:'a',remote_id:id,seen_at:ago(1),product_id:'p1',listed_size:'M',payload:{id,account_id:'a',title:'Robe',status:'active',...payload}})
  const inventory=[record('100'),record('101',{status:'inactive'})]
  const board=shopBoard({accounts:[{id:'a',login:'lola'}],inventory,jobs:[],orders:[],references:{ads:[],lines:[],manual:[],drafts:[]},drafts:[]})
  // La fiche dit « épuisée » pour les deux annonces : celle qui n'est plus en ligne reste sans signal.
  markSoldOut(board.groups,new Map(inventory.map(r=>[soldOutKey(r.account,r.remote_id),{why:'size',size:'M',seen:ago(3),url:null}])))
  const ads=board.groups.flatMap(g=>g.listings)
  assert.deepEqual(ads.map(l=>[l.id,l.status,!!l.soldOut]),[['100','en ligne',true],['101','inactive',false]])
  const failed={data:null,error:Object.assign(new Error('coupé'),{code:'57014'})}
  const query=new Proxy(function(){},{get:(_,k)=>k==='then'?((ok,no)=>Promise.resolve(failed).then(ok,no)):()=>query})
  const quiet=console.warn;console.warn=()=>{}
  let day
  try{day=await readDay({from:()=>query,rpc:()=>query},{id:'u'},'stock',{now,board:async()=>({...board,sales:[],salesCheckedAt:null})})}finally{console.warn=quiet}
  assert.deepEqual(day.soldOut,{n:1,accounts:['lola']})
  const line=todayLines({day,groups:{},health:null,admin:false,at:now}).now.find(l=>l.key==='soldout')
  assert.deepEqual([line.n,line.title,line.href],[1,'annonce en ligne que SHEIN n’a plus','dressing?stock=epuise'])
  assert.match(line.text,/Taille épuisée.*lola/)
  assert.equal(todayLines({day:{...day,soldOut:{n:0,accounts:[]}},groups:{},health:null,admin:false,at:now}).now.some(l=>l.key==='soldout'),false)
})
test('écran Dressing : le filtre « Taille épuisée » ne garde que ces annonces, avec leur étiquette',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/Wardrobe.jsx',import.meta.url))
  const stubs=['../lib/scalency','./useShopBoard','./ShopRanking','./ResourceDialog','./CopySkuButton']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:stubs})
  const mod=new Module(source);mod.require=name=>stubs.includes(name)?Object.assign(()=>null,{act(){}}):require(name);mod._compile(compiled.outputFiles[0].text,source)
  const ad=(id,more={})=>({id,title:'Robe '+id,account:'lola',accountId:'a',status:'en ligne',price:20,currency:'EUR',size:'M',seen:ago(1),...more})
  const board={groups:[{sku:'SK1',listings:[ad('100',{soldOut:{why:'size',size:'M',seen:ago(3),url:null}}),ad('101'),ad('102',{soldOut:{why:'all',size:'S',seen:ago(3),url:null}})],sales:[]}],drafts:[]}
  const html=params=>renderToStaticMarkup(React.createElement(mod.exports.Gallery,{board,params,accounts:['lola'],admin:false,reread(){}}))
  const only=html({stock:'epuise'})
  for(const text of [/Taille M épuisée chez SHEIN/,/Épuisée chez SHEIN, toutes tailles/,/Taille épuisée \(2\)/,/Robe 100/,/Robe 102/])assert.match(only,text)
  assert.doesNotMatch(only,/Robe 101/)
  assert.match(html({}),/Robe 101/)
  const none=renderToStaticMarkup(React.createElement(mod.exports.Gallery,{board:{groups:[{sku:'SK1',listings:[ad('101')],sales:[]}],drafts:[]},params:{},accounts:[],admin:false,reread(){}}))
  assert.doesNotMatch(none,/Chez SHEIN/,'aucune rupture : le filtre ne s’affiche pas')
})
