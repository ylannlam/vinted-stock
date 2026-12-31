import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {closetGap,createVintedWatch,vintedPage} from './vinted.mjs'

// Fausses pages Vinted, calquées sur les vraies (27/12/2026) : cartes « grid-item » chargées en descendant, bandeau « Vendu »,
// bouton d'achat, page introuvable.
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const card=i=>`<div data-testid="grid-item" style="height:400px"><div data-testid="product-item-id-${i.id}"><img data-testid="product-item-id-${i.id}--image--img" src="https://images1.vinted.net/t/${i.id}/310x430/a.jpeg?s=1">
 ${i.sold?'<p>Vendu</p>':''}${i.plain?`<a href="/items/${i.id}">,,${i.plain}, état: Très bon état, taille: XL, 46,00&nbsp;€</a>`:`<a href="/items/${i.id}" title="Robe longue à bretelles, dos nu, marque: Lyva, état: Très bon état, taille: XL, 46,00&nbsp;€, 49,00&nbsp;€, frais Vinted inclus"></a>`}
 <span data-testid="favourite-count-text">7</span><p data-testid="product-item-id-${i.id}--description-title">${i.plain||'Lyva'}</p><p data-testid="product-item-id-${i.id}--description-subtitle">XL · Très bon état</p>
 <p data-testid="product-item-id-${i.id}--price-text">1&nbsp;046,00&nbsp;€</p></div></div>`
const closetHtml=(items,{count=items.length,lazy=20}={})=>`<html><head><title>vendeuse</title></head><body><main><h1 data-testid="profile-username">vendeuse</h1><p>${count} articles</p><div id="g">${items.slice(0,lazy).map(card).join('')}</div></main>
 <div id="onetrust"><button onclick="fetch('/tout-accepter',{method:'POST'})">Accepter tout</button><button id="onetrust-reject-all-handler" onclick="fetch('/requis',{method:'POST'});this.parentNode.remove()">Cookies requis uniquement</button></div>
 <script>const rest=${JSON.stringify(items.slice(lazy).map(card))};let busy=false;addEventListener('scroll',()=>{if(busy||innerHeight+scrollY<document.body.scrollHeight-50)return;busy=true;setTimeout(()=>{document.getElementById('g').insertAdjacentHTML('beforeend',rest.splice(0,20).join(''));busy=false},120)})</script></body></html>`
const others='<div data-testid="item-page-other_user_items-plugin"><div data-testid="other_user_items-5--summary"><p>Vendu</p></div></div>'
const itemHtml=(state,extra='')=>`<html><body><main><h1>Robe</h1><div data-testid="item-page-summary-plugin">Robe longue, presque vendue</div>${state==='sold'?'<div><div>Vendu</div></div>':state==='reserved'?'<div>Réservé</div>':state==='online'?'<button data-testid="item-buy-button" onclick="fetch(\'/achat\',{method:\'POST\'})">Acheter</button>':''}${extra}${others}</main></body></html>`
const list=(n,from=1)=>Array.from({length:n},(_,i)=>({id:String(from+i)}))

async function run({plans,pages,turns=plans.length,probe}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const calls=[],writes=[],visits=[],queries=[],logs=[],waits=[];let opened=0,closed=0,shift=0,k=0,tabs=0,reads=0
  try{
    const open=async()=>{
      opened++
      const context=await app.newContext({locale:'fr-FR',viewport:{width:1100,height:800}})
      await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.hostname!=='www.vinted.fr')return route.abort()
        if(route.request().method()!=='GET'){writes.push(url.pathname);return route.fulfill({body:'ok'})}
        if(url.pathname==='/favicon.ico')return route.fulfill({status:404,body:''})
        visits.push(url.pathname)
        if(url.pathname==='/catalog')queries.push(url.search)
        const page=pages[url.pathname]
        return route.fulfill({status:page?.status||(page?200:404),contentType:'text/html; charset=utf-8',body:page?.html||page||'<html><body><h1>Page not found</h1></body></html>'})
      })
      context.on('page',()=>tabs++)
      return {page:await context.newPage(),close:async()=>{closed++;await context.close()}}
    }
    const watch=createVintedWatch({open,log:m=>logs.push(m),onRead:()=>{reads++},now:()=>Date.now()+shift,patience:1500,settle:900,wait:ms=>waits.push(ms)&&ms>1000?Promise.resolve():new Promise(r=>setTimeout(r,ms)),
      api:async body=>{
        calls.push(structuredClone(body))
        return body.action==='rival_next'?plans[k++]||{wait:600}:body.action==='rival_report'?plans[k-1].answer||{saved:true,check:[]}:{saved:true}
      }})
    const results=[],probed=probe?await watch.probe(probe):null
    for(let i=0;i<turns;i++){results.push(await watch.turn());shift+=600000}
    const before={opened,closed};await watch.close()
    return {calls,writes,visits,queries,logs,results,...before,tabs,waits,watch,probed,reads}
  }finally{await app.close()}
}
const job=(answer)=>({closet:{id:'77',url:'https://www.vinted.fr/member/77'},answer})
const check=ids=>({saved:true,check:ids.map(id=>({id,url:'https://www.vinted.fr/items/'+id}))})
const reports=calls=>calls.filter(c=>c.action==='rival_report')

