import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createTemuSearch} from './temu.mjs'
import {ordersApi,ordersUrl,parseTemuOrders,temuOrdersPage} from './temu-orders.mjs'

// Fausse page « Vos commandes », calquée sur la vraie (31/12/2026) : Temu charge lui-même la liste (user_order_list), dix
// commandes à la fois, et un bouton « Voir plus » (un div role=button, pas un lien) charge les dix suivantes.
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const goods=n=>601000000000000+n
const long=(head,n)=>head+String(n).padStart(16,'0')
const order=(n,more={})=>({type:1,parent_order_sn:'PO-211-'+long('1',n),parent_seller_type:0,parent_order_time:1798000000+n*1000,parent_order_time_format:'9 déc. 2026',status_prompt:'Livré',parent_status:4,tab_belong:['Review','all'],
  order_list:[{order_sn:'211-'+long('2',n),goods_amount:3810,order_goods:{goods_name:'Lampe  de chevet '+n,goods_price:1905,goods_price_display:'19.05',goods_number:2,goods_id:goods(n),thumb_url:'https://img.kwcdn.com/product/fancy/l'+n+'.jpg',spec:'Noir / Taille : M',sku_id:17000000000000+n,goods_link_url:'goods.html?_bg_fs=1&goods_id='+goods(n)}}],
  price_desc:{currency:'EUR',prefix:'2 Articles :',display_amount:'38.10',item_count:2},order_link_url:'bgt_order_detail.html?parent_order_sn=x',
  delivery_shipping_module:{shipping_module_list:[{package_size:1,package_list:[{package_name:'Expédié par voie aérienne',package_sn:'BG-2612'+n+'U1W',package_no:1,order_package_status:30,order_package_status_desc:'Livré',is_delivered:true,delivery_time:1798600000,
    expect_delivery_start_time:1798500000,expect_delivery_end_time:1799000000,way_bill_sn:'6A'+String(10000000000+n),logistics_providers_name:'Colissimo',goods_volist:[{goods_id:goods(n),goods_sku_id:17000000000000+n,quantity:2}]}]}]},...more})
const list=(from,count,next)=>({server_time:1798700000,view_orders:Array.from({length:count},(_,i)=>order(from+i)),has_next_page:next,offset_map:{0:'a'}})
const ordersPage=`<html><head><title>Temu | Commandes</title></head><body><h1>Vos commandes</h1>
 <a href="/autre"><div role="button">Voir plus</div></a>
 <div id="liste"></div><a href="/autre-bas"><div role="button">Voir plus</div></a><div role="button" tabindex="0" id="plus" onclick="charge()"><span>Voir plus</span></div>
 <button onclick="fetch('/achat',{method:'POST'})">Acheter à nouveau</button><button onclick="fetch('/panier',{method:'POST'})">Ajouter au panier</button>
 <script>let page=0;function charge(){const x=new XMLHttpRequest();x.open('GET','/api/bg/aristotle/user_order_list?page='+(++page));x.onload=()=>{const j=JSON.parse(x.responseText);for(const o of j.view_orders){const d=document.createElement('div');
 d.innerHTML='<span>Numéro de commande :</span> <span>'+o.parent_order_sn+'</span><button onclick="fetch(\\'/retour\\',{method:\\'POST\\'})">Retourner/Rembourser</button><button onclick="fetch(\\'/annule\\',{method:\\'POST\\'})">Annuler</button>';
 document.getElementById('liste').appendChild(d)}if(!j.has_next_page)document.getElementById('plus').remove()};x.send()}charge()</script></body></html>`
const login=after=>`<html><head><title>Temu | Connexion</title></head><body><form><input oninput="fetch('/saisie',{method:'POST'})"><button type="button" onclick="fetch('/connexion',{method:'POST'})">Continuer</button></form>
 ${after?`<script>setTimeout(()=>{location.href='/bgt_orders.html'},${after})</script>`:''}</body></html>`
const puzzle='<html><head><title>Temu</title></head><body><h2>Vérification de la sécurité</h2><p>Glissez pour compléter le puzzle</p><div onmousedown="fetch(\'/glisse\',{method:\'POST\'})" style="width:300px;height:40px">→</div></body></html>'

