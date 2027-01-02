import test from 'node:test'
import assert from 'node:assert/strict'
import {PDFDocument} from 'pdf-lib'
import {nextParcel,arrivalInfo,arrivalMap,deadlineInfo,dressMissing,labelNote,markPacked,packFailure,packGroups,packStage,sortByRack,stalledSale} from '../src/lib/packing.js'
import {mergeLabels} from '../src/lib/batchLabels.js'
import {saleArrivals} from './shein-sales.js'

const now=Date.parse('2026-12-21T19:00:00Z') // 20 h à Paris
test('échéance d’envoi : retard, aujourd’hui, demain, plus tard, en heure de Paris',()=>{
  const at=d=>deadlineInfo(d,now)
  assert.equal(at('2026-12-21T22:30:00Z').label,'À envoyer aujourd’hui avant 23:30')
  assert.deepEqual([at('2026-12-21T17:00:00Z').tone,at('2026-12-19T17:00:00Z').label],['late','En retard de 2 jours'])
  assert.equal(at('2026-12-21T23:30:00Z').days,1) // 0 h 30 le 22 à Paris
  assert.deepEqual([at('2026-12-28T10:00:00Z').soon,at(null).soon,at('2026-12-21').tone],[false,false,'today'])
})
test('liste à emballer : par urgence, ou par allée en suivant l’ordre des rayons',()=>{
  const row=(id,deadline,location)=>({id,deadline,lines:[{id:'l',sku:'S',location}]})
  const rows=[row('a','2026-12-19T17:00:00Z','B10'),row('b','2026-12-21T22:30:00Z',''),row('c','2026-12-22T17:00:00Z','B3'),row('d','2026-12-28T17:00:00Z','A2'),row('e',null,'B3')]
  const seen=(list,sort,arrivals)=>packGroups(list,sort,arrivals,now).map(g=>g.title+':'+g.rows.map(r=>r.id))
  assert.deepEqual(seen(rows,'due'),['En retard:a','À envoyer aujourd’hui:b','À envoyer d’ici demain:c','Plus tard:d','Date limite inconnue:e'])
  // B3 avant B10, et le rayon noté à la réception du colis passe avant celui de la fiche.
  assert.deepEqual(seen(sortByRack(rows),'place'),['Allée A:d','Allée B:c,e,a','Rayon inconnu:b'])
  const arrivals=arrivalMap([{sale:'b',sale_line:'l',state:'arrived',location:'C1'}])
  assert.deepEqual(seen(sortByRack(rows,arrivals),'place',arrivals),['Allée A:d','Allée B:c,e,a','Allée C:b'])
  assert.deepEqual(seen(rows,'recent'),[':a,b,c,d,e'])
})
test('étape d’un colis : emballé ici ou chez Scalency, sinon selon le bordereau',()=>{
  assert.deepEqual([{hasLabel:true},{hasLabel:true,printed:'x'},{hasLabel:true,localPacked:'x'},{packed:'x'},{}].map(r=>packStage(r)),['pack','pack','packed','packed','waiting'])
  assert.equal(packStage({hasLabel:true,localPacked:'x'},false),'pack')
})
test('arrivée des robes : un lot incomplet n’est jamais dit livré, un achat introuvable ne dit pas « pas acheté »',()=>{
  const row={id:'v1',lines:[{id:'a',sku:'S1'},{id:'b',sku:'S2'},{id:'c',sku:'S3',state:'cancelled'}]}
  const map=(...r)=>arrivalMap(r.map(([sale_line,state])=>({sale:'v1',sale_line,state})))
  assert.equal(arrivalInfo(row,map(['a','arrived'])).label,'1 robe livrée sur 2')
  assert.equal(arrivalInfo(row,map(['a','arrived'],['b','transit'])).state,'transit')
  assert.equal(arrivalInfo(row,map(['a','arrived'],['b','arrived'])).state,'arrived')
  assert.deepEqual(arrivalInfo(row,map(['a','arrived'],['b','returned'])),{state:'returned',label:'1 robe renvoyée à SHEIN sur 2'})
  assert.equal(arrivalInfo(row,map()).label,'Achat SHEIN non retrouvé')
  assert.equal(arrivalInfo(row,null),null)
})
test('achats rapprochés : livré, en route, et jamais un article retourné ou remboursé',()=>{
  const item=(status,status_text)=>({status,status_text,order_ref:'G1'}),sale=n=>[{sale:n,sale_line:n}]
  const m={items:new Map([['1',item('delivered','Livré')],['2',item('shipped','Expédié')],['3',item('delivered','Retour en cours')],['4',item('refunded','Remboursé')]]),
    matches:new Map([['1',sale('a')],['2',sale('b')],['3',sale('c')],['4',sale('d')]])}
  assert.deepEqual(saleArrivals(m).map(r=>[r.sale,r.state]),[['a','arrived'],['b','transit']])
})
test('texte sous le bordereau : compte, taille, emplacement, article et SKU, sans les lignes annulées',async()=>{
  const row={id:'v1',account:'clea',lines:[{id:'a',title:'Robe 💙 rouge',size:'XL',sku:'S1',location:'B3'},{id:'b',title:'Annulée',state:'cancelled',sku:'S9'}]}
  assert.deepEqual(labelNote(row),['clea · Taille XL · Empl. B3','Robe 💙 rouge','SKU S1'])
  const source=await PDFDocument.create();source.addPage([283,425]).drawText('x');source.addPage([283,425]).drawText('y')
  const bytes=await source.save(),out=await PDFDocument.load(await mergeLabels([bytes,bytes],true,[labelNote(row),labelNote(row)]))
  assert.deepEqual(out.getPages().map(p=>[p.getWidth(),p.getHeight()]),Array(4).fill([283,425]))
  assert.equal((await PDFDocument.load(await mergeLabels([bytes],true))).getPageCount(),2)
})
test('emballage en lot : un refus n’arrête pas les autres et nomme la vente en cause',async()=>{
  const rows=['1','2','3','4'].map(id=>({id,title:'Robe '+id,lines:[]})),sent=[],done=[]
  const send=async(action,fields)=>{sent.push([action,fields.id,fields.label===true]);if(fields.id==='2')throw Error('refus');return {local:fields.id==='3'}}
  const r=await markPacked(rows,true,{send,printed:true,onDone:row=>done.push(row.id)})
  assert.deepEqual([sent.length,done.sort(),r.local],[4,['1','3','4'],1])
  assert.equal(packFailure(r.failed,true),'1 vente non marquée emballée : Robe 2 (refus)')
  assert.equal(sent.every(s=>s[2]),true)
})
test('emballer puis remettre à emballer : noté sur Stock Vinted quand Scalency refuse, jamais effacé si Scalency l’a emballé',async()=>{
  const {scalencyHandler}=await import('./scalency-workspace.js')
  const calls=[],writes=[],order={id:'ag-1',account:'clea',order_date:'2026-12-20',normalized_status:'label_sent',items:[{id:'l1',title:'Robe'}],printed_at:null,packed_at:null}
  const chain=table=>new Proxy(()=>{},{get:(_,name)=>name==='then'?resolve=>resolve({data:[],error:null}):(...args)=>{if(['upsert','delete','insert'].includes(name)||name==='eq'&&table==='scalency_settings')writes.push([table,name,args[0]?.id||args[1]]);return chain(table)}})
  const db={from:chain,rpc:async()=>({data:[],error:null})},before=globalThis.fetch,key=process.env.SCALENCY_API_KEY
  process.env.SCALENCY_API_KEY='test'
  globalThis.fetch=async(url,o={})=>{
    const path=new URL(url).pathname;calls.push((o.method||'GET')+' '+path.replace(/.*orders/,'orders'))
    return path.endsWith('/pack')?new Response(JSON.stringify({error:refusal.body}),{status:refusal.status,headers:{'Content-Type':'application/json'}})
      :new Response(JSON.stringify(path.endsWith('/printed')?{}:order),{status:200,headers:{'Content-Type':'application/json'}})}
  const refusal={status:409,body:{message:'Articles pas réservés en stock'}}
  const send=body=>scalencyHandler({method:'POST',query:{},body},{json:r=>r},{db,user:{id:'u'},role:'stock'})
  const marked=()=>writes.filter(w=>w[0]==='scalency_settings').map(w=>w[1]+' '+(w[2]||'')).join()
  try{
    assert.deepEqual(await send({action:'pack',id:'ag-1',confirmed:true}),{packed:true,local:true})
    assert.match(marked(),/upsert local-packed:ag-1/)
    assert.equal(calls.some(c=>c.endsWith('/label/printed')),false) // emballée sans impression : le bordereau n'est pas noté imprimé
    await send({action:'pack',id:'ag-1',label:true});assert.ok(calls.some(c=>c.endsWith('/label/printed')))
    // La fiche de vente confirme pièce par pièce : elle était toujours refusée.
    assert.equal((await send({action:'pack',id:'ag-1',checks:{l1:'visual'}})).local,true)
    await assert.rejects(send({action:'pack',id:'ag-1'}),/Vérifie chaque pièce/)
    // 25/12/2026 : Scalency change le texte de son refus : l'impression marque quand même la vente emballée.
    Object.assign(refusal,{status:409,body:{code:'conflit',message:'Cette vente n’est pas prête à être emballée.'}})
    assert.deepEqual(await send({action:'pack',id:'ag-1',label:true}),{packed:true,local:true})
    // Accès refusé ou limite : l'erreur remonte, rien n'est noté à la place de Scalency.
    Object.assign(refusal,{status:403,body:{code:'acces_refuse',message:'Action non permise.'}})
    await assert.rejects(send({action:'pack',id:'ag-1',confirmed:true}),/non permise/)
    Object.assign(refusal,{status:409,body:{message:'Articles pas réservés en stock'}})
    writes.length=0
    assert.deepEqual(await send({action:'unpack',id:'ag-1'}),{packed:false});assert.match(marked(),/delete .*eq local-packed:ag-1/)
    order.packed_at='2026-12-21T10:00:00Z';writes.length=0
    await assert.rejects(send({action:'unpack',id:'ag-1'}),/dans Scalency/);assert.equal(marked(),'')
  }finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
})

