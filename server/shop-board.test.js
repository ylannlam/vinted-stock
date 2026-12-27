import test from 'node:test'
import assert from 'node:assert/strict'
import {PDFDocument} from 'pdf-lib'
import {shopBoard,countSalesToSend,salesSummary,localPackPrefix} from './shop-board.js'
import {preserveShopCovers} from './shop-covers.js'
import {refreshShopPage,saveListingSku} from './shop-refresh.js'
import {restrictOrderPage,salesStart} from '../src/lib/shopPeriod.js'
import {listingRows,performanceRows,printableLabel,saleBucket,sortListings,textMatch,toggleSort} from '../src/lib/shopView.js'
import {mergeLabels} from '../src/lib/batchLabels.js'

const before='2026-09-30T21:59:59.999Z'
const recent='2026-10-20T12:30:00Z'
const references={ads:[],lines:[],manual:[],drafts:[]}
const example=(id,options={})=>({id,account:'test-shop',title:'Robe',order_date:recent,normalized_status:'completed',state:'shipped',items:[],...options})
const item=(id,options={})=>({account:'a',seen_at:recent,payload:{id,account_id:'a',title:'Robe',status:'active',photo_url:'https://example.org/image.jpg',...options}})

test('saisie du SKU d’une annonce vendue : une seule référence envoyée et confirmée',async()=>{
  const writes=[]
  const db={from:()=>({
    select:()=>({in:()=>({data:[]})}),
    upsert:rows=>({select:()=>{writes.push(...rows);return {data:rows.map(({id})=>({id}))}}})
  })}
  const body={id:'123',accountId:'vt-99',sku:'  Ref-4  '}
  const ref={vinted_id:123,account_id:'vt-99',sku:'Ref-4',updated_at:recent}
  const result=await saveListingSku(db,body,async(path,options)=>{
    assert.equal(path,'items/123')
    assert.deepEqual(options,{method:'PATCH',body:{sku:'Ref-4',account_id:'vt-99'}})
    return ref
  })
  assert.deepEqual(result,{sku:'Ref-4',cachePending:false})
  assert.equal(writes[0].value.id,'123')
  assert.equal(writes[0].value.account,'vt-99')
  assert.equal(writes[0].value.sku,'Ref-4')
  for(const mismatch of [{vinted_id:'321'},{account_id:'other'},{sku:'autre'}]){
    await assert.rejects(saveListingSku(db,body,async()=>({...ref,...mismatch})),/pas confirmé/)
  }
  await assert.rejects(saveListingSku(db,body,async()=>{throw Error('Scalency indisponible')}),/indisponible/)
  assert.equal(writes.length,1)
  assert.deepEqual(await saveListingSku({},body,async()=>ref),{sku:'Ref-4',cachePending:true})
  for(const invalid of [{id:'brouillon'},{sku:'  '},{sku:'S'.repeat(201)}]){
    await assert.rejects(saveListingSku(db,{...body,...invalid},()=>assert.fail()),/Vérifie/)
  }
})

test('un SKU Scalency confirmé remplace le SKU local dans le dressing et sa vente exacte',()=>{
  const board=shopBoard({accounts:[{id:'a',login:'test-shop'},{id:'b',login:'autre'}],jobs:[],drafts:[],
    references:{...references,manual:[{kind:'listing',account:'test-shop',id:'123',line:'',sku:'LOCAL'}]},
    inventory:[item('123',{sku:'AVANT',sold:true}),{account:'b',payload:{id:'123',account_id:'b',sku:'AUTRE'}}],
    orders:[example('vendue',{items:[{id:'ligne',vinted_id:'123',sku:'AVANT'}]})],
    postedRefs:[{type:'listing',id:'123',account:'a',sku:'APRES'}]})
  const rows=listingRows(board)
  assert.equal(rows.find(r=>r.account==='test-shop').sku,'APRES')
  assert.equal(rows.find(r=>r.account==='autre').sku,'AUTRE')
  assert.equal(board.sales[0].lines[0].sku,'APRES')
  assert.equal(board.groups.find(g=>g.sku==='APRES').completed,1)
})

