import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createClient} from '@supabase/supabase-js'
import {criteria,pace,defaultWords,suggestionConfig,listVerdict,fitSizes,searchWords,scoutSources,listUrl,priceCeiling,
  scoutNext,scoutReport,listSuggestions,decideSuggestions,saveSuggestionConfig} from './suggestions.js'
import {clearPerformanceCache} from './allocation-performance.js'

// Fausse base : les tables sont des listes, les filtres de l'adresse (eq, in, like, ordre, limite) sont appliqués comme le fait la vraie.
function base(tables={}){
  const t={scalency_settings:[],catalog_products:[],catalog_collection_jobs:[],scalency_catalog_inventory:[],catalog_sku_links:[],...tables},requests=[]
  const field=(row,key)=>{const [name,path]=key.split('->>');const v=path?row[name]?.[path]:row[name];return v==null?null:path?String(v):v}
  const fetch=async(url,init={})=>{
    const u=new URL(url),table=decodeURIComponent(u.pathname.split('/').pop()),q=u.searchParams,method=init.method||'GET',headers=new Headers(init.headers)
    const answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    requests.push(method+' '+table)
    if(!t[table])return answer([])
    if(method==='POST'){
      const ignore=/ignore-duplicates/.test(headers.get('prefer')||'')
      for(const row of [].concat(JSON.parse(init.body))){
        const old=t[table].find(r=>r.id===row.id)
        if(old){if(!ignore)Object.assign(old,structuredClone(row))}else t[table].push(structuredClone(row))
      }
      return answer(null,201)
    }
    let rows=t[table].slice()
    for(const [key,value] of q){
      if(['select','order','limit','offset','on_conflict'].includes(key))continue
      const dot=value.indexOf('.'),op=value.slice(0,dot),arg=value.slice(dot+1)
      if(op==='eq')rows=rows.filter(r=>String(field(r,key))===arg)
      else if(op==='like')rows=rows.filter(r=>String(field(r,key)??'').startsWith(arg.replace(/[%*]$/,'')))
      else if(op==='in'){const list=arg.slice(1,-1).split(',').map(s=>s.replace(/^"|"$/g,''));rows=rows.filter(r=>list.includes(String(field(r,key))))}
      else throw new Error('filtre non prévu : '+key+'='+value)
    }
    for(const part of (q.get('order')||'').split(',').filter(Boolean).reverse()){
      const [key,dir]=part.split('.')
      rows.sort((a,b)=>{const x=field(a,key),y=field(b,key);return (x<y?-1:x>y?1:0)*(dir==='desc'?-1:1)})
    }
    const offset=Number(q.get('offset')||0),limit=q.has('limit')?Number(q.get('limit')):rows.length
    rows=rows.slice(offset,offset+limit)
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return rows.length===1?answer(rows[0]):answer({code:'PGRST116',details:'The result contains '+rows.length+' rows',message:'no single row'},406)
    return answer(structuredClone(rows))
  }
  const db=createClient('https://fixture.test','fixture',{global:{fetch}})
  const setting=id=>t.scalency_settings.find(r=>r.id===id)?.value
  return {db,t,requests,setting,suggestion:id=>setting('suggest:'+id),state:()=>setting('suggest-state')}
}
const device={id:'pc',enabled:true},min=60000,t0=Date.parse('2026-12-27T09:00:00Z')
const robe=(id,more={})=>({id:String(id),sku:'sz'+id,title:'Robe longue fendue '+id,category:'Robes longues pour femmes',url:'https://fr.shein.com/Robe-longue-p-'+id+'.html',
  image:'https://img.ltwebstatic.com/images3_pi/2026/r'+id+'.jpg',price:18.5,currency:'EUR',rating:4.7,reviews:320,store:'77',sold_out:false,...more})
const sizes=list=>list.map(s=>typeof s==='string'?{size:s,availability:'available'}:s)