test('adresses : seulement un dressing ou une annonce sur www.vinted.fr',()=>{
  // Recherche : la page du catalogue avec le texte cherché, et rien d'autre.
  assert.ok(vintedPage('https://www.vinted.fr/catalog?search_text=lampe%20champignon','search'))
  for(const u of ['https://www.vinted.fr/catalog?search_text=a&order=newest_first','https://www.vinted.fr/catalog','https://www.vinted.fr/member/77','https://www.vinted.fr/catalog/12-robes?search_text=a','https://vinted.fr.piege.com/catalog?search_text=a'])assert.equal(vintedPage(u,'search'),false,u)
  assert.ok(vintedPage('https://www.vinted.fr/member/77','closet')&&vintedPage('https://www.vinted.fr/items/9-robe','item'))
  for(const [u,k] of [['https://www.vinted.fr/items/9','closet'],['https://www.vinted.fr/member/77','item'],['http://www.vinted.fr/member/77','closet'],['https://www.vinted.fr/member/77/edit','closet'],['https://vinted.fr.piege.com/member/77','closet'],['https://www.vinted.fr/checkout','item']])assert.equal(vintedPage(u,k),false,u)
})

test('dressing lu en entier en descendant, puis chaque annonce disparue : vendue, réservée, en ligne ou introuvable',{skip:!chrome},async()=>{
  const r=await run({plans:[job(check(['101','102','103','104','105']))],pages:{'/member/77':closetHtml([...list(46),{id:'47',sold:true}]),
    '/items/101':itemHtml('sold'),'/items/102':itemHtml('online'),'/items/103':itemHtml('reserved'),'/items/105':itemHtml('')}})
  const [report]=reports(r.calls)
  assert.equal(report.items.length,47);assert.equal(report.count,47);assert.equal(report.login,'vendeuse')
  assert.deepEqual(report.items[0],{id:'1',title:'Robe longue à bretelles, dos nu',brand:'Lyva',size:'XL',price:1046,image:'https://images1.vinted.net/t/1/310x430/a.jpeg?s=1',likes:7,sold:false,state:'Très bon état'})
  assert.deepEqual(report.items.filter(i=>i.sold).map(i=>i.id),['47'])
  // « Vendu » sur une autre annonce du vendeur, plus bas dans la page, ne compte pas (105).
  assert.deepEqual(r.calls.at(-1),{action:'rival_checked',id:'77',results:[{id:'101',state:'sold'},{id:'102',state:'online'},{id:'103',state:'reserved'},{id:'104',state:'gone'},{id:'105',state:'unknown'}]})
  // Le seul clic : refuser les cookies facultatifs. Jamais « Acheter ».
  assert.deepEqual(r.writes,['/requis'])
  assert.equal(r.results[0],true)
})