test('une ancienne page de références ne remplace pas une saisie plus récente',async()=>{
  const saved={type:'listing',id:'123',account:'a',sku:'NOUVEAU',updatedAt:recent}
  const key='dressing-ref:'+JSON.stringify(['listing','a','123'])
  const db={from:()=>({
    select:()=>({in:()=>({data:[{id:key,value:saved}]})}),
    update:()=>assert.fail('La référence récente doit être conservée'),
    upsert:row=>{assert.equal(row.id,'dressing-read-v1:references');return {error:null}}
  })}
  await refreshShopPage(db,'references','',true,async()=>({
    has_more:false,data:[{vinted_id:'123',account_id:'a',sku:'ANCIEN',updated_at:before}]
  }))
})

test('la date de vente à Paris détermine les résultats et le dernier curseur',()=>{
  const orders=[example('first',{order_date:salesStart}),example('old',{order_date:before,deadline:recent}),example('undated',{order_date:null}),example('after')]
  const result=restrictOrderPage({data:orders,has_more:true,next_cursor:'later'})
  assert.deepEqual(result.data.map(r=>r.id),['first','after'])
  assert.equal(result.has_more,true);assert.equal(result.next_cursor,'later')
  assert.equal(restrictOrderPage({data:[example('old',{order_date:before})],has_more:true,next_cursor:'next'}).next_cursor,null)
  assert.equal(restrictOrderPage({data:[orders[0]],has_more:true,next_cursor:'next'}).next_cursor,'next')
})

test('le SKU suit les références exactes, les quantités d’un lot et le compte de chaque annonce',()=>{
  const completed=example('sale',{vinted_transaction_id:'tx',items:[
    {id:'line1',vinted_id:'new',quantity:2,title:'Robe'},
    {id:'line2',sku:'REF-B',title:'Veste'}]})
  const dataset=shopBoard({accounts:[{id:'a',login:'test-shop'},{id:'b',login:'other-shop'}],references,drafts:[{id:'draft',account:'a',sku:'BRO',title:'Brouillon'}],
    inventory:[item('old',{sku:'REF-A',replaced_by:'new'}),item('new',{status:'inactive',age_days:2,views:0,favourites:3}),item('different',{status:'inactive'}),item('hidden',{status:'inactive'}),
      item('worn',{sold:true,sale:{state:'terminee',sold_at:before}}),
      {account:'b',payload:{id:'new',account_id:'b',status:'active',title:'Robe',sku:'REF-B'}}],
    jobs:[{id:'pub',account_id:'a',type:'publish',status:'done',new_item_id:'new',done_at:recent},{type:'hide',account_id:'a',item_id:'hidden',status:'done',done_at:recent}],
    postedRefs:[{type:'job',id:'pub',account:'a',sku:'REF-A'},{type:'line',id:'line3',account:'a',sku:'REF-C'}],
    orders:[completed,{...completed,id:'duplicate'},example('pending',{state:'ready',normalized_status:'label_sent',has_label:true,items:[{id:'line3',title:'Autre'}]}),
      example('cancelled',{normalized_status:'cancelled',items:[{id:'cx',sku:'REF-A'}]}),example('previous',{order_date:before,deadline:recent,items:[{sku:'REF-A'}]})]})
  const cards=listingRows(dataset),newCard=cards.find(r=>r.account==='test-shop'&&r.id==='new')
  assert.deepEqual([newCard.sku,newCard.state,newCard.inventory,newCard.accountId,newCard.date,newCard.views],['REF-A','sold',true,'a',recent,0])
  assert.equal(cards.find(r=>r.id==='hidden').state,'hidden')
  assert.equal(cards.find(r=>r.id==='different').state,'offline')
  assert.equal(cards.find(r=>r.id==='draft').accountId,'a')
  assert.equal(cards.find(r=>r.account==='other-shop').state,'live')
  assert.equal(dataset.sales.length,3)
  const ranked=performanceRows(dataset.groups,'test-shop')
  assert.equal(ranked.find(r=>r.sku==='REF-A').completed,2)
  assert.equal(ranked.find(r=>r.sku==='REF-B').completed,1)
  assert.equal(ranked.find(r=>r.sku==='REF-C').pending,1)
  const pending=dataset.sales.find(r=>r.id==='pending')
  assert.equal(pending.lines[0].sku,'REF-C');assert.equal(printableLabel(pending),true)
  assert.equal(saleBucket(dataset.sales.find(r=>r.id==='cancelled')),'closed')
  assert.equal(printableLabel(dataset.sales.find(r=>r.id==='sale')),false)
  assert.ok(textMatch(pending,'ref-c test-shop'))
  assert.equal(sortListings(cards,'likes')[0].id,'new')
})