test('critères : robe, prix sous le plafond, note d’au moins 4,5 avec 100 avis, pas épuisée',()=>{
  assert.equal(listVerdict(robe(1),25),null)
  assert.equal(listVerdict(robe(1,{price:25}),25),null,'au plafond, la robe passe')
  assert.equal(listVerdict(robe(1,{price:25.01}),25),'max_price')
  assert.equal(listVerdict(robe(1,{rating:4.49}),25),'rating')
  assert.equal(listVerdict(robe(1,{rating:4.5}),25),null)
  assert.equal(listVerdict(robe(1,{reviews:99}),25),'reviews')
  assert.equal(listVerdict(robe(1,{reviews:100}),25),null)
  assert.equal(listVerdict(robe(1,{rating:null}),25),'rating','sans note, la robe est écartée')
  assert.equal(listVerdict(robe(1,{sold_out:true}),25),'sold_out')
  assert.equal(listVerdict(robe(1,{category:'Tops & T-shirts femme',title:'Top à bretelles'}),25),'category')
  assert.equal(listVerdict(robe(1,{category:'Robes grandes tailles'}),25),'category','les grandes tailles sont une autre clientèle')
  assert.equal(listVerdict(robe(1,{category:'Robes Fille'}),25),'category')
  assert.equal(listVerdict(robe(1,{currency:''}),25),'price','un prix dans une autre monnaie n’est pas comparé au plafond')
  assert.equal(listVerdict(robe(1,{category:'',title:'Robe de soirée dos nu'}),25),null,'sans catégorie, le titre fait foi')
})
test('tailles : il en faut trois disponibles parmi S, M, L, XL — « 38 (M) » compte pour M, « 44 (0XL) » ne compte pas pour XL',()=>{
  assert.deepEqual(fitSizes(sizes(['34 (XS)','36 (S)','38 (M)','40/42 (L)','44 (XL)'])),['S','M','L','XL'])
  assert.deepEqual(fitSizes(sizes(['S','M',{size:'L',availability:'unavailable'},'XL'])),['S','M','XL'])
  assert.deepEqual(fitSizes(sizes(['44 (0XL)','46/48 (1XL)'])),[])
  assert.deepEqual(fitSizes(sizes([{size:'S',availability:'unknown'},'M'])),['S','M'],'une taille dont l’état est inconnu n’est pas comptée comme épuisée')
  assert.deepEqual(fitSizes(sizes(['Taille unique'])),[])
  assert.deepEqual(fitSizes(null),[])
  assert.equal(criteria.minSizes,3)
})
test('mots de recherche : les premiers mots utiles du titre, toujours avec « robe »',()=>{
  assert.equal(searchWords('SHEIN Robe longue fendue à bretelles pour femme, dos nu'),'robe longue fendue bretelles dos')
  assert.equal(searchWords('Tenue de soirée satinée'),'robe tenue soirée satinée')
  assert.equal(searchWords(''),'')
})
test('réglages : mots nettoyés, sans doublon, huit au plus ; la liste vide reprend les mots de départ',()=>{
  assert.deepEqual(suggestionConfig(null),{on:true,words:defaultWords})
  assert.deepEqual(suggestionConfig({on:false,words:' Robe  Longue , robe longue;<script>, ab,'+'x'.repeat(50)}),{on:false,words:['robe longue','script']})
  assert.equal(suggestionConfig({words:Array.from({length:20},(_,i)=>'robe modèle '+i)}).words.length,8)
  assert.deepEqual(suggestionConfig({words:[]}).words,defaultWords)
})
test('pages à visiter : populaires, ressemblantes et nouveautés à tour de rôle, sur fr.shein.com seulement',()=>{
  const list=scoutSources({words:['robe longue','robe cocktail']},[{key:'like:p1',kind:'similar',words:'robe satin',label:'Robe satin'}])
  assert.deepEqual(list.map(s=>s.key),['top:robe longue','like:p1','new:robe longue','top:robe cocktail','new:robe cocktail'])
  assert.equal(listUrl(list[0],2),'https://fr.shein.com/pdsearch/robe%20longue?sort=8&source=sort&sourceStatus=1&page=2')
  assert.equal(listUrl(list[1],1),'https://fr.shein.com/pdsearch/robe%20satin/')
  assert.equal(listUrl(list[1],3),'https://fr.shein.com/pdsearch/robe%20satin/?page=3')
  assert.equal(listUrl(list[2],1),'https://fr.shein.com/pdsearch/robe%20longue?sort=9&source=sort&sourceStatus=1&page=1')
  for(const s of list)assert.doesNotMatch(listUrl(s,2,24),/price/,'jamais le filtre de prix de SHEIN : il déclenche la vérification « humain »')
})
test('plafond de prix des suggestions : 20 €, quel que soit le filtre de répartition du Catalogue ; les règles de publication restent prioritaires',async()=>{
  assert.equal(await priceCeiling(base().db),20)
  assert.equal(await priceCeiling(base({scalency_settings:[{id:'catalog-allocation-filters-v1',value:{maxPrice:15,maxRise:null}}]}).db),20)
  assert.equal(await priceCeiling(base({scalency_settings:[{id:'shein-distribution-rules-v1',value:{categories:{robe:{maxCost:18}}}}]}).db),18)
})

