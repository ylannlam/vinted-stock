import {useState} from 'react'
import {defaultReason,returnReasons} from '../lib/returnLots'
import {nextParcel} from '../lib/sheinReturns'
import {orderPage} from '../lib/parcelLogistics'
import ResourceDialog from './ResourceDialog'
import SmallPhoto from './SmallPhoto'

export const day=value=>value?value.split('-').reverse().join('/'):''
export const shortDay=value=>value?value.slice(8)+'/'+value.slice(5,7):''
export const euro=value=>value==null?'prix à vérifier':value.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})
export const many=(n,one,more=one+'s')=>n+' '+(n>1?more:one)
export const dress=r=>String(r.title||r.sku||'Robe').replace(/^SHEIN\s+/i,'')
export function remaining(r){
  if(r.refused)return {tone:'neutral',label:r.expired?'Délai expiré':'Non retournable'}
  if(r.daysLeft==null)return {tone:'late',label:'Délai inconnu'}
  if(r.daysLeft<0)return {tone:'neutral',label:'Dépassé le '+day(r.deadline)}
  if(r.daysLeft===0)return {tone:'late',label:'Dernier jour'}
  return {tone:r.daysLeft<=3?'late':r.daysLeft<=7?'soon':'fine',label:(r.certainty==='estimated'?'Environ ':'')+many(r.daysLeft,'jour')+' · '+shortDay(r.deadline)}
}
const freeUnits=r=>r.quantity-r.linked>0?r.quantity-r.linked:r.quantity
// Dernière étape avant le robot : ce qui part, combien, et le motif, le même pour tout le colis.
function Confirm({picked,others,busy,error,onSend,onClose}){
  const [why,setWhy]=useState(defaultReason),[open,setOpen]=useState(false)
  const refs=[...new Set(picked.map(p=>p.row.ref))],units=picked.reduce((n,p)=>n+p.units,0),value=picked.reduce((n,p)=>n+(p.row.expected||0)/p.row.quantity*p.units,0)
  const again=refs.filter(ref=>others.some(o=>o.ref===ref&&(['returning','refunded'].includes(o.group)||o.group==='lot'&&!['review','checked'].includes(o.lot?.state))))
  const sold=picked.filter(p=>p.units>p.row.quantity-p.row.linked),unsure=picked.filter(p=>p.row.maybe?.length),details=returnReasons[why.reason]
  const send=mode=>onSend({mode,items:picked.map(p=>({id:p.row.id,units:p.units,...why,...(sold.includes(p)&&{confirm_sold:true})}))})
  return <ResourceDialog title={'Renvoyer '+many(units,'robe')+' à SHEIN'} onClose={onClose} busy={busy}>
    <ul className="sr-mini">{picked.map(({row,units})=><li key={row.id}>{row.photo&&<SmallPhoto src={row.photo} alt="" referrerPolicy="no-referrer"/>}<span>{[row.color,row.size,units>1?'× '+units:''].filter(Boolean).join(' · ')}<br/>{euro(row.expected==null?null:row.expected/row.quantity*units)}</span></li>)}</ul>
    <p className="sr-recap"><strong>{euro(value)}</strong> à récupérer sur ton moyen de paiement. Un seul colis{refs.length>1?' pour '+refs.length+' commandes':''}, un seul bon d’envoi Mondial Relay à imprimer.</p>
    <p className="sr-facts">Motif : {[why.reason,why.detail,why.comment].filter(Boolean).join(' · ')}{!open&&<> <button type="button" className="sr-link" onClick={()=>setOpen(true)}>Changer</button></>}</p>
    {open&&<div className="sr-reason">
      <label>Motif <select value={why.reason} onChange={e=>setWhy({...why,reason:e.target.value,detail:returnReasons[e.target.value][0]||''})}>{Object.keys(returnReasons).map(x=><option key={x}>{x}</option>)}</select></label>
      {details.length>0&&<label>Précision <select value={why.detail} onChange={e=>setWhy({...why,detail:e.target.value})}>{details.map(x=><option key={x}>{x}</option>)}</select></label>}
      <label>Commentaire <input value={why.comment} maxLength={200} onChange={e=>setWhy({...why,comment:e.target.value})}/></label>
    </div>}
    {sold.length>0&&<p className="sr-warn">{many(sold.length,'robe')} de ce colis {sold.length>1?'sont liées':'est liée'} à une vente. Ne la renvoie que si la cliente te l’a rendue.</p>}
    {unsure.length>0&&<p className="sr-warn">{many(unsure.length,'robe')} de ce colis {unsure.length>1?'ont':'a'} le même SKU qu’une vente dont la taille est inconnue ({[...new Set(unsure.flatMap(p=>p.row.maybe.map(m=>m.login)))].join(', ')}). Vérifie avant de renvoyer.</p>}
    {again.length>0&&<p className="sr-warn">{again.length>1?'Des commandes ont':'Une commande a'} déjà eu un retour : SHEIN peut demander des frais. Le robot s’arrête et te montre le montant avant d’envoyer.</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="sr-actions"><button type="button" className="sr-main" disabled={busy} onClick={()=>send('submit')}>Renvoyer {many(units,'robe')}</button>
      <button type="button" disabled={busy} onClick={()=>send('check')}>Essai sans envoyer</button></div>
    <p className="sr-facts">Le robot coche les robes, met le motif, refuse tout remboursement partiel et envoie la demande. L’essai s’arrête juste avant l’envoi.</p>
  </ResourceDialog>
}
export default function ReturnPicker({rows,others,today,busy,blocked,error,onKeep,onClear,onCreate}){
  const [edits,setEdits]=useState({}),[units,setUnits]=useState({}),[asked,setAsked]=useState(false)
  const on=r=>edits[r.id]??r.choice==='return'
  const set=(list,value)=>{setEdits(old=>({...old,...Object.fromEntries(list.map(r=>[r.id,value]))}));if(!value)list.filter(r=>r.choice==='return').forEach(onClear)}
  const picked=rows.filter(on).map(row=>({row,units:Math.min(units[row.id]||freeUnits(row),row.quantity)})),count=picked.reduce((n,p)=>n+p.units,0)
  const refs=new Set(picked.map(p=>p.row.ref)),forgotten=rows.filter(r=>refs.has(r.ref)&&!on(r))
  const next=nextParcel(rows,today),ready=next&&next.ids.every(id=>on(rows.find(r=>r.id===id)))
  const value=picked.reduce((n,p)=>n+(p.row.expected||0)/p.row.quantity*p.units,0)
  return <section className="sr-group"><h2>À renvoyer ou à garder · {rows.length}</h2>
    <p className="sr-facts">Livrées, sans vente. Coche ce que tu renvoies : le robot fait la demande et récupère le bon d’envoi.</p>
    {next&&!ready&&<div className="sr-next"><p><strong>Prochain colis : {many(next.units,'robe')}, {euro(next.value)}</strong><span>{next.wait?'À demander avant le '+shortDay(next.deadline)+'. Attendre le '+shortDay(next.wait)+' leur laisse une chance de se vendre.':'À demander maintenant : dernier jour le '+shortDay(next.deadline)+'.'}</span></p>
      <button type="button" disabled={busy} onClick={()=>set(rows.filter(r=>next.ids.includes(r.id)),true)}>Cocher ce colis</button></div>}
    <ul className="sr-pick">{rows.map(r=>{const left=remaining(r);return <li key={r.id} className={on(r)?'on':undefined}>
      <label><input type="checkbox" checked={on(r)} disabled={busy} onChange={e=>set([r],e.target.checked)}/>
        {r.photo?<SmallPhoto className="sr-photo" src={r.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="sr-photo" aria-hidden="true"/>}
        <span className="sr-name"><b>{dress(r)}</b><span>{[r.color,r.size,r.quantity>1?r.quantity+' exemplaires':'',euro(r.expected)].filter(Boolean).join(' · ')}</span>
          {r.linked>0&&<span>{r.linked} sur {r.quantity} déjà vendue{r.linked>1?'s':''}</span>}{r.maybe?.length>0&&<span className="sr-doubt">Peut-être vendue par {[...new Set(r.maybe.map(m=>m.login))].join(', ')} (taille inconnue)</span>}</span></label>
      <span className={'sr-left '+left.tone}>{left.label}</span>
      <span className="sr-side">{on(r)&&r.quantity>1&&<label>Quantité <select value={units[r.id]||freeUnits(r)} disabled={busy} onChange={e=>setUnits({...units,[r.id]:Number(e.target.value)})}>{Array.from({length:freeUnits(r)},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label>}
        <a href={orderPage(r.ref)} target="_blank" rel="noopener noreferrer">Commande</a>
        <button type="button" disabled={busy} onClick={()=>{setEdits(old=>({...old,[r.id]:false}));onKeep(r)}}>Garder</button></span>
    </li>})}</ul>
    {count>0&&<div className="sr-bar"><p><strong>{many(count,'robe')} · {euro(value)}</strong>
      {forgotten.length>0&&<span>{forgotten.length>1?forgotten.length+' autres robes des mêmes commandes restent':'Une autre robe des mêmes commandes reste'} : un deuxième retour est payant. <button type="button" className="sr-link" onClick={()=>set(forgotten,true)}>{forgotten.length>1?'Les ajouter':'L’ajouter'}</button></span>}</p>
      <button type="button" className="sr-link" onClick={()=>set(picked.map(p=>p.row),false)}>Tout décocher</button>
      <button type="button" className="sr-main" disabled={busy||blocked} onClick={()=>setAsked(true)}>Renvoyer</button></div>}
    {asked&&count>0&&<Confirm picked={picked} others={others} busy={busy} error={error} onClose={()=>setAsked(false)}
      onSend={async lot=>{if(await onCreate(lot)){setAsked(false);setEdits({})}}}/>}
  </section>
}
