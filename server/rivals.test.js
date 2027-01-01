import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createClient} from '@supabase/supabase-js'
import {pace,readEvery,rivalLinks,rivalNext,rivalReport,rivalChecked,listRivals,saveRivals,periodDays} from './rivals.js'

// Fausse base : une seule table, avec les filtres « eq » et « in » de la vraie.
function base(){
  const rows=new Map(),broken=new Set(),asked=[]
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(/(catalog_collectors|scalency_records)$/.test(u.pathname))return answer([])
    assert.match(u.pathname,/scalency_settings$/)
    if((init.method||'GET')==='POST'){
      const sent=[].concat(JSON.parse(init.body))
      if(sent.some(r=>broken.has(r.id)))return answer({message:'panne'},400)
      for(const r of sent)rows.set(r.id,r.value);return answer(null,201)
    }
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    asked.push(...ids)
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows,broken,asked}
}
const pc={id:'pc',enabled:true},h=3600000,t0=Date.parse('2026-12-28T08:00:00Z')
// Le résumé d'un compte, dans son paquet (rival-state:<0 à 63>).
const part=id=>'rival-state:'+Number(id)%64,acc=(rows,id)=>rows.get(part(id)).accounts[id]
const put=(rows,id,v)=>rows.set(part(id),{accounts:{...rows.get(part(id))?.accounts,[id]:v}})
const ad=(id,more={})=>({id:String(id),title:'Robe '+id,brand:'Lyva',size:'M',price:40,image:'https://images1.vinted.net/t/'+id+'.jpeg?s=1',likes:2,sold:false,...more})
const closet=(ids,more={})=>({id:'77',login:'vendeuse',count:ids.length,items:ids.map(i=>typeof i==='object'?i:ad(i)),...more})
const follow=async db=>saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
// La fiche lue sur la page d'une annonce vendue, comme le robot la rend d'habitude.
const sheet={details:{category:['Maison'],category_id:'1960'}}
const sold=async(db,now,period='today')=>(await listRivals(db,period,now)).accounts[0].sold.map(i=>i.id)

test('liens de profil : un ou plusieurs, tout autre lien est refusé avec son texte',()=>{
  assert.deepEqual(rivalLinks('https://www.vinted.fr/member/77-vendeuse\nvinted.fr/member/78, https://www.vinted.be/member/77'),{accounts:[{id:'77',login:'vendeuse'},{id:'78',login:''}]})
  for(const bad of ['https://www.vinted.fr/items/123-robe','vendeuse','https://faux-vinted.fr/member/77','https://www.vinted.fr.piege.com/member/77'])assert.equal(rivalLinks(bad).error,bad)
})

test('seules les ventes comptent : la première lecture sert de repère, une annonce disparue compte si sa page dit « Vendu »',async()=>{
  const {db}=base();await follow(db)
  assert.deepEqual(await rivalNext(db,pc,{},t0),{closet:{id:'77',url:'https://www.vinted.fr/member/77'}})
  // Déjà vendue à la première lecture : elle ne compte pas.
  assert.deepEqual((await rivalReport(db,pc,closet([1,2,3,4,ad(5,{sold:true})]),t0)).check,[])
  assert.deepEqual(await sold(db,t0),[])
  // Une heure après : 1, 2 et 3 ont disparu, 6 est nouvelle. Rien ne compte tant que leurs pages n'ont pas été lues.
  const r=await rivalReport(db,pc,closet([4,6]),t0+h)
  assert.deepEqual(r.check.map(c=>c.url).sort(),[1,2,3].map(i=>'https://www.vinted.fr/items/'+i))
  assert.deepEqual(await sold(db,t0+h),[])
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold',...sheet},{id:'2',state:'gone'},{id:'3',state:'online'},{id:'999',state:'sold'}]},t0+h)
  assert.deepEqual(await sold(db,t0+h),['1'],'introuvable ou inconnue : pas une vente')
  const [item]=(await listRivals(db,'today',t0+h)).accounts[0].sold
  assert.deepEqual([item.title,item.price,item.size,item.url,item.since,item.at],['Robe 1',40,'M','https://www.vinted.fr/items/1','2026-12-28T08:00:00.000Z','2026-12-28T09:00:00.000Z'])
  // 3 est encore là : elle est regardée à nouveau ; 2 (introuvable) est oubliée. Le même relevé renvoyé ne compte pas deux fois.
  const again=await rivalReport(db,pc,closet([4,6]),t0+2*h)
  assert.deepEqual(again.check.map(c=>c.id),['3'])
  await rivalChecked(db,pc,{id:'77',results:[{id:'3',state:'sold'}]},t0+2*h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'3',state:'sold'}]},t0+2*h)
  assert.deepEqual(await sold(db,t0+2*h),['3','1'])
  // Vendue directement dans la liste (certains dressings gardent leurs ventes affichées).
  await rivalReport(db,pc,closet([4,ad(6,{sold:true})]),t0+3*h)
  await rivalReport(db,pc,closet([4,ad(6,{sold:true})]),t0+4*h)
  assert.deepEqual(await sold(db,t0+4*h),['6','3','1'])
  // Vente annulée : l'annonce revient en ligne, elle ne compte plus.
  await rivalReport(db,pc,closet([1,4]),t0+5*h)
  assert.deepEqual(await sold(db,t0+5*h),['6','3'])
})