test('robe pas encore là : l’impression ne la fait pas sortir des achats ; sans SKU, le site ne se prononce pas',()=>{
  const row=(line={})=>({id:'v1',lines:[{id:'a',sku:'S1',size:'M',...line}]}),map=state=>arrivalMap(state?[{sale:'v1',sale_line:'a',state}]:[])
  assert.deepEqual(['arrived','transit','ordered','returned',null].map(s=>dressMissing(row(),map(s))),[false,true,true,true,true])
  assert.equal(dressMissing(row({sku:null}),map()),false);assert.equal(dressMissing(row({size:''}),map()),false);assert.equal(dressMissing(row(),null),false,'achats illisibles')
})
test('limite Scalency : un gros lot attend puis reprend, un refus métier n’est pas répété',async()=>{
  let n=0;const waits=[],limited=()=>Object.assign(Error('limite'),{retryAfterSeconds:20})
  const r=await markPacked([{id:'1',lines:[]}],true,{send:async()=>{if(++n<3)throw limited();return {}},wait:async s=>{waits.push(s)}})
  assert.deepEqual([r.failed.length,n,waits],[0,3,[21,21]])
  n=0;const refused=await markPacked([{id:'1',lines:[]}],true,{send:async()=>{n++;throw Error('refus')},wait:async()=>{}})
  assert.deepEqual([refused.failed.length,n],[1,1])
})

