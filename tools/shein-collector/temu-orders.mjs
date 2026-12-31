// Suivi des commandes Temu (demandé le 31/12/2026 : « la même chose qu'avec le robot shein pour le suivi des commandes passées
// sur Temu »). Le robot ouvre la page « Vos commandes » de Temu dans sa fenêtre Temu, celle de la recherche, et lit la liste
// que Temu charge lui-même (numéro, articles, prix, état, colis). Il n'achète rien, n'annule rien, ne retourne rien. Son seul
// clic : « Voir plus », le bouton de Temu qui affiche les dix commandes suivantes. Devant une connexion ou une vérification,
// il n'y touche pas : la fenêtre reste ouverte pour que l'utilisateur le fasse lui-même.
export const ordersUrl='https://www.temu.com/bgt_orders.html',ordersApi='/api/bg/aristotle/user_order_list'
export function temuOrdersPage(value){
  try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='www.temu.com'&&!u.port&&!u.username&&!u.password&&u.pathname==='/bgt_orders.html'}catch{return false}
}

// ——— Dans la page. ———
// « login » : Temu demande de se connecter. « check » : une vérification (puzzle). « ready » : la page des commandes.
// null : la page charge encore, ou c'est une autre page.
export function temuOrdersState(){
  if(/login/i.test(location.pathname))return 'login'
  const text=(document.title||'')+' '+(document.body?.innerText||'')
  const frame=[...document.querySelectorAll('iframe')].some(e=>/captcha|verif|challenge/i.test([e.title,e.src].join(' '))&&e.getClientRects().length)
  if(frame||/Vérification de (?:la )?sécurité|Security Verification|Glissez pour (?:compléter|terminer)|Faites glisser[^.]{0,60}(?:puzzle|curseur|pièce)/i.test(text))return 'check'
  return location.pathname==='/bgt_orders.html'&&document.body&&document.readyState!=='loading'?'ready':null
}
// Le bouton « Voir plus » de la liste : un bouton de Temu (pas un lien), placé après le dernier numéro de commande.
// Rend son centre à l'écran, ou null. La page défile jusqu'à lui.
export function moreOrdersButton(){
  const numbers=[...document.querySelectorAll('span,div,p')].filter(e=>!e.children.length&&/PO-\d{3}-\d{10,}/.test(e.textContent||''))
  const last=numbers[numbers.length-1]
  if(!last)return null
  const button=[...document.querySelectorAll('[role="button"],button')].find(e=>!e.closest('a')&&/^(?:voir plus|see more)$/i.test((e.innerText||'').replace(/\s+/g,' ').trim())&&e.getClientRects().length
    &&(last.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING))
  if(!button)return null
  button.scrollIntoView({block:'center'})
  const r=button.getBoundingClientRect()
  return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}
}