test('annonce vendue : sa fiche (rubrique, description, couleur, état, photos) est gardée avec la vente, relue champ par champ',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3,4]),t0)
  await rivalReport(db,pc,closet([3,4]),t0+h)
  const details={category:['Maison','Décoration',' Luminaires ',7,''],category_id:'1960',description:'Lampe  champignon.\r\nNeuve. \n\n\n\nEnvoi rapide',color:' Argenté ',condition:'Neuf sans étiquette',material:'',
    photos:['https://images1.vinted.net/t/1/f800/a.webp?s=1','https://images1.vinted.net/t/1/f800/a.webp?s=1','https://ailleurs.example/x.jpg','javascript:alert(1)',5],likes:12,secret:'x',title:'Autre titre',id:'999',at:'2020-01-01'}
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold',details},{id:'2',state:'sold',details:{description:'',photos:'x',likes:-1,category:'Maison',category_id:'12 ou 13',color:7}}]},t0+h)
  const [two,one]=(await listRivals(db,'today',t0+h)).accounts[0].sold
  assert.deepEqual([one.id,one.title,one.at,one.category,one.category_id,one.description,one.color,one.condition,one.photos,one.likes],
    ['1','Robe 1','2026-12-28T09:00:00.000Z',['Maison','Décoration','Luminaires'],'1960','Lampe champignon.\nNeuve.\n\nEnvoi rapide','Argenté','Neuf sans étiquette',['https://images1.vinted.net/t/1/f800/a.webp?s=1'],12])
  assert.equal('secret' in one||'material' in one,false)
  // Fiche illisible : la vente compte quand même, avec ce que la liste du dressing avait donné.
  assert.deepEqual([two.id,two.likes,'category' in two,'description' in two,'photos' in two,'category_id' in two,'color' in two],['2',2,false,false,false,false,false])
  // Trop long : coupé. Trop de photos : douze au plus.
  await rivalReport(db,pc,closet([4]),t0+2*h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'3',state:'sold',details:{description:'a'.repeat(5000),category:Array(30).fill('Rayon'),photos:Array.from({length:30},(_,k)=>'https://images1.vinted.net/t/'+k+'.webp')}}]},t0+2*h)
  const [three]=(await listRivals(db,'today',t0+2*h)).accounts[0].sold
  assert.deepEqual([three.id,three.description.length,three.category.length,three.photos.length],['3',1500,8,12])
})

test('vendue dans la liste : sa page est ouverte quand même, et sa fiche complète la vente sans la recompter',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3]),t0)
  const r=await rivalReport(db,pc,closet([ad(1,{sold:true}),2]),t0+h)
  // 1 porte « Vendu » dans la liste (déjà comptée), 3 a disparu (à vérifier) : les deux pages sont à ouvrir.
  assert.deepEqual(r.check.map(c=>c.url),['https://www.vinted.fr/items/1','https://www.vinted.fr/items/3'])
  assert.deepEqual(await sold(db,t0+h),['1'])
  // La fiche ne vaut que pour une annonce dite « Vendu » ; une annonce encore en vente (2) ou inconnue (555) ne reçoit rien.
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'online',details:{color:'Rose'}},{id:'2',state:'sold',details:{color:'Rose'}},{id:'555',state:'sold',details:{color:'Bleu'}}]},t0+h)
  assert.deepEqual(await sold(db,t0+h),['1'])
  assert.equal('color' in (await listRivals(db,'today',t0+h)).accounts[0].sold[0],false)
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold',details:{color:'Noir',category:['Maison'],likes:9}}]},t0+h+60000)
  const [one]=(await listRivals(db,'today',t0+2*h)).accounts[0].sold
  assert.deepEqual([one.id,one.color,one.category,one.likes,one.at,one.title],['1','Noir',['Maison'],9,'2026-12-28T09:00:00.000Z','Robe 1'])
  assert.deepEqual(await sold(db,t0+2*h),['1'],'jamais comptée deux fois')
  // Vendue à 23h54, fiche lue à 0h12 : elle complète la vente de la veille.
  await rivalReport(db,pc,closet([ad(2,{sold:true})]),t0+14.9*h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'2',state:'sold',details:{color:'Vert'}}]},t0+15.2*h)
  assert.deepEqual((await listRivals(db,'yesterday',t0+15.2*h)).accounts[0].sold.map(i=>[i.id,i.color]),[['2','Vert'],['1','Noir']])
})

test('panne juste après l’enregistrement d’une vente : au passage suivant elle n’est pas comptée deux fois',async()=>{
  const {db,broken}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3]),t0);await rivalReport(db,pc,closet([2,3]),t0+h)
  broken.add('rival:77')
  await assert.rejects(rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}]},t0+h))
  broken.clear()
  assert.deepEqual((await rivalReport(db,pc,closet([2,3]),t0+2*h)).check.map(c=>c.id),['1'])
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}]},t0+2*h)
  assert.deepEqual(await sold(db,t0+2*h),['1'])
})

test('un dressing lu à moitié ou soudain vide n’invente aucune vente',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3,4]),t0)
  assert.deepEqual((await rivalReport(db,pc,closet([1,2],{count:4}),t0+h)).check,[],'2 annonces lues sur 4')
  assert.deepEqual((await rivalReport(db,pc,closet([1,2],{count:null}),t0+2*h)).check,[],'nombre d’annonces inconnu')
  assert.equal((await listRivals(db,'today',t0+2*h)).accounts[0].complete,false)
  assert.deepEqual((await rivalReport(db,pc,closet([]),t0+3*h)).check,[])
  assert.equal((await listRivals(db,'today',t0+3*h)).accounts[0].problem,'empty')
  assert.deepEqual((await rivalReport(db,pc,closet([1,2,3]),t0+4*h)).check.map(c=>c.id),['4'],'la lecture suivante reprend')
  assert.equal((await listRivals(db,'today',t0+4*h)).accounts[0].problem,null)
})