test('ventes : le bouton principal va au colis dont la robe est là, jamais à une robe pas encore achetée',()=>{
  const sale=(id,sku,hasLabel=true)=>({id,hasLabel,lines:[{id:'1',sku,size:'M'}]})
  const rows=[sale('sans-sku',''),sale('en-route','sz1'),sale('livree','sz2'),sale('livree-sans-bordereau','sz3',false)]
  const arrivals=arrivalMap([{sale:'en-route',sale_line:'1',state:'transit'},{sale:'livree',sale_line:'1',state:'arrived'},{sale:'livree-sans-bordereau',sale_line:'1',state:'arrived'}])
  assert.equal(nextParcel(rows,arrivals).id,'livree')
  assert.equal(nextParcel(rows.slice(0,2),arrivals).id,'sans-sku')
  assert.equal(nextParcel(rows.slice(1,2),arrivals),null,'aucune robe là : aucun bouton mis en avant')
  assert.equal(nextParcel(rows,null).id,'sans-sku','arrivées pas lues : comme avant, la plus urgente')
})

// 25/12/2026, vrai cas : vente payée le 02/12, toujours « paiement reçu » sans bordereau ni date limite le 25/12.
test('vente payée depuis plus d’une semaine sans bordereau ni date limite : à vérifier sur Vinted',()=>{
  const paid={id:'s',status:'payment_received',state:'to_order',date:'2026-12-02T18:30:00Z',hasLabel:false,deadline:null,lines:[]}
  assert.deepEqual(stalledSale(paid,'2026-12-25'),{days:23})
  assert.equal(stalledSale(paid,'2026-12-09'),null,'sept jours : Vinted peut encore donner le bordereau')
  assert.deepEqual(stalledSale(paid,'2026-12-10'),{days:8})
  assert.equal(stalledSale({...paid,hasLabel:true},'2026-12-25'),null,'bordereau prêt : vente normale')
  assert.equal(stalledSale({...paid,deadline:'2026-12-08T09:00:00Z'},'2026-12-25'),null,'date limite connue : c’est un retard, pas une vente bloquée')
  assert.equal(stalledSale({...paid,packed:'2026-12-03T10:00:00Z'},'2026-12-25'),null);assert.equal(stalledSale({...paid,localPacked:true},'2026-12-25'),null)
  assert.equal(stalledSale({...paid,date:null},'2026-12-25'),null,'date de vente inconnue : rien n’est affirmé')
  // 23 h 30 à Paris le 2 décembre : le jour compté est celui de Paris.
  assert.deepEqual(stalledSale({...paid,date:'2026-12-02T22:30:00Z'},'2026-12-10'),{days:8})
  assert.equal(stalledSale({...paid,date:'2026-12-02T23:30:00Z'},'2026-12-10'),null,'déjà le 3 décembre à Paris')
})