test('le robot reçoit une page de liste, pas plus d’une toutes les cinq minutes, et seules les robes aux critères sont gardées',async()=>{
  const b=base({
    catalog_products:[{id:'p-old',supplier_id:'501',title:'Robe déjà lue'}],
    catalog_collection_jobs:[{id:'j1',expected_supplier_id:'502'}],
    scalency_settings:[{id:'suggest:503',value:{...robe(503),status:'rejected'}}],
  })
  assert.deepEqual(await scoutNext(b.db,{id:'pc',enabled:false},{},t0),{wait:1800},'un PC en pause ne cherche pas')
  const first=await scoutNext(b.db,device,{},t0)
  assert.equal(first.page.kind,'list')
  assert.equal(first.page.url,'https://fr.shein.com/pdsearch/robe%20de%20soir%C3%A9e?sort=8&source=sort&sourceStatus=1&page=1')
  assert.match(first.page.ref,/^[0-9a-f-]{36}$/)
  assert.deepEqual(await scoutNext(b.db,device,{},t0+2*min),{wait:180},'trois minutes à attendre avant la page suivante')
  assert.equal(b.state().pages,1,'une demande refusée ne compte pas comme une page')
  await assert.rejects(scoutReport(b.db,device,{ref:'autre',kind:'list',products:[robe(1)]},t0+min),{status:409})
  assert.equal(b.suggestion('1'),undefined)

  const seen=[robe(101,{reviews:900}),robe(102,{price:31}),robe(103,{rating:4.2}),robe(104,{reviews:40}),robe(105,{category:'Combinaisons femme',title:'Combinaison large'}),
    robe(106,{sold_out:true}),robe(501),robe(502),robe(503),robe(107,{url:'https://evil.example/Robe-p-107.html'}),robe(108,{url:'https://fr.shein.com/Robe-p-999.html'}),
    robe(109,{image:'https://evil.example/x.jpg',reviews:150}),{id:'abc'},null,robe(101,{title:'doublon'})]
  const done=await scoutReport(b.db,device,{ref:first.page.ref,kind:'list',products:seen},t0+min)
  assert.deepEqual(done,{saved:true,read:10,added:2})
  assert.deepEqual((await listSuggestions(b.db,t0+min)).robot.last_list,{at:new Date(t0+min).toISOString(),read:10,added:2,
    why:{max_price:1,rating:1,reviews:1,category:1,sold_out:1,known:3}},'l’onglet dit pourquoi les autres robes de la page ont été écartées')
  assert.equal(b.suggestion('101').status,'candidate')
  assert.deepEqual(b.suggestion('101').from,{kind:'popular',label:'robe de soirée'})
  assert.equal(b.suggestion('101').sold_out,undefined)
  assert.equal(b.suggestion('109').image,'','une photo hors de SHEIN n’est pas gardée')
  for(const id of [102,103,104,105,106,107,108,501,502])assert.equal(b.suggestion(String(id)),undefined,'robe '+id)
  assert.equal(b.suggestion('503').status,'rejected','une robe refusée n’est jamais reproposée')
  assert.deepEqual((await listSuggestions(b.db,t0+min)).items,[],'une robe n’est proposée qu’après la vérification de ses tailles')
  await assert.rejects(scoutReport(b.db,device,{ref:first.page.ref,kind:'list',products:[robe(110)]},t0+2*min),{status:409},'un même compte rendu ne passe pas deux fois')
})

