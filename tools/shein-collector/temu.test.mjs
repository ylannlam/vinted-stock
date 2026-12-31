import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createTemuSearch,pageGap,temuPage,temuSearchUrl} from './temu.mjs'

// Fausses pages Temu, calquées sur les vraies (28/12/2026) : une carte par produit, le lien porte le titre, le prix est écrit
// « €9.93 9,93€ » puis le prix barré, la photo du produit vient de img.kwcdn.com/product, les badges d'un autre dossier.
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const id=n=>String(600000000000+n)
const card=c=>`<div class="carte"><div><div>${c.badge?'<img src="https://aimg.kwcdn.com/upload_aimg/temu_badge.png">':''}<img src="https://img.kwcdn.com/product/open/p${c.n}-goods.jpeg?imageMogr2/format/avif/quality/70/thumbnail/500x9999%3E" alt="photo de l'article">
 <a href="/fr/miroir-d%C3%A9coratif-${c.n}-g-${id(c.n)}.html?top_gallery_url=x&refer_page_name=search_result">${c.badge?'Top sélection ':''}Miroir décoratif ${c.n}</a>
 ${c.price===null?'':`<div><span>Aperçu</span> <span>€${c.price}</span> <span>${String(c.price).replace('.',',')}€</span> <span>250 ventes</span> ${c.old?`<span>PVC</span> <span>€${c.old}</span> <span>${String(c.old).replace('.',',')}€</span>`:''}</div>`}
 <button onclick="fetch('/panier',{method:'POST'})">Ajouter au panier</button></div></div></div>`
const results=(cards,extra='')=>`<html><head><title>Miroir - Temu</title></head><body><header><a href="/fr/login.html-faux">Se connecter / S'inscrire</a></header>
 <div id="cookies"><button onclick="fetch('/cookies-oui',{method:'POST'})">Tout accepter</button><button onclick="fetch('/cookies-non',{method:'POST'})">Tout refuser</button></div>
 <main>${cards.map(card).join('')}</main>${extra}</body></html>`
const many=(n,more={})=>Array.from({length:n},(_,i)=>({n:i+1,price:9.93+i,...more}))
const login=after=>`<html><head><title>Temu | Connexion</title></head><body><form><input oninput="fetch('/saisie',{method:'POST'})"><button type="button" onclick="fetch('/connexion',{method:'POST'})">Continuer</button></form>
 ${after?`<script>setTimeout(()=>{location.href='/fr/search_result.html?search_key=apres'},${after})</script>`:''}</body></html>`
const puzzle='<div id="verif"><h2>Vérification de la sécurité</h2><p>Glissez pour compléter le puzzle</p><div onmousedown="fetch(\'/glisse\',{method:\'POST\'})" onpointerdown="fetch(\'/glisse\',{method:\'POST\'})" style="width:300px;height:40px">→</div></div>'

// pages : pour chaque chemin, une page ou une fonction (numéro de la visite) qui la rend.
async function run({plans,pages,turns=plans.length,hold=2500}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const calls=[],writes=[],visits=[],logs=[],seen={};let opened=0,closed=0,shift=0,k=0
  try{
    const open=async()=>{
      opened++
      const context=await app.newContext({locale:'fr-FR',viewport:{width:1100,height:800}})
      await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.hostname!=='www.temu.com')return route.abort()
        if(route.request().method()!=='GET'){writes.push(url.pathname);return route.fulfill({body:'ok'})}
        if(url.pathname==='/favicon.ico')return route.fulfill({status:404,body:''})
        visits.push({path:url.pathname,key:url.searchParams.get('search_key'),at:Date.now()+shift})
        seen[url.pathname]=(seen[url.pathname]||0)+1
        const page=typeof pages[url.pathname]==='function'?pages[url.pathname](seen[url.pathname],url):pages[url.pathname]
        return route.fulfill({status:page?.status||(page?200:404),contentType:'text/html; charset=utf-8',body:page?.html||page||'<html><body><h1>Page not found</h1></body></html>'})
      })
      return {page:await context.newPage(),close:async()=>{closed++;await context.close()}}
    }
    // Les petites attentes sont réelles (la page charge) ; les longues avancent une fausse horloge.
    const robot=createTemuSearch({open,orders:false,log:m=>logs.push(m),now:()=>Date.now()+shift,patience:1500,hold,look:200,wait:ms=>ms>500?(shift+=ms,Promise.resolve()):new Promise(r=>setTimeout(r,ms)),
      api:async body=>{calls.push(structuredClone(body));return body.action==='temu_next'?plans[k++]||{wait:600}:{saved:true}}})
    const out=[]
    for(let i=0;i<turns;i++)out.push(await robot.turn())
    const before={opened,closed};await robot.close()
    return {calls,writes,visits,logs,results:out,...before,robot,shift:()=>shift}
  }finally{await app.close()}
}
const job=(n,text)=>({job:{id:String(n),text}}),search='/fr/search_result.html'
const reports=calls=>calls.filter(c=>c.action==='temu_report')