// plans : ce que le site répond à chaque « temu_orders_next ». pages : la page rendue à chaque visite de /bgt_orders.html (ou
// une fonction du numéro de visite). lists : les réponses de la liste, dans l'ordre des demandes.
async function run({plans,pages=()=>ordersPage,lists=[list(1,10,false)],turns=plans.length,hold=2500,search=()=>({wait:600}),fail=false,signIn=login(0),step=0}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const calls=[],writes=[],visits=[],logs=[];let opened=0,closed=0,shift=0,k=0,seen=0,asked=0
  try{
    const open=async()=>{
      opened++
      const context=await app.newContext({locale:'fr-FR',viewport:{width:1100,height:800}})
      await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.hostname!=='www.temu.com')return route.abort()
        if(route.request().method()!=='GET'){writes.push(url.pathname);return route.fulfill({body:'ok'})}
        if(url.pathname==='/favicon.ico')return route.fulfill({status:404,body:''})
        if(url.pathname===ordersApi)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(lists[asked++]||list(900,0,false))})
        visits.push(url.pathname)
        // Comme le vrai Temu : sans connexion, la page des commandes renvoie vers la page de connexion.
        if(url.pathname==='/bgt_orders.html'){const page=pages(++seen);return route.fulfill({status:page?.status||200,contentType:'text/html; charset=utf-8',body:page?.login?'<html><body><script>location.replace("/login.html?from=bgt_orders")</script></body></html>':page?.html||page})}
        if(url.pathname==='/login.html')return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:signIn})
        return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:'<html><body><h1>Accueil</h1></body></html>'})
      })
      return {page:await context.newPage(),close:async()=>{closed++;await context.close()}}
    }
    const robot=createTemuSearch({open,log:m=>logs.push(m),now:()=>Date.now()+shift,patience:1500,hold,look:200,wait:ms=>ms>500?(shift+=ms,Promise.resolve()):new Promise(r=>setTimeout(r,ms)),
      api:async body=>{
        calls.push(structuredClone(body))
        if(body.action==='temu_orders_next'){if(fail)throw Error('site injoignable');return plans[k++]||{wait:10800}}
        return body.action==='temu_next'?search():{saved:true}
      }})
    const out=[]
    for(let i=0;i<turns;i++){out.push(await robot.turn());shift+=step}
    const before={opened,closed};await robot.close()
    return {calls,writes,visits,logs,results:out,...before,asked:()=>asked,shift:v=>{if(v)shift+=v;return shift},robot}
  }finally{await app.close()}
}
const reports=calls=>calls.filter(c=>c.action==='temu_orders_report'),asks=calls=>calls.filter(c=>c.action==='temu_orders_next').length

test('adresse : seulement la page des commandes de Temu',()=>{
  assert.equal(ordersUrl,'https://www.temu.com/bgt_orders.html');assert.ok(temuOrdersPage(ordersUrl));assert.ok(temuOrdersPage(ordersUrl+'?type=0'))
  for(const u of ['https://www.temu.com/bgt_order_detail.html','http://www.temu.com/bgt_orders.html','https://temu.com.piege.com/bgt_orders.html','https://www.temu.com/cart.html','https://www.temu.com/login.html?from=bgt_orders.html','pas une adresse'])assert.equal(temuOrdersPage(u),false,u)
})

test('lecture de la liste de Temu : numéro, date, état, articles (prix en centimes), colis ; ce qui est illisible est écarté',()=>{
  const [o]=parseTemuOrders(list(7,1,false))
  assert.deepEqual(o,{sn:'PO-211-10000000000000007',time:1798007000,status:4,status_text:'Livré',tabs:['Review','all'],total:'38.10',currency:'EUR',
    items:[{sn:'211-20000000000000007',goods:'601000000000007',sku:'17000000000007',title:'Lampe de chevet 7',spec:'Noir / Taille : M',qty:2,price:1905,image:'https://img.kwcdn.com/product/fancy/l7.jpg'}],
    parcels:[{sn:'BG-26127U1W',no:1,status:30,status_text:'Livré',carrier:'Colissimo',tracking:'6A10000000007',delivered:true,delivered_at:1798600000,eta_from:1798500000,eta_to:1799000000,goods:['601000000000007']}]})
  // Numéro qui n'est pas une commande Temu, article sans produit, photo d'un autre site, liste absente : rien ne casse.
  const odd=parseTemuOrders({view_orders:[order(1,{parent_order_sn:'G123'}),order(2,{order_list:[{order_goods:{goods_name:'x'}}],delivery_shipping_module:null}),order(3,{order_list:[{order_sn:'a',order_goods:{goods_id:goods(3),thumb_url:'https://piege.example/x.jpg'}}]}),null,'x']})
  assert.deepEqual(odd.map(x=>[x.sn.slice(-1),x.items.length,x.parcels.length,x.items[0]?.image]),[['2',0,0,undefined],['3',1,1,'']])
  for(const bad of [null,{},{view_orders:'x'},{view_orders:[{parent_order_sn:5}]}])assert.deepEqual(parseTemuOrders(bad),[])
})

test('commandes : le robot ouvre « Vos commandes », lit la liste, clique seulement « Voir plus », puis ferme sa fenêtre',async()=>{
  const r=await run({plans:[{job:{pages:3}}],lists:[list(1,10,true),list(11,10,true),list(21,4,false)]})
  const [report]=reports(r.calls)
  assert.deepEqual([report.orders.length,report.complete,report.pages,report.problem],[24,true,3,undefined])
  assert.deepEqual([report.orders[0].sn,report.orders[23].sn],['PO-211-10000000000000001','PO-211-10000000000000024'])
  assert.deepEqual(r.writes,[],'aucun achat, retour, annulation ni panier')
  assert.deepEqual(r.visits,['/bgt_orders.html'],'une seule page ouverte : les faux « Voir plus » en lien, avant et après la liste, ne sont pas suivis')
  assert.deepEqual([r.opened,r.closed],[1,1],'la fenêtre ne reste pas ouverte')
  assert.match(r.logs.join('\n'),/Commandes Temu : 24 commande\(s\) lue\(s\)\./)
})