test('une page donne huit robes au plus : celles qui ont le plus d’avis',async()=>{
  const b=base(),first=await scoutNext(b.db,device,{},t0)
  const done=await scoutReport(b.db,device,{ref:first.page.ref,kind:'list',products:Array.from({length:12},(_,i)=>robe(200+i,{reviews:100+i*10}))},t0+min)
  assert.equal(done.added,pace.perList)
  assert.equal(b.suggestion('211').status,'candidate')
  assert.equal(b.suggestion('200'),undefined)
})

test('les tailles sont vérifiées sur la fiche : trois tailles de S à XL, sinon la robe est écartée',async()=>{
  const b=base({scalency_settings:[
    {id:'suggest:301',value:{...robe(301),status:'candidate',found_at:'2026-12-27T08:00:00.000Z'}},
    {id:'suggest:302',value:{...robe(302),status:'candidate',found_at:'2026-12-27T08:01:00.000Z'}},
    {id:'suggest:303',value:{...robe(303),status:'candidate',found_at:'2026-12-27T08:02:00.000Z'}},
    {id:'suggest:304',value:{...robe(304),image:'',status:'candidate',found_at:'2026-12-27T08:03:00.000Z'}},
  ]})
  const visit=async(at,product,problem)=>{
    const next=await scoutNext(b.db,device,{},at)
    assert.equal(next.page.kind,'fiche')
    await scoutReport(b.db,device,{ref:next.page.ref,kind:'fiche',...(product&&{product}),...(problem&&{problem})},at+min)
    return next.page.url
  }
  assert.equal(await visit(t0,{url:robe(301).url,sku:'SZ301',sizes:sizes(['36 (S)','38 (M)','40/42 (L)'])}),robe(301).url,'la plus ancienne d’abord')
  assert.equal(b.suggestion('301').status,'ready')
  assert.deepEqual(b.suggestion('301').sizes,['S','M','L'])
  await visit(t0+6*min,{url:robe(302).url,sku:'sz302',sizes:sizes(['S','M',{size:'L',availability:'unavailable'},{size:'XL',availability:'unavailable'}])})
  assert.equal(b.suggestion('302').status,'unfit')
  assert.deepEqual(b.suggestion('302'),{id:'302',status:'unfit',reason:'sizes',sizes:['S','M'],checked_at:new Date(t0+7*min).toISOString()},'une robe écartée ne garde que l’essentiel')
  await visit(t0+12*min,{url:'https://fr.shein.com/Autre-robe-p-999.html',sku:'sz999',sizes:sizes(['S','M','L','XL'])})
  assert.equal(b.suggestion('303').reason,'mismatch','SHEIN a affiché une autre fiche : rien n’est retenu')
  await visit(t0+18*min,null,'page_unavailable')
  assert.equal(b.suggestion('304').reason,'unreadable')
  const list=await listSuggestions(b.db,t0+20*min)
  assert.deepEqual(list.items.map(i=>i.id),['301'])
  assert.deepEqual(list.items[0],{id:'301',title:robe(301).title,url:robe(301).url,image:robe(301).image,price:18.5,rating:4.7,reviews:320,category:robe(301).category,sizes:['S','M','L'],from:null,found_at:'2026-12-27T08:00:00.000Z'})
  assert.equal(list.waiting,0)
  assert.equal(list.robot.pages,4)
  assert.equal(list.criteria.ceiling,20)
})

