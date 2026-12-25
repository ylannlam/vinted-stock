import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createReturnsRobot,pickRows,readReturnTrack,sameSize} from './returns.mjs'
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
 // « normal » : la fenêtre vue sur SHEIN le 25/12/2026. Sa croix ferme tout et laisse la page à la sélection des articles.
 if(opts.partial==='normal'||opts.partial==='cross')return pop.innerHTML='<div role="dialog" class="sui-dialog">Les remboursements partiels sans retour sont admissibles 1. Vous pouvez conserver tous les articles et vous n\\'avez pas besoin de les retourner. Il n\\'est pas nécessaire de retourner un total de '+n()+' articles'
  +'<button class="sui-dialog__closebtn" aria-label="close" onclick="pop.innerHTML=\\'\\'"></button>'+(opts.partial==='cross'?'':'<button onclick="method()">Retour pour remboursement intégral</button>')
  +'<button onclick="fetch(\\'/accepte\\')">Accepter un remboursement partiel <span>Conservez '+n()+' produits et recevez un remboursement partiel de 3,96€.</span></button></div>'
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
const history=(site,ref)=>`<html><body>Historique<script>window.GB_OrderReturnRefundList=${JSON.stringify({return_refund_history:{refund_order_list:[],return_order_list:site.returns.filter(r=>r.refs.includes(ref)).map(r=>({return_order_id:r.id,return_order_no:r.no,tracking_no:'12345678',return_order_goods_list:r.goods.map(g=>({order_goods_id:g.id,goods_sn:g.sku}))}))}})}</script></body></html>`
const label=site=>`<html><body><button onclick="${site.options?.nolabel?'':'go()'}">Imprimez l’étiquette</button><script>function go(){const a=document.createElement('a');a.href=${site.options?.direct?"'/bon.pdf'":"URL.createObjectURL(new Blob(['"+pdf.toString().replace(/\n/g,'\\n')+"'],{type:'application/pdf'}))"};a.download='label.pdf';a.click()}</script></body></html>`
// Page d'étiquette vue le 25/12/2026 : une vignette « Étiquette de retour » ouvre l'image (data:image/jpeg) dans une fenêtre.
// « Enregistrer l'étiquette » téléchargerait un fichier : le robot n'en a pas besoin.
const labelNew=`<html><body><div class="return-label-new"><p>InPost - Imprimer l'étiquette</p><div class="label-ctn" onclick="show()"><i>JPG</i><span>Étiquette de retour</span></div><button onclick="fetch('/enregistre')">Enregistrer l'étiquette</button></div><div id="pop"></div>
<script>function show(){const c=document.createElement('canvas');c.width=420;c.height=630;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,420,630);g.fillStyle='#000';g.fillRect(30,30,200,60)
 document.getElementById('pop').innerHTML='<div role="dialog" class="sui-dialog"><h3>Étiquette de retour</h3><img class="label-img label-img1" src="'+c.toDataURL('image/jpeg',.6)+'"></div>'}</script></body></html>`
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
      if(p==='/enregistre'){site.saved=(site.saved||0)+1;return route.fulfill({body:'ok'})}
      // Page sans vignette : seul « Enregistrer l'étiquette » existe, il télécharge l'image. Comme pour /bon.pdf, le
      // téléchargement d'une fausse page ne se lit pas directement : le fichier est repris avec la session du navigateur.
      if(p==='/bon.jpg')return route.fulfill({contentType:'image/jpeg',headers:{'content-disposition':'attachment; filename=label.jpg'},body:Buffer.from('ffd8ffe000104a464946000101','hex')})
      if(options.saveonly&&p.startsWith('/orders/returnLabelNew/'))return page(`<html><body><button onclick="const a=document.createElement('a');a.href='/bon.jpg';a.download='label.jpg';a.click()">Enregistrer l'étiquette</button></body></html>`)
      // Nouvelle page : SHEIN n'y répond qu'avec le numéro du retour ; avec son identifiant, il renvoie à la liste des commandes.
      if(options.newlabel&&p.startsWith('/orders/returnLabelNew/'))return page(url.searchParams.get('return_order_id')==='N900'?labelNew:'<html><body><script>location.replace("/user/orders/list")</script></body></html>')
      if(p.startsWith('/orders/returnLabelNew/'))return page(label(site))
      return page('<html><body>Accueil</body></html>')
    })
    let given=false
    const robot=createReturnsRobot({context:()=>context,allowed:allowedPage,log:l=>logs.push(l),patience:1500,labelPatience:options.nolabel?4000:25000,limit:options.limit||120000,
      // Aucune vraie adresse n'est jamais appelée.
      readFile:async url=>{site.read=url;return url==='https://fr.shein.com/bon.pdf'?pdf:url==='https://fr.shein.com/bon.jpg'?Buffer.from('ffd8ffe000104a464946000101','hex'):Buffer.from('non')},api:async body=>{
      calls.push(structuredClone(body))
      if(body.action!=='returns_claim')return {saved:true}
      if(given)return {lot:null}
      given=true;if(options.read)return {lot:null,read:options.read}
      return {lot:{id:'11111111-1111-4111-8111-111111111111',lease:'bail',phase:'fill',mode:'submit',baseline:[],returns:[],items,...lot}}
    }})
    const tabs=()=>context.pages().filter(p=>!/^edge:/.test(p.url())).length
    assert.equal(await robot.turn(),!options.read);assert.equal(tabs(),options.login?2:1,options.login?'l’onglet à connecter reste ouvert':'l’onglet du retour est refermé')
    // L'onglet laissé pour la connexion n'est ni fermé ni rechargé tant que la page n'a pas changé.
    if(options.login){robot.soon();assert.equal(await robot.turn(),false);assert.equal(tabs(),2);assert.equal(calls.filter(c=>c.action==='returns_claim').length,1)}
    return {site,logs,calls,events:calls.filter(c=>c.action!=='returns_claim').map(c=>c.event||c.action).filter(e=>e!=='step'),last:calls.at(-1)}
  }finally{await app.close()}
}
test('« 38(M) » correspond à « M », « 40/42(L) » à « L » ; une autre taille ou couleur n’est jamais prise',()=>{
  assert.ok(sameSize('38(M)','M')&&sameSize('40/42(L)','L')&&sameSize('M','38(M)')&&!sameSize('38(M)','L'))
  const rows=goods.map(g=>({...g,goods:g.id,quantity:1,checked:false,disabled:false}))
  assert.deepEqual(pickRows(rows,items).map(p=>p.goods),['g1','g3'])
  for(const bad of [{size:'L'},{color:'Noir'},{units:2},{size:''}])assert.throws(()=>pickRows(rows,[{...items[0],...bad}]),/introuvable ou non retournable/)
  // Robe d'une autre commande, absente de la page ouverte : le message le dit, et les robes de la bonne commande partent.
  assert.throws(()=>pickRows(rows,[{...items[0],ref:'GAUTRE00000'}]),/autre commande que cette page de retour SHEIN : refais un retour à part.*commande GAUTRE00000/)
  const aside=[];assert.deepEqual(pickRows(rows,[items[0],{...items[1],id:'autre',ref:'GAUTRE00000'}],aside).map(p=>p.goods),['g1'])
  assert.equal(aside.length,1);assert.equal(aside[0].id,'autre');assert.match(aside[0].message,/autre commande/)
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
  ['étiquette payante',{price:'4,50 €'},/demande 4,50/],['frais affichés',{fees:true},/frais de 4,50/],['choix non retenu',{stuck:true},/bien sélectionné/],
  ['nombre d’articles différent',{extra:1},/nombre d’articles/],['offre partielle au refus ambigu',{partial:'strange'},/remboursement partiel/],
  ['offre partielle avec seulement une croix',{partial:'cross'},/bouton de refus n’est pas reconnu\. Boutons affichés : Accepter un remboursement partiel/],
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
test('nouvelle page d’étiquette SHEIN : numéro du retour dans l’adresse, image lue dans la fenêtre, rien n’est téléchargé',{skip:!chrome},async()=>{
  const r=await run({newlabel:true},{phase:'label',returns:[{ref:'GTESTRETOUR1',return_order_id:'R900'}]},[{id:'R900',no:'N900',refs:['GTESTRETOUR1'],goods:[]}])
  assert.deepEqual(r.events,['returns_label'],r.logs.join('\n'))
  assert.equal(Buffer.from(r.calls.find(c=>c.action==='returns_label').file,'base64').subarray(0,3).toString('hex'),'ffd8ff');assert.equal(r.site.saved,undefined)
})
test('étiquette sans vignette : le bouton « Enregistrer l’étiquette » suffit, le fichier téléchargé est lu',{skip:!chrome},async()=>{
  const r=await run({saveonly:true},{phase:'label',returns:[{ref:'GTESTRETOUR1',return_order_id:'R900'}]})
  assert.deepEqual(r.events,['returns_label'],r.logs.join('\n'))
  assert.equal(Buffer.from(r.calls.find(c=>c.action==='returns_label').file,'base64').subarray(0,3).toString('hex'),'ffd8ff');assert.equal(r.site.read,'https://fr.shein.com/bon.jpg')
})
test('page figée : le robot abandonne l’étape et rend la main',{skip:!chrome},async()=>{
  const r=await run({frozen:true,limit:4000});assert.deepEqual(r.events,['retry']);assert.equal(r.site.sent.length,0)
})
test('bon d’envoi pas encore prêt : il sera redemandé, sans refaire le retour',{skip:!chrome},async()=>{
  const r=await run({nolabel:true},{phase:'label',returns:[{ref:'GTESTRETOUR1',return_order_id:'R900'}]})
  assert.deepEqual(r.events,['label_wait']);assert.equal(r.site.sent.length,0)
})
test('un article absent de SHEIN est mis de côté, les autres sont renvoyés',{skip:!chrome},async()=>{
  const r=await run({},{items:[{...base,id:'i1',ref:'GTESTRETOUR1'},{...base,id:'i9',ref:'GTESTRETOUR1',sku:'sz999'}]})
  assert.deepEqual(r.events,['left','submitting','submitted','returns_label'],r.logs.join('\n'))
  const left=r.calls.find(c=>c.event==='left').items;assert.deepEqual(left.map(i=>i.id),['i9']);assert.match(left[0].message,/introuvable/)
  assert.deepEqual(r.site.sent[0].rows.map(x=>x.id),['g1'])
  const none=await run({},{items:[{...base,id:'i9',ref:'GTESTRETOUR1',sku:'sz999'}]});assert.deepEqual(none.events,['review']);assert.equal(none.site.sent.length,0)
})
test('frais : arrêt avec le montant, puis envoi seulement jusqu’au montant accepté ; un prix barré ne compte pas',{skip:!chrome},async()=>{
  const stop=await run({price:'4,50 €'});assert.equal(stop.last.fee,4.5);assert.equal(stop.site.sent.length,0)
  assert.equal((await run({price:'4,50 €',fees:true},{max_fee:4.5})).site.sent.length,1)
  const more=await run({price:'6,00 €'},{max_fee:4.5});assert.deepEqual([more.events.join(),more.last.fee,more.site.sent.length],['review',6,0])
  assert.equal((await run({price:'<s style="text-decoration:line-through">4,50 €</s> 0,00 €'})).site.sent.length,1)
})
test('sans retour à faire, le robot lit le suivi des retours déjà partis',{skip:!chrome},async()=>{
  const r=await run({read:['GTESTRETOUR1']},{},[{id:'R1',refs:['GTESTRETOUR1'],goods:[goods[0]]}])
  assert.deepEqual(r.events,['returns_track'],r.logs.join('\n'));assert.equal(r.last.ref,'GTESTRETOUR1');assert.equal(r.last.returns[0].id,'R1')
})
// Extrait réel de l'historique SHEIN (numéros raccourcis) : deux retours d'une même commande, chacun avec son remboursement.
test('historique SHEIN : dates, montant et taille lus, jamais l’adresse',()=>{
  const size=v=>[{attr_id:27,attr_name:'Couleur',attr_name_en:'Color',attr_value_name:'Noir'},{attr_id:87,attr_name:'Taille',attr_name_en:'Size',attr_value_name:v}]
  globalThis.GB_OrderReturnRefundList={billno:'GNGJ',return_refund_history:{return_order_list:[
    {return_order_id:'R34083',union_no:'U0FPHY',refund_bill_id:'B96611',shipping_status:6,refund_shipping_fee:0,order_date_time:1797433518,arrive_time:1798029507,refund_time:1798033821,tracking_no:'TRK1',return_order_additional:{address:'12 rue secrète'},
      return_order_goods_list:[{goods_sn:'sz13557',size:'',quantity:1,sku_sale_attr:size('M')}]},
    {return_order_id:'R56224',union_no:'U0U0YL',refund_bill_id:'B94789',shipping_status:4,refund_shipping_fee:'4.50',order_date_time:1797433000,arrive_time:0,refund_time:0,tracking_no:null,return_order_goods_list:[{goods_sn:'sz42577',size:'',quantity:1,sku_sale_attr:size('L')}]}],
    refund_order_list:[{amount:'9.47',refund_bill_id:'B96611'}]},returnTrackList:[{return_no:'U0U0YL',tracking_no:'TRK2',package_status_code:'on_the_way',timestamp:1797943500,details:'[]'}]}
  try{
    const [a,b]=readReturnTrack()
    assert.deepEqual([a.parcel,a.amount,a.arrived,a.refunded,a.goods],['U0FPHY',9.47,1798029507000,1798033821000,[{sku:'sz13557',quantity:1,size:'M',color:'Noir'}]])
    assert.deepEqual([b.amount,b.arrived,b.refunded,b.tracking,b.code,b.seen,b.fee],[null,null,null,'TRK2','on_the_way',1797943500000,4.5])
    assert.doesNotMatch(JSON.stringify([a,b]),/secr/)
  }finally{delete globalThis.GB_OrderReturnRefundList}
})
