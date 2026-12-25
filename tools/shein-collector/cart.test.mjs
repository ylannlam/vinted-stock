import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createCartRobot,payPage,pickSize} from './cart.mjs'
import {allowedPage} from './collector.mjs'

// Fausses pages SHEIN, calquées sur la vraie fiche (tailles, bouton « Ajouter au panier ») et le vrai panier (cartVue).
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const cartHtml=site=>`<html><body>Panier <button onclick="location.href='/checkout'">Passer au paiement</button><script>
 window.cartVue={state:{showSkeleton:false,loginStatus:${site.login!==false},cartInfo:{effectiveProductLineSumQuantity:${site.cart.reduce((n,i)=>n+i.quantity,0)}},carts:${JSON.stringify(site.cart.map(i=>({quantity:i.quantity,product:{goods_sn:i.sku,size:i.size,sku_sale_attr:[{attr_id:'27',attr_name:'Couleur',attr_value_name:'Noir'},{attr_id:'87',attr_name:'Taille',attr_value_name:i.size}]}})))}}}</script></body></html>`
const product=(site,p)=>`<html><body><span class="bsc-cart-num">${site.cart.reduce((n,i)=>n+i.quantity,0)}</span><h1>Robe longue</h1><div>SKU: ${p.sku}</div><div id="productMainPriceId">${site.promo?'Après coupon 18,20€':'22,74€'}</div>
 <div role="radiogroup" aria-label="Taille">${p.sizes.map(s=>`<div role="radio" class="product-intro__size-radio" tabindex="0" aria-checked="false" aria-disabled="${!!p.out?.includes(s)}" onclick="if(performance.now()<${site.slow||0})return;const on=this.getAttribute('aria-checked')==='true';for(const n of this.parentElement.children)n.setAttribute('aria-checked',String(n===this&&!on))">${s}</div>`).join('')}</div>
 <button id="ProductDetailAddBtn" onclick="add()">AJOUTER AU PANIER</button><button onclick="location.href='/checkout'">Acheter maintenant</button>
 ${site.cover?`<div class="promo-popup" style="position:fixed;inset:0;z-index:9;background:rgba(0,0,0,.4)">-20 % aujourd’hui</div>`:''}<script>
 // Comme la vraie fiche : un clic sur la taille choisie la retire. Avec « redraw », SHEIN redessine les tailles juste après le choix :
 // la taille est vue choisie une fois, puis plus du tout pendant quelques lectures, puis de nouveau.
 // Avec « relabel », la fiche s'affiche d'abord avec les lettres seules (« M »), ne réagit pas encore aux clics, puis SHEIN
 // réécrit les tailles au format local (« 38 (M) ») : c'est ce qui a bloqué une robe en taille M le 25/12/2026.
 ${site.relabel?`{const radios=[...document.querySelectorAll('[role=radio]')],full=radios.map(n=>n.textContent);for(const n of radios)n.textContent=n.textContent.replace(/^.*\\(|\\)$/g,'')
  setTimeout(()=>radios.forEach((n,i)=>{n.textContent=full[i];n.setAttribute('aria-checked','false')}),${site.relabel})}`:''}
 let flicker=${site.redraw||0},shown=false
 for(const el of document.querySelectorAll('[role=radio]')){const real=el.matches.bind(el);el.matches=sel=>{const on=real(sel);if(!on||!/aria-checked/.test(sel)||!${site.redraw||0})return on;if(!shown){shown=true;return true}if(flicker>0){flicker--;return false}return true}}
 ${site.cover==='escape'?`addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelector('.promo-popup')?.remove()})`:''}
 async function add(){const on=document.querySelector('[aria-checked="true"]');const r=await fetch('/ajout',{method:'POST',body:JSON.stringify({sku:'${p.sku}',size:on?on.textContent.replace(/^.*\\(|\\)$/g,''):''})});document.querySelector('.bsc-cart-num').textContent=await r.text()}</script></body></html>`
