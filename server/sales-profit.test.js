import test from 'node:test'
import assert from 'node:assert/strict'
import {monthBounds,readProfit,topSellers} from './sales-profit.js'
import {orderOutcome,profitRanking} from '../src/lib/salesProfit.js'

const line=(order,more={})=>({id:'l'+order,sku:'SK1',title:'Robe noire',account_login:'lola',account:'lola',currency:'EUR',revenue:30,fees_amount:0,refund_amount:0,actual_cost:12,order,...more})
const order=(remote_id,status,more={})=>({remote_id,account:'lola',status,state:null,...more})

test('une vente n’est acquise que terminée : en cours, son bénéfice est « attendu », jamais additionné',()=>{
  const {totals,skus,accounts}=profitRanking([line('o1'),line('o2'),line('o3',{revenue:40})],[order('o1','completed'),order('o2','shipped'),order('o3','label_sent')])
  assert.deepEqual([totals.done,totals.open,totals.revenue,totals.margin,totals.known,totals.expected,totals.expectedKnown],[1,2,30,18,1,46,2])
  assert.deepEqual([skus[0].key,skus[0].sku,skus[0].title,skus[0].margin,skus[0].expected,skus[0].coefficient],['sk1','SK1','Robe noire',18,46,2.5])
  assert.deepEqual([accounts[0].key,accounts[0].done,accounts[0].open],['lola',1,2])
})
test('aucun montant inventé : sans prix d’achat ou sans prix de vente, la vente compte mais pas son bénéfice',()=>{
  const {totals}=profitRanking([line('o1',{actual_cost:null}),line('o2',{actual_cost:0}),line('o3',{revenue:null}),line('o4',{fees_amount:2,refund_amount:3})],['o1','o2','o3','o4'].map(id=>order(id,'completed')))
  assert.deepEqual([totals.done,totals.unknown,totals.known,totals.margin,totals.revenue],[4,3,1,13,85],'30 − 2 − 3 − 12 = 13')
  // Centimes exacts : 0,1 + 0,2 ne laisse pas de poussière.
  assert.equal(profitRanking([line('o1',{revenue:10.1,actual_cost:0.2}),line('o2',{revenue:10.2,actual_cost:0.1})],[order('o1','completed'),order('o2','completed')]).totals.margin,20)
})
test('annulations : sorties du bénéfice, comptées par compte ; une vente d’archive sans commande est acquise',()=>{
  const lines=[line('o1'),line('o2'),line(null,{id:'archive'}),line('o9',{account:'mia',account_login:'mia',sku:'SK2',revenue:50})]
  const orders=[order('o1','completed'),order('o2','cancelled'),order('o3','shipped',{state:'expired'}),order('o4','refunded'),order('o9','completed',{account:'mia'})]
  const {totals,accounts,skus}=profitRanking(lines,orders)
  assert.deepEqual([totals.done,totals.open,totals.cancelled,totals.margin],[3,0,3,74])
  const lola=accounts.find(a=>a.key==='lola')
  assert.deepEqual([lola.done,lola.cancelled,lola.cancelRate,lola.margin],[2,3,60,36])
  assert.deepEqual(accounts.map(a=>a.key),['mia','lola'],'classé par bénéfice, pas par nombre de ventes')
  assert.deepEqual(skus.map(s=>[s.key,s.done,s.margin]),[['sk2',1,38],['sk1',2,36]])
  // Commande absente du miroir : statut inconnu, donc pas encore acquise.
  assert.deepEqual((({done,open})=>[done,open])(profitRanking([line('o1')],[]).totals),[0,1])
  assert.deepEqual(['completed','delivered','cancelled','returned'].map(status=>orderOutcome({status})),['done','open','cancelled','cancelled'])
  assert.equal(profitRanking([line('o1',{currency:'GBP'})],[order('o1','completed')]).other,1)
  assert.deepEqual(profitRanking([line('o1',{sku:''})],[order('o1','completed')]).skus,[],'sans SKU : compte dans le compte, pas dans les robes')
})
test('mois à l’heure de Paris, et lecture bornée des deux tables',async()=>{
  assert.deepEqual(monthBounds('2026-12'),['2026-11-30T23:00:00.000Z','2026-12-31T23:00:00.000Z'])
  assert.deepEqual(monthBounds('2026-07'),['2026-06-30T22:00:00.000Z','2026-07-31T22:00:00.000Z'])
  assert.equal(monthBounds(''),null)
  const asked=[]
  const db={from:table=>{const q={select:()=>q,eq:()=>q,order:()=>q,gte:(k,v)=>{asked.push([table,k,v]);return q},lt:()=>q,
    range:async()=>({data:table==='scalency_records'?[order('o1','completed')]:[line('o1')]})};return q}}
  const result=await readProfit(db,'2026-12')
  assert.deepEqual([result.month,result.totals.done,result.totals.margin],['2026-12',1,18])
  assert.deepEqual(asked,[['scalency_finance_lines','sale_date','2026-11-30T23:00:00.000Z'],['scalency_records','sort_at','2026-11-30T23:00:00.000Z']])
})
test('écran : bénéfice acquis en tête, ventes en cours à part, robes puis comptes',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/ProfitRanking.jsx',import.meta.url)),stubs=['../lib/useCachedState','../lib/api']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',external:stubs})
  const mod=new Module(source);mod.require=name=>stubs.includes(name)?{useCachedState:()=>[null,()=>{}]}:require(name);mod._compile(compiled.outputFiles[0].text,source)
  const data=profitRanking([line('o1'),line('o2'),line('o3',{actual_cost:null}),line('o9',{account:'mia',account_login:'mia',sku:'SK2',title:'Robe rouge',revenue:50})],
    [order('o1','completed'),order('o2','shipped'),order('o3','completed'),order('o4','cancelled'),order('o9','completed',{account:'mia'})])
  const html=view=>renderToStaticMarkup(React.createElement(mod.exports.ProfitLists,{data,view,onView(){},all:false,onAll(){}})).replace(/\u202f|\u00a0/g,' ')
  const dresses=html('skus')
  for(const text of [/Ce qui rapporte vraiment/,/Bénéfice acquis : <strong[^>]*>56,00 €<\/strong> sur 2 ventes terminées au prix d’achat connu/,/1 vente en cours : 18,00 € attendus, pas encore acquises/,
    /1 commande annulée sur la période, soit 20 %/,/1\.<\/span> Robe rouge.*38,00 €.*2\.<\/span> Robe noire.*18,00 €/s,/2 ventes terminées · 1 en cours · 1 prix d’achat inconnu/,/soit 18,00 € par vente · coef\. ×2,5 · \+ 18,00 € attendus/])assert.match(dresses,text)
  const accounts=html('accounts')
  assert.match(accounts,/1\.<\/span> mia.*2\.<\/span> lola/s)
  assert.match(accounts,/1 annulée \(25 %\)/)
  const empty=renderToStaticMarkup(React.createElement(mod.exports.ProfitLists,{data:profitRanking([],[]),view:'skus',onView(){},all:false,onAll(){}}))
  assert.match(empty,/Aucune vente sur cette période/)
})
test('route : réservée aux administrateurs, mois contrôlé',async()=>{
  const {readFileSync}=await import('node:fs'),text=readFileSync(new URL('../api/workspace.js',import.meta.url),'utf8')
  const block=text.slice(text.indexOf("if(view==='profit')"),text.indexOf("if(view==='profit')")+420)
  assert.match(block,/role!=='admin'\)throw new AppError\('Action réservée aux administrateurs\.',403\)/)
  assert.match(block,/Période invalide/)
})
test('robes les plus vendues : classées par nombre de ventes, même si d’autres ont leurs montants vérifiés',async()=>{
  const few=Array.from({length:10},(_,n)=>line('c'+n,{sku:'VERIF'+n,title:'Robe vérifiée '+n})),best=Array.from({length:4},(_,n)=>line('b'+n,{sku:n%2?'best':'BEST',title:'Robe star',actual_cost:n?10:null,fees_amount:1}))
  const pounds=line('p',{sku:'GBP1',currency:'GBP'}),rows=[...few,...best,pounds,line('x',{sku:''})],asked=[]
  const db={from:table=>{const q={select:()=>q,order:()=>q,gte:(k,v)=>{asked.push([table,k,v]);return q},lt:()=>q,range:async from=>({data:from?[]:rows})};return q}}
  const top=await topSellers(db,'2026-12')
  assert.equal(top.length,10)
  assert.deepEqual(top[0],{sku:'BEST',currency:'EUR',title:'Robe star',quantity:4,coef_count:3,coef_revenue:87,coef_cost:30})
  assert.ok(top.every(r=>r.sku));assert.deepEqual(asked,[['scalency_finance_lines','sale_date','2026-11-30T23:00:00.000Z']])
})
test('route des marges : la liste des plus vendues vient du vrai classement, et sa panne laisse voir les marges',async()=>{
  const {workspaceHandler}=await import('../api/workspace.js')
  const call=async broken=>{
    const q=table=>{const api={select:()=>api,order:()=>api,gte:()=>api,lt:()=>api,eq:()=>api,is:()=>api,not:()=>api,in:()=>api,
      range:async()=>table==='scalency_finance_lines'&&!broken?{data:[line('a',{sku:'VRAI'})],error:null}:{data:null,error:{code:'x'}},then:(ok,ko)=>Promise.resolve({data:null,error:{code:'x'}}).then(ok,ko)};return api}
    const db={from:q,rpc:async()=>({data:{totals:[],rows:[],count:0,leaders:[{sku:'ANCIEN',quantity:1}]},error:null})}
    let sent;const res={setHeader(){},status(){return this},json(v){sent=v;return v}}
    await workspaceHandler(async()=>({db,role:'admin',user:{id:'u'}}))({method:'GET',query:{view:'finance',month:'2026-12'}},res)
    return sent.leaders.map(r=>r.sku)
  }
  assert.deepEqual([await call(false),await call(true)],[['VRAI'],['ANCIEN']])
})