test('écran Ventes : une vente bloquée sans bordereau est dite « à vérifier sur Vinted », une vente récente non',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/PackingRow.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'}})
  const mod=new Module(source);mod.require=require;mod._compile(compiled.outputFiles[0].text,source)
  const ago=days=>new Date(Date.now()-days*86400000).toISOString()
  const row=more=>({id:'v1',account:'lola',accountId:'7',title:'Souris sans fil',status:'payment_received',state:'to_order',label:'Paiement reçu',hasLabel:false,deadline:null,date:ago(22),lines:[],amount:12,currency:'EUR',...more})
  const html=r=>renderToStaticMarkup(React.createElement(mod.exports.default,{row:r,lines:[{id:'l',title:r.title}],arrivals:null,checked:false,busy:false,main:false,racks:false,onToggle(){},onPhoto(){},onPrint(){},onMark(){}}))
  const stalled=html(row())
  assert.match(stalled,/À vérifier sur Vinted/);assert.match(stalled,/Payée il y a 2[123] jours, toujours sans bordereau ni date limite/)
  assert.doesNotMatch(stalled,/Date limite inconnue|bordereau pas encore disponible/)
  const fresh=html(row({date:ago(2)}))
  assert.match(fresh,/Date limite inconnue/);assert.match(fresh,/Paiement reçu · bordereau pas encore disponible/);assert.doesNotMatch(fresh,/À vérifier sur Vinted/)
  // Bordereau prêt : la vente garde son affichage habituel, même ancienne.
  const ready=html(row({hasLabel:true,deadline:ago(-2)}))
  assert.doesNotMatch(ready,/À vérifier sur Vinted/);assert.match(ready,/>Imprimer</)
})

test('écran Ventes : la robe au panier SHEIN est dite « dans ton panier », la robe sortie du panier a son bouton',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/PackingRow.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'}})
  const mod=new Module(source);mod.require=require;mod._compile(compiled.outputFiles[0].text,source)
  const r={id:'v1',account:'lola',accountId:'7',title:'Haut',status:'label_sent',state:'to_order',hasLabel:true,deadline:new Date(Date.now()+2*86400000).toISOString(),date:new Date(Date.now()-86400000).toISOString(),amount:12,currency:'EUR'}
  const lines=[{id:'l1',title:'Haut',sku:'sz2607130013323522223362',size:'XL',quantity:1}],key=JSON.stringify(['7','v1','l1'])
  const html=(memo,arrivals=new Map())=>renderToStaticMarkup(React.createElement(mod.exports.default,{row:{...r,lines},lines,arrivals,checked:false,busy:false,main:false,racks:false,onToggle(){},onPhoto(){},onPrint(){},onMark(){},
    cart:{paused:false,seen_at:new Date().toISOString(),lines:memo?{[key]:memo}:{}},cartBusy:false,onCart(){}}))
  const inCart=html({status:'in_cart'})
  assert.match(inCart,/Dans ton panier SHEIN/);assert.doesNotMatch(inCart,/Achat SHEIN non retrouvé/);assert.doesNotMatch(inCart,/au panier</)
  const gone=html({status:'gone'})
  assert.match(gone,/Sortie du panier : payée ou retirée/);assert.match(gone,/>Remettre au panier</)
  // Sans mémoire du robot, la vente garde son étiquette habituelle.
  assert.match(html(null),/Achat SHEIN non retrouvé/)
  // Robe déjà commandée : seule l'étiquette de l'achat compte.
  const ordered=html({status:'gone'},new Map([['v1|l1',{sale:'v1',sale_line:'l1',state:'ordered'}]]))
  assert.match(ordered,/Commandée chez SHEIN/);assert.doesNotMatch(ordered,/Remettre au panier/)
})

