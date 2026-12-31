import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createScoutRobot,scoutGap,scoutPage} from './scout.mjs'
import {allowedPage} from './collector.mjs'

// Fausses pages SHEIN, calquées sur la vraie page de résultats (window.gbRawData) et la vraie fiche (tailles en boutons radio).
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const item=(id,more={})=>({goods_id:id,goods_sn:'sz'+id,goods_name:'Robe longue '+id,goods_url_name:'Robe-longue-'+id,cate_name:'Robes longues pour femmes',
  goods_img:'//img.ltwebstatic.com/images3_pi/r'+id+'.jpg',salePrice:{amount:'18.49',amountWithSymbol:'18,49€'},comment_rank_average:'4.61',comment_num:'1001',store_code:'5512',soldOutStatus:false,is_on_sale:'1',stock:'12',...more})
const listHtml=products=>`<html><body><h1>Robe de soirée</h1>
 ${products.slice(0,1).map(p=>`<div role="listitem"><a class="bs-product-card__main-img" href="/Vraie-adresse-p-${p.goods_id}.html?src=liste">Robe</a></div>`).join('')}
 <script>window.gbRawData={results:{sum:240,bffProductsInfo:{products:${JSON.stringify(products)}},filters:[{goods_id:'5',label:'pas une robe'}]}}</script></body></html>`
const ficheHtml=(p,late)=>`<html><body><h1>${p.title||'Robe longue'}</h1><div>SKU: ${p.sku}</div><div id="productMainPriceId">22,74€</div>
 <div role="radiogroup" aria-label="Taille" id="tailles"></div><button id="ProductDetailAddBtn" onclick="fetch('/ajout',{method:'POST'})">AJOUTER AU PANIER</button>
 <script>setTimeout(()=>{document.getElementById('tailles').innerHTML=${JSON.stringify(p.sizes.map(s=>`<div role="radio" class="product-intro__size-radio" tabindex="0" aria-checked="false" aria-disabled="${!!p.out?.includes(s)}" onclick="fetch('/clic',{method:'POST'})">${s}</div>`).join(''))}},${late||0})</script></body></html>`
const fiches={11:{sku:'sz11',sizes:['34 (XS)','36 (S)','38 (M)','40/42 (L)'],out:['34 (XS)','40/42 (L)']},12:{sku:'sz12',sizes:['S','M','L','XL']}}

async function run({plans,site={},turns=plans.length,between}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const calls=[],logs=[],visits=[],writes=[],askedAt=[];let shift=0,asked=0,turn=0
  try{
    const context=await app.newContext({locale:'fr-FR'});await context.newPage()
    await context.route('**/*',route=>{
      const url=new URL(route.request().url()),p=url.pathname,page=(body,status=200)=>route.fulfill({status,contentType:'text/html; charset=utf-8',body})
      if(url.hostname!=='fr.shein.com')return route.abort()
      if(route.request().method()!=='GET'){writes.push(p);return route.fulfill({body:'ok'})}
      if(p!=='/favicon.ico')visits.push(p+url.search)
      // La vraie page de vérification ne dit pas toujours ce qu'elle est : ici, seul son chemin la trahit.
      if(p.startsWith('/risk/challenge'))return page('<html><body><button onclick="fetch(\'/clic\',{method:\'POST\'})">Glissez pour continuer</button></body></html>')
      if(p.startsWith('/pdsearch/')){
        const words=decodeURIComponent(p.split('/')[2])
        // Le renvoi se fait dans la page : un renvoi 302 serait suivi par le navigateur vers le vrai site, sans repasser par ici.
        if(site.challenge===words)return page('<html><body><script>location.replace("/risk/challenge?captcha_type=909")</script></body></html>')
        if(site.refuse===words)return page('<html><body>Trop de demandes</body></html>',429)
        // La vraie fenêtre de vérification (27/12/2026) : par-dessus la page, dans une partie fermée dont le texte n'est pas celui de la page.
        if(site.overlay===words)return page(`<html><body><h1>Robe longue</h1><div class="skeleton"></div><one-pass-custom></one-pass-custom><script>const root=document.querySelector("one-pass-custom").attachShadow({mode:"open"});const p=document.createElement("p");p.textContent="Veuillez cliquer pour effectuer les actions suivantes afin de vérifier que vous êtes humain";const box=document.createElement("button");box.textContent="Je suis humain";box.onclick=()=>fetch("/clic",{method:"POST"});root.append(p,box)</script></body></html>`)
        if(site.wall===words)return page('<html><body><h1>Vérification de sécurité</h1><button onclick="fetch(\'/clic\',{method:\'POST\'})">Je ne suis pas un robot</button></body></html>')
        if(site.login===words)return page('<html><body><script>location.replace("/user/auth/login")</script></body></html>')
        return page(listHtml(site.lists?.[words]||[]))
      }
      const id=p.match(/-p-(\d+)\.html$/)?.[1]
      if(id&&fiches[id])return page(ficheHtml(fiches[id],site.late))
      return page('<html><body>Accueil</body></html>')
    })
    const robot=createScoutRobot({context:()=>context,allowed:allowedPage,log:l=>logs.push(l),patience:2500,now:()=>Date.now()+shift,wait:ms=>new Promise(r=>setTimeout(r,Math.min(ms,60))),
      api:async body=>{calls.push(structuredClone(body));if(body.action==='scout_next'){askedAt.push(turn);return plans[asked++]||{wait:600}}return {saved:true}}})
    const answers=[]
    for(let k=0;k<turns;k++){turn=k;answers.push(await robot.turn());await between?.(k,ms=>{shift+=ms},robot,context)}
    return {calls,logs,visits,writes,answers,askedAt,reports:calls.filter(c=>c.action==='scout_report'),asks:calls.filter(c=>c.action==='scout_next').length,pages:context.pages().length,advance:ms=>{shift+=ms},robot}
  }finally{await app.close()}
}
const list=(words,ref='r1',query='?sort=8&source=sort&sourceStatus=1&page=1')=>({page:{ref,kind:'list',url:'https://fr.shein.com/pdsearch/'+encodeURIComponent(words)+query}})
const fiche=(id,ref='f1')=>({page:{ref,kind:'fiche',url:'https://fr.shein.com/Robe-longue-p-'+id+'.html'}})

