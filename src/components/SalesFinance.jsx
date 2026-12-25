import {totalCoefficient,formatCoefficient} from '../lib/coefficient'
import {useEffect,useRef,useState} from 'react'
import {useCachedState} from '../lib/useCachedState'
import {ErrorNotice,Pagination,buttonClass} from './WorkspaceUI'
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
 return <section className="rounded-2xl border border-teal-100 bg-white p-4 sm:p-5 space-y-4"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-semibold text-lg">Marge des ventes</h2><p className="text-sm text-slate-500 mt-1">Le prix d’achat vient de la commande SHEIN qui a servi la vente. Tu peux le corriger dans la vente.</p></div><button className={buttonClass} disabled={busy} onClick={load}>Actualiser</button></div><ErrorNotice error={error} retry={load} busy={busy}/>
  {data?.totals.map(t=><div key={t.currency||'unknown'} className="space-y-2">{t.currency!=='EUR'&&<p className="text-xs font-medium text-slate-500">{t.currency||'Devise à vérifier'}</p>}<div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['Ventes',money(t.net_revenue,t.currency),plural(t.quantity,'vente')+(t.missing_revenue?' · '+plural(t.missing_revenue,'montant')+' absent'+(t.missing_revenue>1?'s':''):'')],
    ['Achats de ces ventes',t.cost_count?money(t.purchase_cost,t.currency):'—',(t.cost_count||0)+' prix d’achat connus sur '+t.quantity],
    ['Marge réelle',t.coef_count?money(t.coef_revenue-t.coef_cost,t.currency):'—','sur '+plural(t.coef_count||0,'vente')+' au prix d’achat connu'],
    ['Coefficient moyen',formatCoefficient(totalCoefficient(t))||'—','ce que rapporte 1 € d’achat']].map(([label,value,detail])=><div key={label} className="rounded-xl bg-slate-50 p-3 sm:p-4"><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-semibold mt-1">{value}</p><p className="text-xs text-slate-500 mt-1">{detail}</p></div>)}</div></div>)}
  <details className="text-xs text-slate-500"><summary className="cursor-pointer">Comment c’est calculé</summary><p className="mt-2 leading-relaxed">Marge réelle = prix de vente − frais et remboursements notés − prix payé chez SHEIN. Une vente sans prix d’achat retrouvé n’entre pas dans la marge : aucun montant n’est inventé. La livraison SHEIN est comptée dans les dépenses du budget, pas dans la marge d’une robe. Les ventes annulées ou retournées sont exclues. Ces quatre chiffres comptent aussi les ventes en cours ; le classement ci-dessous met à part le bénéfice déjà acquis (ventes terminées).</p></details>
  <ProfitRanking month={month} request={request}/>
  {top.length>0&&<section className="border rounded-xl p-4 space-y-3"><h3 className="font-semibold">Robes les plus vendues</h3><div className="divide-y">{top.map(row=><div key={row.sku+row.currency} className="flex flex-wrap gap-3 justify-between py-3 text-sm"><div className="min-w-0 flex-1"><p className="font-medium">{row.title||row.sku}</p><p className="text-xs text-slate-500 mt-1 break-all">{row.sku}</p></div><div className="text-right"><strong>{plural(row.quantity,'vente')}</strong><p className="text-xs text-slate-500 mt-1">{row.coef_count?'Marge '+money(row.coef_revenue-row.coef_cost,row.currency)+(row.coef_count<row.quantity?' sur '+row.coef_count:'')+' · '+formatCoefficient(totalCoefficient(row)):'Prix d’achat inconnu'}</p></div></div>)}</div></section>}
  <div className="divide-y">{data?.rows.map(row=><div key={row.id} className="py-3 flex flex-wrap justify-between items-center gap-3"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{row.title||'Article sans titre'}</p><p className="text-xs text-slate-500 mt-1">{row.account_login} · vendu {money(row.revenue,row.currency||'EUR')} · {cost(row)==null?'prix d’achat inconnu':'acheté '+money(cost(row),row.currency||'EUR')}{margin(row)!=null&&<> · <b className={margin(row)<0?'text-red-700':'text-teal-800'}>marge {money(margin(row),row.currency||'EUR')}</b></>}</p></div>{onOpenSale&&<button className={buttonClass} onClick={()=>onOpenSale(row)}>{cost(row)==null?'Ajouter le prix d’achat':'Ouvrir la vente'}</button>}</div>)}{data&&!data.count&&<p className="text-sm text-slate-500 py-6">Aucune vente sur cette période.</p>}{!data&&busy&&<p className="text-sm text-slate-500">Calcul des marges…</p>}</div>
  {data&&<Pagination page={page} count={data.count} onChange={setPage} busy={busy}/>}
 </section>
}