// ——— La liste rendue par Temu (relevée le 31/12/2026 sur de vraies commandes). ———
const arr=v=>Array.isArray(v)?v:[],text=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
const id=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0||typeof v==='string'&&/^\d{5,20}$/.test(v)?String(v):''
const whole=v=>Number.isSafeInteger(v)&&v>=0?v:null
const picture=v=>{try{const u=new URL(v);return u.protocol==='https:'&&/(?:^|\.)kwcdn\.com$/.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
// Une commande : {sn, time (secondes), status, status_text, tabs, total, currency, items, parcels}. Prix en centimes.
export function parseTemuOrders(json){
  const out=[]
  for(const o of arr(json?.view_orders)){
    const sn=text(o?.parent_order_sn,40)
    if(!/^PO-\d{3}-\d{10,25}$/.test(sn))continue
    const items=arr(o.order_list).map(l=>{
      const g=l?.order_goods||{}
      return {sn:text(l?.order_sn,40),goods:id(g.goods_id),sku:id(g.sku_id),title:text(g.goods_name,200),spec:text(g.spec,120),qty:whole(g.goods_number)||1,price:whole(g.goods_price),image:picture(g.thumb_url)}
    }).filter(i=>i.goods).slice(0,60)
    const parcels=arr(o.delivery_shipping_module?.shipping_module_list).flatMap(m=>arr(m?.package_list)).map(p=>({sn:text(p?.package_sn,40),no:whole(p?.package_no),status:whole(p?.order_package_status),
      status_text:text(p?.order_package_status_desc,60),carrier:text(p?.logistics_providers_name,60),tracking:text(p?.way_bill_sn,40),delivered:p?.is_delivered===true,delivered_at:whole(p?.delivery_time),
      eta_from:whole(p?.expect_delivery_start_time),eta_to:whole(p?.expect_delivery_end_time),goods:arr(p?.goods_volist).map(g=>id(g?.goods_id)).filter(Boolean).slice(0,60)})).filter(p=>p.sn).slice(0,20)
    out.push({sn,time:whole(o.parent_order_time),status:whole(o.parent_status),status_text:text(o.status_prompt,60),tabs:arr(o.tab_belong).map(t=>text(t,20)).filter(Boolean).slice(0,6),
      total:text(o.price_desc?.display_amount,16),currency:text(o.price_desc?.currency,3),items,parcels})
  }
  return out
}

// Lit les commandes dans l'onglet donné. tools : les aides du robot Temu (attentes, horloge, arrêt). Rend {orders, complete, pages}
// ou {problem}. hold : temps laissé à l'utilisateur devant une connexion ou une vérification ; told : le robot prévient le site.
export async function readTemuOrders(tab,job,{until,rest,wait,now,ended,patience,hold,look,told,log}){
  const got=[]
  const listen=async response=>{try{if(new URL(response.url()).pathname===ordersApi&&response.ok())got.push(await response.json())}catch{}}
  const state=()=>until(()=>tab.evaluate(temuOrdersState),patience)
  const open=async()=>{
    got.length=0
    const response=await tab.goto(ordersUrl,{waitUntil:'domcontentloaded',timeout:45000}),status=response?.status()||0
    return status>=500?'down':[403,429].includes(status)?'refused':await state()
  }
  tab.on('response',listen)
  try{
    let seen=await open()
    if(seen==='refused')return {problem:'human_check'}
    if(seen==='login'||seen==='check'){
      const stuck={problem:seen==='login'?'login':'human_check'}
      await told(seen)
      log('Commandes Temu : Temu '+(seen==='login'?'demande une connexion':'demande une vérification')+'. Le robot n’y touche pas : la fenêtre Temu reste ouverte '+Math.round(hold/60000)+' minutes pour que tu le fasses toi-même (ne la ferme pas).')
      // « ok » : la page des commandes est revenue. « home » : ailleurs sur Temu, sans connexion ni vérification à l'écran.
      const place=async()=>{
        if(tab.isClosed())return 'closed'
        const u=new URL(tab.url())
        if(u.hostname!=='www.temu.com')return null
        const s=await tab.evaluate(temuOrdersState)
        return s==='ready'?'ok':s===null&&/^\/(?:fr\/?)?$/.test(u.pathname)?'home':null
      }
      const freed=await until(place,hold,look)
      if(!freed||freed==='closed'||ended())return stuck
      await rest(3000)
      if(ended())return {problem:'page_unavailable'}
      // Après la connexion, Temu recharge souvent la page lui-même : la liste déjà reçue suffit. Sinon, un seul nouvel essai.
      seen=freed==='ok'&&temuOrdersPage(tab.url())&&got.length?'ready':await open()
      if(seen==='refused')return {problem:'human_check'}
      if(seen==='login'||seen==='check')return {problem:seen==='login'?'login':'human_check'}
      log('Commandes Temu : c’est débloqué, la lecture reprend.')
    }
    if(seen!=='ready'||!temuOrdersPage(tab.url()))return {problem:'page_unavailable'}
    // Temu charge la liste lui-même, juste après la page.
    if(!await until(async()=>got.length>0,15000,300))return {problem:await tab.evaluate(temuOrdersState).catch(()=>null)==='check'?'human_check':'page_unavailable'}
    const pages=Math.max(1,Math.min(12,Number(job?.pages)||1)),since=Number(job?.since)||0
    // Le site ne suit les commandes qu'à partir d'un jour donné : arrivé à des commandes plus anciennes, inutile de tourner
    // d'autres pages de Temu.
    const past=()=>since>0&&parseTemuOrders(got[got.length-1]).some(o=>o.time>0&&o.time<since)
    while(got.length<pages&&got[got.length-1]?.has_next_page===true&&!past()&&!ended()){
      const had=got.length
      await rest(2000+Math.random()*2000)
      if(ended())break
      const spot=await tab.evaluate(moreOrdersButton).catch(()=>null)
      if(!spot)break
      await wait(400)
      await tab.mouse.click(spot.x,spot.y)
      if(!await until(async()=>got.length>had,12000,300))break
    }
    if(await tab.evaluate(temuOrdersState).catch(()=>null)==='check'&&!got.length)return {problem:'human_check'}
    const orders=[...new Map(got.flatMap(parseTemuOrders).map(o=>[o.sn,o])).values()].slice(0,120)
    return {orders,complete:got[got.length-1]?.has_next_page!==true||past(),pages:got.length}
  }finally{tab.off('response',listen)}
}
