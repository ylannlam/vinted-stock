import test from 'node:test'
import assert from 'node:assert/strict'
import {addDropLinks,soldInOrders,vintedAd} from './sold-drops.js'
import {dropArticles} from './real-articles.js'
import {arrivalInfo} from '../src/lib/packing.js'
import {dropLink} from '../src/lib/realArticles.js'

const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
// Petite base en mémoire ; reads compte les lectures par table.
function memory(tables){
  const reads=[]
  return {reads,from(name){
    reads.push(name)
    let rows=Array.isArray(tables[name])?tables[name]:[],one=false
    const q={select:()=>q,order:()=>q,limit:()=>q,like:()=>q,gte:()=>q,range:()=>q,maybeSingle(){one=true;return q},
      eq(k,v){rows=rows.filter(r=>String(at(r,k))===String(v));return q},in(k,v){rows=rows.filter(r=>v.includes(at(r,k)));return q},
      not(k,_,v){rows=rows.filter(r=>(at(r,k)??null)!==v);return q},is(k,v){rows=rows.filter(r=>(at(r,k)??null)===v);return q},
      then:(ok,ko)=>Promise.resolve(tables[name] instanceof Error?{data:null,error:tables[name]}:{data:one?rows[0]??null:structuredClone(rows),error:null,count:rows.length}).then(ok,ko)}
    return q
  }}
}
const order=(id,vinted,more={})=>({kind:'orders',account:more.account||'lola',remote_id:id,sort_at:'sort' in more?more.sort:'2026-12-30T21:00:00Z',payload:{id,vinted_transaction_id:more.tx||'t-'+id,order_date:'2026-12-30T21:00:00Z',
  status_updated_at:more.stamp||'2026-12-30T21:10:00Z',normalized_status:more.status||'label_sent',state:more.state||'to_order',items:[{id:'l-'+id,vinted_id:vinted,state:more.line||'to_order'}]}})
const temu='https://share.temu.com/EssaiLien01',shein='https://onelink.shein.com/1/essai0001'