test('adresses : seulement la page de recherche de Temu France',()=>{
  assert.equal(temuSearchUrl('miroir mural dauphin'),'https://www.temu.com/fr/search_result.html?search_key=miroir%20mural%20dauphin')
  assert.ok(temuPage(temuSearchUrl('étoile & co')))
  for(const u of ['https://www.temu.com/fr/goods.html?goods_id=601','https://www.temu.com/login.html?from=x','https://www.temu.com/fr/search_result.html','http://www.temu.com/fr/search_result.html?search_key=a','https://temu.com.piege.com/fr/search_result.html?search_key=a','https://www.temu.com/fr/cart.html?search_key=a','pas une adresse'])assert.equal(temuPage(u),false,u)
  assert.equal(temuPage(temuSearchUrl('')),false)
})

test('une recherche : douze résultats au plus, avec titre, prix, photo du produit et lien ; aucun clic, aucune écriture',{skip:!chrome},async()=>{
  const cards=[{n:1,price:9.93,badge:true,old:13.99},{n:2,price:null},{n:3,price:12.13},...many(12).slice(3)]
  const r=await run({plans:[job(11,'miroir mural dauphin')],pages:{[search]:results([...cards,{n:1,price:99},{n:40,price:5}])}})
  const [report]=reports(r.calls)
  assert.deepEqual(r.calls[0],{action:'temu_next'})
  assert.equal(report.id,'11');assert.equal(report.text,'miroir mural dauphin');assert.equal(report.problem,undefined)
  assert.equal(report.items.length,12)
  // Le badge n'est pas la photo, le prix barré n'est pas le prix, et le lien perd ses paramètres de suivi.
  assert.deepEqual(report.items[0],{id:id(1),title:'Top sélection Miroir décoratif 1',price:9.93,image:'https://img.kwcdn.com/product/open/p1-goods.jpeg?imageMogr2/format/avif/quality/70/thumbnail/500x9999%3E',path:'/fr/miroir-d%C3%A9coratif-1-g-'+id(1)+'.html'})
  // Une carte sans prix ne prend pas celui de sa voisine.
  assert.equal(report.items[1].price,null);assert.equal(report.items[2].price,12.13)
  assert.deepEqual(r.visits.map(v=>[v.path,v.key]),[[search,'miroir mural dauphin']])
  assert.deepEqual(r.writes,[],'ni cookies, ni panier, ni rien d’autre')
  assert.equal(r.results[0],true);assert.match(r.logs.at(-1),/12 résultat\(s\) lu\(s\)/)
})