// Fiche d'une vraie annonce (28/12/2026) : fil d'Ariane, attributs « item-attributes-… », description, photos « item-photo-N ».
// Le dernier lien du fil mêle marque et rubrique ; les autres annonces du vendeur ont aussi un cœur et une photo.
const sheet=`<div data-testid="grid-item"><button data-testid="favourite-button" aria-label="Ajouter aux favoris, ajouté aux favoris par 99 utilisateurs"></button><div data-testid="item-photo-9"><img src="https://images1.vinted.net/t/9/f800/z.webp?s=9"></div></div>
 <button data-testid="favourite-button" aria-label="Ajouter aux favoris, ajouté aux favoris par 12 utilisateurs"></button>
 <div data-testid="item-photo-1"><img data-testid="item-photo-1--img" src="https://images1.vinted.net/t/1/f800/a.webp?s=1"></div><div data-testid="item-photo-2"><img src="https://images1.vinted.net/t/2/f800/b.webp?s=2"></div><div data-testid="item-photo-3"><img src="https://images1.vinted.net/t/1/f800/a.webp?s=1"></div>
 <a data-testid="breadcrumb" href="/catalog/1918-home?referrer=item-crumbs"><span>Maison</span></a><a data-testid="breadcrumb" href="/catalog/1934-decor?referrer=item-crumbs"><span> Décoration </span></a><a data-testid="breadcrumb" href="/catalog/1960-lighting?referrer=item-crumbs">Luminaires</a><a data-testid="breadcrumb" href="/catalog/1960-lighting/brand/9-lyva?referrer=item-crumbs">Lyva Luminaires</a><a href="/member/77?referrer=item-crumbs">Vendeuse</a>
 <div data-testid="item-attributes-status"><div>État</div><div><span itemprop="status">Neuf sans étiquette</span><a data-testid="item-attributes-status-faq-link" href="/aide">?</a></div></div>
 <div data-testid="item-attributes-color"><div>Couleur</div><div>Argenté</div></div><div data-testid="item-attributes-upload_date"><div>Ajouté</div><div>Il y a un jour</div></div>
 <div itemprop="description">Lampe   champignon.<br>Neuve, jamais servie.<br><br><br><br>Envoi rapide</div>`
test('annonce vendue : sa fiche part avec le relevé (rubrique, description, couleur, état, photos) ; rien pour une annonce encore en ligne ni pour une fiche vide',{skip:!chrome},async()=>{
  const r=await run({plans:[job(check(['101','102','103']))],pages:{'/member/77':closetHtml(list(3)),'/items/101':itemHtml('sold',sheet),'/items/102':itemHtml('online',sheet),'/items/103':itemHtml('sold')}})
  assert.deepEqual(r.calls.at(-1),{action:'rival_checked',id:'77',results:[{id:'101',state:'sold',details:{category:['Maison','Décoration','Luminaires'],category_id:'1960',
    description:'Lampe champignon.\nNeuve, jamais servie.\n\nEnvoi rapide',color:'Argenté',condition:'Neuf sans étiquette',material:'',
    photos:['https://images1.vinted.net/t/1/f800/a.webp?s=1','https://images1.vinted.net/t/2/f800/b.webp?s=2'],likes:12}},{id:'102',state:'online'},{id:'103',state:'sold'}]})
  assert.deepEqual(r.writes,['/requis'])
})

test('annonce sans marque : le titre est propre et la marque reste vide ; un dressing de 250 annonces est lu en entier',{skip:!chrome},async()=>{
  const r=await run({plans:[job()],pages:{'/member/77':closetHtml([{id:'9001',plain:'Robe marron, manches longues taille S'},...list(249)],{})}})
  const [report]=reports(r.calls)
  assert.deepEqual([report.items[0].title,report.items[0].brand],['Robe marron, manches longues taille S',''])
  assert.deepEqual([report.items.length,report.count],[250,250])
})

test('liste qui ne se charge pas jusqu’au bout : le nombre affiché est transmis, le site saura que la lecture est incomplète',{skip:!chrome},async()=>{
  const r=await run({plans:[job()],pages:{'/member/77':closetHtml(list(25),{count:60})}})
  const [report]=reports(r.calls)
  assert.deepEqual([report.items.length,report.count],[25,60])
})