test('une lecture ancienne ne réimporte pas les commandes antérieures même si la page en contient',async()=>{
  const writes=[]
  const db={from:table=>({select:()=>({eq:()=>({in:()=>({data:[]})})}),upsert(data){writes.push([table,data]);return {data:[],error:null}}})}
  const request=async(kind,{query})=>{assert.equal(kind,'orders');assert.equal(query.sort,'order_date')
    return {data:[example('current'),example('prior',{order_date:before})],has_more:true,next_cursor:'wont-be-read'}}
  assert.deepEqual(await refreshShopPage(db,'ventes','',true,request),{next:'wont-be-read',summary:{read:1,added:1,statusChanged:0,changed:1}})
  assert.deepEqual(writes[0][1].map(r=>r.remote_id),['current'])
  assert.equal(writes.length,1)
})

test('le PDF groupe les pages originales sans modifier les dimensions des bordereaux',async()=>{
  const a=await PDFDocument.create(),b=await PDFDocument.create()
  a.addPage([288,432]);a.addPage([288,432]);b.addPage([595,842])
  const merged=await PDFDocument.load(await mergeLabels([await a.save(),await b.save()],true))
  assert.deepEqual(merged.getPages().map(p=>[p.getWidth(),p.getHeight()]),[[288,432],[288,432],[595,842]])
})

test('une relecture sans photo conserve la couverture du bon compte et ne la transmet pas à un homonyme',()=>{
  const data=shopBoard({accounts:[{id:'a',login:'test-shop'},{id:'b',login:'other-shop'}],jobs:[],orders:[],drafts:[],references,
    inventory:[item('same',{photo_url:null}),{account:'b',payload:{account_id:'b',id:'same',title:'Robe',status:'active'}}],
    listingCovers:[{id:'same',account:'a',photo:'https://example.org/cover.jpg',sku:'REF-9'}]})
  const rows=listingRows(data)
  assert.equal(rows.find(r=>r.account==='test-shop').photo,'https://example.org/cover.jpg')
  assert.equal(rows.find(r=>r.account==='test-shop').sku,'REF-9')
  assert.equal(rows.find(r=>r.account==='other-shop').photo,null)
})

test('une fiche détaillée complète un index sans photos et une relecture réutilise cette image',async()=>{
  const saved=new Map(),calls=[]
  const db={from:()=>({select:()=>({in:(_column,keys)=>({data:keys.filter(k=>saved.has(k)).map(k=>({id:k,value:saved.get(k)}))})}),
    upsert:rows=>{for(const r of rows)saved.set(r.id,r.value);return {data:[]}}})}
  const request=async(path,options)=>{calls.push([path,options.query.account_id]);return {account_id:'a',id:'19',photos:['https://example.org/photo.jpg']}}
  const entry={account_id:'a',id:'19'}
  assert.equal((await preserveShopCovers(db,[{...entry}],request,recent))[0].photo_url,'https://example.org/photo.jpg')
  assert.equal((await preserveShopCovers(db,[{...entry}],request,recent))[0].photo_url,'https://example.org/photo.jpg')
  assert.deepEqual(calls,[['items/19','a']])
})

