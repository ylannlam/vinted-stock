import {useMemo,useState} from 'react'
import useShopBoard from './useShopBoard'
import {banPlans,saveBanSelection} from '../lib/banPlan'
import {price} from '../lib/shopView'

const doneKey='ban-plans-done'
const readDone=()=>{try{const v=JSON.parse(localStorage.getItem(doneKey)||'[]');return Array.isArray(v)?v.slice(-50):[]}catch{return []}}
const day=value=>new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',timeZone:'Europe/Paris'}).format(new Date(value))
const many=(n,one,more)=>n+' '+(n>1?more:one)
// Une carte par compte banni : ce qu'il reste à sauver, le plus urgent d'abord.
export function BanPlanCards({plans,onRelist,onDone}){
  return plans.map(p=><section key={p.key} className="sc-account-warning sc-ban-plan" aria-label={'Plan de secours de '+p.login}>
    <p><strong>Plan de secours · {p.login}</strong>{p.since?' · banni le '+day(p.since):' · banni'}</p>
    <ol>
      {p.toSend>0&&<li><strong>{many(p.toSend,'vente à envoyer','ventes à envoyer')}.</strong> Imprime et dépose-{p.toSend>1?'les':'la'} vite : le bordereau reste valable tant que Vinted n’a pas annulé la vente{p.deadline?' (première date limite le '+day(p.deadline)+')':''}. <a href={'#ventes?'+new URLSearchParams({login:p.login})}>Voir {p.toSend>1?'ces ventes':'cette vente'}</a></li>}
      {p.transit>0&&<li><strong>{many(p.transit,'colis en chemin','colis en chemin')}{p.transitAmount?' · '+price(p.transitAmount):''}.</strong> Rien à faire : garde les preuves de dépôt jusqu’à la fin de la vente.</li>}
      {p.live>0&&<li><strong>{many(p.live,'annonce perdue','annonces perdues')}{p.skus.length?' · '+many(p.skus.length,'robe différente','robes différentes'):''}.</strong> {p.skus.length>0&&<button type="button" className="bs-link" onClick={()=>onRelist(p)}>Les remettre sur d’autres comptes</button>}
        {p.nameless>0&&' '+many(p.nameless,'annonce sans SKU : à refaire','annonces sans SKU : à refaire')+' à la main.'} <a href={'#dressing?'+new URLSearchParams({login:p.login})}>Voir ces annonces</a></li>}
    </ol>
    <button type="button" className="bs-link" onClick={()=>onDone(p)}>C’est réglé, ne plus afficher</button>
  </section>)
}
function Loaded({health}){
  const {board}=useShopBoard(),[done,setDone]=useState(readDone)
  const plans=useMemo(()=>banPlans(health,board,Date.now(),done),[health,board,done])
  if(!plans.length)return null
  function finish(plan){
    const next=[...done,plan.key].slice(-50)
    try{localStorage.setItem(doneKey,JSON.stringify(next))}catch{}
    setDone(next)
  }
  function relist(plan){saveBanSelection(sessionStorage,plan);window.location.hash='catalogue?repartition=1'}
  return <BanPlanCards plans={plans} onRelist={relist} onDone={finish}/>
}
// Le tableau des ventes n'est lu que si un compte est banni.
export default function BanPlans({health}){
  return (health?.report?.accounts||[]).some(a=>a.block?.kind==='banned')?<Loaded health={health}/>:null
}