test('Vinted compte une annonce de plus que la liste : les ventes sont vues quand même',async()=>{
  const {db}=base();await follow(db)
  const ids=Array.from({length:40},(_,i)=>i+1)
  await rivalReport(db,pc,closet(ids,{count:41}),t0)
  assert.deepEqual((await rivalReport(db,pc,closet(ids.slice(1),{count:40}),t0+h)).check.map(c=>c.id),['1'])
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold',...sheet}]},t0+h)
  assert.deepEqual(await sold(db,t0+h),['1'])
  assert.equal((await listRivals(db,'today',t0+h)).accounts[0].complete,true)
  assert.deepEqual((await rivalReport(db,pc,closet(ids.slice(5),{count:40}),t0+2*h)).check,[],'trop d’annonces non lues')
})

test('une annonce encore en ligne est abandonnée après six regards, une réservée après une journée',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3]),t0)
  let looks={2:0,3:0}
  for(let k=1;k<=30;k++){
    const {check}=await rivalReport(db,pc,closet([1]),t0+k*h)
    for(const c of check)looks[c.id]++
    await rivalChecked(db,pc,{id:'77',results:check.map(c=>({id:c.id,state:c.id==='2'?'online':'reserved'}))},t0+k*h)
  }
  assert.deepEqual(looks,{2:6,3:24})
  assert.deepEqual(await sold(db,t0+30*h,'week'),[])
})

test('douze pages d’annonces au plus par passage, le reste au suivant',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet(Array.from({length:21},(_,i)=>i+1)),t0)
  const first=(await rivalReport(db,pc,closet([21]),t0+h)).check
  assert.equal(first.length,pace.checks)
  await rivalChecked(db,pc,{id:'77',results:first.map(c=>({id:c.id,state:'sold',...sheet}))},t0+h)
  assert.equal((await rivalReport(db,pc,closet([21]),t0+2*h)).check.length,20-pace.checks)
})

test('rythme : un compte par demande, une fois par heure chacun ; un compte ajouté passe sans attendre',async()=>{
  const {db}=base()
  assert.deepEqual(await rivalNext(db,pc,{},t0),{wait:600},'aucun compte')
  await follow(db)
  assert.equal((await rivalNext(db,{enabled:false},{},t0)).closet,undefined,'robot en pause')
  assert.equal((await rivalNext(db,pc,{},t0)).closet.id,'77')
  assert.deepEqual(await rivalNext(db,pc,{},t0+60000),{wait:600})
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/78'},t0+60000)
  assert.equal((await rivalNext(db,pc,{},t0+120000)).closet.id,'78')
  assert.deepEqual(await rivalNext(db,pc,{},t0+h-120000),{wait:120})
  assert.equal((await rivalNext(db,pc,{},t0+h)).closet.id,'77')
  await saveRivals(db,{action:'rival-config',on:false},t0)
  assert.deepEqual(await rivalNext(db,pc,{},t0+2*h),{wait:600},'suivi éteint : le robot n’est plus servi, tout de suite')
  assert.equal((await rivalNext(db,pc,{},t0+9*h)).closet,undefined,'suivi éteint')
  await saveRivals(db,{action:'rival-config',on:true},t0+9*h)
  assert.equal((await rivalNext(db,pc,{},t0+9*h+1000)).closet.id,'78','rallumé : il repart')
})

test('Vinted demande une vérification : tout s’arrête, les ventes déjà vues sont gardées, et le robot réessaie toutes les dix minutes',async()=>{
  const {db,rows}=base();await follow(db)
  await rivalNext(db,pc,{},t0);await rivalReport(db,pc,closet([1,2,3]),t0)
  await rivalReport(db,pc,closet([3]),t0+h)
  assert.equal((await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}],problem:'human_check'},t0+h)).paused,true)
  assert.deepEqual(await sold(db,t0+h),['1'])
  const view=await listRivals(db,'today',t0+h)
  assert.deepEqual([view.reason,view.paused_until],['human_check','2026-12-28T09:10:00.000Z'])
  const m=60000
  assert.deepEqual(await rivalNext(db,pc,{},t0+h+4*m),{wait:360,paused:true})
  await saveRivals(db,{action:'rival-config',resume:true},t0+h+4*m)
  assert.equal((await rivalNext(db,pc,{},t0+2*h)).closet.id,'77','reprise à la main, sans attendre')
  // Deux comptes à lire, Vinted refuse encore : une seule page essayée toutes les dix minutes, chaque fois un autre compte.
  await saveRivals(db,{action:'rival-add',links:'vinted.fr/member/78 vinted.fr/member/79'},t0+2*h)
  assert.equal((await rivalReport(db,pc,{id:'77',problem:'refused'},t0+2*h)).paused,true)
  for(const [k,id] of ['78','79'].entries()){
    const at=t0+2*h+10*m*(k+1)
    assert.equal((await rivalNext(db,pc,{scout:true},at-1000)).paused,true)
    assert.deepEqual(await rivalNext(db,pc,{scout:true},at),{closet:{id,url:'https://www.vinted.fr/member/'+id}},'un compte suivi passe avant la recherche de comptes')
    assert.equal((await rivalReport(db,pc,{id,problem:'refused'},at)).paused,true)
  }
  assert.equal((await listRivals(db,'today',t0+2*h+20*m)).paused_until,'2026-12-28T10:30:00.000Z')
  // Une pause de six heures posée avant ce réglage ne tient plus.
  rows.set('rival-state',{...rows.get('rival-state'),paused_until:'2026-12-28T18:00:00.000Z'})
  assert.equal((await rivalNext(db,pc,{},t0+4*h)).closet.id,'77')
})