const catalog={1:{sku:'sz111',sizes:['34 (XS)','38 (M)','40/42 (L)','44 (XL)'],out:['34 (XS)']},2:{sku:'sz222',sizes:['44 (0XL)','46/48 (1XL)']},3:{sku:'sz333',sizes:['44 (XL)']}}
const link=id=>'https://fr.shein.com/Robe-p-'+id+'.html'
async function run({cart=[],plan,login,lost,slow,promo,redraw,relabel,cover,between,lastRead=()=>Date.now(),turns=1}){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const site={cart:structuredClone(cart),login,slow,promo,redraw,relabel,cover,clicks:[],visits:[]},calls=[],logs=[],shots=[];let asked=0,shift=0
  try{
    const context=await app.newContext({locale:'fr-FR'});await context.newPage()
    await context.route('**/*',route=>{
      const url=new URL(route.request().url()),p=url.pathname,page=body=>route.fulfill({contentType:'text/html; charset=utf-8',body})
      if(url.hostname!=='fr.shein.com')return route.abort()
      if(p!=='/ajout'&&p!=='/favicon.ico')site.visits.push(p)
      if(p==='/ajout'){const b=route.request().postDataJSON();site.clicks.push(b)
        if(!lost){const old=site.cart.find(i=>i.sku===b.sku&&i.size===b.size);if(old)old.quantity++;else site.cart.push({...b,quantity:1})}
        return route.fulfill({body:String(site.cart.reduce((n,i)=>n+i.quantity,0))})}
      if(p==='/cart')return page(cartHtml(site))
      const id=p.match(/-p-(\d+)\.html$/)?.[1];if(id&&catalog[id])return page(product(site,catalog[id]))
      if(p.startsWith('/pdsearch/')){const hit=Object.entries(catalog).find(([,c])=>c.sku===decodeURIComponent(p.split('/')[2]));return page(`<html><body>${hit?`<a href="${link(hit[0])}">Robe</a>`:'<p>Aucun résultat</p>'}</body></html>`)}
      return page('<html><body>Accueil</body></html>')
    })
    const robot=createCartRobot({context:()=>context,allowed:allowedPage,log:l=>logs.push(l),failed:async(tab,item,code,detail)=>{shots.push([item.sku,code,detail])},patience:2500,now:()=>Date.now()+shift,wait:ms=>new Promise(r=>setTimeout(r,Math.min(ms,60))),
      orders:{soon:async()=>{asked++},lastRead:async()=>lastRead(asked)},
      api:async body=>{calls.push(structuredClone(body));return body.action==='cart_claim'?{work:true}:body.action==='cart_sync'?{add:[],gone:0,...plan}:{saved:true,added:site.cart.length}}})
    const answers=[];for(let k=0;k<turns;k++){answers.push(await robot.turn());if(k+1<turns)await between?.(robot,ms=>{shift+=ms},site,context.pages().at(-1))}
    return {site,calls,logs,shots,answers,asked,robot,needs:robot.needs(),advance:ms=>{shift+=ms},last:calls.at(-1),pages:context.pages().length}
  }finally{await app.close()}
}
test('les pages de commande et de paiement sont interdites, pas les fiches produit',()=>{
  for(const u of ['https://fr.shein.com/checkout','https://fr.shein.com/checkout?x=1','https://fr.shein.com/pay/123','https://fr.shein.com/order/create','https://fr.shein.com/payment/index','rien'])assert.ok(payPage(u),u)
  for(const u of ['https://fr.shein.com/cart','https://fr.shein.com/Pay-Robe-p-12.html','https://fr.shein.com/pdsearch/sz1/'])assert.ok(!payPage(u),u)
})
test('une seule taille de la fiche doit correspondre à la vente',()=>{
  const sizes=['34 (XS)','40/42 (L)','44 (XL)','46 (XXL)'].map(size=>({size,availability:'available'}))
  assert.equal(pickSize(sizes,'XL').size,'44 (XL)');assert.equal(pickSize(sizes,'L').size,'40/42 (L)');assert.equal(pickSize(sizes,'38(M)').error,'size_not_found')
  assert.equal(pickSize([{size:'44 (0XL)',availability:'available'}],'XL').size,'44 (0XL)')
  assert.equal(pickSize([{size:'44 (XL)',availability:'unavailable'}],'XL').error,'size_unavailable')
  assert.equal(pickSize([{size:'XL',availability:'available'},{size:'44 (XL)',availability:'available'}],'XL').error,'size_not_found')
})
test('les robes vendues sont ajoutées avec la bonne taille, relues au panier, sans jamais ouvrir le paiement',{skip:!chrome},async()=>{
  const r=await run({cart:[{sku:'sz999',size:'S',quantity:1}],plan:{add:[{id:'a',sku:'sz111',size:'XL',url:link(1),quantity:1},{id:'b',sku:'sz222',size:'XL',url:null,quantity:2},{id:'c',sku:'sz111',size:'XS',url:link(1),quantity:1},{id:'d',sku:'sz404',size:'M',url:null,quantity:1}]}})
  assert.deepEqual(r.calls.find(c=>c.action==='cart_sync').cart,[{sku:'sz999',size:'S',quantity:1}])
  assert.deepEqual(r.site.clicks,[{sku:'sz111',size:'XL'},{sku:'sz222',size:'0XL'},{sku:'sz222',size:'0XL'}],r.logs.join('\n'))
  assert.deepEqual(r.last.results,[{id:'a',code:'clicked'},{id:'b',code:'clicked'},{id:'c',code:'size_unavailable'},{id:'d',code:'sku_not_found'}])
  assert.deepEqual(r.last.cart.slice(1),[{sku:'sz111',size:'XL',quantity:1},{sku:'sz222',size:'0XL',quantity:2}])
  assert.ok(!r.site.visits.some(p=>/checkout|pay/.test(p)));assert.equal(r.pages,1,'l’onglet du panier est refermé')
})
test('lien d’une autre robe : le SKU exact est recherché, jamais l’article affiché',{skip:!chrome},async()=>{
  const r=await run({plan:{add:[{id:'a',sku:'sz333',size:'XL',url:link(1),quantity:1}]}})
  assert.deepEqual(r.site.clicks,[{sku:'sz333',size:'XL'}],r.logs.join('\n'))
})
test('fiche lente à réagir : la taille est recliquée, l’article ajouté une seule fois',{skip:!chrome},async()=>{
  const r=await run({slow:3500,plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}})
  assert.deepEqual(r.site.clicks,[{sku:'sz111',size:'M'}],r.logs.join('\n'))
})
test('25/12/2026 : SHEIN redessine les tailles juste après le choix → la robe est quand même ajoutée, une seule fois',{skip:!chrome},async()=>{
  const r=await run({redraw:3,plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}})
  assert.deepEqual(r.site.clicks,[{sku:'sz111',size:'M'}],r.logs.join('\n'))
  assert.deepEqual(r.last.results,[{id:'a',code:'clicked'}]);assert.deepEqual(r.shots,[])
})
test('25/12/2026 : la fiche réécrit ses tailles après l’affichage (« M » devient « 38 (M) ») → la robe est ajoutée dans la bonne taille',{skip:!chrome},async()=>{
  const r=await run({relabel:900,slow:900,plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}})
  assert.deepEqual(r.site.clicks,[{sku:'sz111',size:'M'}],r.logs.join('\n')+JSON.stringify(r.shots))
  assert.deepEqual(r.last.results,[{id:'a',code:'clicked'}]);assert.deepEqual(r.shots,[])
})
test('une promotion posée devant la fiche : Échap la ferme et la robe est ajoutée ; sinon le compte rendu dit ce qui gêne',{skip:!chrome},async()=>{
  const closed=await run({cover:'escape',plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}})
  assert.deepEqual(closed.site.clicks,[{sku:'sz111',size:'M'}],closed.logs.join('\n'))
  // Fenêtre qui ne se ferme pas : la taille est choisie par le clic de secours, mais le bouton reste couvert. Rien n'est ajouté,
  // et le site reçoit de quoi comprendre : la taille choisie (*) et ce qui se trouve devant le bouton.
  const stuck=await run({cover:'stuck',plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}})
  assert.deepEqual(stuck.site.clicks,[])
  const [result]=stuck.last.results
  assert.equal(result.code,'button_missing');assert.match(result.detail,/clic sur le bouton impossible/);assert.match(result.detail,/38 \(M\)\*/);assert.match(result.detail,/devant le bouton : div\.promo-popup/)
  assert.ok(result.detail.length<=300);assert.deepEqual(stuck.shots.map(s=>s.slice(0,2)),[['sz111','button_missing']])
})
test('prix affiché « après coupon » : la robe vendue est quand même ajoutée',{skip:!chrome},async()=>{
  const r=await run({promo:true,plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]}});assert.deepEqual(r.site.clicks,[{sku:'sz111',size:'M'}],r.logs.join('\n'))
})
test('ajout sans effet : un seul clic, c’est le panier relu qui décide',{skip:!chrome},async()=>{
  const r=await run({lost:true,plan:{add:[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:3}]}})
  assert.equal(r.site.clicks.length,1);assert.deepEqual(r.last.cart,[])
})
test('commandes pas relues depuis peu : rien n’est ajouté avant leur lecture',{skip:!chrome},async()=>{
  const add=[{id:'a',sku:'sz111',size:'M',url:link(1),quantity:1}]
  const old=await run({plan:{add},lastRead:()=>0,turns:3})
  assert.deepEqual(old.site.clicks,[]);assert.deepEqual(old.answers,[true,false,false]);assert.equal(old.asked,1);assert.equal(old.calls.filter(c=>c.action==='cart_claim').length,1,'une seule demande au site pendant l’attente')
  const read=await run({plan:{add},lastRead:asked=>asked?Date.now():0,turns:2});assert.equal(read.site.clicks.length,1)
})
test('articles payés : les commandes sont relues tout de suite ; sans connexion, le robot prévient',{skip:!chrome},async()=>{
  const paid=await run({plan:{gone:2}});assert.equal(paid.asked,1);assert.deepEqual(paid.site.clicks,[])
  // L'onglet reste ouvert pour la connexion et n'est plus rechargé, même une heure après ou sur une nouvelle vente.
  const out=await run({login:false,plan:{},turns:3,between:(robot,shift)=>{shift(3600000);robot.soon()}});assert.deepEqual(out.calls.map(c=>c.problem||c.action),['cart_claim','login_required']);assert.deepEqual(out.answers,[true,false,false]);assert.equal(out.pages,2);assert.equal(out.needs,'login_required')
  const back=await run({login:false,plan:{},turns:2,between:(robot,shift,site,page)=>{site.login=true;return page.reload()}});assert.deepEqual(back.calls.map(c=>c.problem||c.action),['cart_claim','login_required','cart_claim','cart_sync'],'reprise dès la connexion');assert.equal(back.pages,1);assert.equal(back.needs,null)
})
test('un onglet qui refuse de se fermer ne fige pas le robot',async()=>{
  const {closeTab,within,stuckTabs}=await import('./diagnostics.mjs')
  const before=stuckTabs(),frozen={isClosed:()=>false,close:()=>new Promise(()=>{})}
  assert.equal(await closeTab(frozen,30),false);assert.equal(stuckTabs(),before+1)
  assert.equal(await closeTab({isClosed:()=>false,close:async()=>{}},30),true);assert.equal(await closeTab(null),true);assert.equal(stuckTabs(),before+1)
  await assert.rejects(within(new Promise(()=>{}),20),e=>e.code==='stuck');assert.equal(await within(Promise.resolve(7),20),7)
})