test('cocher fait entrer la robe au Catalogue ; refuser l’écarte pour de bon ; un ajout qui échoue laisse la suggestion',async()=>{
  const ready=id=>({id:'suggest:'+id,value:{...robe(id),status:'ready',sizes:['S','M','L'],found_at:'2026-12-27T08:00:00.000Z'}})
  const b=base({scalency_settings:[ready(401),ready(402),ready(403),{id:'suggest:404',value:{...robe(404),status:'candidate'}}]})
  const user={id:'u1'},added=[],woken=[]
  const add=async(db,who,body)=>{added.push({who,body});return {queued:body.references.split('\n').length}}
  const notify=async()=>{woken.push(1)}
  await assert.rejects(decideSuggestions(b.db,user,{ids:['401'],decision:'garder'},{add,notify}),/Choix invalide/)
  await assert.rejects(decideSuggestions(b.db,user,{ids:['401;drop'],decision:'accept'},{add,notify}),/Choix invalide/)
  await assert.rejects(decideSuggestions(b.db,user,{ids:['404'],decision:'accept'},{add,notify},t0),{status:409},'une robe dont les tailles ne sont pas vérifiées ne peut pas être ajoutée')
  await assert.rejects(decideSuggestions(b.db,user,{ids:['401'],decision:'accept'},{add:async()=>{throw new Error('panne')},notify},t0),/panne/)
  assert.equal(b.suggestion('401').status,'ready','ajout raté : la suggestion reste à l’écran')
  assert.deepEqual(await decideSuggestions(b.db,user,{ids:['401','402','404'],decision:'accept'},{add,notify},t0),{decision:'accept',count:2,queued:2})
  assert.deepEqual(added,[{who:user,body:{action:'library-add',references:robe(401).url+'\n'+robe(402).url,source:'manual'}}])
  assert.equal(woken.length,1,'le robot est prévenu qu’il a des fiches à lire')
  assert.equal(b.suggestion('401').status,'accepted')
  assert.equal(b.suggestion('404').status,'candidate')
  assert.deepEqual(await decideSuggestions(b.db,user,{ids:['403'],decision:'reject'},{add,notify},t0),{decision:'reject',count:1})
  assert.equal(b.suggestion('403').status,'rejected')
  assert.equal(added.length,1,'refuser n’ajoute rien au Catalogue')
  await assert.rejects(decideSuggestions(b.db,user,{ids:['401'],decision:'reject'},{add,notify},t0),{status:409},'une robe déjà ajoutée ne se refuse plus')
  assert.deepEqual((await listSuggestions(b.db,t0)).items,[])
  // La robe refusée revient dans une liste SHEIN : elle n'est pas reproposée.
  const next=await scoutNext(b.db,device,{},t0)
  assert.equal(next.page.kind,'fiche','la robe en attente de tailles passe avant une nouvelle liste')
  await scoutReport(b.db,device,{ref:next.page.ref,kind:'fiche',problem:'page_unavailable'},t0+min)
  const list=await scoutNext(b.db,device,{},t0+6*min)
  assert.deepEqual(await scoutReport(b.db,device,{ref:list.page.ref,kind:'list',products:[robe(403),robe(401)]},t0+7*min),{saved:true,read:2,added:0})
  assert.equal(b.suggestion('403').status,'rejected')
})

