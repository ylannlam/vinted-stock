import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {createOrdersReader} from './orders.mjs'
import {allowedPage} from './collector.mjs'

const fixture=name=>readFileSync(new URL('../../tests/fixtures/'+name,import.meta.url),'utf8')
const ref='GTESTJSON0001'
const listPage=`<html><body><ul><li class="list-item"><span class="order-number__x">${ref}</span><span class="time">02/11/2026</span><span class="status-text">Expédiés</span></li></ul></body></html>`
function setup({context,signedIn=true,known}){
  const files={},calls=[],logs=[];let clock=Date.now()
  const site={signedIn,visits:[]}
  const reader=createOrdersReader({context:()=>context,allowed:allowedPage,load:async n=>files[n]?structuredClone(files[n]):null,save:async(n,v)=>{files[n]=structuredClone(v)},
    log:line=>logs.push(line),now:()=>clock,wait:async ms=>{clock+=ms;await new Promise(r=>setTimeout(r,20))},interval:9000000,
    api:async body=>{calls.push(structuredClone(body));return body.action==='orders_context'?{enabled:site.enabled!==false,since_date:'2026-11-01',...(known&&{known})}:body.action==='orders_finish'?{linked:0}:{saved:true}}})
  return {reader,files,calls,logs,site,advance:ms=>{clock+=ms}}
}
const html=(site,url)=>{
  site.visits.push(url.pathname)
  if(/\/auth\/login/.test(url.pathname))return '<html><body><input type="password"></body></html>'
  if(url.pathname==='/user/orders/list')return listPage
  if(url.pathname.startsWith('/user/orders/detail/'))return fixture('shein-order-json.html')
  if(url.pathname==='/orders/track')return fixture('shein-track.html')
  return '<html><body>Accueil</body></html>'
}
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
async function browser(){
  const {chromium}=await import('playwright-core')
  const app=await chromium.launch({executablePath:chrome,headless:true})
  return {app,context:await app.newContext({locale:'fr-FR',timezoneId:'Europe/Paris'})}
}
// Every address is answered here: the test never reaches SHEIN.
const serve=(context,site)=>context.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.hostname!=='fr.shein.com')return route.abort()
  if(!site.signedIn&&url.pathname.startsWith('/user/')&&!/auth/.test(url.pathname))return route.fulfill({status:302,headers:{location:'https://fr.shein.com/user/auth/login'}})
  return route.fulfill({contentType:'text/html; charset=utf-8',body:html(site,url)})
})
test('le robot lit liste, commande et suivi dans son onglet, les envoie, puis attend la prochaine échéance',{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    const product=await context.newPage(),h=setup({context});await serve(context,h.site)
    assert.equal(await h.reader.turn(),'idle',h.logs.join('\n')+JSON.stringify(h.files['commandes.json']))
    assert.deepEqual(h.calls.map(c=>c.action),['orders_context','orders_import','orders_finish'])
    const sent=h.calls.find(c=>c.action==='orders_import').order
    assert.equal(sent.ref,ref);assert.equal(sent.items.length,5);assert.ok(sent.parcels[0].events.length>0)
    assert.equal(h.calls.at(-1).complete,true)
    assert.equal(context.pages().length,1,'l’onglet des commandes est refermé');assert.equal(product.isClosed(),false)
    assert.deepEqual(h.site.visits,['/user/orders/list','/user/orders/detail/'+ref,'/orders/track'],'aucune autre page ouverte')
    assert.equal(await h.reader.turn(),'idle');assert.equal(h.calls.length,3,'pas de nouvelle lecture avant l’heure')
    h.advance(9000001);await h.reader.turn();assert.equal(h.calls.filter(c=>c.action==='orders_finish').length,2)
    assert.equal(h.files['retours-lus.json'][ref].goods[0].id,'x4')
    assert.doesNotMatch(JSON.stringify(h.files['retours-lus.json']),/address|phone|paymentTime|totalPrice/i)
  }finally{await app.close()}
})
test('onglet « Retours » de SHEIN : le retour fait à la main est vu et sa commande relue',{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    await context.newPage()
    const h=setup({context,known:{[ref]:{stable:true,observed_at:new Date().toISOString()}}}),row=(r,text)=>'<li class="list-item"><p class="time">13 déc. 2026 23:26:12</p><p>Numéro de commande '+r+'</p><p>'+text+'</p><button>Racheter</button><p class="order-status">Retour en cours</p></li>'
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());if(url.hostname!=='fr.shein.com')return route.abort()
      const back=url.searchParams.get('status_type')==='4';if(back)h.site.visits.push('retours')
      return route.fulfill({contentType:'text/html; charset=utf-8',body:back?'<html><body><ul>'+row(ref,'Article(s) renvoyé(s) en transit')+row('GTESTAUTRE001','Remboursé')+'</ul></body></html>':html(h.site,url)})
    })
    h.files['commandes.json']={lastFullAt:Date.now()}
    assert.equal(await h.reader.turn(),'idle',h.logs.join('\n'))
    assert.deepEqual(h.site.visits.slice(0,3),['retours','/user/orders/list','/user/orders/detail/'+ref])
    assert.deepEqual(h.calls.filter(c=>c.action==='orders_import').map(c=>c.order.ref),[ref])
    const mark=h.files['commandes.json'].returnSeen[ref];assert.match(mark,/en transit.*Retour en cours/);assert.doesNotMatch(mark,/Racheter/)
    await h.reader.soon();await h.reader.turn();assert.equal(h.calls.filter(c=>c.action==='orders_import').length,1,'rien de neuf : pas relue')
  }finally{await app.close()}
})
test('commande en plusieurs colis : chaque onglet « Colis 2, 3 » est lu, et « Livraison effectuée » vaut livré',{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    await context.newPage()
    const h=setup({context}),event=details=>({timestamp:1793969571,details,date:'2026-11-06',transit_nodes:null})
    const parcel=(n,details)=>({billno:ref,package_no:'P'+n,track_num:'AA00000'+n,carrier_name:'chronopost',logistics_tracks_list:[event(details)]})
    const all=[parcel(1,'Arrivé au centre de tri'),parcel(2,'Livraison effectuée'),parcel(3,'Cher client, votre commande a été marquée livrée. Veuillez cliquer sur "confirmer la livraison".')],clicks=[]
    const data={billno:ref,packageMap:{0:all[0]},packageInfo:all.map(p=>({package_no:p.package_no}))}
    const track='<html><body><div role="tablist">'+all.map((p,k)=>'<button role="tab" aria-selected="'+(k===0)+'" onclick="for(const b of document.querySelectorAll(\'[role=tab]\'))b.setAttribute(\'aria-selected\',String(b===this));fetch(\'/bff-api/order-api/order/track/get_track_new?_ver=1\',{method:\'POST\',body:\''+k+'\'})">Colis '+(k+1)+'</button>').join('')+'</div><button onclick="fetch(\'/confirmer\')">Confirmer la livraison</button><script>var gbOrdersTrackSsrData = '+JSON.stringify(data)+';</script></body></html>'
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());if(url.hostname!=='fr.shein.com')return route.abort()
      if(url.pathname.endsWith('/get_track_new')){const k=Number(route.request().postData());clicks.push(k);return route.fulfill({contentType:'application/json',body:JSON.stringify({code:'0',info:all[k]})})}
      if(url.pathname==='/confirmer')clicks.push('interdit')
      return route.fulfill({contentType:'text/html; charset=utf-8',body:url.pathname==='/orders/track'?track:html(h.site,url)})
    })
    assert.equal(await h.reader.turn(),'idle',h.logs.join('\n'))
    const sent=h.calls.find(c=>c.action==='orders_import').order,read=sent.parcels.filter(p=>/^AA/.test(p.tracking_number))
    assert.deepEqual(clicks,[1,2]);assert.deepEqual(read.map(p=>[p.tracking_number,p.delivered]),[['AA000001',false],['AA000002',true],['AA000003',true]])
    const before=h.calls.length;await h.reader.soon();assert.equal(await h.reader.turn(),'idle');assert.ok(h.calls.length>before,'lecture demandée tout de suite')
    assert.ok(await h.reader.lastRead()>0)
  }finally{await app.close()}
})
for(const [name,known] of [['une commande jamais lue et illisible : la lecture ne vaut pas feu vert pour remplir le panier',false],['une commande déjà connue mais illisible aujourd’hui ne bloque plus les achats',true]])test(name,{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    await context.newPage();const h=setup({context,...(known&&{known:{[ref]:{stable:false,observed_at:new Date().toISOString()}}})})
    if(known)h.files['commandes.json']={lastFullAt:Date.now()}
    await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.hostname!=='fr.shein.com')return route.abort()
      return route.fulfill({contentType:'text/html; charset=utf-8',body:url.pathname==='/user/orders/list'?listPage:'<html><body>Accueil</body></html>'})})
    for(let k=0;k<12&&!h.calls.some(c=>c.action==='orders_finish');k++){await h.reader.turn();h.advance(400000)}
    assert.equal(h.calls.find(c=>c.action==='orders_finish')?.complete,false,h.logs.join('\n'));assert.equal(await h.reader.lastRead()>0,known)
  }finally{await app.close()}
})
test('sans connexion SHEIN, le robot attend dans l’onglet sans bloquer les fiches, puis reprend seul',{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    await context.newPage();const h=setup({context,signedIn:false});await serve(context,h.site)
    assert.equal(await h.reader.turn(),'blocked');assert.match(h.logs.at(-1),/connecte-toi à ton compte SHEIN/)
    assert.equal(h.calls.at(-1).state,'blocked');assert.equal(context.pages().length,2)
    const visits=h.site.visits.length,calls=h.calls.length
    assert.equal(await h.reader.turn(),'blocked');assert.equal(h.site.visits.length,visits,'rien n’est rechargé pendant la connexion');assert.equal(h.calls.length,calls)
    h.site.signedIn=true;await context.pages()[1].goto('https://fr.shein.com/')
    assert.equal(await h.reader.turn(),'idle',h.logs.join('\n'));assert.ok(h.calls.some(c=>c.action==='orders_import'))
  }finally{await app.close()}
})
test('la lecture rend la main entre deux tranches et reprend au même endroit ; une pause sur le site est respectée',{skip:!chrome},async()=>{
  const {app,context}=await browser()
  try{
    const h=setup({context});await serve(context,h.site)
    assert.equal(await h.reader.turn(0),'busy');let turns=1
    while(await h.reader.turn(0)==='busy'&&turns<30)turns++
    assert.ok(turns>1);assert.equal(h.calls.filter(c=>c.action==='orders_import').length,1);assert.equal(h.calls.filter(c=>c.action==='orders_context').length,1)
    h.advance(9000001);h.site.enabled=false
    assert.equal(await h.reader.turn(),'off');const calls=h.calls.length
    assert.equal(await h.reader.turn(),'off');assert.equal(h.calls.length,calls)
    h.site.enabled=true;h.advance(1800001);assert.equal(await h.reader.turn(),'idle')
  }finally{await app.close()}
})