test('commandes : pas plus de pages que demandé ; sans commande, une liste vide est rendue (pas une panne)',async()=>{
  const r=await run({plans:[{job:{pages:2}}],lists:[list(1,10,true),list(11,10,true),list(21,10,true)]})
  assert.deepEqual([reports(r.calls)[0].orders.length,reports(r.calls)[0].complete,r.asked()],[20,false,2])
  const none=await run({plans:[{job:{pages:3}}],lists:[list(1,0,false)]})
  assert.deepEqual([reports(none.calls)[0].orders,reports(none.calls)[0].complete],[[],true])
  // Le site ne suit les commandes qu'à partir d'un jour : dès qu'une page en contient de plus anciennes, le robot s'arrête là
  // et la lecture compte comme complète. Sinon il tourne les pages demandées.
  const old=await run({plans:[{job:{pages:3,since:1798000000+10500}}],lists:[list(1,10,true),list(11,10,true),list(21,10,true)]})
  assert.deepEqual([reports(old.calls)[0].orders.length,reports(old.calls)[0].complete,old.asked()],[10,true,1])
  const recent=await run({plans:[{job:{pages:3,since:1798000000}}],lists:[list(1,10,true),list(11,10,true),list(21,10,true)]})
  assert.deepEqual([reports(recent.calls)[0].orders.length,reports(recent.calls)[0].complete,recent.asked()],[30,false,3])
})

test('commandes : le site dit quand relire ; entre deux, le robot ne redemande rien et n’ouvre rien',async()=>{
  const r=await run({plans:[{wait:7200}],turns:3})
  assert.deepEqual([asks(r.calls),r.opened,reports(r.calls).length],[1,0,0])
})

test('commandes : lues pendant que la recherche Temu attend, la fenêtre est refermée aussitôt',async()=>{
  // Premier passage : rien à lire, la recherche n'a pas de travail avant dix minutes. Une minute après, le site demande la lecture.
  const r=await run({plans:[{wait:60},{job:{pages:1}}],turns:2,step:61000,lists:[list(1,2,false)]})
  assert.deepEqual([reports(r.calls)[0].orders.length,r.opened,r.closed],[2,1,1])
  assert.equal(r.calls.filter(c=>c.action==='temu_next').length,1,'la recherche n’a pas été redemandée avant son heure')
})

test('commandes : connexion demandée, le robot n’y touche pas, prévient le site et attend ; personne ne vient : « login »',async()=>{
  const r=await run({plans:[{job:{pages:2}}],pages:()=>({login:true}),hold:1500})
  assert.deepEqual(reports(r.calls).map(c=>c.waiting||c.problem),['login','login'])
  assert.deepEqual(r.writes,[],'rien de tapé ni cliqué sur la page de connexion')
  assert.match(r.logs.join('\n'),/demande une connexion\. Le robot n’y touche pas/)
})

test('commandes : l’utilisateur se connecte pendant l’attente, la lecture reprend toute seule',async()=>{
  const r=await run({plans:[{job:{pages:1}}],pages:n=>n===1?{login:true}:ordersPage,signIn:login(600),lists:[list(1,3,false)],hold:60000})
  const all=reports(r.calls)
  assert.deepEqual([all[0].waiting,all[1].orders?.length,all[1].problem],['login',3,undefined])
  assert.deepEqual(r.writes,[])
})

test('commandes : vérification de Temu (puzzle) ou page refusée, le robot ne fait rien et le dit au site',async()=>{
  const r=await run({plans:[{job:{pages:1}}],pages:()=>puzzle,hold:1200})
  assert.deepEqual(reports(r.calls).map(c=>c.waiting||c.problem),['check','human_check']);assert.deepEqual(r.writes,[])
  const refused=await run({plans:[{job:{pages:1}}],pages:()=>({status:403,html:'<html><body>refus</body></html>'})})
  assert.deepEqual(reports(refused.calls).map(c=>c.problem),['human_check'])
  const down=await run({plans:[{job:{pages:1}}],pages:()=>({status:502,html:'<html><body>panne</body></html>'})})
  assert.deepEqual(reports(down.calls).map(c=>c.problem),['page_unavailable'])
})

test('commandes : une panne du site ou de la lecture ne gêne jamais la recherche Temu, et la lecture est retentée plus tard',async()=>{
  const r=await run({plans:[],fail:true,turns:2})
  assert.deepEqual(r.results,[false,false]);assert.equal(asks(r.calls),1,'pas de nouvelle demande avant dix minutes')
  assert.match(r.logs.join('\n'),/Commandes Temu à relire plus tard/)
  assert.equal(r.calls.filter(c=>c.action==='temu_next').length,1,'la recherche a quand même demandé son travail')
})