test('rythme : au moins 35 secondes entre deux pages Temu ; plus rien à chercher, la fenêtre se ferme',{skip:!chrome},async()=>{
  const r=await run({plans:[job(1,'miroir'),job(2,'étoile'),{wait:600}],pages:{[search]:results(many(3))}})
  assert.deepEqual(r.visits.map(v=>v.key),['miroir','étoile'])
  assert.ok(r.visits[1].at-r.visits[0].at>=pageGap,'écart : '+(r.visits[1].at-r.visits[0].at))
  assert.equal(pageGap,35000)
  assert.deepEqual(r.results,[true,true,false]);assert.equal(r.opened,1);assert.equal(r.closed,1)
  // Le robot ne redemande pas de travail avant le délai donné par le site.
  const calls=r.calls.length;assert.equal(await r.robot.turn().catch(()=>false),false);assert.equal(r.calls.length,calls)
})

test('Temu demande une connexion : le robot prévient, ne tape rien, et reprend seul quand l’utilisateur s’est connecté',{skip:!chrome},async()=>{
  // Après la connexion, ce faux Temu renvoie vers une recherche d'autres mots : le robot rouvre la sienne.
  let logged=false
  const r=await run({plans:[job(5,'miroir')],pages:{[search]:(n,url)=>{if(url.searchParams.get('search_key')==='apres')logged=true;return logged?results(many(2)):'<html><body><script>location.replace("/login.html?from=recherche")</script></body></html>'},'/login.html':login(700)}})
  assert.deepEqual(r.calls.map(c=>[c.action,c.waiting||c.problem||(c.items&&c.items.length)]),[['temu_next',undefined],['temu_report','login'],['temu_report',2]])
  assert.deepEqual(r.calls[1],{action:'temu_report',id:'5',waiting:'login'})
  assert.deepEqual(r.writes,[],'aucune saisie, aucun clic sur la page de connexion')
  // Après la connexion, la page des résultats est rechargée avec les bons mots, pas avant 35 secondes.
  const again=r.visits.filter(v=>v.path===search)
  assert.deepEqual(again.map(v=>v.key),['miroir','apres','miroir']);assert.ok(again[2].at-again[1].at>=pageGap)
  assert.match(r.logs[0],/demande une connexion\. Le robot n’y touche pas/);assert.equal(r.results[0],true)
})

// Une étape de la connexion qui n'est plus la page « login » (code reçu par e-mail…) : elle dure, puis mène ailleurs.
const step=(next,after)=>`<html><head><title>Temu</title></head><body><h1>Entre le code reçu par e-mail</h1><input oninput="fetch('/saisie',{method:'POST'})">
 ${next?`<script>setTimeout(()=>{location.href='${next}'},${after})</script>`:''}</body></html>`
const toLogin='<html><body><script>location.replace("/login.html?from=recherche")</script></body></html>'

test('connexion en plusieurs étapes : tant que l’utilisateur n’a pas fini, le robot ne recharge rien et ne le dérange pas',{skip:!chrome},async()=>{
  let logged=false
  // Délai large : sur une machine chargée, les fausses pages mettent plus longtemps à s'enchaîner.
  const r=await run({plans:[job(5,'miroir')],hold:20000,pages:{[search]:(n,url)=>{if(url.searchParams.get('connecte'))logged=true;return logged?results(many(3)):toLogin},
    '/login.html':step('/code.html',300),'/code.html':step('/fr/search_result.html?search_key=miroir&connecte=1',900)}})
  // La page du code n'est pas la page de connexion : le robot attend quand même, sans rouvrir la recherche par-dessus.
  assert.deepEqual(r.visits.map(v=>v.path),[search,'/login.html','/code.html',search])
  assert.deepEqual(r.calls.map(c=>c.waiting||c.problem||(c.items&&c.items.length)||c.action),['temu_next','login',3])
  assert.deepEqual(r.writes,[]);assert.equal(r.results[0],true)
})

test('connexion finie sur l’accueil de Temu : le robot rouvre sa recherche tout seul',{skip:!chrome},async()=>{
  let logged=false
  const home=()=>{logged=true;return '<html><head><title>Temu France</title></head><body><h1>Accueil</h1></body></html>'}
  const r=await run({plans:[job(5,'miroir')],hold:20000,pages:{[search]:()=>logged?results(many(2)):toLogin,'/login.html':step('/',300),'/':home}})
  assert.deepEqual(r.visits.map(v=>v.path),[search,'/login.html','/',search])
  assert.ok(r.visits[3].at-r.visits[2].at>=pageGap,'35 secondes avant de rouvrir la recherche')
  assert.deepEqual(reports(r.calls).at(-1).items.length,2);assert.deepEqual(r.writes,[])
})