test('ajout et retrait : doublon et lien faux refusés ; un compte retiré n’est plus lu, son historique revient avec lui',async()=>{
  const {db}=base();await follow(db)
  await assert.rejects(follow(db),/déjà suivi/)
  await assert.rejects(saveRivals(db,{action:'rival-add',links:'robe'}),/n’est pas un lien de profil/)
  await assert.rejects(saveRivals(db,{action:'rival-add',links:' '}),/Colle le lien/)
  await rivalReport(db,pc,closet([1,2]),t0);await rivalReport(db,pc,closet([2]),t0+h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}]},t0+h)
  await saveRivals(db,{action:'rival-remove',id:'77'})
  assert.deepEqual((await listRivals(db,'today',t0+h)).accounts,[])
  assert.deepEqual(await rivalReport(db,pc,closet([1]),t0+2*h),{saved:false,check:[]})
  await assert.rejects(saveRivals(db,{action:'rival-remove',id:'77'}),/plus suivi/)
  await follow(db)
  assert.deepEqual(await sold(db,t0+2*h),['1'])
})

test('périodes à l’heure de Paris, et champs du robot relus un par un',async()=>{
  assert.deepEqual(periodDays('today',Date.parse('2026-12-28T23:30:00Z')),['2026-12-29'])
  assert.deepEqual(periodDays('yesterday',Date.parse('2026-12-28T23:30:00Z')),['2026-12-28'])
  assert.equal(periodDays('week',t0).length,7)
  assert.deepEqual([periodDays('month',t0).length,periodDays('month',t0).at(-1)],[30,'2026-11-29'])
  assert.equal(periodDays('autre',t0).length,1)
  const {db,rows}=base();await follow(db)
  await rivalReport(db,pc,closet([ad(1,{image:'https://piege.example/x.jpg',price:'gratuit',secret:'x'}),{id:'pas-un-numero'}]),t0)
  assert.deepEqual(rows.get('rival:77').ads,{1:{id:'1',title:'Robe 1',brand:'Lyva',size:'M',price:null,image:'',likes:2}})
})

test('durée de vente : connue pour une annonce mise en ligne pendant le suivi, jamais devinée pour les autres',async()=>{
  const {db}=base();await follow(db)
  const hours=async(now,period='month')=>Object.fromEntries((await listRivals(db,period,now)).accounts[0].sold.map(i=>[i.id,i.hours]))
  const sell=async(ids,now)=>rivalChecked(db,pc,{id:'77',results:ids.map(id=>({id,state:'sold'}))},now)
  await rivalReport(db,pc,closet([100,101,102]),t0)
  // 103 arrive pendant le suivi ; 50 est une vieille annonce démasquée : sa mise en ligne reste inconnue.
  await rivalReport(db,pc,closet([50,100,101,102,103]),t0+h)
  await rivalReport(db,pc,closet([50,100,101,102,103]),t0+4*h)
  await rivalReport(db,pc,closet([101,102]),t0+5*h);await sell(['50','100','103'],t0+5*h)
  assert.deepEqual(await hours(t0+5*h),{50:null,100:null,103:4})
  // Robot éteint la nuit : 104 vendue une heure après l'allumage = durée trop floue ; 105, trois jours plus tard = connue.
  await rivalReport(db,pc,closet([101,102,104,105]),t0+15*h)
  await rivalReport(db,pc,closet([101,102,105]),t0+16*h);await sell(['104'],t0+16*h)
  for(let k=17;k<=88;k++)await rivalReport(db,pc,closet([101,102,105]),t0+k*h)
  await rivalReport(db,pc,closet([101,102]),t0+89*h);await sell(['105'],t0+89*h)
  assert.deepEqual(await hours(t0+89*h),{50:null,100:null,103:4,104:null,105:79})
  // Lecture d'avant incomplète : 106 était peut-être déjà en ligne sans avoir été lue.
  await rivalReport(db,pc,closet([101],{count:9}),t0+90*h);await rivalReport(db,pc,closet([101,102,106]),t0+91*h)
  await rivalReport(db,pc,closet([101,102]),t0+92*h);await sell(['106'],t0+92*h)
  assert.equal((await hours(t0+92*h))[106],null)
  assert.ok(!('posted' in (await listRivals(db,'month',t0+200*h)).accounts[0].sold[0]))
  assert.equal(Object.keys(await hours(t0+200*h,'week')).length,2,'7 jours : les anciennes ventes n’y sont plus')
})

test('article sans taille : l’état de l’article n’est pas pris pour une taille, même sur une vente déjà enregistrée',async()=>{
  const {db,rows}=base();await follow(db)
  const list=['Très bon état','Neuf sans étiquette','Neuf avec étiquette','Bon état','Satisfaisant','45 x 45 cm','Taille unique','M'].map((size,i)=>ad(i+1,{size}))
  await rivalReport(db,pc,closet(list),t0)
  assert.deepEqual(Object.values(rows.get('rival:77').ads).map(i=>i.size),['','','','','','45 x 45 cm','Taille unique','M'])
  rows.set('rival-log:77:2026-12-28',{id:'77',day:'2026-12-28',sold:[{id:'9',title:'Tapis',size:'Très bon état',price:34.99,at:'2026-12-28T08:00:00.000Z'}]})
  acc(rows,77).days=['2026-12-28']
  assert.equal((await listRivals(db,'today',t0)).accounts[0].sold[0].size,'')
})

