import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createReturnsRobot,pickRows,sameSize} from './returns.mjs'
import {allowedPage} from './collector.mjs'

// Fausse page SHEIN, calquée sur la vraie page de retour (classes, libellés) et sur les captures de l'étape « Méthode de retour ».
const pdf=Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')
const goods=[
  {id:'g1',ref:'GTESTRETOUR1',sku:'sz111',variant:'Rouge foncé / M'},{id:'g2',ref:'GTESTRETOUR1',sku:'sz222',variant:'Vert / L'},
  {id:'g3',ref:'GTESTRETOUR2',sku:'sz111',variant:'Rouge foncé / M'},{id:'g4',ref:'GTESTRETOUR2',sku:'sz444',variant:'Noir/L',max:3},
]
const row=g=>`<table class="return-table"><tbody class="j-return-info__item-${g.id}"><tr>
 <td><label class="return-checkbox"><input type="checkbox" class="sui-checkbox__origin-input" onchange="render()"></label></td>
 <td class="products-td"><span class="size-item">${g.variant}</span><div class="order-sku-info">SKU: ${g.sku}</div></td>
 <td>${g.max?`<ul class="return-quantity"><li class="return-quantity-opt disabled" onclick="step(this,-1)">-</li><li class="return-quantity-number"><input type="number" value="1"></li><li class="return-quantity-opt" onclick="step(this,1)">+</li></ul><div>Maximum ${g.max}</div>`:'<ul class="return-quantity"><li class="return-quantity-opt disabled">-</li><li class="return-quantity-num">1</li><li class="return-quantity-opt disabled">+</li></ul>'}</td>
 <td class="return-reason-max"><div class="first-return-reason"><div class="sui-select__trigger" onclick="this.nextElementSibling.hidden=false"><input readonly></div>
  <ul hidden>${['L’article est trop grand','L’article est trop petit','Plus besoin'].map(o=>`<li role="option" onclick="pick(this)">${o}</li>`).join('')}</ul></div><div class="more"></div></td></tr></tbody></table>`