test('connexion jamais finie : à la fin du délai, un seul essai, puis le robot s’arrête',{skip:!chrome},async()=>{
  const r=await run({plans:[job(5,'miroir')],hold:7000,pages:{[search]:toLogin,'/login.html':step('/code.html',300),'/code.html':step('',0)}})
  assert.deepEqual(r.visits.map(v=>v.path),[search,'/login.html','/code.html',search,'/login.html'])
  assert.deepEqual(reports(r.calls).map(c=>c.waiting||c.problem),['login','login']);assert.deepEqual(r.writes,[])
  // Resté sur une page d'un autre site (connexion Google…) : le robot ne navigue pas par-dessus, il s'arrête seulement.
  const away=await run({plans:[job(5,'miroir')],hold:7000,pages:{[search]:toLogin,'/login.html':'<html><body><script>setTimeout(()=>{location.href="about:blank"},300)</script></body></html>'}})
  assert.deepEqual(away.visits.map(v=>v.path),[search,'/login.html']);assert.equal(reports(away.calls).at(-1).problem,'login')
})

test('personne ne se connecte : le robot le dit au site, ferme la fenêtre et n’insiste pas',{skip:!chrome},async()=>{
  const r=await run({plans:[job(5,'miroir'),job(6,'vase')],turns:2,pages:{[search]:'<html><body><script>location.replace("/login.html")</script></body></html>','/login.html':login(0)}})
  assert.deepEqual(reports(r.calls),[{action:'temu_report',id:'5',waiting:'login'},{action:'temu_report',id:'5',text:'miroir',problem:'login'}])
  assert.deepEqual(r.writes,[]);assert.deepEqual(r.results,[false,false]);assert.equal(r.closed,1)
  assert.equal(r.calls.filter(c=>c.action==='temu_next').length,1,'le tour suivant attend dix minutes')
  assert.equal(r.visits.filter(v=>v.path===search).length,1)
})

test('Temu demande une vérification : le robot ne touche pas au puzzle et s’arrête',{skip:!chrome},async()=>{
  const r=await run({plans:[job(7,'miroir')],pages:{[search]:results(many(4),puzzle)}})
  assert.deepEqual(reports(r.calls),[{action:'temu_report',id:'7',waiting:'check'},{action:'temu_report',id:'7',text:'miroir',problem:'human_check'}])
  assert.deepEqual(r.writes,[],'le puzzle n’a reçu aucun geste')
  assert.equal(r.results[0],false);assert.match(r.logs[0],/demande une vérification/)
  // Une page refusée (403) : rien à faire pour l'utilisateur, le robot s'arrête tout de suite.
  const refused=await run({plans:[job(8,'miroir')],pages:{[search]:{status:403,html:'<html><body>Accès refusé</body></html>'}}})
  assert.deepEqual(reports(refused.calls),[{action:'temu_report',id:'8',text:'miroir',problem:'human_check'}]);assert.deepEqual(refused.writes,[]);assert.equal(refused.visits.length,1)
})

test('vérification faite par l’utilisateur : la lecture reprend sur la même page',{skip:!chrome},async()=>{
  const solved=puzzle+'<script>setTimeout(()=>document.getElementById("verif").remove(),700)</script>'
  const r=await run({plans:[job(7,'miroir')],pages:{[search]:results(many(4),solved)}})
  assert.deepEqual(r.calls.map(c=>c.waiting||c.problem||(c.items&&c.items.length)||c.action),['temu_next','check',4])
  assert.deepEqual(r.writes,[]);assert.equal(r.visits.length,1,'la page n’est pas rechargée')
})

