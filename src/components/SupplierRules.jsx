import {useEffect,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {CATEGORIES} from '../lib/library'
import {reasonLabels,dressPurchaseLimit,supplierPriceIntervalHours} from '../lib/sheinRules'
import {parisDay} from '../lib/publications'

export function Shortage({order,children}){
  if(!order?.missing)return null
  const labels={...reasonLabels,identity:'SKU à confirmer',max_price:'Prix maximum dépassé',max_rise:'Hausse maximum dépassée',missing_price:'Prix d’achat manquant',missing_history:'Premier prix comparable manquant'}
  // The two reasons that set aside the most articles: one unreadable fiche never hides the real cause.
  const main=Object.entries(order.skipped||{}).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).slice(0,2)
  return <details className="sh-shortage"><summary>{order.assigned} attribué{order.assigned>1?'s':''} · {order.missing} place{order.missing>1?'s':''} non pourvue{order.missing>1?'s':''}{order.size&&' · '+order.size}
    {main.length>0&&<small>Surtout : {main.map(([key,n])=>(labels[key]||key)+' ('+n+')').join(' · ')}</small>}</summary>
    {Object.entries(order.skipped||{}).filter(([,n])=>n>0).map(([key,n])=><details key={key}><summary>{labels[key]||key} · {n}</summary>
      <ul>{(order.reasons?.[key]||[]).map((p,i)=><li key={i}><code>{p.sku}</code>{p.detail&&p.detail!==labels[key]?' · '+p.detail:''}</li>)}</ul>
      {n>(order.reasons?.[key]?.length||0)&&<small>{n-(order.reasons?.[key]?.length||0)} autres références</small>}</details>)}
    {order.refresh_failed&&<small role="alert">La demande de vérification des fiches a échoué. La répartition sera retentée au prochain passage du robot.</small>}
    {order.skipped?.stock_reading>0&&<small>Laisse le robot SHEIN allumé : il lit ces fiches. Relance ensuite la répartition.</small>}
    {!Object.values(order.skipped||{}).some(Boolean)&&<small>{order.attempted===false?'Demande enregistrée. Premier passage en attente.':order.size==='Stock'?'Pas d’autre pièce dans ton Stock pour ce compte.':'Catalogue insuffisant pour compléter la demande.'}</small>}
    {children}
  </details>
}
export function ProductExclusion({product}){
  const [until,date]=useState(''),[busy,lock]=useState(false),[message,status]=useState('')
  const sku=product.supplier_sku
  if(!sku)return null
  async function exclude(color){
    lock(true)
    try{
      await catalogRequest('POST',{action:'supplier-exclusion',sku,color,until})
      status('Exclusion enregistrée pour '+sku+(color?' · '+color:'')+'.')
      window.dispatchEvent(new Event('supplier-rules-changed'))
    }catch(e){status(e.message)}finally{lock(false)}
  }
  return <details className="sh-shortage"><summary>Exclure de la répartition</summary><div className="sh-rule-fields"><label>Jusqu’au (facultatif)<input type="date" min={parisDay()} value={until} onChange={e=>date(e.target.value)}/></label>
    <button className="sh-secondary" disabled={busy} onClick={()=>exclude('')}>Écarter le SKU</button>
    {product.color&&<button className="sh-secondary" disabled={busy} onClick={()=>exclude(product.color)}>Écarter le coloris {product.color}</button>}</div>{message&&<small role="status">{message}</small>}</details>
}
function RuleEditor(){
  const [draft,setDraft]=useState(null),[excluded,setExcluded]=useState([]),[category,setCategory]=useState('')
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let current=true
    const load=()=>catalogRequest('GET',undefined,'?view=distribution-rules').then(data=>{if(current){setDraft(data.rules);setExcluded(data.exclusions)}}).catch(e=>{if(current)setMessage(e.message)})
    load();window.addEventListener('supplier-rules-changed',load)
    return ()=>{current=false;window.removeEventListener('supplier-rules-changed',load)}
  },[])
  const configured=category?draft?.categories?.[category]||{}:draft
  function change(name,value,group=false){
    setDraft(old=>group&&category?{...old,categories:{...old.categories,[category]:{...old.categories[category],[name]:value}}}:{...old,[name]:value})
  }
  async function save(e){
    e.preventDefault();setBusy(true)
    try{const result=await catalogRequest('POST',{action:'save-distribution-rules',rules:draft});setDraft(result.rules);setMessage('Réglages enregistrés.')}
    catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  async function restore(item){
    setBusy(true)
    try{await catalogRequest('POST',{action:'supplier-exclusion',sku:item.sku,color:item.color,restore:true});setExcluded(old=>old.filter(x=>x!==item));setMessage('Référence réactivée.')}
    catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  const input=(key,label,value,max,group=false,optional=false)=><label>{label}<input type="number" step={group?'0.01':'1'} min={group?'0.01':'1'} max={max} required={!optional} value={value??''} placeholder={optional?'Facultatif':undefined} onChange={e=>change(key,e.target.value,group)}/></label>
  return <div>{draft&&<form onSubmit={save}><p>Une robe peut coûter jusqu’à {dressPurchaseLimit} € dans la taille du compte. Un plafond général ou par catégorie plus bas s’applique aussi. Une hausse de plus de 5 € ou un écart de plus de 5 € avec une taille disponible écarte la taille concernée. Chaque jour, une même robe va sur 2 comptes au plus dans la même taille, plus 1 compte dans une autre taille.</p>
    <div className="sh-rule-fields">{input('allocationHours','Âge maximal du prix à la répartition (h)',draft.allocationHours,supplierPriceIntervalHours)}
    {input('publicationHours','Âge maximal du prix avant envoi (h)',draft.publicationHours,draft.allocationHours||supplierPriceIntervalHours)}
    {input('testAccounts','Comptes par robe avant la première vente',draft.testAccounts,100,false,true)}</div>
    <div className="sh-rule-fields"><label>Rentabilité par catégorie<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Toutes les catégories</option>{CATEGORIES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    {input('maxCost','Prix d’achat maximum (€)',configured.maxCost,10000,true,true)}
    {input('minCoefficient','Coefficient de revente minimum (×)',configured.minCoefficient,100,true,true)}</div>
    <button className="sh-primary" disabled={busy}>Enregistrer les réglages</button></form>}
    {excluded.length>0&&<div className="sh-excluded"><h3>Références écartées</h3>{excluded.map(x=><div key={JSON.stringify([x.sku,x.color])}><code>{x.sku}</code> · {x.color||'Tous les coloris'}{x.until&&' · jusqu’au '+x.until} <button type="button" className="sh-secondary" disabled={busy} onClick={()=>restore(x)}>Réactiver</button></div>)}</div>}
    {message&&<p role="status">{message}</p>}</div>
}
export function SupplierRules(){
  const [open,setOpen]=useState(false)
  return <details className="sh-rule-settings" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}><summary>Règles de répartition</summary>{open&&<RuleEditor/>}</details>
}