test('31/12/2026 : la date limite s’écrit telle quelle, sans « en retard » ; « à commander » ne compte que les ventes sans achat',async()=>{
  const {dueText,toBuy,arrivalMap}=await import('../src/lib/packing.js')
  assert.equal(dueText('2026-12-19T16:40:00Z'),'À envoyer avant le sam. 19 déc. à 17:40')
  assert.equal(dueText('2026-12-19'),'À envoyer avant le sam. 19 déc.')
  assert.equal(dueText(null),'Date limite inconnue')
  const sale=(id,more={})=>({id,account:'lola',hasLabel:true,date:'2026-12-18T10:00:00Z',deadline:'2026-12-28T20:00:00Z',lines:[{id:1,title:'Robe',sku:'sz1',size:'M'}],...more})
  const arrivals=arrivalMap([{sale:'a',sale_line:1,state:'arrived'},{sale:'b',sale_line:1,state:'ordered'},{sale:'e',sale_line:1,state:'returned'}])
  assert.deepEqual(['a','b','c','d','e'].map(id=>toBuy(sale(id,id==='d'?{localPacked:true}:{}),arrivals)),[false,false,true,false,true])
  assert.equal(toBuy(sale('c'),null),false,'achats illisibles : rien n’est affirmé')
  // Un lot compte dès qu'une seule de ses robes n'a pas d'achat ; une ligne annulée ou un article réel ne se commande pas.
  const lot=(state,more={})=>toBuy(sale('l',{lines:[{id:1,sku:'sz1'},{id:2,sku:'sz2',...more}]}),arrivalMap([{sale:'l',sale_line:1,state:'transit'},...(state?[{sale:'l',sale_line:2,state}]:[])]))
  assert.deepEqual([lot(null),lot('returned'),lot('ordered'),lot('arrived'),lot(null,{state:'cancelled'})],[true,true,false,false,false])
})