test('accès : la page et ses boutons pour l’administrateur seul, les appels du robot pour un appareil associé',async()=>{
  const [catalog,collector]=await Promise.all(['../api/catalog.js','../api/collector.js'].map(p=>readFile(new URL(p,import.meta.url),'utf8')))
  const route=catalog.slice(catalog.indexOf("['rivals','rival-reviews','rival-sort','rival-train','rival-photo-trial'].includes(req.query?.view)")),allowed=/deviceActions=new Set\(\[(.*?)\]\)/.exec(collector)[1]
  assert.ok(route.indexOf("if(role!=='admin')throw")<Math.min(route.indexOf('rivals.listRivals'),route.indexOf('rivals.listReviews')))
  for(const action of ['rival-add','rival-remove','rival-reject','rival-config'])assert.ok(route.slice(0,300).includes("'"+action+"'"),action)
  for(const action of ['rival_next','rival_report','rival_checked','rival_scout'])assert.ok(allowed.includes("'"+action+"'")&&collector.includes(action+':rivals.'),action)
})

test('des milliers de comptes : le garde-fou est à 5000, et la page ne lit que les jours où un compte a vendu',async()=>{
  const {db,rows,asked}=base(),many=n=>Array.from({length:n},(_,i)=>({id:String(1000+i),login:'c'+i}))
  rows.set('rival-config',{on:true,accounts:many(pace.accounts-1)})
  assert.deepEqual(await saveRivals(db,{action:'rival-add',links:'vinted.fr/member/77'},t0),{added:1})
  await assert.rejects(saveRivals(db,{action:'rival-add',links:'vinted.fr/member/78'},t0),/5000 comptes au plus/)
  await rivalReport(db,pc,closet([1,2]),t0);await rivalReport(db,pc,closet([2]),t0+h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}]},t0+h)
  // Les autres n'ont jamais été lus : on ne sait rien de leurs jours, ils sont demandés comme avant. Une fois lus, plus rien.
  for(const a of many(pace.accounts-1))put(rows,a.id,{since:new Date(t0).toISOString(),days:[]})
  asked.length=0
  const list=await listRivals(db,'month',t0+h)
  assert.equal(list.accounts.length,5000);assert.equal(list.max,5000)
  assert.deepEqual(asked.filter(k=>k.startsWith('rival-log:')),['rival-log:77:2026-12-28'])
  assert.deepEqual(list.accounts.find(a=>a.id==='77').sold.map(i=>i.id),['1'])
  // Un compte suivi avant ce repère : ses anciennes ventes restent visibles, avant et après sa lecture suivante.
  put(rows,77,{since:'2026-12-20T08:00:00.000Z',read_at:'2026-12-28T09:00:00.000Z'})
  rows.set('rival-log:77:2026-12-22',{id:'77',day:'2026-12-22',sold:[{...ad(9),at:'2026-12-22T10:00:00.000Z'}]})
  const mine=async now=>(await listRivals(db,'month',now)).accounts.find(a=>a.id==='77').sold.map(i=>i.id)
  assert.deepEqual(await mine(t0+h),['1','9'])
  await rivalReport(db,pc,closet([2]),t0+2*h)
  assert.deepEqual(acc(rows,77).days,['2026-12-20','2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25','2026-12-26','2026-12-27','2026-12-28'])
  assert.deepEqual(await mine(t0+2*h),['1','9'])
})

// 30/12/2026 : une trentaine de comptes vides ou fermés étaient relus chaque heure (18 secondes perdues à chaque fois), et une
// page mal chargée faisait attendre le compte jusqu'à douze heures.
test('page illisible : nouvel essai un quart d’heure après, trois fois ; dressing vide trois fois de suite : deux passages par jour',async()=>{
  const d=24*h,iso=t=>new Date(t).toISOString(),s={since:iso(t0-9*d),sold_at:iso(t0-d)}
  const every=more=>readEvery({...s,...more},t0)/h
  assert.deepEqual([every({problem:'page_unavailable',fails:1}),every({problem:'page_unavailable',fails:2}),every({problem:'page_unavailable',fails:3}),every({problem:'page_unavailable'})],[.25,.25,1,.25])
  assert.deepEqual([every({problem:'empty',fails:2}),every({problem:'empty',fails:3}),every({problem:'account_missing',fails:5}),every({problem:'empty'}),every({fails:9})],[1,12,12,1,1])
  const {db,rows}=base();await follow(db)
  await rivalNext(db,pc,{},t0);await rivalReport(db,pc,closet([1,2,3,4]),t0)
  // Page illisible à 9 h : relue à 9 h 15, pas à 11 h (compte suivi depuis moins de trois jours : toutes les 2 heures).
  assert.equal((await rivalNext(db,pc,{},t0+2*h)).closet.id,'77');await rivalReport(db,pc,{id:'77',problem:'page_unavailable'},t0+2*h)
  assert.deepEqual([acc(rows,77).problem,acc(rows,77).fails],['page_unavailable',1])
  assert.deepEqual(await rivalNext(db,pc,{},t0+2*h+14*60000),{wait:60})
  assert.equal((await rivalNext(db,pc,{},t0+2*h+15*60000)).closet.id,'77')
  // Lue pour de bon : le compteur repart de zéro et le rythme redevient normal.
  await rivalReport(db,pc,closet([1,2,3,4]),t0+2*h+15*60000)
  assert.deepEqual([acc(rows,77).problem,'fails' in acc(rows,77)],[null,false])
  assert.deepEqual(await rivalNext(db,pc,{},t0+3*h),{wait:600})
  // Dressing vide trois fois de suite : il n'est plus relu que toutes les douze heures. Une vraie lecture efface tout.
  let at=t0+5*h
  for(let k=1;k<=3;k++){assert.equal((await rivalNext(db,pc,{},at)).closet.id,'77','passage '+k);await rivalReport(db,pc,closet([]),at);assert.equal(acc(rows,77).fails,k);at+=2*h}
  assert.equal((await listRivals(db,'today',at)).accounts[0].every,12)
  assert.deepEqual(await rivalNext(db,pc,{},at),{wait:600});assert.equal((await rivalNext(db,pc,{},at+10*h)).closet.id,'77')
  await rivalReport(db,pc,closet([1,2,3,4]),at+10*h)
  assert.deepEqual([(await listRivals(db,'today',at+10*h)).accounts[0].problem,(await listRivals(db,'today',at+10*h)).accounts[0].every],[null,2])
})