test('un retrait confirmé conserve l’annonce hors ligne après une lecture abrégée',()=>{
  const data=shopBoard({accounts:[{id:'a',login:'test-shop'}],jobs:[],orders:[],drafts:[],references,
    inventory:[item('retired'),item('restored',{updated_at:'2026-11-10T12:00:00Z'})],
    listingCovers:['retired','restored'].map(id=>({id,account:'a',deletedAt:recent}))})
  const rows=listingRows(data)
  assert.equal(rows.find(r=>r.id==='retired').state,'offline')
  assert.equal(rows.find(r=>r.id==='restored').state,'live')
})

test('les publications historiques et les ventes par pseudo figurent sous le même compte',()=>{
  const historical='account-archived'
  const result=shopBoard({
    accounts:[{id:'b',login:'boutique-actuelle'}],
    publicationAccounts:[{id:historical,login:'ancienne-boutique'},{id:'b',login:'ancien-pseudo'}],
    inventory:[{account:'b',payload:{id:'22',account_id:'b',status:'active',title:'Manteau'}}],
    jobs:[{id:'job1',type:'publish',status:'done',account_id:historical,new_item_id:'11',done_at:recent}],
    orders:[example('vente',{account:'ancienne-boutique',items:[{id:'line1',vinted_id:'11',title:'Robe'}]})],
    drafts:[{id:'draft',account:historical}],
    references:{...references,drafts:[{id:'12',account:historical,sku:'TEST-12',published:recent}],
      manual:[{kind:'listing',id:'11',account:historical,line:'',sku:'TEST-11'}]}
  })
  const rows=listingRows(result)
  assert.deepEqual([...new Set(rows.map(r=>r.account))].sort(),['ancienne-boutique','boutique-actuelle'])
  assert.equal(rows.filter(r=>r.account==='ancienne-boutique'&&r.state!=='draft').length,2)
  assert.equal(result.drafts[0].accountId,historical)
  assert.equal(result.sales[0].lines[0].sku,'TEST-11')
  assert.equal(result.groups.find(g=>g.sku==='TEST-11').completed,1)
})

test('un article au point relais compte dès la commande et une seule fois après sa clôture',()=>{
  const accounts=[{id:'a',login:'boutique'},{id:'b',login:'autre'}]
  const order=(id,account,status,date,quantity)=>example(id,{account,order_date:date,normalized_status:status,status_updated_at:date,
    items:[{id:id+'-line',sku:'REF-TEST',quantity}],vinted_transaction_id:id})
  const pending=order('parcel','boutique','ready_for_pickup','2026-11-03',1)
  const previous=order('paid','boutique','completed','2026-10-14',2)
  const other=order('other','autre','shipped','2026-11-04',1)
  const cancelled=order('cancel','boutique','cancelled','2026-11-20',4)
  const returned=order('return','boutique','refunded','2026-11-23',1)
  function summary(orders,account){
    const board=shopBoard({accounts,inventory:[],jobs:[],drafts:[],postedRefs:[],references,orders})
    const [row]=performanceRows(board.groups,account)
    return [row.sold,row.completed,row.pending,row.lastSale]
  }
  const orders=[previous,pending,other,cancelled,returned]
  assert.deepEqual(summary(orders,'boutique'),[3,2,1,'2026-11-03'])
  assert.deepEqual(summary(orders,''),[4,2,2,'2026-11-04'])
  const finalized={...pending,normalized_status:'completed',status_updated_at:'2026-11-17'}
  assert.deepEqual(summary([...orders,finalized],'boutique'),[3,3,0,'2026-11-03'])
})

