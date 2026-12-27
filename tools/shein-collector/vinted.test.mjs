import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createVintedWatch,vintedPage} from './vinted.mjs'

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
const itemHtml=state=>`<html><body><main><h1>Robe</h1><div data-testid="item-page-summary-plugin">Robe longue, presque vendue</div>${state==='sold'?'<div><div>Vendu</div></div>':state==='reserved'?'<div>Réservé</div>':state==='online'?'<button data-testid="item-buy-button" onclick="fetch(\'/achat\',{method:\'POST\'})">Acheter</button>':''}${others}</main></body></html>`
const list=(n,from=1)=>Array.from({length:n},(_,i)=>({id:String(from+i)}))

async function run({plans,pages,turns=plans.length}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const calls=[],writes=[],visits=[],logs=[];let opened=0,closed=0,shift=0,k=0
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
        const page=pages[url.pathname]
        return route.fulfill({status:page?.status||(page?200:404),contentType:'text/html; charset=utf-8',body:page?.html||page||'<html><body><h1>Page not found</h1></body></html>'})
      })
      return {page:await context.newPage(),close:async()=>{closed++;await context.close()}}
    }
    const watch=createVintedWatch({open,log:m=>logs.push(m),now:()=>Date.now()+shift,patience:1500,settle:900,wait:ms=>ms>2000?Promise.resolve():new Promise(r=>setTimeout(r,ms)),
      api:async body=>{calls.push(structuredClone(body));return body.action==='rival_next'?plans[k++]||{wait:600}:body.action==='rival_report'?plans[k-1].answer||{saved:true,check:[]}:{saved:true}}})
    const results=[]
    for(let i=0;i<turns;i++){results.push(await watch.turn());shift+=3600000}
    const before={opened,closed};await watch.close()
    return {calls,writes,visits,logs,results,...before,watch}
  }finally{await app.close()}
}
const job=(answer)=>({closet:{id:'77',url:'https://www.vinted.fr/member/77'},answer})
const check=ids=>({saved:true,check:ids.map(id=>({id,url:'https://www.vinted.fr/items/'+id}))})
const reports=calls=>calls.filter(c=>c.action==='rival_report')

test('adresses : seulement un dressing ou une annonce sur www.vinted.fr',()=>{
  assert.ok(vintedPage('https://www.vinted.fr/member/77','closet')&&vintedPage('https://www.vinted.fr/items/9-robe','item'))
  for(const [u,k] of [['https://www.vinted.fr/items/9','closet'],['https://www.vinted.fr/member/77','item'],['http://www.vinted.fr/member/77','closet'],['https://www.vinted.fr/member/77/edit','closet'],['https://vinted.fr.piege.com/member/77','closet'],['https://www.vinted.fr/checkout','item']])assert.equal(vintedPage(u,k),false,u)
})

test('dressing lu en entier en descendant, puis chaque annonce disparue : vendue, réservée, en ligne ou introuvable',{skip:!chrome},async()=>{
  const r=await run({plans:[job(check(['101','102','103','104','105']))],pages:{'/member/77':closetHtml([...list(46),{id:'47',sold:true}]),
    '/items/101':itemHtml('sold'),'/items/102':itemHtml('online'),'/items/103':itemHtml('reserved'),'/items/105':itemHtml('')}})
  const [report]=reports(r.calls)
  assert.equal(report.items.length,47);assert.equal(report.count,47);assert.equal(report.login,'vendeuse')
  assert.deepEqual(report.items[0],{id:'1',title:'Robe longue à bretelles, dos nu',brand:'Lyva',size:'XL',price:1046,image:'https://images1.vinted.net/t/1/310x430/a.jpeg?s=1',likes:7,sold:false})
  assert.deepEqual(report.items.filter(i=>i.sold).map(i=>i.id),['47'])
  // « Vendu » sur une autre annonce du vendeur, plus bas dans la page, ne compte pas (105).
  assert.deepEqual(r.calls.at(-1),{action:'rival_checked',id:'77',results:[{id:'101',state:'sold'},{id:'102',state:'online'},{id:'103',state:'reserved'},{id:'104',state:'gone'},{id:'105',state:'unknown'}]})
  // Le seul clic : refuser les cookies facultatifs. Jamais « Acheter ».
  assert.deepEqual(r.writes,['/requis'])
  assert.equal(r.results[0],true)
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

test('rien à lire : la fenêtre Vinted se ferme ; robot arrêté : elle ne se rouvre pas',{skip:!chrome},async()=>{
  const r=await run({plans:[job(),{wait:600}],pages:{'/member/77':closetHtml(list(3))}})
  assert.deepEqual([r.opened,r.closed,r.results],[1,1,[true,false]])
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