// 30/12/2026, vu sur le vrai Vinted : un dressing vide n'écrit pas « 0 article ». Le robot attendait 15 secondes puis le disait
// « illisible » ; une page restée sans annonces était dite « vide » à tort.
test('dressing vide : reconnu tout de suite, lu comme zéro annonce ; page restée sans annonces : illisible, pas « vide »',{skip:!chrome},async()=>{
  const profile=body=>'<html><head><title>vendeuse</title></head><body><main><h1 data-testid="profile-username">vendeuse</h1>'+body+'</main></body></html>'
  const none=profile('<p>Publie régulièrement au moins 5 articles.</p><div data-testid="closet-empty-state"><h2 data-testid="closet-empty-state--title">Aucune annonce pour le moment</h2></div>')
  const t=Date.now(),empty=await run({plans:[job()],pages:{'/member/77':none}})
  assert.deepEqual(reports(empty.calls)[0],{action:'rival_report',id:'77',login:'vendeuse',count:0,items:[]})
  assert.ok(Date.now()-t<6000,'pas d’attente inutile');assert.match(empty.logs.join('|'),/vendeuse, 0 annonce\(s\) lue\(s\) sur 0/)
  const blank=await run({plans:[job()],pages:{'/member/77':profile('<p>Chargement…</p>')}})
  assert.deepEqual(reports(blank.calls)[0],{action:'rival_report',id:'77',problem:'page_unavailable'})
  assert.match(blank.logs.join('|'),/dressing illisible \(page_unavailable\)/)
  // Des annonces à l'écran : le message « vide » d'un autre bloc ne compte pas.
  const full=await run({plans:[job()],pages:{'/member/77':closetHtml(list(3),{count:'x'}).replace('</main>','<div data-testid="closet-empty-state"></div></main>')}})
  assert.deepEqual([reports(full.calls)[0].items.length,reports(full.calls)[0].count],[3,null])
})

test('vérification « humain » : le robot s’arrête sans y toucher et laisse la fenêtre ouverte ; refus et compte fermé sont signalés',{skip:!chrome},async()=>{
  const wall='<html><head><title>Un instant…</title></head><body><button onclick="fetch(\'/clic\',{method:\'POST\'})">Je suis humain</button> Vérification de sécurité</body></html>'
  const human=await run({plans:[job(),{wait:600,paused:true}],pages:{'/member/77':{status:403,html:wall}}})
  assert.deepEqual(reports(human.calls)[0],{action:'rival_report',id:'77',problem:'human_check'})
  assert.deepEqual([human.writes,human.results,human.closed],[[],[false,false],0])
  assert.equal(human.calls.at(-1).action,'rival_next','le site a bien été redemandé pendant la pause')
  const inPage=await run({plans:[job()],pages:{'/member/77':wall}})
  assert.equal(reports(inPage.calls)[0].problem,'human_check')
  const refused=await run({plans:[job()],pages:{'/member/77':{status:429,html:'<html><body>Trop de demandes</body></html>'}}})
  assert.equal(reports(refused.calls)[0].problem,'refused')
  const missing=await run({plans:[job()],pages:{}})
  assert.equal(reports(missing.calls)[0].problem,'account_missing')
  // Au milieu des annonces à vérifier : ce qui a été lu est envoyé, le reste attend.
  const middle=await run({plans:[job(check(['101','102','103']))],pages:{'/member/77':closetHtml(list(2)),'/items/101':itemHtml('sold'),'/items/102':{status:403,html:wall},'/items/103':itemHtml('sold')}})
  assert.deepEqual(middle.calls.at(-1),{action:'rival_checked',id:'77',results:[{id:'101',state:'sold'}],problem:'human_check'})
  assert.ok(!middle.visits.includes('/items/103'))
})

test('rien à lire : la fenêtre Vinted reste ouverte ; robot arrêté : elle ne se rouvre pas',{skip:!chrome},async()=>{
  const r=await run({plans:[job(),{wait:600}],pages:{'/member/77':closetHtml(list(3))}})
  assert.deepEqual([r.opened,r.closed,r.results],[1,0,[true,false]])
  let opened=0
  const watch=createVintedWatch({open:async()=>{opened++;throw Error('fermé')},api:async()=>job(),log:()=>{},wait:async()=>{}})
  await watch.close();await watch.turn()
  assert.equal(opened,0)
})

test('une panne ne sort jamais de la boucle : le reste du robot continue',async()=>{
  let asked=0,stop=false;const logs=[]
  const watch=createVintedWatch({open:async()=>{throw Error('x')},api:async()=>{asked++;stop=true;throw Error('site injoignable')},log:m=>logs.push(m),wait:async()=>{}})
  await watch.run(()=>stop)
  assert.equal(asked,1)
  stop=false;let turns=0
  await watch.run(()=>++turns>3)
  assert.equal(asked,1,'cinq minutes de pause après une panne')
})

