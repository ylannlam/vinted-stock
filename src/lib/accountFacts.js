import {orderClosure} from './scalencyOrderStatus.js'
import {vintedLogin} from './accountTracking.js'

const key=login=>vintedLogin(login).toLowerCase()
// Un compte neuf ou « Articles » n'a pas de problème, et un état illisible n'en est pas un non plus.
const calm=['starter','articles','unknown']
// Ce que le site sait déjà d'un compte, rangé par pseudo : type, pause chez Vinted, annonces par jour, en ligne, ventes sur 30 jours.
// Une source qui manque laisse ses cases vides : jamais un zéro inventé.
export function accountFacts({health,cadence,board}={},now=Date.now()){
  const facts=new Map(),of=login=>{const k=key(login);if(!facts.has(k))facts.set(k,{});return facts.get(k)}
  for(const a of health?.accounts||[])if(a.login)Object.assign(of(a.login),{kind:a.kind==='articles'||a.block?.kind==='articles'?'Articles':'Vêtements',block:a.block&&!calm.includes(a.block.kind)?a.block:null})
  for(const a of Array.isArray(cadence)?cadence:[])if(a.login&&Number.isFinite(Number(a.day_limit??NaN)))of(a.login).perDay=Number(a.day_limit)
  if(board){
    // Relié à Scalency et tableau lu : aucune annonce trouvée veut bien dire zéro.
    for(const a of health?.accounts||[])if(a.login)Object.assign(of(a.login),{online:0,sales:0,lastSale:0})
    for(const g of board.groups||[])for(const ad of g.listings||[])if(ad.status==='en ligne'&&ad.account){const f=of(ad.account);f.online=(f.online||0)+1}
    for(const sale of board.sales||[]){
      const at=Date.parse(sale.date)
      if(!sale.account||!Number.isFinite(at)||orderClosure(sale))continue
      const f=of(sale.account);f.lastSale=Math.max(f.lastSale||0,at)
      if(now-at<30*86400000)f.sales=(f.sales||0)+1
    }
  }
  return {get:login=>facts.get(key(login))||{}}
}