test('31/12/2026 : écran Ventes épuré — un seul bouton par ligne, le reste dans « ⋯ » ; article Temu à commander → « Commander sur Temu »',async()=>{
  const {createRequire,Module}=await import('node:module'),{fileURLToPath}=await import('node:url'),{build}=await import('esbuild')
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/PackingRow.jsx',import.meta.url))
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'}})
  const mod=new Module(source);mod.require=require;mod._compile(compiled.outputFiles[0].text,source)
  const row=(lines,more={})=>({id:'v1',account:'lola',accountId:'7',title:'Lampe',status:'label_sent',state:'to_order',hasLabel:true,deadline:new Date(Date.now()-3*86400000).toISOString(),date:new Date(Date.now()-5*86400000).toISOString(),amount:12,currency:'EUR',lines,...more})
  const html=(r,arrivals=new Map(),more={})=>renderToStaticMarkup(React.createElement(mod.exports.default,{row:r,lines:r.lines,arrivals,checked:false,busy:false,main:false,racks:false,onToggle(){},onPhoto(){},onPrint(){},onMark(){},...more}))
  const buttons=page=>(page.split('class="pack-actions"')[1].split('<details')[0].match(/<(button|a) /g)||[]).length
  // Robe SHEIN arrivée : « Imprimer » seul ; « Marquer emballée », la vente et le SKU sont dans le menu.
  const dress=html(row([{id:'l1',title:'Robe',sku:'sz1',size:'M'}]),new Map([['v1|l1',{sale:'v1',sale_line:'l1',state:'arrived'}]]))
  assert.equal(buttons(dress),1);assert.match(dress,/>Imprimer</)
  assert.match(dress.split('cl-more-list')[1],/Marquer emballée.*Ouvrir la vente.*Copier le SKU/)
  assert.doesNotMatch(dress,/en retard/i,'date limite dépassée de trois jours : écrite telle quelle');assert.match(dress,/À envoyer avant le /)
  assert.doesNotMatch(dress,/type="checkbox"/);assert.match(html(row([{id:'l1',title:'Robe',sku:'sz1',size:'M'}]),new Map(),{choosing:true}),/type="checkbox"/)
  // Article repris d'un concurrent, pas encore commandé : le bouton mène à sa boutique, le bordereau passe dans le menu.
  const drop=html(row([{id:'l1',title:'Lampe',sku:'TEMU-ABC',size:'',dropUrl:'https://www.temu.com/fr/lampe-g-1.html'}]))
  assert.equal(buttons(drop),1);assert.match(drop,/href="https:\/\/www\.temu\.com\/fr\/lampe-g-1\.html"[^>]*>Commander sur Temu ↗</)
  assert.match(drop.split('cl-more-list')[1],/Imprimer le bordereau.*Marquer emballée/)
  // 02/01/2027 : ses deux annonces Vinted sont sur la ligne, en petits liens ; le bouton de la ligne reste seul. Sans elles, rien.
  const ads=html(row([{id:'l1',title:'Lampe',sku:'TEMU-ABC',size:'',dropUrl:'https://www.temu.com/fr/lampe-g-1.html',adUrl:'https://www.vinted.fr/items/551',rivalUrl:'https://www.vinted.fr/items/9001'}]))
  assert.equal(buttons(ads),1);assert.match(ads,/class="pack-ads"><a href="https:\/\/www\.vinted\.fr\/items\/551" target="_blank" rel="noreferrer">Mon annonce ↗<\/a><a href="https:\/\/www\.vinted\.fr\/items\/9001" target="_blank" rel="noreferrer">Annonce du concurrent ↗<\/a>/)
  assert.doesNotMatch(drop,/pack-ads/);assert.doesNotMatch(dress,/pack-ads/)
  assert.match(html(row([{id:'l1',title:'Lampe',sku:'TEMU-ABC',size:'',rivalUrl:'https://www.vinted.fr/items/9001'}])),/class="pack-ads"><a [^>]*>Annonce du concurrent ↗/)
  // Une fois la commande Temu connue, la ligne retrouve « Imprimer ».
  const ordered=html(row([{id:'l1',title:'Lampe',sku:'TEMU-ABC',size:'',dropUrl:'https://www.temu.com/fr/lampe-g-1.html'}]),new Map([['v1|l1',{sale:'v1',sale_line:'l1',shop:'temu',state:'ordered',at:new Date().toISOString()}]]))
  assert.match(ordered.split('class="pack-actions"')[1].split('<details')[0],/>Imprimer</);assert.match(ordered.split('cl-more-list')[1],/Voir sur Temu ↗/)
})

test('31/12/2026 : le menu « ⋯ » s’ouvre vers le haut quand la barre du téléphone cacherait ses dernières actions',async()=>{
  const {readFile}=await import('node:fs/promises')
  const source=(await readFile(new URL('../src/components/MoreMenu.jsx',import.meta.url),'utf8')).replace(/\r/g,''),body=source.match(/const place=\(\)=>\{([\s\S]*?)\n {2}\}\n/)[1]
  let moved=''
  const menu=(top,open=true,left=100,right=320)=>{
    const names=new Set(['up']),list={style:{translate:'3px'},getBoundingClientRect:()=>({height:180,left,right})}
    const el={open,querySelector:()=>list,getBoundingClientRect:()=>({top,bottom:top+44}),classList:{add:n=>names.add(n),remove:n=>names.delete(n)}}
    new Function('box','window','getComputedStyle','document',body)({current:el},{innerHeight:812},()=>({scrollMarginBottom:'57px'}),{documentElement:{clientWidth:375}})
    moved=list.style.translate
    return names.has('up')
  }
  assert.equal(menu(300),false,'assez de place en dessous')
  assert.equal(menu(525),true,'la place en dessous est prise par la barre du téléphone')
  assert.equal(menu(100),false)
  assert.equal(menu(525,false),false,'refermé : la position est oubliée')
  // Sur les côtés : la liste entière reste à l'écran, et ne bouge pas quand elle tient déjà.
  menu(300);assert.equal(moved,'')
  menu(300,true,-90,158);assert.equal(moved,'98px','coupée à gauche')
  menu(300,true,308,600);assert.equal(moved,'-233px','coupée à droite')
})