test('SHEIN demande une vérification : l’utilisateur est prévenu une fois, aucune pause, et la même page est lue dès qu’il a validé',async()=>{
  const b=base(),first=await scoutNext(b.db,device,{},t0),told=[]
  const tell=async()=>{told.push(1);return told.length>1}
  const wait=at=>scoutReport(b.db,device,{ref:first.page.ref,waiting:'human_check'},at,{tell})
  assert.deepEqual(await wait(t0+min),{saved:true,waiting:true})
  let shown=await listSuggestions(b.db,t0+2*min)
  assert.deepEqual([shown.robot.waiting,shown.robot.paused_until],[new Date(t0+min).toISOString(),null])
  // Pas encore reçue (la nuit) : retentée au rappel, puis plus jamais pour cette vérification.
  await wait(t0+31*min);await wait(t0+61*min)
  assert.equal(told.length,2)
  assert.deepEqual(await scoutReport(b.db,device,{ref:first.page.ref,kind:'list',products:[robe(701)]},t0+62*min),{saved:true,read:1,added:1})
  shown=await listSuggestions(b.db,t0+63*min)
  assert.equal(shown.robot.waiting,null)
  assert.ok((await scoutNext(b.db,device,{},t0+63*min)).page,'la recherche continue aussitôt')
})
test('robot redémarré pendant une vérification : la même page lui est rendue ; une ancienne pause d’un jour ne compte plus',async()=>{
  const b=base(),first=await scoutNext(b.db,device,{},t0),tell=async()=>true
  await scoutReport(b.db,device,{ref:first.page.ref,waiting:'human_check'},t0+min,{tell})
  assert.deepEqual(await scoutNext(b.db,device,{},t0+2*min),{wait:180},'jamais deux pages en moins de cinq minutes')
  const again=await scoutNext(b.db,device,{},t0+6*min)
  assert.equal(again.page.url,first.page.url);assert.notEqual(again.page.ref,first.page.ref);assert.equal(b.state().pages,1)
  const old=base({scalency_settings:[{id:'suggest-state',value:{day:'2026-12-27',pages:1,last_at:'2026-12-27T01:00:00.000Z',paused_until:new Date(t0+20*3600000).toISOString(),reason:'human_check'}}]})
  assert.equal((await listSuggestions(old.db,t0)).robot.paused_until,null)
  assert.ok((await scoutNext(old.db,device,{},t0)).page)
})

test('un refus de page arrête la recherche deux heures ; « reprendre » relance',async()=>{
  const b=base(),first=await scoutNext(b.db,device,{},t0)
  assert.deepEqual(await scoutReport(b.db,device,{ref:first.page.ref,problem:'refused'},t0+min),{saved:true,paused:true})
  const shown=await listSuggestions(b.db,t0+60*min)
  assert.equal(shown.robot.reason,'refused')
  assert.equal(shown.robot.paused_until,new Date(t0+min+2*3600000).toISOString())
  await saveSuggestionConfig(b.db,{resume:true})
  assert.equal((await listSuggestions(b.db,t0+2*60*min)).robot.paused_until,null)
  const again=await scoutNext(b.db,device,{},t0+2*60*min)
  assert.equal(again.page.kind,'list')
  await scoutReport(b.db,device,{ref:again.page.ref,problem:'refused'},t0+121*min)
  assert.deepEqual(await scoutNext(b.db,device,{},t0+181*min),{wait:3600},'une heure de pause restante')
  assert.equal((await scoutNext(b.db,device,{},t0+242*min)).page.kind,'list','la pause finie, la recherche reprend seule')
})

test('recherche éteinte, quota du jour atteint, suggestions non triées : le robot n’ouvre rien',async()=>{
  const off=base({scalency_settings:[{id:'suggest-config',value:{on:false}}]})
  assert.deepEqual(await scoutNext(off.db,device,{},t0),{wait:900})
  assert.equal(off.requests.filter(r=>r.startsWith('POST')).length,0)
  const b=base({scalency_settings:[{id:'suggest-state',value:{day:'2026-12-27',pages:pace.dailyPages,last_at:'2026-12-27T07:00:00.000Z'}}]})
  assert.deepEqual(await scoutNext(b.db,device,{},t0),{wait:3600},'quarante pages par jour au plus')
  const tomorrow=await scoutNext(b.db,device,{},t0+24*3600000)
  assert.equal(tomorrow.page.kind,'list','le lendemain, le compteur repart de zéro')
  assert.equal(b.state().pages,1)
  const full=base({scalency_settings:Array.from({length:pace.maxReady},(_,i)=>({id:'suggest:'+(600+i),value:{...robe(600+i),status:'ready',sizes:['S','M','L']}}))})
  assert.deepEqual(await scoutNext(full.db,device,{},t0),{wait:900})
  assert.equal(full.state().pages,0,'aucune page comptée')
  assert.equal((await listSuggestions(full.db,t0)).robot.full,true)
  await saveSuggestionConfig(full.db,{on:false,words:'robe satin, robe dos nu'})
  assert.deepEqual(full.setting('suggest-config'),{on:false,words:['robe satin','robe dos nu']})
  await assert.rejects(saveSuggestionConfig(full.db,{on:'oui'}),/Réglage invalide/)
})

