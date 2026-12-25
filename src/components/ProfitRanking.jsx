import {useEffect,useRef,useState} from 'react'
import {useCachedState} from '../lib/useCachedState'
import {money} from '../lib/fulfillment'
import {formatCoefficient} from '../lib/coefficient'

const defaultRequest=(...args)=>import('../lib/api').then(m=>m.workspaceRequest(...args))
const many=(n,one,more=one+'s')=>n+' '+(n>1?more:one)
const tone=v=>v<0?'text-red-700':'text-teal-700'
// Une ligne : le bénéfice acquis en grand, puis ce qui l'explique et ce qui peut encore bouger.
function Row({row,rank,name,sub}){
  const sold=row.done+row.open
  return <li className="py-3 flex flex-wrap gap-3 justify-between text-sm">
    <div className="min-w-0 flex-1"><p className="font-medium"><span className="text-slate-400">{rank}.</span> {name}</p>
      <p className="text-xs text-slate-500 mt-1 break-all">{[sub,many(row.done,'vente terminée','ventes terminées'),row.open?many(row.open,'en cours','en cours'):'',
        row.cancelRate!=null&&row.cancelled?many(row.cancelled,'annulée')+' ('+row.cancelRate+' %)':'',row.unknown?many(row.unknown,'prix d’achat inconnu','prix d’achat inconnus'):''].filter(Boolean).join(' · ')}</p></div>
    <div className="text-right">{row.known?<strong className={tone(row.margin)}>{money(row.margin,'EUR')}</strong>:<span className="text-slate-400">{sold?'bénéfice inconnu':'—'}</span>}
      <p className="text-xs text-slate-500 mt-1">{[row.known?'soit '+money(row.margin/row.known,'EUR')+' par vente':'',row.coefficient?'coef. '+formatCoefficient(row.coefficient):'',row.expectedKnown?'+ '+money(row.expected,'EUR')+' attendus':''].filter(Boolean).join(' · ')||'\u00a0'}</p></div>
  </li>
}
export function ProfitLists({data,view,onView,all,onAll}){
  const rows=view==='skus'?data.skus:data.accounts,shown=all?rows:rows.slice(0,10),t=data.totals
  return <section className="border rounded-xl p-4 space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Ce qui rapporte vraiment</h3>
      <div role="group" aria-label="Classer par" className="flex gap-2">{[['skus','Robes'],['accounts','Comptes']].map(([key,label])=><button key={key} type="button" aria-pressed={view===key} onClick={()=>onView(key)}
        className={'rounded-full px-3 py-1.5 text-xs font-semibold '+(view===key?'bg-teal-100 text-teal-700':'bg-slate-100 text-slate-600')}>{label}</button>)}</div></div>
    <p className="text-sm text-slate-600">Bénéfice acquis : <strong className={tone(t.margin)}>{t.known?money(t.margin,'EUR'):'—'}</strong> sur {many(t.known,'vente terminée','ventes terminées')} au prix d’achat connu.
      {t.open>0&&<> {many(t.open,'vente','ventes')} en cours{t.expectedKnown?' : '+money(t.expected,'EUR')+' attendus,':''} pas encore acquises (elles peuvent être annulées).</>}
      {t.cancelled>0&&<> {many(t.cancelled,'commande annulée','commandes annulées')} sur la période{t.cancelRate!=null?', soit '+t.cancelRate+' %':''}.</>}</p>
    {rows.length?<ol className="divide-y">{shown.map((row,i)=><Row key={row.key} row={row} rank={i+1} name={view==='skus'?row.title||row.sku:row.key||'Compte inconnu'} sub={view==='skus'?row.sku:''}/>)}</ol>
      :<p className="text-sm text-slate-500">Aucune vente sur cette période.</p>}
    {rows.length>10&&<button type="button" className="text-sm underline" onClick={()=>onAll(!all)}>{all?'Voir les 10 premiers':'Voir les '+rows.length}</button>}
    <p className="text-xs text-slate-500">Classé par bénéfice acquis, pas par nombre de ventes. Bénéfice = prix de vente − frais − remboursement − prix payé chez SHEIN, sur les ventes terminées. Une vente sans prix d’achat connu n’y entre pas.</p>
  </section>
}
export default function ProfitRanking({month,request=defaultRequest}){
  const [data,setData]=useCachedState(request,'profit:'+month,null),[error,setError]=useState(''),[view,setView]=useState('skus'),[all,setAll]=useState(false)
  const sequence=useRef(0)
  useEffect(()=>{
    const seq=++sequence.current
    setAll(false)
    request('profit',{month}).then(next=>{if(seq===sequence.current){setData(next);setError('')}},e=>{if(seq===sequence.current)setError(e.message||'Classement indisponible.')})
    return ()=>{sequence.current++}
  },[month])
  if(error&&!data)return <p role="alert" className="text-sm text-red-700">Classement par bénéfice indisponible : {error}</p>
  // Une réponse d'une autre forme (ancien cache, autre vue) ne doit jamais casser l'écran de marge.
  if(!data||data.month!==month||!Array.isArray(data.skus)||!Array.isArray(data.accounts)||!data.totals)return <p role="status" className="text-sm text-slate-500">Calcul du classement par bénéfice…</p>
  return <ProfitLists data={data} view={view} onView={v=>{setView(v);setAll(false)}} all={all} onAll={setAll}/>
}