// ——— Recherche de nouveaux comptes. ———
const reviews=`<h2>Évaluations</h2><p>(36)</p><p>Évaluations automatiques (26)</p><p>julia28</p><p>il y a 3 jours</p><p>Super vendeuse, colis soigné</p><p>Vinted</p><p>il y a 2 mois</p>
 <p>Évaluation automatique : la vente n'a pas abouti.</p><p>Vinted</p><p>il y a 1 semaine</p><p>Évaluation automatique : vente réalisée avec succès</p>`
// Profil avec ses onglets : les évaluations n'arrivent qu'après un clic sur « Évaluations », un instant plus tard.
const profileHtml=(items,options,tab=true)=>closetHtml(items,options).replace('<main>',`<main><ul><li>Dressing</li>${tab?`<li onclick="setTimeout(()=>document.querySelector('main').append(document.getElementById('rv').content.cloneNode(true)),300)">Évaluations</li>`:''}</ul><template id="rv">${reviews}</template>`)
// Comme sur la vraie page (28/12/2026) : des liens d'inscription « /member/signup » passent avant celui du vendeur.
const adHtml='<html><body><main><h1>Lampe champignon</h1><a href="/member/signup/select_type">S’inscrire</a><a href="/member/4242-bob"><span data-testid="profile-username">bob</span></a><div data-testid="item-page-summary-plugin">Lampe champignon dorée</div><div itemprop="description">Envoi rapide ✨ idéal pour le salon</div><button>Acheter</button><p>Protection acheteurs</p></main></body></html>'
const scouts=calls=>calls.filter(c=>c.action==='rival_scout')
const seek=scout=>({scout})

test('recherche de comptes : une page de résultats, le vendeur d’une annonce, puis son dressing et les dates de ses ventes',{skip:!chrome},async()=>{
  const r=await run({plans:[seek({kind:'search',text:'lampe champignon dorée'}),seek({kind:'ad',id:'9',url:'https://www.vinted.fr/items/9'}),seek({kind:'seller',id:'4242',url:'https://www.vinted.fr/member/4242',limit:25})],
    pages:{'/catalog':closetHtml(list(5)).replace(/<h1.*?<\/h1>/,''),'/items/9':adHtml,'/member/4242':profileHtml(list(60),{count:60})}})
  // Le robot dit qu'il sait chercher : un site d'avant l'ignore, celui d'aujourd'hui lui donne des recherches.
  assert.deepEqual(r.calls[0],{action:'rival_next',scout:true})
  assert.deepEqual(r.queries,['?search_text=lampe%20champignon%20dor%C3%A9e'])
  const [search,ad,seller]=scouts(r.calls)
  assert.deepEqual([search.kind,search.items.length,search.items[0].id,search.items[0].price],['search',5,'1',1046])
  assert.deepEqual([ad.kind,ad.seller],['ad','4242'])
  assert.equal(ad.text,'Envoi rapide ✨ idéal pour le salon')
  // 25 annonces demandées : le dressing de 60 n'est pas lu en entier.
  assert.deepEqual([seller.kind,seller.login,seller.count,seller.items.length],['seller','vendeuse',60,25])
  assert.deepEqual(seller.reviews,['il y a 3 jours','il y a 2 mois','la vente n’a pas abouti','il y a 1 semaine'])
  // Ni pseudo ni commentaire d'acheteur ne partent vers le site.
  assert.ok(!/julia28|colis soigné/.test(JSON.stringify(seller)))
  // Les seuls clics : les cookies facultatifs refusés et l'onglet « Évaluations ». Jamais « Acheter ».
  assert.deepEqual([...new Set(r.writes)],['/requis'])
  assert.deepEqual(r.results,[true,true,true])
  assert.deepEqual(r.logs,['Recherche de comptes : « lampe champignon dorée », 5 annonce(s).','Recherche de comptes : une annonce ouverte pour connaître son vendeur.','Recherche de comptes : dressing de vendeuse lu, 25 annonce(s).'])
})

