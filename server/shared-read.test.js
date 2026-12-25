import test from 'node:test'
import assert from 'node:assert/strict'
import {sharedRead,forgetSharedReads} from './shared-read.js'
import {meter} from './db-meter.js'
import {readShopBoard,shopBoard} from './shop-board.js'

const wait=ms=>new Promise(done=>setTimeout(done,ms))
// Un appel d'API comme en vrai : le compteur note son heure d'arrivée et s'il ne fait que lire.
const call=(method,work)=>new Promise((done,fail)=>meter(()=>{Promise.resolve().then(work).then(done,fail)})({method,url:'/api/sales'},{}))

test('25/12/2026 : un appel réutilise une lecture commencée après son arrivée, jamais une lecture plus ancienne',async()=>{
  forgetSharedReads();let n=0
  const read=async()=>{await wait(5);return {n:++n}}
  const a=sharedRead('x',read,{now:1000,arrived:990}),b=sharedRead('x',read,{now:1005,arrived:995})
  assert.equal(await a,await b);assert.equal(n,1,'arrivés tous deux avant le début de la lecture : une seule lecture')
  assert.equal((await sharedRead('x',read,{now:1500,arrived:1001})).n,2,'arrivé après le début : il lui faut une lecture neuve')
  assert.equal((await sharedRead('x',read,{now:1600,arrived:1400})).n,2,'la lecture de 1500 a commencé après son arrivée')
  assert.equal((await sharedRead('y',read,{now:1600,arrived:1400})).n,3,'autre liste : autre lecture')
  assert.equal((await sharedRead('x',read,{now:20000,arrived:1400})).n,4,'dix secondes au plus')
})
test('une lecture ratée n’est pas gardée',async()=>{
  forgetSharedReads();let n=0
  const read=async()=>{if(!n++)throw new Error('panne');return 'bon'}
  await assert.rejects(sharedRead('x',read,{now:1000,arrived:900}),/panne/)
  assert.equal(await sharedRead('x',read,{now:1001,arrived:900}),'bon')
})
test('deux écrans ouverts ensemble partagent la lecture ; un appel qui enregistre relit toujours, et hors de tout appel aussi',async()=>{
  forgetSharedReads();let n=0
  const read=async()=>{await wait(15);return ++n}
  // Les deux appels arrivent, vérifient la connexion (5 ms), puis demandent la même liste.
  const page=method=>call(method,async()=>{await wait(5);return sharedRead('tableau',read)})
  assert.deepEqual(await Promise.all([page('GET'),page('GET')]),[1,1])
  assert.equal(await page('POST'),2,'après un enregistrement, la liste est relue')
  assert.equal(await page('GET'),3,'arrivé après la dernière lecture : relue')
  assert.equal(await sharedRead('tableau',read),4,'hors de tout appel : jamais de partage')
})
test('tableau des boutiques : ses listes sont lues une seule fois pour deux appels arrivés ensemble, chacun garde son propre tableau',async()=>{
  forgetSharedReads()
  const seen=[],empty={data:[],count:0,error:null}
  const query=name=>new Proxy(function(){},{get:(_,k)=>k==='then'?((ok,no)=>{seen.push(name);return wait(2).then(()=>empty).then(ok,no)}):()=>query(name)})
  const db={from:query,rpc:query},ads=()=>seen.filter(name=>name==='scalency_catalog_inventory').length
  const open=(method,admin)=>call(method,async()=>{await wait(5);return readShopBoard(db,{id:'u'},admin)})
  const quiet=console.log;console.log=()=>{}
  try{
    const [a,b]=await Promise.all([open('GET',false),open('GET',true)])
    assert.equal(ads(),2,'les annonces sont demandées deux fois par lecture des listes (tableau et SKU), pas quatre')
    assert.notEqual(a,b);assert.notEqual(a.sales,b.sales);assert.deepEqual(a.sales,b.sales)
    assert.equal(seen.filter(name=>name==='listing_drafts').length,2,'les brouillons : une fois pour les SKU, une fois pour l’admin')
    await open('POST',false);assert.equal(ads(),4)
  }finally{console.log=quiet}
})
// Les listes sont partagées entre plusieurs appels : le calcul du tableau ne doit rien y écrire.
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const key of Object.keys(value))freeze(value[key])}return value}
test('le calcul du tableau ne modifie aucune des listes reçues',()=>{
  const recent='2026-10-20T12:30:00Z',before='2026-09-30T21:59:59.999Z'
  const example=(id,options={})=>({id,account:'test-shop',title:'Robe',order_date:recent,normalized_status:'completed',state:'shipped',items:[],...options})
  const item=(id,options={})=>({account:'a',seen_at:recent,payload:{id,account_id:'a',title:'Robe',status:'active',photo_url:'https://example.org/image.jpg',...options}})
  const completed=example('sale',{vinted_transaction_id:'tx',items:[{id:'line1',vinted_id:'new',quantity:2,title:'Robe'},{id:'line2',sku:'REF-B',title:'Veste'},{id:'line2',sku:'REF-B',title:'Veste'}]})
  const input=()=>({accounts:[{id:'a',login:'test-shop'},{id:'b',login:'other-shop'}],publicationAccounts:[{id:'p',login:'ancien'}],
    references:{ads:[{account:'a',id:'old',sku:'REF-A'}],lines:[{account:'test-shop',order:'sale',id:'line1',listing:'new',sku:'REF-A'}],manual:[{kind:'sale',account:'a',id:'pending',line:'line3',sku:'REF-C'}],drafts:[],
      products:[{id:'1',supplier_sku:'REF-A',supplier_url:'https://fr.shein.com/robe-p-123456.html'}]},
    drafts:[{id:'draft',account:'a',sku:'BRO',title:'Brouillon'}],
    inventory:[item('old',{sku:'REF-A',replaced_by:'new'}),item('new',{status:'inactive',age_days:2,views:0,favourites:3}),item('hidden',{status:'inactive'}),
      item('worn',{sold:true,sale:{state:'terminee',sold_at:before}}),{account:'b',payload:{id:'new',account_id:'b',status:'active',title:'Robe',sku:'REF-B'}}],
    jobs:[{id:'pub',account_id:'a',type:'publish',status:'done',new_item_id:'new',done_at:recent},{type:'hide',account_id:'a',item_id:'hidden',status:'done',done_at:recent},
      {id:'re',account_id:'a',type:'relist',status:'done',item_id:'old',new_item_id:'new',done_at:recent}],
    postedRefs:[{type:'job',id:'pub',account:'a',sku:'REF-A'},{type:'line',id:'line3',account:'a',sku:'REF-C',updatedAt:recent},{type:'listing',id:'new',account:'a',sku:'REF-A',updatedAt:recent}],
    listingCovers:[{account:'a',id:'old',photo:'https://example.org/vieille.jpg',sku:'REF-A'}],
    orders:[completed,{...completed,id:'duplicate'},example('pending',{state:'ready',normalized_status:'label_sent',has_label:true,items:[{id:'line3',title:'Autre'}]}),
      example('empty',{vinted_transaction_id:'tx2'}),example('cancelled',{normalized_status:'cancelled',items:[{id:'cx',sku:'REF-A'}]})]})
  const free=shopBoard(input()),frozen=shopBoard(freeze(input()))
  assert.deepEqual(frozen,free);assert.equal(frozen.sales.length,4)
})