test('vendue d’après la vente : la fiche de l’annonce peut manquer ; annulée, retournée ou périmée, la vente ne compte pas',async()=>{
  const db=memory({scalency_records:[order('1','501'),order('2','502',{status:'cancelled',state:'cancelled'}),order('3','503',{status:'returned'}),order('4','504',{line:'cancelled'}),order('5','505',{sort:null}),order('6','999'),order('7','507',{status:'completed',state:'shipped'}),
    // Deux copies de la même vente : la plus récente dit « annulée ».
    order('8','508',{tx:'même'}),order('8b','508',{tx:'même',account:'vt-1',status:'cancelled',state:'cancelled',stamp:'2026-12-31T08:00:00Z'})]})
  assert.deepEqual([...await soldInOrders(db,['501','502','503','504','505','507','508'])].sort(),['501','507'])
  const quiet=memory({});assert.equal((await soldInOrders(quiet,[])).size,0);assert.deepEqual(quiet.reads,[],'aucune annonce en ligne : aucune lecture')
})
test('mes annonces : une vente sans fiche d’annonce, ou dont la fiche dit encore « en ligne », passe dans « Vendues »',async()=>{
  const draft=n=>({id:'11111111-1111-4111-8111-00000000000'+n,version:1,state:'published',owner_id:'moi',vinted_id:'50'+n,published_at:'2026-12-30T16:00:00Z',updated_at:'2026-12-30T16:00:00Z',photos:[],payload:{},
    fields:{account_id:'c1',sku:'TEMU-000000000'+n,title:'Lampe '+n,price:'20',drop:{sale:String(n),kind:'articles',temu}}})
  const db=memory({listing_drafts:[1,2,3].map(draft),scalency_settings:[],scalency_records:[order('1','501'),order('2','502'),{kind:'items',account:'c1',remote_id:'502',payload:{sold:false,status:'active'}},{kind:'items',account:'c1',remote_id:'503',payload:{sold:false,status:'active'}}]})
  const {articles}=await dropArticles(db,{id:'moi'},async()=>({accounts:[{id:'c1',login:'lola',linked:true,kind:'articles',block:{kind:'articles'}}]}),{capacities:async()=>[]})
  assert.deepEqual(articles.map(a=>[a.vinted_id,a.sold===true]).sort(),[['501',true],['502',true],['503',false]])
})
test('lien du produit : seulement Temu et SHEIN, avec le bon nom',()=>{
  assert.deepEqual([temu,'https://www.temu.com/a-g-601099.html',shein,'https://fr.shein.com/a-p-1.html'].map(u=>dropLink(u)?.name),['Temu','Temu','SHEIN','SHEIN'])
  for(const bad of ['',null,'http://share.temu.com/a','https://faux-temu.com/a','https://temu.com.exemple.fr/a','https://moi@www.temu.com/a','javascript:alert(1)'])assert.equal(dropLink(bad),null,String(bad))
})
test('chaque vente d’un article repris reçoit son lien par son SKU ; une panne ne cache pas la vente ; sans article repris, rien n’est lu',async()=>{
  const sales=()=>[{id:'v1',lines:[{id:'a',sku:'TEMU-AAAAAAAAAA'},{id:'b',sku:'sz2501'}]},{id:'v2',lines:[],article:{sku:'temu-bbbbbbbbbb'}},{id:'v3',lines:[{id:'c',sku:'TEMU-CCCCCCCCCC'}]}]
  const drafts=[['A',temu],['B',shein],['C','https://exemple.fr/x']].map(([l,url])=>({fields:{sku:'TEMU-'+l.repeat(10),drop:{temu:url}}}))
  const list=sales();await addDropLinks(memory({listing_drafts:drafts}),list)
  assert.deepEqual([list[0].lines[0].dropUrl,list[0].lines[1].dropUrl,list[1].article.dropUrl,list[2].lines[0].dropUrl],[temu,undefined,shein,undefined])
  const said=[],warn=console.warn;console.warn=(...a)=>said.push(a)
  try{const broken=sales();await addDropLinks(memory({listing_drafts:Object.assign(Error('base'),{code:'57014'})}),broken);assert.deepEqual(broken,sales());assert.deepEqual(said,[['drop_links_failed',{code:'57014'}]])}finally{console.warn=warn}
  const none=memory({});await addDropLinks(none,[{lines:[{sku:'sz1'}]}]);assert.deepEqual(none.reads,[])
})
// Refonte épurée (31/12/2026) : tant que l'article reste à commander, le lien est le bouton de la ligne (« Commander sur … »).
test('écran Ventes : « Commander sur Temu » ou « Commander sur SHEIN » sur la ligne, et l’étiquette nomme le même site ; rien sur une robe',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/PackingRow.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'}})
  const mod=new Module(source);mod.require=require;mod._compile(compiled.outputFiles[0].text,source)
  const row=lines=>({id:'v1',account:'lola',title:'Lampe',status:'label_sent',state:'to_order',hasLabel:true,deadline:null,date:'2026-12-30T21:00:00Z',amount:20,currency:'EUR',lines})
  const html=lines=>renderToStaticMarkup(React.createElement(mod.exports.default,{row:row(lines),lines,arrivals:new Map(),checked:false,busy:false,main:false,racks:false,onToggle(){},onPhoto(){},onPrint(){},onMark(){}}))
  const line=more=>({id:'l',title:'Lampe',sku:'TEMU-AAAAAAAAAA',quantity:1,...more})
  const one=html([line({dropUrl:temu})]);assert.match(one,/href="https:\/\/share\.temu\.com\/EssaiLien01" target="_blank" rel="noreferrer">Commander sur Temu ↗</);assert.match(one,/Article Temu : à commander sur Temu/)
  const other=html([line({dropUrl:shein})]);assert.match(other,/>Commander sur SHEIN ↗</);assert.match(other,/Article SHEIN : à commander sur SHEIN/);assert.doesNotMatch(other,/Temu :/)
  assert.doesNotMatch(html([line({})]),/Voir sur|Commander sur/);assert.doesNotMatch(html([line({sku:'sz1'})]),/Voir sur|Commander sur/)
  assert.doesNotMatch(html([line({dropUrl:temu,state:'cancelled'})]),/Voir sur|Commander sur/,'ligne annulée : rien à commander')
  assert.equal(arrivalInfo(row([line({dropUrl:temu}),line({id:'m',dropUrl:shein})]),new Map()).label,'Article Temu et SHEIN : à commander sur Temu et SHEIN')
})
test('02/01/2027 : chaque vente d’un article repris reçoit aussi ses deux annonces Vinted, la sienne et celle du concurrent',async()=>{
  const draft=(l,vinted,sale)=>({vinted_id:vinted,fields:{sku:'TEMU-'+l.repeat(10),drop:{temu,...(sale!==undefined&&{sale})}}})
  // A : les deux. B : pas encore en ligne chez lui. C : numéro du concurrent illisible. D : aucune annonce préparée.
  const list=[{id:'v1',lines:[{id:'a',sku:'temu-aaaaaaaaaa'},{id:'b',sku:'TEMU-BBBBBBBBBB'},{id:'c',sku:'TEMU-CCCCCCCCCC'},{id:'d',sku:'TEMU-DDDDDDDDDD'},{id:'e',sku:'sz2501'}]}]
  await addDropLinks(memory({listing_drafts:[draft('A','551','9001'),draft('B',null,'9002'),draft('C','553','javascript:alert(1)')]}),list)
  assert.deepEqual(list[0].lines.map(l=>[l.adUrl,l.rivalUrl]),[['https://www.vinted.fr/items/551','https://www.vinted.fr/items/9001'],[undefined,'https://www.vinted.fr/items/9002'],['https://www.vinted.fr/items/553',undefined],[undefined,undefined],[undefined,undefined]])
  assert.deepEqual(['12','0012345',12,'',null,undefined,'12a','https://x','1'.repeat(16)].map(vintedAd).map(Boolean),[true,true,true,false,false,false,false,false,false])
})