test('recherche de comptes : aucun résultat, annonce retirée, adresse étrangère, profil sans évaluations ; une vérification arrête tout',{skip:!chrome},async()=>{
  const wall='<html><head><title>Un instant…</title></head><body><button onclick="fetch(\'/clic\',{method:\'POST\'})">Je suis humain</button> Vérification de sécurité</body></html>'
  const r=await run({plans:[seek({kind:'search',text:'rien du tout'}),seek({kind:'ad',id:'8',url:'https://www.vinted.fr/items/8'}),seek({kind:'ad',id:'7',url:'https://ailleurs.example/items/7'}),seek({kind:'seller',id:'4242',url:'https://www.vinted.fr/member/4242'})],
    pages:{'/catalog':'<html><body><main><p>Aucun article trouvé</p></main></body></html>','/member/4242':profileHtml(list(3),{},false)}})
  const [none,gone,foreign,plain]=scouts(r.calls)
  assert.deepEqual(none,{action:'rival_scout',kind:'search',items:[]})
  assert.deepEqual(gone,{action:'rival_scout',kind:'ad',problem:'gone'})
  assert.deepEqual(foreign,{action:'rival_scout',kind:'ad',problem:'page_unavailable'})
  assert.ok(!r.visits.includes('/items/7'),'une adresse hors de www.vinted.fr n’est jamais ouverte')
  assert.deepEqual([plain.items.length,plain.reviews],[3,[]])
  assert.deepEqual(r.results,[true,true,true,true])
  const human=await run({plans:[seek({kind:'ad',id:'9',url:'https://www.vinted.fr/items/9'}),{wait:600,paused:true}],pages:{'/items/9':{status:403,html:wall}}})
  assert.deepEqual(scouts(human.calls),[{action:'rival_scout',kind:'ad',problem:'human_check'}])
  assert.deepEqual([human.writes,human.results,human.closed],[[],[false,false],0])
  assert.match(human.logs[0],/demande une vérification/)
  const inSearch=await run({plans:[seek({kind:'search',text:'lampe'})],pages:{'/catalog':wall}})
  assert.equal(scouts(inSearch.calls)[0].problem,'human_check')
})

test('une seule fenêtre, qui reste ouverte : les dressings passent l’un après l’autre, sans fenêtre de plus, même quand il n’y a rien à lire',{skip:!chrome},async()=>{
  const at=id=>({closet:{id,url:'https://www.vinted.fr/member/'+id}}),closets=Object.fromEntries(['71','72','73'].map((id,k)=>['/member/'+id,closetHtml(list(46,1000*(k+1)))]))
  const r=await run({plans:[at('71'),at('72'),{wait:600},at('73')],pages:closets})
  assert.deepEqual(reports(r.calls).map(c=>[c.id,c.items.length,c.count,c.items[0].id]),[['71',46,46,'1000'],['72',46,46,'2000'],['73',46,46,'3000']])
  assert.deepEqual([r.opened,r.tabs,r.closed,r.results],[1,1,0,[true,true,false,true]])
  assert.deepEqual(r.calls[0],{action:'rival_next',scout:true})
  assert.equal(r.waits.filter(ms=>ms===closetGap).length,3,'un temps d’arrêt après chaque dressing')
})

test('Vinted bloque : une seule page, aucun clic, puis un nouvel essai dix minutes après, encore et encore',async()=>{
  let t=1e9,k=0;const visits=[],calls=[],logs=[]
  const page={isClosed:()=>false,goto:async url=>{visits.push([Math.round((t-1e9)/60000),url.split('/').pop()]);return {status:()=>visits.length<4?429:404}},evaluate:async()=>false}
  const watch=createVintedWatch({open:async()=>({page,close:async()=>{}}),log:m=>logs.push(m),wait:async()=>{},now:()=>t,
    api:async body=>{calls.push(body.action);return body.action==='rival_next'?{closet:{id:String(77+k),url:'https://www.vinted.fr/member/'+(77+k++)}}:{saved:true,check:[]}}})
  for(let minute=0;minute<=30;minute++){await watch.turn();t+=60000}
  assert.deepEqual(visits.slice(0,4),[[0,'77'],[10,'78'],[20,'79'],[30,'80']])
  assert.equal(calls.filter(a=>a==='rival_next').length,4,'rien n’est demandé entre deux essais')
  assert.match(logs[0],/refuse la page\. Nouvel essai dans dix minutes ; SHEIN continue/)
})