test('rythme selon les ventes : chaque heure tant que le compte vend, toutes les 2 heures les trois premiers jours, puis toutes les 6 ou 12 heures',async()=>{
  const d=24*h,iso=t=>new Date(t).toISOString(),s=(since,sold)=>({since:iso(t0-since),...(sold&&{sold_at:iso(t0-sold)})})
  assert.deepEqual([undefined,s(2*d),s(9*d,d),s(9*d,3*d),s(30*d,8*d),s(30*d,22*d),s(4*d)].map(v=>readEvery(v,t0)/h),[1,2,1,2,6,12,12])
  // 77 a vendu hier, 78 n'a rien vendu depuis dix jours : le robot retourne chez 77 six fois avant de repasser chez 78.
  const {db,rows}=base();await saveRivals(db,{action:'rival-add',links:'vinted.fr/member/77 vinted.fr/member/78'},t0)
  rows.set('rival-state',{accounts:{77:{...s(10*d,d),tried_at:iso(t0-h)},78:{...s(10*d),tried_at:iso(t0-2*h)}}})
  assert.equal((await rivalNext(db,pc,{},t0)).closet.id,'77')
  assert.deepEqual(await rivalNext(db,pc,{},t0+60000),{wait:600})
  assert.deepEqual(await rivalNext(db,pc,{},t0+h-30000),{wait:60},'la plus proche des deux attentes')
  assert.equal((await rivalNext(db,pc,{},t0+4*h+480000)).closet.id,'77')
  assert.deepEqual(await rivalNext(db,pc,{},t0+5*h),{wait:480},'78 est le plus en retard sur son rythme, mais 77 sera prêt avant lui')
  assert.deepEqual([(await rivalNext(db,pc,{},t0+10*h)).closet.id,(await rivalNext(db,pc,{},t0+10*h+1000)).closet.id],['77','78'],'tous deux en retard : celui qui vend d’abord, puis l’autre')
  assert.deepEqual((await listRivals(db,'today',t0)).accounts.map(a=>a.every),[1,12])
  // Une vente vue : le compte repasse à une lecture par heure.
  await rivalReport(db,pc,closet([1,2],{id:'78'}),t0+10*h);await rivalReport(db,pc,closet([ad(1,{sold:true}),2],{id:'78'}),t0+11*h)
  assert.equal(acc(rows,78).sold_at,iso(t0+11*h))
  assert.equal((await listRivals(db,'today',t0+11*h)).accounts[1].every,1)
})

test('retard du robot : la page dit combien de comptes n’ont pas été relus depuis plus de deux fois leur rythme',async()=>{
  const {db,rows}=base(),iso=t=>new Date(t).toISOString(),d=24*h
  await saveRivals(db,{action:'rival-add',links:'vinted.fr/member/77 vinted.fr/member/78 vinted.fr/member/79 vinted.fr/member/80 vinted.fr/member/81'},t0-10*h)
  // 77 vend et a été lu il y a 4 h (rythme 1 h) : en retard. 78, sans vente, lu il y a 20 h (rythme 12 h) : à l'heure.
  // 79, sans vente, lu il y a 30 h : en retard. 80 a un dressing illisible : ce n'est pas un retard. 81 jamais lu, ajouté il y a 10 h.
  put(rows,77,{since:iso(t0-9*d),sold_at:iso(t0-d),read_at:iso(t0-4*h)});put(rows,78,{since:iso(t0-9*d),read_at:iso(t0-20*h)})
  put(rows,79,{since:iso(t0-9*d),read_at:iso(t0-30*h)});put(rows,80,{since:iso(t0-9*d),read_at:iso(t0-30*h),problem:'empty'})
  assert.equal((await listRivals(db,'today',t0)).late,3)
  acc(rows,77).read_at=iso(t0-2*h)
  assert.equal((await listRivals(db,'today',t0)).late,2)
})

test('panne juste après une vente vue sur sa page : la vente reste visible',async()=>{
  const {db,broken}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2]),t0);await rivalReport(db,pc,closet([2]),t0+h)
  broken.add('rival:77')
  await assert.rejects(rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold'}]},t0+h))
  assert.deepEqual(await sold(db,t0+h),['1'])
})