test('les sources tournent, et chaque source avance d’une page à chaque visite (trois pages puis retour à la première)',async()=>{
  clearPerformanceCache()
  const b=base({
    scalency_settings:[{id:'supplier-catalog-entry:product:9001',value:{}},{id:'supplier-catalog-entry:product:9002',value:{}}],
    catalog_products:[{id:'p-top',supplier_id:'9001',title:'Robe satin dos nu élégante'},{id:'p-flop',supplier_id:'9002',title:'Robe pull hiver'}],
    scalency_catalog_inventory:[{remote_id:'a1',account:'c1',product_id:'p-top',sku:'x',views:'300',favourites:'20',sold:'true',age:'10'},
      {remote_id:'a2',account:'c1',product_id:'p-flop',sku:'y',views:'0',favourites:'0',sold:'false',age:'10'}],
  })
  const urls=[]
  for(let i=0;i<9;i++){
    const at=t0+i*6*min,next=await scoutNext(b.db,device,{},at)
    urls.push(decodeURIComponent(next.page.url.replace('https://fr.shein.com/pdsearch/','')).replace('&source=sort&sourceStatus=1',''))
    await scoutReport(b.db,device,{ref:next.page.ref,kind:'list',products:[robe(501,{price:99})]},at+min)
  }
  assert.deepEqual(urls.slice(0,7),['robe de soirée?sort=8&page=1','robe satin dos nu élégante/','robe de soirée?sort=9&page=1',
    'robe longue?sort=8&page=1','robe longue?sort=9&page=1','robe cocktail?sort=8&page=1','robe cocktail?sort=9&page=1'])
  assert.deepEqual(urls.slice(7),['robe de soirée?sort=8&page=2','robe satin dos nu élégante/?page=2'],'seule la robe qui se vend sert de modèle')
  assert.deepEqual(b.state().last_list,{at:new Date(t0+49*min).toISOString(),read:1,added:0,why:{max_price:1}})
})

test('une page de résultats revenue sans aucune robe arrête la recherche six heures (vérification SHEIN probable)',async()=>{
  const b=base(),first=await scoutNext(b.db,device,{},t0)
  assert.deepEqual(await scoutReport(b.db,device,{ref:first.page.ref,kind:'list',products:[]},t0+min),{saved:true,read:0,added:0})
  const shown=await listSuggestions(b.db,t0+2*min)
  assert.equal(shown.robot.reason,'empty')
  assert.equal(shown.robot.paused_until,new Date(t0+min+6*3600000).toISOString())
  assert.deepEqual(await scoutNext(b.db,device,{},t0+61*min),{wait:5*3600})
  assert.equal((await scoutNext(b.db,device,{},t0+362*min)).page.kind,'list')
  // Une page illisible (problème déjà signalé par le robot) ne déclenche pas cette pause-là.
  const c=base(),one=await scoutNext(c.db,device,{},t0)
  await scoutReport(c.db,device,{ref:one.page.ref,kind:'list',problem:'page_unavailable'},t0+min)
  assert.equal((await listSuggestions(c.db,t0+2*min)).robot.paused_until,null)
})

test('le robot a le droit de demander une page et de rendre sa lecture, rien de plus ; l’écran est réservé à l’administrateur',async()=>{
  const collector=await readFile(new URL('../api/collector.js',import.meta.url),'utf8'),catalog=await readFile(new URL('../api/catalog.js',import.meta.url),'utf8')
  const allowed=collector.match(/deviceActions=new Set\(\[([^\]]+)\]/)[1]
  assert.match(allowed,/'scout_next'/);assert.match(allowed,/'scout_report'/)
  assert.doesNotMatch(allowed,/suggestion/)
  const route=catalog.slice(catalog.indexOf("req.query?.view==='suggestions'"))
  assert.ok(route.indexOf("role!=='admin'")<route.indexOf('suggestions.listSuggestions')&&route.indexOf("role!=='admin'")>0)
})