test('fenêtre des vêtements : chaque demande au site le dit ; si elle ne s’ouvre pas, rien n’est demandé et l’autre continue',async()=>{
  let stop=false,opens=true;const calls=[],logs=[]
  const page={isClosed:()=>false,goto:async()=>({status:()=>404}),evaluate:async()=>false}
  const make=()=>createVintedWatch({lane:'clothes',open:async()=>{if(!opens)throw Error('la fenêtre ne s’ouvre pas.');return {page,close:async()=>{}}},log:m=>logs.push(m),wait:async()=>{},
    api:async body=>{calls.push(body);return body.action==='rival_next'?{closet:{id:'77',url:'https://www.vinted.fr/member/77'}}:{saved:true}}})
  await make().turn()
  assert.deepEqual(calls.map(c=>[c.action,c.lane]),[['rival_next','clothes'],['rival_report','clothes']]);assert.match(logs[0],/^Vêtements · Concurrents : /)
  calls.length=0;opens=false;let turns=0
  await make().run(()=>++turns>2||stop)
  assert.deepEqual(calls,[]);assert.match(logs.at(-1),/Vêtements · Concurrents à reprendre dans 5 minutes : la fenêtre ne s’ouvre pas/)
})

test('contrôle de démarrage : une recherche publique lue dans la fenêtre du robot, sans rien dire au site, puis le suivi reprend la même fenêtre',{skip:!chrome},async()=>{
  const r=await run({probe:'robe',plans:[job()],pages:{'/catalog':closetHtml(list(5)).replace(/<h1.*?<\/h1>/,''),'/member/77':closetHtml(list(3))}})
  assert.equal(r.probed.items.length,5);assert.equal(r.probed.problem,undefined)
  assert.deepEqual(r.queries,['?search_text=robe']);assert.deepEqual(r.visits,['/catalog','/member/77'])
  assert.deepEqual(r.calls.map(c=>c.action),['rival_next','rival_report'],'la page d’essai n’est pas un travail donné par le site')
  assert.deepEqual([r.opened,r.tabs,[...new Set(r.writes)]],[1,1,['/requis']],'une seule fenêtre, un seul onglet, le seul clic est « Cookies requis uniquement »')
  assert.equal(r.reads,1,'le vrai dressing lu est signalé (le contrôle s’en sert pour se corriger), la page d’essai non')
  const refused=await run({plans:[job()],pages:{'/member/77':{status:403,html:'<html><body>Forbidden</body></html>'}}})
  assert.equal(refused.reads,0,'une page refusée n’est pas une lecture réussie')
  const broken=await run({plans:[job()],pages:{'/member/77':'<html><body><main><p>Page en travaux</p></main></body></html>'}})
  assert.ok(broken.calls.find(c=>c.action==='rival_report').problem,'dressing illisible');assert.equal(broken.reads,0,'une page illisible non plus')
  // Page d'essai vide : ce n'est pas une panne.
  const empty=await run({probe:'robe',plans:[],pages:{'/catalog':'<html><body><main><p>Aucun résultat</p></main></body></html>'}})
  assert.deepEqual(empty.probed,{items:[]})
})
test('contrôle de démarrage : Vinted refuse la page d’essai, le robot attend dix minutes avant sa première vraie page ; fenêtre impossible à ouvrir : c’est dit',async()=>{
  let t=1e9;const visits=[],calls=[]
  const page={isClosed:()=>false,goto:async url=>{visits.push(url);return {status:()=>403}},evaluate:async()=>false}
  const watch=createVintedWatch({open:async()=>({page,close:async()=>{}}),log:()=>{},wait:async()=>{},now:()=>t,
    api:async body=>{calls.push(body.action);return {wait:600}}})
  assert.deepEqual(await watch.probe('robe'),{problem:'refused'})
  assert.deepEqual(visits,['https://www.vinted.fr/catalog?search_text=robe'])
  t+=9*60000;assert.equal(await watch.turn(),false);assert.deepEqual(calls,[],'rien n’est demandé pendant les dix minutes')
  t+=2*60000;await watch.turn();assert.deepEqual(calls,['rival_next'])
  // La vérification « humain » est reconnue, la fenêtre reste ouverte et personne n'y clique.
  const check=createVintedWatch({open:async()=>({page:{...page,evaluate:async()=>true},close:async()=>{}}),log:()=>{},wait:async()=>{},now:()=>t,api:async()=>({wait:600})})
  assert.deepEqual(await check.probe('robe'),{problem:'human_check'})
  // Ni Edge ni Chrome : la fenêtre ne s'ouvre pas.
  const none=createVintedWatch({open:async()=>{throw Error('la fenêtre Vinted ne s’ouvre pas.')},log:()=>{},wait:async()=>{},now:()=>t,api:async()=>({wait:600})})
  assert.deepEqual(await none.probe('robe'),{problem:'window',detail:'la fenêtre Vinted ne s’ouvre pas.'})
})