test('aucun résultat, page vide ou panne de Temu : le site reçoit une réponse nette, sans rien inventer',{skip:!chrome},async()=>{
  const none=await run({plans:[job(1,'zzz')],pages:{[search]:'<html><body><main><p>Désolé, aucun résultat pour « zzz ».</p></main></body></html>'}})
  assert.deepEqual(reports(none.calls),[{action:'temu_report',id:'1',text:'zzz',items:[]}])
  const blank=await run({plans:[job(1,'zzz')],pages:{[search]:'<html><body><main></main></body></html>'}})
  assert.deepEqual(reports(blank.calls),[{action:'temu_report',id:'1',text:'zzz',problem:'page_unavailable'}])
  const down=await run({plans:[job(1,'zzz')],pages:{[search]:{status:503,html:'<html><body>Erreur</body></html>'}}})
  assert.deepEqual(reports(down.calls),[{action:'temu_report',id:'1',text:'zzz',problem:'page_unavailable'}])
  // Le site répond n'importe quoi : pas de page ouverte.
  const odd=await run({plans:[{job:{id:'',text:'a'}},{job:{id:'3'}}],turns:2,pages:{}})
  assert.equal(odd.visits.length,0);assert.equal(odd.opened,0)
})

test('« Réessayer maintenant » : prévenu par le site, le robot redemande un article sans finir ses dix minutes, une fois par minute au plus',async()=>{
  let asked=0,t=1e9
  const robot=createTemuSearch({orders:false,open:async()=>{throw Error('x')},api:async()=>{asked++;return {paused:true,wait:600}},log:()=>{},wait:async()=>{},now:()=>t})
  assert.equal(await robot.turn(),false);assert.equal(asked,1)
  t+=30000;robot.soon();await robot.turn();assert.equal(asked,1,'moins d’une minute depuis la dernière demande')
  t+=30000;await robot.turn();assert.equal(asked,2)
  t+=300000;await robot.turn();assert.equal(asked,2,'sans réveil, les dix minutes tiennent')
})

test('« Relancer » depuis le site : la recherche et la lecture des commandes repartent tout de suite, fenêtre refermée ; une panne pendant la relance ne remet pas cinq minutes',async()=>{
  let t=1e9;const asked=[],logs=[]
  const robot=createTemuSearch({open:async()=>{throw Error('x')},api:async b=>{asked.push(b.action);return {wait:600}},log:m=>logs.push(m),wait:async()=>{},now:()=>t})
  assert.equal(await robot.turn(),false);assert.deepEqual(asked,['temu_orders_next','temu_next'])
  t+=5000;await robot.turn();assert.equal(asked.length,2,'dix minutes d’attente des deux côtés')
  await robot.restart();await robot.turn()
  assert.deepEqual(asked.slice(2),['temu_orders_next','temu_next']);assert.match(logs.at(-1),/relance demandée depuis le site/)
  // Pendant un passage : la panne qui suit la fermeture de la fenêtre ne compte pas.
  let calls=0,stop=false,hang,spins=0
  const loop=createTemuSearch({orders:false,open:async()=>{throw Error('x')},log:()=>{},wait:async()=>{},now:()=>t,
    api:()=>{calls++;if(calls===1)return new Promise((_,reject)=>{hang=reject});stop=true;return Promise.resolve({wait:600})}})
  const running=loop.run(()=>stop||++spins>200)
  for(let k=0;k<20&&!hang;k++)await new Promise(r=>setTimeout(r,5))
  await loop.restart();hang(Error('site injoignable'));await running
  assert.equal(calls,2)
  // Sans relance, la même panne met bien cinq minutes de pause.
  let plain=0,turns=0
  const quiet=createTemuSearch({orders:false,open:async()=>{throw Error('x')},log:()=>{},wait:async()=>{},now:()=>t,api:async()=>{plain++;throw Error('site injoignable')}})
  await quiet.run(()=>++turns>3);assert.equal(plain,1)
})