test('des milliers de comptes sans ralentir : chaque compte est rangé dans son paquet, une lecture ne relit et ne réécrit que le sien',async()=>{
  const {db,rows,asked}=base()
  await saveRivals(db,{action:'rival-add',links:Array.from({length:200},(_,i)=>'vinted.fr/member/'+(77+i)).join(' ')},t0)
  assert.deepEqual(Object.keys(rows.get(part(77)).accounts),['77','141','205','269'])
  const written=[],set=rows.set.bind(rows);rows.set=(k,v)=>{written.push(k);return set(k,v)}
  // Le robot demande un dressing : tous les comptes sont relus, un seul paquet est réécrit.
  const {closet:job}=await rivalNext(db,pc,{},t0)
  assert.deepEqual([...new Set(written.filter(k=>k.startsWith('rival-state:')))],[part(job.id)])
  // Le calendrier : une ligne par compte suivi, dans la seule fiche que le robot fait lire à chaque demande.
  assert.equal(Object.keys(rows.get('rival-state').due).length,200)
  asked.length=0
  assert.equal((await rivalNext(db,pc,{},t0+1000)).closet.id,'101')
  assert.deepEqual([...new Set(asked.filter(k=>k.startsWith('rival')))].sort(),['rival-state',part(101)].sort(),'ni la liste des comptes, ni les autres paquets')
  written.length=0;asked.length=0
  await rivalReport(db,pc,closet([1,2],{id:job.id}),t0)
  assert.deepEqual([...new Set(written.filter(k=>k.startsWith('rival-state:')))],[part(job.id)],'un seul paquet réécrit')
  assert.deepEqual([...new Set(asked.filter(k=>k.startsWith('rival-state')))].sort(),['rival-state',part(job.id)].sort())
  assert.equal(acc(rows,job.id).online,2)
  // Un compte qui n'est pas suivi : son compte rendu est refusé, rien n'est écrit.
  written.length=0
  assert.deepEqual(await rivalReport(db,pc,closet([1],{id:'9999'}),t0),{saved:false,check:[]})
  assert.deepEqual(written,[])
})

test('passage au rangement par paquets : l’ancienne fiche unique est reprise sans rien perdre ; un compte retiré puis remis retrouve ses ventes',async()=>{
  const {db,rows}=base(),d=24*h,iso=t=>new Date(t).toISOString()
  rows.set('rival-config',{on:true,accounts:[{id:'77',login:'a',added_at:iso(t0-5*d)},{id:'78',login:'b',added_at:iso(t0-5*d)}],rejected:['90']})
  rows.set('rival-state',{last_at:iso(t0-h),accounts:{77:{login:'a',since:iso(t0-5*d),sold_at:iso(t0-d),days:['2026-12-27'],tried_at:iso(t0-h/2)},78:{since:iso(t0-5*d),tried_at:iso(t0-3*h)}}})
  assert.deepEqual(await rivalNext(db,pc,{},t0),{wait:600})
  assert.deepEqual(rows.get('rival-state'),{last_at:iso(t0-h),v:3,on:true,synced_at:iso(t0),due:{77:[(t0+h/2)/1000,1],78:[(t0+9*h)/1000,12]}})
  assert.deepEqual([acc(rows,77).days,acc(rows,77).sold_at,acc(rows,78).since],[['2026-12-27'],iso(t0-d),iso(t0-5*d)])
  assert.deepEqual(acc(rows,90),{off:true,rejected:true},'« Pas du drop » reste connu de la recherche')
  assert.deepEqual((await listRivals(db,'today',t0)).accounts.map(a=>a.every),[1,12])
  await saveRivals(db,{action:'rival-remove',id:'77'},t0)
  assert.deepEqual([acc(rows,77).off,Object.keys(rows.get('rival-state').due)],[true,['78']])
  assert.deepEqual(await rivalReport(db,pc,closet([1],{id:'77'}),t0),{saved:false,check:[]})
  await saveRivals(db,{action:'rival-add',links:'vinted.fr/member/77'},t0+h)
  assert.deepEqual([acc(rows,77).off,acc(rows,77).days,Object.keys(rows.get('rival-state').due)],[undefined,['2026-12-27'],['77','78']])
  // Une ligne perdue dans le calendrier : il est refait tout seul depuis la liste des comptes, six heures après.
  delete rows.get('rival-state').due[78]
  assert.equal((await rivalNext(db,pc,{},t0+5*h)).closet.id,'77')
  assert.deepEqual(Object.keys(rows.get('rival-state').due),['77'])
  await rivalNext(db,pc,{},t0+6*h+1000)
  assert.deepEqual(Object.keys(rows.get('rival-state').due),['77','78'])
})

test('un seul dressing à la fois, le plus en retard d’abord, même pour un robot qui demande encore un lot',async()=>{
  const {db,rows}=base(),iso=t=>new Date(t).toISOString(),url=id=>'https://www.vinted.fr/member/'+id
  await saveRivals(db,{action:'rival-add',links:Array.from({length:11},(_,i)=>'vinted.fr/member/'+(70+i)).join(' ')},t0)
  // 75 vient d'être lu : il n'est pas dû.
  put(rows,75,{added_at:iso(t0),tried_at:iso(t0-600000)})
  assert.deepEqual(await rivalNext(db,pc,{batch:true},t0),{closet:{id:'70',url:url(70)}})
  assert.equal(acc(rows,70).tried_at,iso(t0));assert.equal(acc(rows,71).tried_at,undefined,'les autres gardent leur tour')
  const got=[]
  for(let k=1;k<=9;k++)got.push((await rivalNext(db,pc,{},t0+k*1000)).closet.id)
  assert.deepEqual(got,['71','72','73','74','76','77','78','79','80'])
  assert.deepEqual(await rivalNext(db,pc,{},t0+10000),{wait:600})
  assert.deepEqual(await rivalNext(db,pc,{},t0+h+2000),{closet:{id:'75',url:url(75)}})
})