test('une page de résultats : chaque robe avec son prix, sa note, ses avis, sa catégorie — puis l’onglet est refermé',{skip:!chrome},async()=>{
  const products=[item('101'),item('102',{soldOutStatus:true,comment_rank_average:'',comment_num:0,goods_img:'https://evil.example/x.jpg'}),
    item('103',{goods_url_name:'',salePrice:{amount:'9.00',amountWithSymbol:'$9.00'}}),{goods_id:'104',goods_name:'sans référence'},item('101',{goods_name:'doublon'})]
  const r=await run({plans:[list('robe de soirée')],site:{lists:{'robe de soirée':products}}})
  assert.deepEqual(r.answers,[true])
  assert.deepEqual(r.visits,['/pdsearch/robe%20de%20soir%C3%A9e?sort=8&source=sort&sourceStatus=1&page=1'])
  assert.equal(r.reports.length,1)
  const [report]=r.reports
  assert.equal(report.ref,'r1');assert.equal(report.kind,'list')
  assert.deepEqual(report.products,[
    {id:'101',sku:'sz101',title:'Robe longue 101',category:'Robes longues pour femmes',url:'https://fr.shein.com/Vraie-adresse-p-101.html',image:'https://img.ltwebstatic.com/images3_pi/r101.jpg',
      price:18.49,currency:'EUR',rating:4.61,reviews:1001,store:'5512',sold_out:false},
    {id:'102',sku:'sz102',title:'Robe longue 102',category:'Robes longues pour femmes',url:'https://fr.shein.com/Robe-longue-102-p-102.html',image:'',
      price:18.49,currency:'EUR',rating:0,reviews:0,store:'5512',sold_out:true},
  ],'la robe sans adresse et l’objet sans référence ne sont pas rendus')
  assert.equal(r.pages,1,'l’onglet de recherche est refermé')
  assert.deepEqual(r.writes,[],'la recherche ne clique sur rien')
  assert.match(r.logs.at(-1),/2 robe\(s\) lue\(s\)/)
})

test('une fiche : les tailles sont lues sans aucun clic, même affichées avec un instant de retard',{skip:!chrome},async()=>{
  const r=await run({plans:[fiche(11)],site:{late:700}})
  assert.deepEqual(r.reports,[{action:'scout_report',ref:'f1',kind:'fiche',product:{url:'https://fr.shein.com/Robe-longue-p-11.html',sku:'sz11',title:'Robe longue',photos:[],
    sizes:[{size:'34 (XS)',availability:'unavailable'},{size:'36 (S)',availability:'available'},{size:'38 (M)',availability:'available'},{size:'40/42 (L)',availability:'unavailable'}]}}])
  assert.deepEqual(r.writes,[],'ni taille cliquée, ni ajout au panier')
  assert.equal(r.pages,1)
})

