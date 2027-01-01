import {totalCoefficient,formatCoefficient} from '../lib/coefficient'
import {useEffect,useRef,useState} from 'react'
import {useCachedState} from '../lib/useCachedState'
import {ErrorNotice,Pagination} from './WorkspaceUI'
import {money} from '../lib/fulfillment'
import ProfitRanking from './ProfitRanking'
const defaultRequest=(...args)=>import('../lib/api').then(m=>m.workspaceRequest(...args))
export default function SalesFinance({month,onOpenSale,request=defaultRequest}){
 const [page,setPage]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [data,setData]=useCachedState(request,`finance:${month}:${page}`,null)
 const sequence=useRef(0)
 async function load(){const seq=++sequence.current;setBusy(true);try{const next=await request('finance',{month,page});if(seq===sequence.current){setData(next);setError('')}}catch(e){if(seq===sequence.current)setError(e.message)}finally{if(seq===sequence.current)setBusy(false)}}
 useEffect(()=>setPage(0),[month])
 useEffect(()=>{load();return()=>{sequence.current++}},[month,page])
 const cost=row=>row.actual_cost==null?null:Number(row.actual_cost)
 const margin=row=>cost(row)==null||row.revenue==null?null:Number(row.revenue)-Number(row.fees_amount||0)-Number(row.refund_amount||0)-cost(row)
 const top=[...(data?.leaders||[])].sort((a,b)=>b.quantity-a.quantity||String(a.sku).localeCompare(String(b.sku)))
 const plural=(n,word)=>n+' '+word+(n>1?'s':'')
 // Une vente sans prix d'achat ne compte pas dans le bénéfice : elle passe devant, avec le seul bouton plein.
 const sales=[...(data?.rows||[])].sort((a,b)=>(cost(a)!=null)-(cost(b)!=null)),missing=(data?.totals||[]).reduce((n,t)=>n+Math.max(0,(t.quantity||0)-(t.cost_count||0)),0)
 return <section className="bu-gain" aria-label="Marge de chaque robe"><ErrorNotice error={error} retry={load} busy={busy}/>
  {data?.totals.map(t=><div key={t.currency||'unknown'}>{t.currency!=='EUR'&&<p className="bu-quiet">{t.currency||'Devise à vérifier'}</p>}<div className="bu-figs">{[['Marge réelle',t.coef_count?money(t.coef_revenue-t.coef_cost,t.currency):'—','sur '+plural(t.coef_count||0,'vente')+' au prix d’achat connu'],
    ['Coefficient moyen',formatCoefficient(totalCoefficient(t))||'—','ce que rapporte 1 € d’achat'],
    ['Ventes',money(t.net_revenue,t.currency),plural(t.quantity,'vente')+(t.missing_revenue?' · '+plural(t.missing_revenue,'montant')+' absent'+(t.missing_revenue>1?'s':''):'')],
    ['Achats de ces ventes',t.cost_count?money(t.purchase_cost,t.currency):'—',(t.cost_count||0)+' prix d’achat connus sur '+t.quantity]].map(([label,value,detail])=><div key={label}><p>{label}</p><p className="v">{value}</p><p>{detail}</p></div>)}</div></div>)}
  {!data&&busy&&<p role="status" className="bu-quiet">Calcul des marges…</p>}
  <ProfitRanking month={month} request={request}/>
  {data?.count>0&&<details className="bu-fold"><summary>Vente par vente · {data.count}{missing>0&&' · '+missing+' sans prix d’achat'}</summary><div>{sales.map(row=><div key={row.id} className="bu-sale"><div><p>{row.title||'Article sans titre'}</p><p className="s">{row.account_login} · vendu {money(row.revenue,row.currency||'EUR')} · {cost(row)==null?'prix d’achat inconnu':'acheté '+money(cost(row),row.currency||'EUR')}{margin(row)!=null&&<> · <b className={margin(row)<0?'out':'in'}>marge {money(margin(row),row.currency||'EUR')}</b></>}</p></div>{onOpenSale&&<button type="button" className={cost(row)==null?'todo':''} onClick={()=>onOpenSale(row)}>{cost(row)==null?'Ajouter le prix d’achat':'Voir'}</button>}</div>)}
   {data.count>50&&<Pagination page={page} count={data.count} onChange={setPage} busy={busy}/>}</div></details>}
  {top.length>0&&<details className="bu-fold"><summary>Robes les plus vendues</summary><div>{top.map(row=><div key={row.sku+row.currency} className="bu-sale"><div><p>{row.title||row.sku}</p><p className="s">{row.sku}</p></div><div className="r"><b>{plural(row.quantity,'vente')}</b><p className="s">{row.coef_count?'Marge '+money(row.coef_revenue-row.coef_cost,row.currency)+(row.coef_count<row.quantity?' sur '+row.coef_count:'')+' · '+formatCoefficient(totalCoefficient(row)):'Prix d’achat inconnu'}</p></div></div>)}</div></details>}
 </section>
}
