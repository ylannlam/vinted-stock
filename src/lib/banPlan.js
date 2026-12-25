import {saleBucket} from './shopView.js'

// Plan de secours d'un compte banni : ce qu'il reste à sauver, dans l'ordre d'urgence.
// 1. les ventes à envoyer (le bordereau reste valable tant que Vinted n'a pas annulé) ;
// 2. les colis en chemin (argent en attente) ; 3. ses annonces, perdues, à remettre sur d'autres comptes.
export const banPlanDays=30
const time=v=>Number.isFinite(Date.parse(v))?Date.parse(v):null
export function banPlans(health,board,now=Date.now(),done=[]){
  const accounts=(health?.report?.accounts||[]).filter(a=>a.block?.kind==='banned')
  if(!accounts.length||!board)return []
  const hidden=new Set(done)
  const plans=[]
  for(const a of accounts){
    const since=a.block.observedAt||null,key=banPlanKey(a)
    if(hidden.has(key))continue
    const mine=r=>String(r.accountId)===String(a.id)||!!a.login&&r.account===a.login
    const sales=(board.sales||[]).filter(mine)
    const toSend=sales.filter(s=>saleBucket(s)==='dispatch'),transit=sales.filter(s=>saleBucket(s)==='transit')
    // Un ban ancien ou sans date ne remonte que s'il reste un colis à envoyer : ses annonces ont déjà été traitées ou oubliées.
    const recent=time(since)!==null&&now-time(since)<banPlanDays*86400000
    const live=recent?(board.groups||[]).flatMap(g=>g.listings.filter(l=>l.status==='en ligne'&&mine(l)).map(l=>({id:l.id,sku:g.sku||''}))):[]
    if(!toSend.length&&!transit.length&&!live.length)continue
    const deadlines=toSend.map(s=>time(s.deadline)).filter(t=>t!==null).sort((x,y)=>x-y)
    plans.push({id:String(a.id),key,login:a.login||String(a.id),since,toSend:toSend.length,deadline:deadlines.length?new Date(deadlines[0]).toISOString():null,
      transit:transit.length,transitAmount:Math.round(transit.reduce((n,s)=>n+(Number(s.amount)||0),0)*100)/100,
      live:live.length,skus:[...new Set(live.map(l=>l.sku.trim().toLowerCase()).filter(Boolean))],nameless:live.filter(l=>!l.sku.trim()).length})
  }
  return plans.sort((p,q)=>q.toSend-p.toSend||(time(q.since)||0)-(time(p.since)||0)||p.login.localeCompare(q.login,'fr'))
}
// « C'est réglé » vaut pour ce ban-là : un nouveau ban du même compte rouvre le plan.
export const banPlanKey=a=>String(a.id)+'@'+(a.block?.observedAt||'')
// Robes du catalogue à remettre ailleurs : les fiches dont un SKU est celui d'une annonce perdue.
export function banProducts(skus,products=[],links=[]){
  const wanted=new Set(skus.map(s=>String(s).trim().toLowerCase())),found=new Set()
  for(const p of products)if(p.supplier_sku&&wanted.has(p.supplier_sku.trim().toLowerCase()))found.add(p.id)
  const known=new Set(products.map(p=>p.id))
  for(const l of links)if(l.sku&&wanted.has(l.sku.trim().toLowerCase())&&known.has(l.product_id))found.add(l.product_id)
  return [...found]
}
const storeKey='ban-plan-selection'
export function saveBanSelection(storage,plan){try{storage.setItem(storeKey,JSON.stringify({skus:plan.skus,login:plan.login,at:Date.now()}))}catch{}}
// Lue une seule fois, et seulement si elle vient d'être posée : une vieille sélection ne revient pas par surprise.
export function takeBanSelection(storage,now=Date.now()){
  try{
    const value=JSON.parse(storage.getItem(storeKey)||'null')
    storage.removeItem(storeKey)
    return value&&Array.isArray(value.skus)&&now-value.at<600000?value:null
  }catch{return null}
}