test('jamais deux pages en moins de cinq minutes, quoi que dise le site',{skip:!chrome},async()=>{
  const r=await run({plans:[list('robe longue','r1'),list('robe longue','r2'),list('robe longue','r3')],site:{lists:{'robe longue':[item('1')]}},turns:4,
    between:(k,advance)=>{if(k===1)advance(scoutGap-20000);if(k===2)advance(20000)}})
  assert.deepEqual(r.answers,[true,false,false,true])
  assert.equal(r.asks,2,'pendant l’attente, le site n’est même pas interrogé')
  assert.deepEqual(r.reports.map(c=>c.ref),['r1','r2'])
})

test('SHEIN affiche sa vérification : le site est prévenu tout de suite, la page reste ouverte et rien n’est touché',{skip:!chrome},async()=>{
  const needs=[],waits={action:'scout_report',ref:'r1',waiting:'human_check'}
  const r=await run({plans:[list('robe cocktail'),list('robe cocktail','r2')],site:{challenge:'robe cocktail'},turns:4,
    between:(k,advance,robot)=>{needs.push(robot.needs());if(k===1)advance(31*60000)}})
  assert.deepEqual(r.answers,[true,false,false,false])
  assert.deepEqual(r.reports,[waits,waits],'dit tout de suite, puis rappelé une demi-heure plus tard')
  assert.deepEqual(needs,['human_check','human_check','human_check','human_check'])
  assert.equal(r.asks,1,'aucune autre page n’est demandée pendant l’attente')
  assert.equal(r.visits.filter(v=>v.startsWith('/pdsearch/')).length,1,'la page n’est pas rouverte')
  assert.deepEqual(r.writes,[],'le bouton « Je suis humain » n’est jamais cliqué')
  assert.equal(r.pages,2,'la page de vérification reste ouverte pour l’utilisateur')
  assert.match(r.logs[0],/vérification/)
  // Autre forme : la page de résultats elle-même est remplacée par un mur « je ne suis pas un robot », sans aucune robe.
  const wall=await run({plans:[list('robe satin')],site:{wall:'robe satin'}})
  assert.deepEqual(wall.reports,[waits])
  assert.deepEqual(wall.writes,[])
  // Troisième forme, celle vue en vrai : la fenêtre « Je suis humain » par-dessus une page sans robes.
  const overlay=await run({plans:[list('robe plissée')],site:{overlay:'robe plissée'}})
  assert.deepEqual(overlay.reports,[waits])
  assert.deepEqual(overlay.writes,[],'la case « Je suis humain » n’est jamais cochée')
})

test('vérification validée par l’utilisateur : la même page est lue aussitôt, puis la recherche reprend son rythme',{skip:!chrome},async()=>{
  const words='robe cocktail',address=list(words).page.url,site={challenge:words,lists:{[words]:[item('7')]}}
  const solved=async(context,url)=>{site.challenge='';await context.pages().at(-1).goto(url)}
  const r=await run({plans:[list(words),list(words,'r2')],site,turns:4,between:async(k,advance,robot,context)=>{
    if(k===0)await solved(context,address)
    if(k===1)assert.equal(robot.needs(),null)
    if(k===2)advance(scoutGap)
  }})
  assert.deepEqual(r.answers,[true,true,false,true],'lue au passage suivant, puis cinq minutes entre deux pages')
  assert.deepEqual(r.reports.map(c=>[c.ref,c.waiting||c.products.length]),[['r1','human_check'],['r1',1],['r2',1]])
  assert.equal(r.pages,1,'l’onglet est refermé une fois lu');assert.deepEqual(r.writes,[])
  // SHEIN laisse l'utilisateur sur une page vide après la vérification : la page prévue est rouverte une fois.
  Object.assign(site,{challenge:words})
  const away=await run({plans:[list(words)],site,turns:2,between:(k,advance,robot,context)=>k===0&&solved(context,'https://fr.shein.com/accueil')})
  assert.deepEqual(away.reports.map(c=>c.waiting||c.products?.length),['human_check',1]);assert.equal(away.pages,1)
  // Page fermée par l'utilisateur (validée ou non) : cinq minutes sans rien rouvrir, puis le site est de nouveau interrogé.
  Object.assign(site,{challenge:words})
  const closed=await run({plans:[list(words),list(words,'r2')],site,turns:4,between:async(k,advance,robot,context)=>{
    if(k===0)await context.pages().at(-1).close()
    if(k===1)advance(scoutGap-20000)
    if(k===2)advance(20000)
  }})
  assert.deepEqual(closed.answers,[true,false,false,true]);assert.equal(closed.asks,2)
})