test('une annonce vendue du dressing garde son statut quand le relevé abrégé omet la vente',()=>{
  const accounts=[{id:'a',login:'test-shop'},{id:'b',login:'autre'}]
  const covers=['cancel','unlinked','cleared'].map(id=>({account:'a',id,sale:{state:'en_cours',sold_at:recent}}))
  covers[1].sale={state:'vendue',sold_at:null}
  const inventory=[item('cancel',{sold:false}),item('unlinked',{sold:false}),item('cleared',{sold:false,sale:null}),
    {account:'b',payload:{account_id:'b',id:'cancel',status:'active',sold:false}},item('real',{sold:true})]
  const orders=[example('prior',{normalized_status:'cancelled',items:[{id:'cancel-line',title:'Robe'}]}),
    example('paid',{items:[{id:'paid-line',vinted_id:'real',sku:'REF-REAL'}]})]
  const refs={...references,lines:[{id:'cancel-line',order:'prior',account:'test-shop',listing:'cancel'}]}
  const board=shopBoard({accounts,inventory,orders,references:refs,listingCovers:covers,drafts:[],jobs:[]})
  const sold=listingRows(board).filter(r=>r.dressingSold)
  assert.deepEqual(sold.map(r=>r.id).sort(),['cancel','real','unlinked'])
  assert.equal(sold.find(r=>r.id==='cancel').orderInfo.status,'cancelled')
  assert.equal(sold.find(r=>r.id==='unlinked').orderInfo,undefined)
  assert.deepEqual(board.groups.flatMap(g=>g.sales).map(r=>r.id),['paid'])
})

test('les lectures détaillées du dressing enregistrent et peuvent effacer le signal de vente',async()=>{
  const saved=new Map()
  const db={from:()=>({select:()=>({in:(_column,keys)=>({data:keys.filter(k=>saved.has(k)).map(k=>({id:k,value:saved.get(k)}))})}),
    upsert:rows=>{for(const r of rows)saved.set(r.id,r.value);return {data:[]}}})}
  const data={id:'clothing',account_id:'a',status:'inactive',sold:false,photo_url:'https://example.org/item.jpg'}
  const sale={state:'vendue',transaction_id:null,sold_at:null}
  const request=async()=>({...data,sold:true,sale})
  await preserveShopCovers(db,[{...data}],request,recent)
  assert.deepEqual([...saved.values()][0].sale,sale)
  await preserveShopCovers(db,[{...data}],request,recent)
  assert.deepEqual([...saved.values()][0].sale,sale)
  await preserveShopCovers(db,[{...data,sale:null}],request,recent)
  assert.equal([...saved.values()][0].sale,null)
})

test('les références d’une seule ligne de vente et celles de l’annonce respectent leur date',()=>{
  const input={accounts:[{id:'a',login:'test-shop'}],inventory:[],jobs:[],drafts:[],references,orders:[
    example('vendue',{items:[{id:'l1',vinted_id:'123'},{id:'l2',vinted_id:'123'}]})]}
  const postedRefs=[{type:'listing',id:'123',account:'a',sku:'ARTICLE',updatedAt:recent},{type:'line',id:'l1',account:'a',sku:'PIECE',updatedAt:'2026-11-10'}]
  assert.deepEqual(shopBoard({...input,postedRefs}).sales[0].lines.map(l=>l.sku),['PIECE','ARTICLE'])
  postedRefs[0].updatedAt='2026-11-12'
  assert.deepEqual(shopBoard({...input,postedRefs}).sales[0].lines.map(l=>l.sku),['ARTICLE','ARTICLE'])
})