test('reprise ou allumage : le robot est prévenu tout de suite ; un autre réglage ne le réveille pas, et un réveil raté ne bloque rien',async()=>{
  const {db,rows}=base();let woken=0
  const wake=async given=>{assert.equal(given,db);woken++}
  rows.set('rival-config',{on:true,accounts:[]})
  await saveRivals(db,{action:'rival-config',resume:true},t0,wake);assert.equal(woken,1)
  await saveRivals(db,{action:'rival-config',temu_resume:true},t0,wake);assert.equal(woken,2)
  await saveRivals(db,{action:'rival-config',on:true},t0,wake);assert.equal(woken,3)
  await saveRivals(db,{action:'rival-config',temu:true},t0,wake);assert.equal(woken,4)
  await saveRivals(db,{action:'rival-config',on:false},t0,wake)
  await saveRivals(db,{action:'rival-config',temu:false},t0,wake)
  await saveRivals(db,{action:'rival-config',scout:false},t0,wake)
  assert.equal(woken,4)
  await saveRivals(db,{action:'rival-config',on:true},t0,wake)
  assert.equal((await saveRivals(db,{action:'rival-config',resume:true},t0,async()=>{throw Error('injoignable')})).on,true)
})

test('mise en ligne et vendue entre deux lectures : la vente compte ; une vieille vente jamais vue, ou la première lecture, non',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([10,11,12,ad(13,{sold:true})]),t0)
  // 20 et 21 sont nées après la première lecture et portent déjà « Vendu ». 5 est une vieille vente qui réapparaît.
  const r=await rivalReport(db,pc,closet([10,11,12,ad(13,{sold:true}),ad(20,{sold:true}),ad(21,{sold:true}),ad(5,{sold:true})]),t0+h)
  assert.deepEqual((await sold(db,t0+h)).sort(),['20','21'])
  assert.deepEqual(r.check.map(c=>c.id).sort(),['20','21'],'leur fiche est lue')
  assert.equal((await listRivals(db,'today',t0+h)).accounts[0].sold[0].hours,1,'vendue en une heure environ')
  await rivalReport(db,pc,closet([10,11,12,ad(20,{sold:true}),ad(21,{sold:true})]),t0+2*h)
  assert.equal((await sold(db,t0+2*h)).length,2,'jamais deux fois')
  // Lecture d'avant incomplète : impossible de savoir si l'annonce est nouvelle, rien n'est inventé.
  const other=base();await follow(other.db)
  await rivalReport(other.db,pc,closet([10,11],{count:30}),t0);await rivalReport(other.db,pc,closet([10,11,ad(20,{sold:true})]),t0+h)
  assert.deepEqual(await sold(other.db,t0+h),[])
})

test('dressing dont la liste ne va jamais au bout : une annonce récente qui disparaît est vérifiée, le bas non lu est laissé tranquille',async()=>{
  const {db}=base();await follow(db)
  const ids=(from,to)=>Array.from({length:to-from+1},(_,k)=>from+k)
  await rivalReport(db,pc,closet(ids(101,300),{count:500}),t0)
  // 250 a disparu du milieu ; les dix plus anciennes ont été poussées hors de la liste par dix nouvelles.
  const r=await rivalReport(db,pc,closet([...ids(111,310)].filter(i=>i!==250),{count:500}),t0+h)
  assert.deepEqual(r.check.map(c=>c.id),['250'])
  await rivalChecked(db,pc,{id:'77',results:[{id:'250',state:'sold',...sheet}]},t0+h)
  assert.deepEqual(await sold(db,t0+h),['250'])
  // Mise en ligne et vendue entre deux lectures : comptée, sans durée inventée.
  await rivalReport(db,pc,closet([ad(400,{sold:true}),...ids(111,310).filter(i=>i!==250)],{count:500}),t0+h)
  assert.deepEqual((await sold(db,t0+h)).sort(),['250','400'])
  // La liste a mal chargé (beaucoup d'absentes) : rien n'est ouvert, à part la fiche de la vente.
  assert.deepEqual((await rivalReport(db,pc,closet(ids(111,310).filter(i=>i%3),{count:500}),t0+2*h)).check.map(c=>c.id),['400'])
})

test('fiche d’une vente pas lue : sa page est rouverte aux passages suivants, quatre fois au plus',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3]),t0)
  const looks=[]
  await rivalReport(db,pc,closet([ad(1,{sold:true}),2,3]),t0+h)
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'unknown'}]},t0+h)
  const again=await rivalReport(db,pc,closet([ad(1,{sold:true}),2,3]),t0+2*h)
  assert.deepEqual(again.check.map(c=>c.id),['1'])
  await rivalChecked(db,pc,{id:'77',results:[{id:'1',state:'sold',...sheet}]},t0+2*h)
  assert.equal((await listRivals(db,'today',t0+2*h)).accounts[0].sold[0].category_id,'1960')
  assert.deepEqual((await rivalReport(db,pc,closet([ad(1,{sold:true}),2,3]),t0+3*h)).check,[])
  for(let k=4;k<12;k++){
    const {check}=await rivalReport(db,pc,closet([ad(1,{sold:true}),ad(2,{sold:true}),3]),t0+k*h);looks.push(...check.map(c=>c.id))
    await rivalChecked(db,pc,{id:'77',results:check.map(c=>({id:c.id,state:'unknown'}))},t0+k*h)
  }
  assert.deepEqual(looks,['2','2','2','2'])
})

test('page d’une annonce disparue qui ne s’ouvre pas : elle n’est pas oubliée après six essais, sa vente est encore vue',async()=>{
  const {db}=base();await follow(db)
  await rivalReport(db,pc,closet([1,2,3]),t0)
  for(let k=1;k<=10;k++){
    const {check}=await rivalReport(db,pc,closet([2,3]),t0+k*h)
    await rivalChecked(db,pc,{id:'77',results:check.map(c=>({id:c.id,state:k<10?'unknown':'sold',...(k===10&&sheet)}))},t0+k*h)
  }
  assert.deepEqual(await sold(db,t0+10*h),['1'])
})