test('page refusée, renvoi vers la connexion, adresse hors de SHEIN : un problème est rendu, sans rien lire',{skip:!chrome},async()=>{
  const refused=await run({plans:[list('robe pull')],site:{refuse:'robe pull'},turns:2,between:(k,advance)=>{if(k===0)advance(scoutGap+1000)}})
  assert.deepEqual(refused.reports,[{action:'scout_report',ref:'r1',problem:'refused'}])
  assert.deepEqual(refused.answers,[true,false],'après un refus, deux heures de pause')
  const login=await run({plans:[list('robe satin')],site:{login:'robe satin'}})
  assert.deepEqual(login.reports,[{action:'scout_report',ref:'r1',problem:'page_unavailable'}])
  const elsewhere=await run({plans:[{page:{ref:'x1',kind:'list',url:'https://evil.example/pdsearch/robe/'}},{page:{ref:'x2',kind:'panier',url:'https://fr.shein.com/cart'}},{page:{ref:'x3',kind:'list',url:'https://fr.shein.com/checkout'}}],
    between:(k,advance)=>advance(scoutGap+1000)})
  assert.deepEqual(elsewhere.reports.map(c=>[c.ref,c.problem]),[['x1','page_unavailable'],['x2','page_unavailable'],['x3','page_unavailable']])
  assert.deepEqual(elsewhere.visits,[],'aucune de ces pages n’est ouverte')
})

test('rien à chercher : le robot revient quand le site le dit, une heure au plus tard',{skip:!chrome},async()=>{
  const r=await run({plans:[{wait:1800},{wait:86400},list('robe longue')],site:{lists:{'robe longue':[item('1')]}},turns:5,
    between:(k,advance)=>{if(k===0)advance(29*60000);if(k===1)advance(60000+1000);if(k===3)advance(3600000+1000)}})
  assert.deepEqual(r.answers,[false,false,false,false,true])
  assert.deepEqual(r.askedAt,[0,2,4],'à 29 minutes le site n’est pas redemandé ; un délai d’un jour est ramené à une heure')
  assert.equal(r.visits.length,1)
})

test('la recherche n’ouvre que des résultats de recherche et des fiches produit',()=>{
  const ok=[{kind:'list',url:'https://fr.shein.com/pdsearch/robe%20longue/?sort=8&page=2'},{kind:'fiche',url:'https://fr.shein.com/Robe-longue-p-123.html'}]
  const no=[{kind:'list',url:'https://fr.shein.com/cart'},{kind:'list',url:'https://fr.shein.com/checkout'},{kind:'fiche',url:'https://fr.shein.com/pdsearch/robe/'},
    {kind:'fiche',url:'https://fr.shein.com/user/orders/list'},{kind:'panier',url:'https://fr.shein.com/Robe-p-1.html'},{kind:'list',url:'rien'},{kind:'list'}]
  for(const job of ok)assert.ok(scoutPage(job),job.url)
  for(const job of no)assert.ok(!scoutPage(job),job.kind+' '+job.url)
})
test('dans le robot, la recherche ne passe que lorsque la file est vide, jamais après un refus de SHEIN ni en lecture unique',async()=>{
  const source=await readFile(new URL('./collector.mjs',import.meta.url),'utf8')
  assert.match(source,/alone=clothes\|\|process\.argv\.includes\('--once'\)/);assert.match(source,/const scout=alone\?null:createScoutRobot\(/)
  const idle=source.slice(source.indexOf('if(!job){'),source.indexOf('currentJob=job'))
  assert.match(idle,/if\(paused\)\{await wait\(30000\);continue\}\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*await searchDresses\(\)/)
  assert.match(source,/const attention=\(\)=>blocked\(\)\|\|scout\?\.needs\(\)\|\|null/,'le site sait que SHEIN attend l’utilisateur')
  assert.match(source,/const searchDresses=async\(\)=>!refusals&&!blocked\(\)&&turnOf\(scout,'Recherche de robes',3\*60000\)/)
  assert.match(source,/if\(await userBusy\(\)\)\{if\(scout\?\.needs\(\)\)await searchDresses\(\);/,'validée pendant que l’utilisateur est sur la page : reprise sans attendre')
  assert.match(idle,/if\(scout\?\.needs\(\)\)await wait\(15000\)/,'la page de vérification est regardée souvent')
  assert.equal(source.split('turnOf(scout').length,2,'un seul endroit lance la recherche')
})
