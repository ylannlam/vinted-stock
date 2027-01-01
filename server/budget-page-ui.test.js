import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

const rootPath=fileURLToPath(new URL('..',import.meta.url))
async function open(t,file,props){
  const bundle=await build({entryPoints:[rootPath+'/src/components/'+file],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'base',setup(b){
      b.onResolve({filter:/(^|\/)(supabase|api)$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={},workspaceRequest=async()=>({}),authenticatedFetch=async()=>({}),listingStudioRequest=async()=>({})'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT'])delete globalThis[k]})
  const wait=async()=>{for(let i=0;i<5;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  await React.act(async()=>root.render(React.createElement(mod.exports.default,props)));await wait()
  const all=s=>[...document.querySelectorAll(s)],handlers=el=>el[Object.keys(el).find(k=>k.startsWith('__reactProps'))]
  const button=name=>all('button').find(b=>(b.getAttribute('aria-label')||b.textContent)===name)
  return {all,wait,button,q:s=>document.querySelector(s),text:()=>document.body.textContent.replace(/[\u00a0\u202f]/g,' '),
    click:async name=>{const b=typeof name==='string'?button(name):name;assert.ok(b,'bouton « '+name+' »');assert.ok(!b.disabled,'bouton « '+name+' » éteint');await React.act(async()=>b.dispatchEvent(new window.Event('click',{bubbles:true})));await wait()},
    toggle:async s=>{const el=document.querySelector(s);el.open=true;await React.act(async()=>handlers(el).onToggle({currentTarget:el}));await wait()},
    type:async(label,value)=>{const el=all('input').find(i=>i.getAttribute('aria-label')===label);assert.ok(el,'case « '+label+' »');await React.act(async()=>handlers(el).onChange({target:{value}}));await wait()},
    submit:async()=>{await React.act(async()=>handlers(document.querySelector('form')).onSubmit({preventDefault(){}}));await wait()}}
}
import {findOperations,monthName,readAmount,shiftMonth} from '../src/lib/budgetScreen.js'

const now=new Date(),month=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')
const spent=(id,more={})=>({id,date:month+'-01',type:'out',cat:'Emballage',label:'Sachets '+id,amount:10,...more})
// Fausse base du Budget ; « income » peut ne répondre que plus tard, comme le vrai calcul des ventes.
function base({expenses=[spent('m1')],income=async()=>[],automatic=[],budget=100,pending=[],temu}={}){
  const puts=[];let payload={accounts:[],settings:{budget},expenses},revision=3
  const json=data=>({ok:true,json:async()=>structuredClone(data)})
  const request=async(url,init)=>{
    if(init?.method==='PUT'){const body=JSON.parse(init.body);puts.push(body);payload=body.payload;return json({revision:++revision})}
    return url.endsWith('income')?json({automatic_income:await income(),pending_income:pending,unread_income:0}):json({payload,revision,automatic_expenses:automatic,automatic_refunds:[],temu})
  }
  return {puts,props:{request,financeRequest:async view=>view==='finance'?{rows:[],count:0,totals:[]}:{}}}
}
test('Budget : ajouter une dépense, montant à virgule et catégorie d’un clic',async t=>{
  const {puts,props}=base(),page=await open(t,'BudgetTab.jsx',props)
  await page.click('+ Ajouter');await page.type('Montant (€)','12,50');await page.click('Emballage');await page.submit()
  const row=puts[0].payload.expenses[1]
  assert.deepEqual([row.amount,row.cat,row.type,puts[0].revision],[12.5,'Emballage','out',3])
  assert.equal(page.q('dialog'),null,'la fenêtre se ferme');assert.match(page.text(),/Enregistré\./)
})
test('Budget : on ajoute une dépense sans attendre le calcul des ventes, et les ventes arrivées entre-temps restent',async t=>{
  let arrive;const wait=new Promise(r=>{arrive=r})
  const {puts,props}=base({income:()=>wait}),page=await open(t,'BudgetTab.jsx',props)
  assert.match(page.text(),/Calcul des ventes/)
  await page.click('+ Ajouter');await page.type('Montant (€)','5');await page.submit()
  assert.equal(puts.length,1)
  arrive([{id:'v1',line_id:'L1',source:'vinted',type:'in',cat:'Vente Vinted',label:'Robe bleue',date:month+'-01',amount:40}]);await page.wait()
  assert.match(page.text(),/Revenus40,00 €.*Dépenses15,00 €.*Bénéfice du mois25,00 €/)
})
test('Budget : un montant vide ou faux n’enregistre rien',async t=>{
  const {puts,props}=base(),page=await open(t,'BudgetTab.jsx',props)
  await page.click('+ Ajouter');assert.ok(page.button('Enregistrer').disabled)
  await page.type('Montant (€)','abc');await page.submit()
  assert.equal(puts.length,0);assert.ok(page.q('dialog'))
})
test('Budget : « Modifier » s’ouvre dans une fenêtre ; supprimer demande deux clics',async t=>{
  const {puts,props}=base(),page=await open(t,'BudgetTab.jsx',props)
  await page.click('Modifier Sachets m1');assert.ok(page.q('dialog'))
  await page.click('Supprimer');assert.equal(puts.length,0)
  await page.click('Oui, supprimer');assert.deepEqual(puts[0].payload.expenses,[])
})
test('Budget : le budget du mois se règle dans « ⋯ » et se lit sous Dépenses',async t=>{
  const {puts,props}=base(),page=await open(t,'BudgetTab.jsx',props)
  assert.match(page.text(),/Dépenses10,00 €sur 100,00 €/)
  await page.click(page.all('button').find(b=>b.textContent.startsWith('Budget du mois')));await page.type('Budget du mois en euros','5');await page.submit()
  assert.equal(puts[0].payload.settings.budget,5);assert.match(page.text(),/5,00 € de trop sur 5,00 €/)
})
test('Budget : sans budget fixé, rien de plus sous Dépenses',async t=>{
  assert.match((await open(t,'BudgetTab.jsx',base({budget:0}).props)).text(),/Dépenses10,00 €Bénéfice/)
})
test('Budget : au plus 12 lignes d’abord, puis toutes ; Revenus et Dépenses filtrent la liste',async t=>{
  const {props}=base({expenses:[...Array.from({length:40},(_,i)=>spent('m'+i)),spent('r1',{type:'in',cat:'Autre',label:'Brocante'}),spent('r2',{type:'in',cat:'Remboursement SHEIN',label:'Robe'})]}),page=await open(t,'BudgetTab.jsx',props)
  const count=()=>page.all('.bu-rows li').length
  assert.equal(count(),12);await page.click('Voir les 42');assert.equal(count(),42)
  await page.click('Revenus');assert.equal(count(),1,'un remboursement d’achat n’est pas un revenu')
  await page.click('Dépenses');await page.click('Voir les 41');assert.equal(count(),41)
  await page.click('Tout');assert.equal(count(),12)
})
test('Budget : les ventes en attente sont à part, hors des revenus, et seulement sur le mois en cours',async t=>{
  const sale=(id,more)=>({id,line_id:id,order_key:'o'+id,account:'lea',source:'vinted',type:'in',cat:'Vente Vinted',label:'Robe '+id,date:month+'-01',sold:month+'-01',amount:40,...more}),opened=[]
  const {props}=base({income:async()=>[sale('v1')],pending:[sale('p1',{amount:22,pending:true})]}),page=await open(t,'BudgetTab.jsx',{...props,onOpenSale:r=>opened.push(r.order)})
  assert.match(page.text(),/Revenus40,00 €\+ 22,00 € en attente.*Bénéfice du mois30,00 €/);assert.ok(!page.q('.bu-rows').textContent.includes('Robe p1'))
  await page.click('En attente · 1');assert.equal(page.all('.bu-rows li').length,1);await page.click('Voir la vente Robe p1');assert.deepEqual(opened,['op1'])
  await page.click('Mois précédent');assert.doesNotMatch(page.text(),/en attente/i)
})
test('Budget : dépenses par fournisseur, Temu compris ; un clic montre ses lignes et ouvre la commande',async t=>{
  const order=(source,ref,cat,amount)=>({id:source+ref,source,order_ref:ref,type:'out',cat,label:'Achat '+source,date:month+'-01',amount})
  const {props}=base({automatic:[order('shein','GSH00000042','Stock Shein',30),order('temu','PO-211-12345678901','Stock Temu',12.5)]}),page=await open(t,'BudgetTab.jsx',props)
  assert.deepEqual(page.all('.bu-from button').map(b=>b.textContent.replace(/[\u00a0\u202f]/g,' ')),['SHEIN30,00 €','Temu12,50 €','Autres10,00 €'])
  await page.click(page.all('.bu-from button')[1]);assert.equal(page.all('.bu-rows li').length,1)
  assert.match(page.q('.bu-rows a').getAttribute('href'),/temu\.com.*PO-211-12345678901/)
  await page.click(page.all('.bu-from button')[1]);assert.equal(page.all('.bu-rows li').length,3)
})
test('Budget : Temu pas lu, la page le dit',async t=>{
  assert.match((await open(t,'BudgetTab.jsx',base({temu:{unread:0,failed:true}}).props)).text(),/Achats Temu pas lus/)
})
test('Budget : une commande Temu sans montant lisible est signalée',async t=>{
  assert.match((await open(t,'BudgetTab.jsx',base({temu:{unread:2}}).props)).text(),/2 commandes Temu sans montant lisible/)
})
test('Budget : une commande SHEIN à vérifier ouvre le remboursement déjà rempli',async t=>{
  const {puts,props}=base({automatic:[{id:'s1',source:'shein',order_ref:'GSH00000042',type:'out',cat:'Stock Shein',label:'Commande GSH00000042',date:month+'-01',amount:30,review_required:true}]}),page=await open(t,'BudgetTab.jsx',props)
  await page.click('Noter le remboursement');await page.type('Montant (€)','14,20');await page.submit()
  const row=puts[0].payload.expenses[1]
  assert.deepEqual([row.type,row.label,row.amount],['in','Commande GSH00000042',14.2])
  assert.ok(!page.text().includes('à vérifier'),'la commande ne demande plus rien')
})
test('Budget : les ventes sans prix d’achat passent devant, avec leur nombre et le bouton pour l’ajouter',async t=>{
  const {props}=base(),sale=(id,actual_cost)=>({id,title:'Robe '+id,account_login:'lea',currency:'EUR',revenue:30,fees_amount:0,refund_amount:0,actual_cost}),opened=[]
  const page=await open(t,'BudgetTab.jsx',{...props,onOpenSale:r=>opened.push(r.id),financeRequest:async view=>view==='finance'?{rows:[sale('a',12),sale('b',null)],count:2,leaders:[],totals:[{currency:'EUR',quantity:2,net_revenue:60,cost_count:1,purchase_cost:12,coef_count:1,coef_revenue:30,coef_cost:12}]}:{}})
  assert.equal(page.q('.bu-sale'),null,'rien n’est calculé tant que c’est replié')
  await page.toggle('.bu-sales');assert.match(page.text(),/Vente par vente · 2 · 1 sans prix d’achat/)
  assert.match(page.all('.bu-sale')[0].textContent,/Robe b/)
  await page.click('Ajouter le prix d’achat');assert.deepEqual(opened,['b'])
})
test('Budget : aucun solde prévisionnel ; trois chiffres seulement',async t=>{
  const page=await open(t,'BudgetTab.jsx',base().props)
  assert.deepEqual(page.all('.bu-sum span').map(e=>e.textContent),['Revenus','Dépenses','Bénéfice du mois'])
  assert.doesNotMatch(page.text(),/solde|il reste|prévisionnel/i)
})
test('Budget : montants tapés, mois voisins et recherche sans accents',()=>{
  assert.deepEqual(['12,50','12.5','1 200','7 €'].map(readAmount),[12.5,12.5,1200,7])
  for(const bad of ['','abc','-4','1,2,3',null])assert.ok(Number.isNaN(readAmount(bad)),String(bad))
  assert.deepEqual([shiftMonth('2027-01',-1),shiftMonth('2026-12',1),monthName('2027-01')],['2026-12','2027-01','janvier 2027'])
  const rows=[{id:1,type:'out',cat:'Emballage',label:'Étiquettes',date:'2026-12-01',amount:24.5},{id:2,type:'in',cat:'Vente Vinted',label:'Robe longue bleue',account:'lea',date:'2026-12-09',amount:19.9}]
  const ids=q=>findOperations(rows,q).map(r=>r.id)
  assert.deepEqual([ids({}),ids({search:'etiquettes'}),ids({search:'bleue robe'}),ids({search:'24,50'}),ids({search:'lea'}),ids({kind:'out'})],[[2,1],[1],[2],[1],[2],[1]])
})