test('« Reprendre maintenant » : prévenu par le site, le robot redemande du travail sans finir ses dix minutes, une fois par minute au plus',async()=>{
  let asked=0,t=1e9
  const watch=createVintedWatch({open:async()=>{throw Error('x')},api:async()=>{asked++;return {paused:true,wait:600}},log:()=>{},wait:async()=>{},now:()=>t})
  assert.equal(await watch.turn(),false);assert.equal(asked,1)
  t+=30000;await watch.turn();assert.equal(asked,1,'pause en cours')
  watch.soon();await watch.turn();assert.equal(asked,1,'moins d’une minute depuis la dernière demande')
  t+=30000;await watch.turn();assert.equal(asked,2,'une minute après la dernière demande')
  t+=300000;await watch.turn();assert.equal(asked,2,'sans réveil, les dix minutes tiennent')
  t+=300000;await watch.turn();assert.equal(asked,3)
})

test('« Relancer » depuis le site : l’attente est levée tout de suite, la fenêtre refermée, et le passage en cours ne rend rien au site',async()=>{
  // 1. En attente (rien à lire avant dix minutes) : après la relance, le robot redemande du travail sans attendre.
  let t=1e9,asked=0;const logs=[]
  const idle=createVintedWatch({open:async()=>{throw Error('x')},api:async()=>{asked++;return {wait:600}},log:m=>logs.push(m),wait:async()=>{},now:()=>t})
  assert.equal(await idle.turn(),false);t+=5000;await idle.turn();assert.equal(asked,1)
  await idle.restart();await idle.turn();assert.equal(asked,2)
  assert.match(logs.at(-1),/relance demandée depuis le site/)
  // 2. Relancé pendant la lecture d'un dressing : la fenêtre est fermée, la lecture coupée ne part pas vers le site comme
  //    « dressing illisible », et le passage suivant rouvre une fenêtre.
  let opened=0,closed=0,fail;const sent=[]
  const page={isClosed:()=>false,goto:()=>new Promise((_,reject)=>{fail=reject}),url:()=>'about:blank',evaluate:async()=>null,on(){},off(){}}
  const busy=createVintedWatch({open:async()=>{opened++;return {page,close:async()=>{closed++}}},log:()=>{},wait:async()=>{},now:()=>t,
    api:async b=>{sent.push(b.action);return b.action==='rival_next'?{closet:{id:'c1',url:'https://www.vinted.fr/member/12-x',limit:100}}:{}}})
  const reading=busy.turn()
  for(let k=0;k<20&&!fail;k++)await new Promise(r=>setTimeout(r,5))
  assert.ok(fail,'la page du dressing est en cours de chargement')
  await busy.restart();assert.deepEqual([opened,closed],[1,1])
  fail(Error('fenêtre fermée'));assert.equal(await reading,false)
  assert.deepEqual(sent,['rival_next'],'rien de rendu pour ce dressing')
  // 3. Une panne arrivée pendant la relance ne remet pas cinq minutes d'attente.
  let calls=0,stop=false,hang,spins=0
  const loop=createVintedWatch({open:async()=>{throw Error('x')},log:()=>{},wait:async()=>{},now:()=>t,
    api:()=>{calls++;if(calls===1)return new Promise((_,reject)=>{hang=reject});stop=true;return Promise.resolve({wait:600})}})
  const running=loop.run(()=>stop||++spins>200)
  for(let k=0;k<20&&!hang;k++)await new Promise(r=>setTimeout(r,5))
  await loop.restart();hang(Error('site injoignable'));await running
  assert.equal(calls,2,'le robot a redemandé du travail tout de suite')
  // Robot arrêté : la relance ne rouvre rien.
  await loop.close();await loop.restart();assert.equal(await loop.turn().catch(()=>'x'),false)
})