test('une commande sans lignes reprend le titre, la photo et le SKU de la seule annonce reliée à sa transaction',async()=>{
  const {scalencyPurchaseCart}=await import('../src/lib/scalencyPurchaseCart.js')
  const sold=(id,tx,options={})=>({...item(id,{title:'Robe verte',sku:'REF-V',sale:{transaction_id:tx,state:'en_cours',sold_at:recent},...options}),listed_size:'M',emplacement:'B3'})
  const open=(id,tx)=>example(id,{vinted_transaction_id:tx,title:'Commande Vinted',normalized_status:'payment_received',state:'to_order'})
  const board=shopBoard({accounts:[{id:'a',login:'test-shop'},{id:'b',login:'autre'}],jobs:[],drafts:[],references,
    inventory:[sold('555','tx-1'),sold('601','tx-2'),sold('602','tx-2'),{account:'b',payload:{id:'700',account_id:'b',title:'Autre compte',sku:'REF-X',sale:{transaction_id:'tx-3',state:'en_cours'}}}],
    orders:[open('seule','tx-1'),open('deux','tx-2'),open('ailleurs','tx-3')]})
  const [one,two,other]=['seule','deux','ailleurs'].map(id=>board.sales.find(s=>s.id===id))
  assert.deepEqual(one.lines,[])
  assert.deepEqual(one.article,{listing:'555',title:'Robe verte',sku:'REF-V',photo:'https://example.org/image.jpg',size:'M',location:'B3',quantity:null})
  // Deux annonces sur la transaction, ou annonce d’un autre compte : rien n’est deviné.
  assert.equal(two.article,undefined);assert.equal(other.article,undefined)
  // La quantité reste à vérifier : le panier ne compte pas cette vente, il la signale.
  const cart=scalencyPurchaseCart(board.sales,'2026-10-21')
  assert.equal(cart.units,0);assert.deepEqual(cart.incomplete.map(s=>s.id).sort(),['ailleurs','deux','seule'])
  assert.equal(board.groups.find(g=>g.sku==='REF-V').pending,3)
})

test('l’accueil compte les ventes à envoyer comme l’écran Ventes : une fois par transaction, dernière version',()=>{
  const order=(id,patch={})=>({id,account:'vt-1',vinted_transaction_id:'tx-'+id,order_date:'2026-12-10T10:00:00Z',normalized_status:'label_sent',state:'to_order',items:[{id:'l'}],...patch})
  const orders=[order('a'),
    // Même transaction vue sous le pseudo : comptée une seule fois.
    order('a2',{account:'vendeur',vinted_transaction_id:'tx-a'}),
    // Ancienne version ouverte puis version annulée plus récente : plus à envoyer.
    order('b',{status_updated_at:'2026-12-10T10:00:00Z'}),order('b',{status_updated_at:'2026-12-11T10:00:00Z',normalized_status:'cancelled',state:'cancelled'}),
    order('c',{normalized_status:'shipped',state:'shipped'}),
    // Article inconnu de Scalency : la vente reste à envoyer.
    order('d',{normalized_status:null,state:'unknown_product'}),
    order('vieux',{order_date:'2026-09-01T10:00:00Z'})]
  assert.equal(countSalesToSend([{remote_id:'vt-1',login:'vendeur'}],orders),2)
})

test('l’accueil réunit une transaction vue sous l’identifiant et sous le pseudo d’un ancien compte de publication',()=>{
  const o=account=>({id:'1',account,vinted_transaction_id:'tx',order_date:'2026-12-10T10:00:00Z',normalized_status:'label_sent',state:'to_order',items:[{id:'l'}]})
  assert.equal(countSalesToSend([],[o('vt-9'),o('ancien')],[{id:'vt-9',login:'ancien'}]),1)
})

test('l’accueil ne compte pas une vente dont la ligne répétée est d’abord annulée, comme l’écran Ventes',()=>{
  const o={id:'1',account:'a',order_date:'2026-12-10T10:00:00Z',normalized_status:'label_sent',state:'to_order',items:[{id:'l',state:'cancelled'},{id:'l',state:'ready'}]}
  assert.equal(countSalesToSend([],[o]),0)
})

