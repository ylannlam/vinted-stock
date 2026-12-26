import test from 'node:test'
import assert from 'node:assert/strict'
import {cartAlert,cartLineKey,saleCartNotes} from './sheinCart.js'

const seen='2026-12-26T00:00:00Z'
const row=more=>({id:'v1',accountId:'7',account:'lola',state:'to_order',date:'2026-12-25T10:00:00Z',...more})
const line=more=>({id:'l1',sku:'sz2607130013323522223362',size:'XL',...more})
const cart=(memo,more)=>({paused:false,problem:null,seen_at:seen,lines:memo?{[cartLineKey(row(),'l1')]:memo}:{},...more})
const notes=(memo,{r=row(),l=[line()],arrivals,more}={})=>saleCartNotes(r,l,cart(memo,more),arrivals)

test('page Ventes : une robe ajoutée par le robot est dite « dans ton panier SHEIN », sans bouton',()=>{
  assert.deepEqual(notes({status:'in_cart'}),[{brief:'Dans ton panier SHEIN',tone:'on',hint:'',action:null,label:'',ids:[cartLineKey(row(),'l1')]}])
})

test('page Ventes : un ajout raté, une sortie du panier ou une robe retenue portent le bouton qui l’ajoute',()=>{
  const failed=notes({status:'failed',code:'size_unavailable',next_at:'2026-12-26T06:00:00Z',detail:'tailles vues : S, M'})[0]
  assert.equal(failed.brief,'Taille épuisée chez SHEIN : pas au panier');assert.equal(failed.action,'retry');assert.equal(failed.label,'Réessayer l’ajout au panier')
  assert.equal(failed.hint,'Vu par le robot : tailles vues : S, M')
  const gone=notes({status:'gone'})[0]
  assert.equal(gone.brief,'Sortie du panier : payée ou retirée');assert.equal(gone.action,'retry');assert.equal(gone.label,'Remettre au panier');assert.match(gone.hint,/quitte cette liste/)
  const owned=notes({status:'hold',code:'owned'})[0]
  assert.match(owned.brief,/Déjà achetée sur SHEIN/);assert.equal(owned.action,'force');assert.equal(owned.label,'Ajouter au panier quand même')
  const skipped=notes({status:'skipped'})[0]
  assert.equal(skipped.action,'retry');assert.equal(skipped.label,'Ajouter au panier')
  // « Ne pas ajouter » reste dans l'onglet Panier : la page Ventes n'a que des boutons qui ajoutent.
  const waiting=notes({status:'waiting',attempts:0})[0]
  assert.equal(waiting.brief,'Le robot va l’ajouter au panier SHEIN');assert.equal(waiting.action,null)
})

test('page Ventes : rien n’est écrit pour une robe déjà commandée, livrée, réelle ou sans SKU',()=>{
  const arrivals=state=>new Map([['v1|l1',{state}]])
  for(const state of ['ordered','transit','arrived'])assert.deepEqual(notes({status:'gone'},{arrivals:arrivals(state)}),[],state)
  // Renvoyée à SHEIN : la vente n'a plus de robe, le robot attend l'accord.
  assert.equal(notes({status:'hold',code:'returned'},{arrivals:arrivals('returned')})[0].label,'Ajouter au panier quand même')
  assert.deepEqual(notes({status:'hold',code:'sku_missing'},{l:[line({sku:''})]}),[])
  assert.deepEqual(saleCartNotes(row(),[line({sku:'REEL-0007'})],cart(null),null),[])
  assert.deepEqual(saleCartNotes(row(),[line()],null,null),[],'panier non lu : rien n’est affirmé')
  assert.deepEqual(notes({status:'in_cart'},{more:{paused:true}}),[],'robot en pause : le bandeau le dit, pas chaque vente')
  assert.deepEqual(notes({status:'extra'}),[])
})

test('page Ventes : une vente arrivée après le dernier passage du robot est annoncée, une vente ancienne sans mémoire ne l’est pas',()=>{
  const fresh=row({date:'2026-12-26T00:20:00Z'})
  assert.equal(saleCartNotes(fresh,[line()],cart(null),null)[0].brief,'Le robot va l’ajouter au panier SHEIN')
  // Vente déjà vue par le robot et absente de sa mémoire : couverte par le stock ou un achat, rien à ajouter.
  assert.deepEqual(saleCartNotes(row(),[line()],cart(null),null),[])
  assert.deepEqual(saleCartNotes({...fresh,state:'to_ship'},[line()],cart(null),null),[],'rien à commander')
  assert.deepEqual(saleCartNotes({...fresh,packed:'2026-12-26T00:30:00Z'},[line()],cart(null),null),[],'déjà emballée')
  assert.deepEqual(saleCartNotes(fresh,[line({size:''})],cart(null),null),[],'taille inconnue : le robot ne peut rien ajouter')
  assert.equal(saleCartNotes(fresh,[line({state:'unknown_product'})],cart(null),null).length,1)
})

test('page Ventes : un lot de deux robes dans le même état donne une seule étiquette et un seul bouton pour les deux',()=>{
  const r=row(),a=cartLineKey(r,'l1'),b=cartLineKey(r,'l2')
  const both=saleCartNotes(r,[line(),line({id:'l2'})],{seen_at:seen,lines:{[a]:{status:'gone'},[b]:{status:'gone'}}},null)
  assert.equal(both.length,1);assert.deepEqual(both[0].ids,[a,b])
  const mixed=saleCartNotes(r,[line(),line({id:'l2'})],{seen_at:seen,lines:{[a]:{status:'in_cart'},[b]:{status:'gone'}}},null)
  assert.deepEqual(mixed.map(n=>n.brief),['Dans ton panier SHEIN','Sortie du panier : payée ou retirée'])
})

test('page Ventes : robot en pause, bloqué ou éteint, c’est écrit en haut de la liste',()=>{
  const now=Date.parse('2026-12-26T00:30:00Z')
  assert.equal(cartAlert(null,now),null);assert.equal(cartAlert({seen_at:seen,lines:{}},now),null)
  assert.match(cartAlert({paused:true,seen_at:seen},now).text,/en pause/)
  assert.deepEqual(cartAlert({problem:{code:'login_required'},seen_at:seen},now),{tone:'bad',text:'Panier SHEIN bloqué : Connecte-toi à SHEIN dans la fenêtre du robot.'})
  assert.match(cartAlert({lines:{}},now).text,/pas encore passé/)
  assert.equal(cartAlert({seen_at:seen},now+15*60000),null,'45 minutes pile : encore à l’heure')
  assert.equal(cartAlert({seen_at:seen},now+16*60000).text,'Robot SHEIN éteint ? Dernier passage le 26/12 01:00 : les ventes arrivées depuis ne sont pas au panier.')
})