const form=(site,ref)=>`<html><body><div id="one"><ul><li>Commande ${ref}${goods.filter(g=>g.ref===ref).map(row).join('')}</li></ul>
<ul class="return-concat-list"><li class="return-concat-item">Commande ${goods.find(g=>g.ref!==ref).ref}${goods.filter(g=>g.ref!==ref).map(row).join('')}</li></ul>
<button id="next" onclick="attention()">ÉTAPE SUIVANTE</button></div><div id="two" hidden></div><div id="pop"></div><script>
const opts=${JSON.stringify(site.options||{})},n=()=>document.querySelectorAll('.return-checkbox input:checked').length+(opts.extra||0)
function render(){}
function step(li,by){if(li.classList.contains('disabled'))return;const ul=li.parentElement,i=ul.querySelector('input'),max=Number(ul.nextElementSibling.textContent.replace(/\\D/g,''));i.value=Number(i.value)+by;ul.children[0].classList.toggle('disabled',i.value<=1);ul.children[2].classList.toggle('disabled',i.value>=max)}
function pick(o){const b=o.closest('tbody');o.parentElement.hidden=true;b.querySelector('.first-return-reason input').value=o.textContent
 b.querySelector('.more').innerHTML=(o.textContent==='Plus besoin'?'':['Hanches','Poitrine','Taille'].map(x=>'<label class="second-return-item"><input type="checkbox">'+x+'</label>').join(''))+'<textarea class="sui-textarea__inner"></textarea>'}
function attention(){pop.innerHTML='<div role="dialog" class="country-tips-drawer">Attention <button class="sui-dialog__closebtn" aria-label="close">x</button><button onclick="offer()">Confirmer le retrait/retour ('+n()+' articles)</button></div>'}
function offer(){if(!opts.partial)return method()
 pop.innerHTML='<div role="dialog">Gardez vos articles et recevez un remboursement partiel de 3,00 €<button onclick="fetch(\\'/accepte\\')">Accepter le remboursement</button><button onclick="'+(opts.partial==='strange'?'':'method()')+'">'+(opts.partial==='strange'?'Continuer':'Non, retourner les articles')+'</button></div>'}
function method(){pop.innerHTML='';one.hidden=true;two.hidden=false
 const card=(g,t,p)=>'<div class="card" data-g="'+g+'" onclick="sel(this)"><b>'+t+'</b><p>'+p+'</p></div>'
 two.innerHTML='<h2>Méthode de retour</h2>'+card('m','Aucune imprimante nécessaire','InPost - point relais 0,00 €')+card('m','InPost - Imprimer l\\'étiquette','Déposez en Mondial Relay '+(opts.price||'0,00 €'))+card('m','Chronopost','4,50 €')+card('m','Colissimo','5,00 €')
 +'<h2>Méthode de remboursement préférée</h2>'+card('r','Portefeuille SHEIN','Instantané 10 €')+card('r','Compte initial de paiement','Sous 5 à 10 jours')+'<p>Articles à retourner ('+n()+' articles)</p>'+(opts.fees?'<p>Frais de retour : 4,50 €</p>':'')+'<button onclick="send()">SOUMETTRE</button>'
 two.querySelector('.card').classList.add('is-active')}
function sel(c){if(opts.stuck)return;document.querySelectorAll('[data-g="'+c.dataset.g+'"]').forEach(x=>x.classList.remove('is-active'));c.classList.add('is-active')}
async function send(){const on=[...document.querySelectorAll('.card.is-active b')].map(b=>b.textContent),rows=[...document.querySelectorAll('tbody')].filter(b=>b.querySelector('.return-checkbox input').checked)
 .map(b=>({id:b.className.slice(20),reason:b.querySelector('.first-return-reason input').value,detail:[...b.querySelectorAll('.second-return-item')].filter(l=>l.firstChild.checked).map(l=>l.textContent).join(),comment:b.querySelector('textarea').value,...(b.querySelector('.return-quantity-number')&&{quantity:Number(b.querySelector('.return-quantity-number input').value)})}))
 await fetch('/envoi',{method:'POST',body:JSON.stringify({on,rows})});document.body.innerHTML='Demande de retour réussie, veuillez consulter l’historique'}
</script></body></html>`
const history=(site,ref)=>`<html><body>Historique<script>window.GB_OrderReturnRefundList=${JSON.stringify({return_refund_history:{refund_order_list:[],return_order_list:site.returns.filter(r=>r.refs.includes(ref)).map(r=>({return_order_id:r.id,tracking_no:'12345678',return_order_goods_list:r.goods.map(g=>({order_goods_id:g.id,goods_sn:g.sku}))}))}})}</script></body></html>`
const label=site=>`<html><body><button onclick="${site.options?.nolabel?'':'go()'}">Imprimez l’étiquette</button><script>function go(){const a=document.createElement('a');a.href=${site.options?.direct?"'/bon.pdf'":"URL.createObjectURL(new Blob(['"+pdf.toString().replace(/\n/g,'\\n')+"'],{type:'application/pdf'}))"};a.download='label.pdf';a.click()}</script></body></html>`
const chrome=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
const base={sku:'sz111',size:'38(M)',color:'Rouge foncé',title:'Robe',units:1,reason:'L’article est trop petit',detail:'Poitrine',comment:'trop petit'}
const items=[{...base,id:'i1',ref:'GTESTRETOUR1'},{...base,id:'i3',ref:'GTESTRETOUR2',reason:'Plus besoin',detail:'',comment:''}]
async function run(options,lot={},returns=[]){
  const {chromium}=await import('playwright-core'),app=await chromium.launch({executablePath:chrome,headless:true})
  const site={options,returns:[...returns],sent:[],accepted:0},calls=[],logs=[]
  try{
    const context=await app.newContext({locale:'fr-FR',acceptDownloads:true});await context.newPage()
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url()),p=url.pathname,page=body=>route.fulfill({contentType:'text/html; charset=utf-8',body})
      if(url.hostname!=='fr.shein.com')return route.abort()
      if(options.login)return page('<html><body><input type="password"></body></html>')
      if(p==='/envoi'){const body=route.request().postDataJSON();site.sent.push(body)
        if(!options.lost)site.returns.push({id:'R900',refs:['GTESTRETOUR1','GTESTRETOUR2'],goods:goods.filter(g=>body.rows.some(r=>r.id===g.id))});return route.fulfill({body:'ok'})}
      if(p==='/accepte'){site.accepted++;return route.fulfill({body:'ok'})}
      if(p==='/bon.pdf')return route.fulfill({contentType:'application/pdf',headers:{'content-disposition':'attachment; filename=label.pdf'},body:pdf})
      if(options.frozen&&p.startsWith('/orders/return/'))return page('<html><body><script>setTimeout(()=>{for(;;);},300)</script></body></html>')
      if(p.startsWith('/orders/return/'))return page(form(site,p.split('/').at(-1)))
      if(p.startsWith('/user/order_return/return_refund_list/'))return page(history(site,p.split('/').at(-1)))
      if(p.startsWith('/orders/returnLabelNew/'))return page(label(site))
      return page('<html><body>Accueil</body></html>')
    })
    let given=false
    const robot=createReturnsRobot({context:()=>context,allowed:allowedPage,log:l=>logs.push(l),patience:1500,limit:options.limit||120000,
      // Aucune vraie adresse n'est jamais appelée.
      readFile:async url=>{site.read=url;return url==='https://fr.shein.com/bon.pdf'?pdf:Buffer.from('non')},api:async body=>{
      calls.push(structuredClone(body))
      if(body.action!=='returns_claim')return {saved:true}
      if(given)return {lot:null}
      given=true;return {lot:{id:'11111111-1111-4111-8111-111111111111',lease:'bail',phase:'fill',mode:'submit',baseline:[],returns:[],items,...lot}}
    }})
    assert.equal(await robot.turn(),true);assert.equal(context.pages().filter(p=>!/^edge:/.test(p.url())).length,1,'l’onglet du retour est refermé')
    return {site,logs,calls,events:calls.filter(c=>c.action!=='returns_claim').map(c=>c.event||c.action).filter(e=>e!=='step'),last:calls.at(-1)}
  }finally{await app.close()}
}
test('« 38(M) » correspond à « M », « 40/42(L) » à « L » ; une autre taille ou couleur n’est jamais prise',()=>{
  assert.ok(sameSize('38(M)','M')&&sameSize('40/42(L)','L')&&sameSize('M','38(M)')&&!sameSize('38(M)','L'))
  const rows=goods.map(g=>({...g,goods:g.id,quantity:1,checked:false,disabled:false}))
  assert.deepEqual(pickRows(rows,items).map(p=>p.goods),['g1','g3'])
  for(const bad of [{size:'L'},{color:'Noir'},{ref:'GAUTRE00000'},{units:2},{size:''}])assert.throws(()=>pickRows(rows,[{...items[0],...bad}]),/introuvable/)
  assert.throws(()=>pickRows([{...rows[0],quantity:2}],[items[0]]),/plusieurs exemplaires/)
  assert.throws(()=>pickRows([{...rows[0],disabled:true}],[items[0]]),/introuvable/)
})
test('un lot de deux commandes : bons articles, motifs, Mondial Relay, compte d’origine, puis bon d’envoi',{skip:!chrome},async()=>{
  const r=await run({partial:'normal'})
  assert.deepEqual(r.events,['submitting','submitted','returns_label'],r.logs.join('\n'))
  assert.equal(r.site.sent.length,1);assert.equal(r.site.accepted,0,'remboursement partiel jamais accepté')
  assert.deepEqual(r.site.sent[0],{on:["InPost - Imprimer l'étiquette",'Compte initial de paiement'],rows:[
    {id:'g1',reason:'L’article est trop petit',detail:'Poitrine',comment:'trop petit'},{id:'g3',reason:'Plus besoin',detail:'',comment:''}]})
  assert.equal(r.calls.find(c=>c.event==='submitted').returns[0].return_order_id,'R900')
  assert.equal(Buffer.from(r.last.file,'base64').toString(),pdf.toString())
})
test('ligne « 1 · Maximum 3 » : la quantité demandée est réglée avant l’envoi',{skip:!chrome},async()=>{
  const lot={...base,id:'i4',ref:'GTESTRETOUR2',sku:'sz444',size:'40/42(L)',color:'Noir',units:2}
  const r=await run({},{items:[lot]});assert.deepEqual(r.events,['submitting','submitted','returns_label'],r.logs.join('\n'));assert.equal(r.site.sent[0].rows[0].quantity,2)
  const rows=[{goods:'g4',ref:'GTESTRETOUR2',sku:'sz444',variant:'Noir/L',quantity:1,max:3}]
  assert.equal(pickRows(rows,[lot])[0].taken,2);assert.throws(()=>pickRows(rows,[{...lot,units:4}]),/introuvable/)
})
test('l’essai va jusqu’au bouton « Soumettre » sans cliquer dessus',{skip:!chrome},async()=>{
  const r=await run({},{mode:'check'});assert.deepEqual(r.events,['checked'],r.logs.join('\n'));assert.equal(r.site.sent.length,0)
})
for(const [name,options,message] of [
  ['étiquette payante',{price:'4,50 €'},/0,00 €/],['frais affichés',{fees:true},/frais de 4,50/],['choix non retenu',{stuck:true},/bien sélectionné/],
  ['nombre d’articles différent',{extra:1},/nombre d’articles/],['offre partielle au refus ambigu',{partial:'strange'},/remboursement partiel/],
])test('arrêt avant envoi : '+name,{skip:!chrome},async()=>{
  const r=await run(options);assert.deepEqual(r.events,['review'],r.logs.join('\n'));assert.match(r.last.message,message);assert.deepEqual([r.site.sent.length,r.site.accepted],[0,0])
})
test('sans connexion, le lot attend',{skip:!chrome},async()=>{
  const out=await run({login:true});assert.deepEqual(out.events,['retry']);assert.equal(out.last.waiting,true)
})
test('un envoi non confirmé est vérifié sans jamais être renvoyé',{skip:!chrome},async()=>{
  const lost=await run({lost:true});assert.deepEqual(lost.events,['submitting','retry']);assert.equal(lost.site.sent.length,1)
  const old={id:'R1',refs:['GTESTRETOUR1'],goods:[goods[0]]},seen={id:'R2',refs:['GTESTRETOUR1'],goods:[goods[0]]}
  const none=await run({},{phase:'verify',baseline:['R1']},[old]);assert.deepEqual(none.events,['retry']);assert.equal(none.site.sent.length,0)
  const found=await run({},{phase:'verify',baseline:['R1']},[old,seen]);assert.deepEqual(found.events,['submitted','returns_label']);assert.equal(found.site.sent.length,0)
  assert.deepEqual(found.calls.find(c=>c.event==='submitted').returns.map(x=>x.return_order_id),['R2'])
})
test('fichier impossible à lire directement : il est repris avec la session du navigateur',{skip:!chrome},async()=>{
  const r=await run({direct:true},{phase:'label',returns:[{ref:'GTESTRETOUR1',return_order_id:'R900'}]})
  assert.deepEqual(r.events,['returns_label'],r.logs.join('\n'));assert.equal(r.site.read,'https://fr.shein.com/bon.pdf')
})
test('page figée : le robot abandonne l’étape et rend la main',{skip:!chrome},async()=>{
  const r=await run({frozen:true,limit:4000});assert.deepEqual(r.events,['retry']);assert.equal(r.site.sent.length,0)
})
test('bon d’envoi pas encore prêt : il sera redemandé, sans refaire le retour',{skip:!chrome},async()=>{
  const r=await run({nolabel:true},{phase:'label',returns:[{ref:'GTESTRETOUR1',return_order_id:'R900'}]})
  assert.deepEqual(r.events,['label_wait']);assert.equal(r.site.sent.length,0)
})