test('tri du dressing sur plusieurs critères : les annonces bien placées sur chacun passent devant',()=>{
  const day=n=>new Date(Date.parse('2026-12-01T00:00:00Z')+n*86400000).toISOString()
  const rows=[
    {id:'a',favourites:100,views:10,price:20,date:day(1)},   // beaucoup de favoris, peu de vues
    {id:'b',favourites:60,views:500,price:30,date:day(2)},   // bien placée sur les deux
    {id:'c',favourites:5,views:900,price:50,date:day(3)},    // beaucoup de vues, peu de favoris
    {id:'d',favourites:null,views:null,price:null,date:day(4)}, // pas encore lue : dernière place sur les chiffres
    {id:'e',favourites:60,views:500,price:10,date:day(5)}]   // ex æquo avec b, plus récente
  const order=sort=>sortListings(rows,sort).map(r=>r.id).join('')
  // Un seul critère : comme avant, en texte ou en liste.
  assert.equal(order('likes'),'aebcd');assert.equal(order(['likes']),'aebcd')
  assert.equal(order('views'),'cebad');assert.equal(order('price'),'cbaed');assert.equal(order('recent'),'edcba')
  assert.equal(order('inconnu'),'edcba');assert.equal(order([]),'edcba')
  // Favoris + vues : places a=0+3, b=1+1, c=3+0, d=4+4, e=1+1 → e et b devant (2), puis c et a (3, la plus récente d'abord), d dernière.
  assert.equal(order(['likes','views']),'ebcad')
  assert.equal(order(['views','likes']),'ebcad','l’ordre des coches ne change rien')
  assert.equal(order(['likes','likes','views','inconnu']),'ebcad','un critère répété ou inconnu ne compte pas')
  // Favoris + vues + prix : a=0+3+2, b=1+1+1, c=3+0+0, d=4+4+4, e=1+1+3 → b et c (3), puis a et e (5).
  assert.equal(order(['likes','views','price']),'cbead')
  assert.equal(rows.map(r=>r.id).join(''),'abcde','la liste reçue n’est pas modifiée')
  // Cocher, décocher : toujours au moins un critère.
  assert.deepEqual(toggleSort(['recent'],'likes'),['recent','likes'])
  assert.deepEqual(toggleSort(['recent','likes'],'recent'),['likes'])
  assert.deepEqual(toggleSort(['likes'],'likes'),['likes'])
})
test('27/12/2026 : une annonce masquée par Vinted est « Masquée », pas « Hors ligne » ; en ligne ou vendue, elle garde son état',()=>{
  const dataset=shopBoard({accounts:[{id:'a',login:'test-shop'}],references,drafts:[],jobs:[],orders:[],hiddenItems:['11','12','13','99'],
    inventory:[item('11',{status:'inactive'}),item('12',{status:'active'}),item('13',{status:'inactive',sold:true}),item('14',{status:'inactive'})]})
  const state=id=>listingRows(dataset).find(r=>r.id===id).state
  assert.deepEqual(['11','12','13','14'].map(state),['hidden','live','sold','offline'])
})
test('la liste des annonces masquées est lue chez Scalency au plus toutes les 15 minutes, sans jamais arrêter le dressing',async()=>{
  const rows=new Map(),calls=[]
  const db={from:()=>({select:()=>({eq:(_c,id)=>({maybeSingle:async()=>({data:rows.has(id)?{value:rows.get(id)}:null,error:null})})}),
    upsert:async row=>{rows.set(row.id,row.value);return {error:null}}})}
  const cases=list=>async path=>{calls.push(path);return {data:list.map(([id,item_id,status])=>({id,item_id,status})),settings:{}}}
  const first=await refreshShopPage(db,'masquees','',false,cases([[1,'300','to_validate'],[2,'100','waiting_agent'],[3,'200','done'],[4,'300','failed'],[5,'pas un numéro','to_validate']]))
  assert.deepEqual(first,{next:null,summary:{changed:1}})
  assert.deepEqual(calls,['listing-guard'])
  assert.deepEqual(rows.get('dressing-hidden-v1').items,['100','300'],'un cas démasqué (« done ») n’est plus masqué ; chaque annonce une seule fois')
  assert.deepEqual(await refreshShopPage(db,'masquees','',false,cases([])),{next:null,skipped:true},'moins de 15 minutes : aucune demande')
  assert.equal(calls.length,1)
  assert.deepEqual(await refreshShopPage(db,'masquees','',true,cases([[2,'100','waiting_agent'],[1,'300','to_validate']])),{next:null,summary:{changed:0}},'« Actualiser » relit ; même liste : rien de changé')
  rows.get('dressing-hidden-v1').at=new Date(Date.now()-16*60000).toISOString()
  assert.deepEqual(await refreshShopPage(db,'masquees','',false,cases([[2,'100','waiting_agent']])),{next:null,summary:{changed:1}})
  assert.deepEqual(rows.get('dressing-hidden-v1').items,['100'])
  // Scalency en panne : le passage continue, l'ancienne liste reste.
  const quiet=console.warn;console.warn=()=>{}
  try{assert.deepEqual(await refreshShopPage(db,'masquees','',true,async()=>{throw new Error('panne')}),{next:null,skipped:true})}finally{console.warn=quiet}
  assert.deepEqual(rows.get('dressing-hidden-v1').items,['100'])
  await assert.rejects(refreshShopPage(db,'masquees','suite',false,cases([])),/invalide/,'cette liste n’a qu’une page')
})
test('une référence déjà connue avec le même SKU est retrouvée et n’est pas réécrite',async()=>{
  const key='dressing-ref:'+JSON.stringify(['listing','a','123'])
  let asked
  const db={from:()=>({
    select:()=>({in:(_column,keys)=>{asked=keys;return {data:[{id:key,value:{type:'listing',id:'123',account:'a',sku:'REF',updatedAt:before}}]}}}),
    update:()=>assert.fail('Un SKU inchangé ne doit rien écrire'),
    upsert:row=>{assert.equal(row.id,'dressing-read-v1:references');return {error:null}}
  })}
  const page=await refreshShopPage(db,'references','',true,async()=>({has_more:false,data:[{vinted_id:'123',account_id:'a',sku:'REF',updated_at:recent}]}))
  assert.deepEqual(page.summary,{changed:0})
  // Les guillemets de l’identifiant sont protégés, sinon le filtre ne retrouve aucune ligne en base.
  assert.deepEqual(asked,['dressing-ref:[\\"listing\\",\\"a\\",\\"123\\"]'])
})

test('l’accueil sépare à emballer, en retard et sans bordereau, sans les colis déjà emballés, les plus pressés d’abord',()=>{
  const now=Date.parse('2026-12-22T10:00:00Z'),sale=(id,deadline,patch={})=>({id,account:'a',title:'Robe '+id,deadline,has_label:'true',items:[{id:'l'+id,thumbnail:'https://images1.vinted.net/'+id+'.jpg'}],...patch})
  const rows=[sale('tard','2026-12-26T10:00:00Z'),sale('retard','2026-12-20T10:00:00Z'),sale('sans','2026-12-21T10:00:00Z',{has_label:'false'}),
    sale('emballee','2026-12-19T10:00:00Z',{packed_at:'2026-12-18T10:00:00Z'}),sale('ici','2026-12-19T10:00:00Z'),sale('nodate',null)]
  const r=salesSummary(rows,[{id:localPackPrefix+'ici'}],now)
  assert.deepEqual([r.total,r.pack,r.waiting,r.late],[6,3,1,1])
  assert.deepEqual(r.next.map(x=>x.id),['retard','tard','nodate'])
  assert.equal(salesSummary(Array.from({length:8},(_,i)=>sale('n'+i,'2026-12-26T10:00:00Z')),[],now).next.length,5)
})
