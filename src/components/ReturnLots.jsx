import {useState} from 'react'
import {defaultReason,lotStates,lotUnits,returnPage,returnReasons} from '../lib/returnLots'
import SmallPhoto from './SmallPhoto'

const count=n=>n+' article'+(n>1?'s':'')
const when=value=>value?new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):''
// Préparation d'un lot : tout est coché, avec le motif habituel. Rien ne part sans le bouton.
export function LotBuilder({rows,others=[],busy,onCreate}){
  const [edits,setEdits]=useState({}),[asked,setAsked]=useState(false)
  const pick=r=>({on:true,units:r.quantity-r.linked>0?r.quantity-r.linked:r.quantity,...defaultReason,...edits[r.id]})
  const edit=(r,patch)=>{setAsked(false);setEdits(old=>({...old,[r.id]:{...old[r.id],...patch}}))}
  const chosen=rows.filter(r=>pick(r).on),units=chosen.reduce((n,r)=>n+Number(pick(r).units),0)
  const sold=chosen.filter(r=>Number(pick(r).units)>r.quantity-r.linked)
  const refs=[...new Set(chosen.map(r=>r.ref))]
  const again=refs.filter(ref=>others.some(o=>o.ref===ref&&(['returning','refunded'].includes(o.group)||o.group==='lot'&&!['review','checked'].includes(o.lot?.state))))
  const left=others.filter(o=>refs.includes(o.ref)&&o.group==='decide').length+rows.length-chosen.length
  const send=mode=>{setAsked(false);onCreate({mode,items:chosen.map(r=>{const p=pick(r);return {id:r.id,units:Number(p.units),reason:p.reason,detail:p.detail,comment:p.comment,...(sold.includes(r)&&{confirm_sold:true})}})})}
  return <div className="sr-lot">
    <h3>Faire ces retours avec le robot</h3>
    <p className="sr-facts">Un lot = un seul colis et un seul bon d’envoi (Mondial Relay, étiquette à imprimer), remboursé sur ton compte de paiement d’origine. Le robot refuse tout remboursement partiel.</p>
    <ul className="sr-picks">{rows.map(r=>{const p=pick(r),details=returnReasons[p.reason]||[];return <li key={r.id}>
      <label><input type="checkbox" checked={p.on} disabled={busy} onChange={e=>edit(r,{on:e.target.checked})}/> {r.title||r.sku} · {[r.color,r.size].filter(Boolean).join(' · ')}</label>
      {p.on&&<div className="sr-reason">
        {r.quantity>1&&<label>Quantité <select value={p.units} disabled={busy} onChange={e=>edit(r,{units:Number(e.target.value)})}>{Array.from({length:r.quantity},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label>}
        <label>Motif <select value={p.reason} disabled={busy} onChange={e=>edit(r,{reason:e.target.value,detail:returnReasons[e.target.value][0]||''})}>{Object.keys(returnReasons).map(x=><option key={x}>{x}</option>)}</select></label>
        {details.length>0&&<label>Précision <select value={p.detail} disabled={busy} onChange={e=>edit(r,{detail:e.target.value})}>{details.map(x=><option key={x}>{x}</option>)}</select></label>}
        <label>Commentaire <input value={p.comment} maxLength={200} disabled={busy} onChange={e=>edit(r,{comment:e.target.value})}/></label>
      </div>}
    </li>})}</ul>
    {sold.length>0&&<p className="sr-warn">{count(sold.length)} de ce lot {sold.length>1?'sont associés':'est associé'} à une vente. Vérifie avant de retourner.</p>}
    {again.length>0&&<p className="sr-warn">Un retour existe déjà pour {again.length>1?'ces commandes':'cette commande'} : {again.join(', ')}. SHEIN retient des frais dès le deuxième retour d’une même commande ; le robot s’arrête s’il voit des frais.</p>}
    {!again.length&&left>0&&<p className="sr-facts">Pense à tout mettre dans ce lot : un deuxième retour de la même commande est payant chez SHEIN.</p>}
    {asked?<div className="sr-actions"><strong>Envoyer la demande de retour de {count(units)} à SHEIN{sold.length?', dont '+sold.length+' déjà vendu'+(sold.length>1?'s':''):''} ?</strong><button type="button" className="sr-main" disabled={busy} onClick={()=>send('submit')}>Oui, faire le retour</button><button type="button" disabled={busy} onClick={()=>setAsked(false)}>Non</button></div>
      :<div className="sr-actions"><button type="button" className="sr-main" disabled={busy||!chosen.length} onClick={()=>setAsked(true)}>Retourner {count(units)}</button><button type="button" disabled={busy||!chosen.length} onClick={()=>send('check')}>Essai sans envoyer</button></div>}
  </div>
}
function Lot({lot,busy,onAction,onLabel}){
  const state=lotStates[lot.state]||{label:lot.state,tone:'neutral'},act=(op,label,main)=><button type="button" className={main?'sr-main':undefined} disabled={busy} onClick={()=>onAction(op,lot)}>{label}</button>
  const [asked,setAsked]=useState(false),refs=[...new Set(lot.items.map(i=>i.ref))]
  const links=lot.returns?.length?lot.returns.map(r=>[r.ref,returnPage(r.ref,r.return_order_id)]):refs.map(ref=>[ref,returnPage(ref)])
  return <li className="sr-card"><div className="sr-body">
    <h3>Lot du {when(lot.created_at)} · {count(lotUnits(lot))}</h3>
    <p><span className={'sr-left '+state.tone}>{state.label}</span>{lot.mode==='check'&&['queued','running'].includes(lot.state)?' Essai : rien ne sera envoyé.':''}</p>
    {lot.message&&<p className="sr-facts">{lot.message}</p>}
    {lot.state==='uncertain'&&<p className="sr-warn">Le robot a cliqué sur « Soumettre » mais n’a pas retrouvé le retour. Regarde sur SHEIN : il ne recommencera jamais tout seul.</p>}
    <ul className="sr-mini">{lot.items.map(i=><li key={i.id}>{i.photo&&<SmallPhoto src={i.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>}<span>{i.title||i.sku}<br/>{[i.color,i.size,i.units>1?'× '+i.units:''].filter(Boolean).join(' · ')}</span></li>)}</ul>
    {lot.returns?.some(r=>r.tracking)&&<p className="sr-facts">Suivi : {[...new Set(lot.returns.map(r=>r.tracking).filter(Boolean))].join(', ')}</p>}
    <div className="sr-actions">
      {lot.has_label&&<button type="button" className="sr-main" disabled={busy} onClick={()=>onLabel(lot)}>Imprimer le bon d’envoi</button>}
      {['ready','submitted'].includes(lot.state)&&act('return_lot_deposited','Colis déposé')}
      {['checked','review'].includes(lot.state)&&(asked?<><strong>Envoyer ce retour à SHEIN ?</strong>{act('return_lot_submit','Oui, faire le retour',true)}<button type="button" disabled={busy} onClick={()=>setAsked(false)}>Non</button></>:<button type="button" className="sr-main" disabled={busy} onClick={()=>setAsked(true)}>{lot.state==='checked'?'Faire le retour':'Réessayer'}</button>)}
      {lot.state==='uncertain'&&<>{act('return_lot_recheck','Relire SHEIN',true)}{act('return_lot_not_sent','Le retour n’est pas parti')}</>}
      {['queued','review','checked'].includes(lot.state)&&act('return_lot_cancel','Annuler ce lot')}
      {['submitted','ready','uncertain','deposited'].includes(lot.state)&&links.map(([ref,href])=><a key={ref} href={href} target="_blank" rel="noopener noreferrer">Voir sur SHEIN{links.length>1?' · '+ref:''}</a>)}
    </div>
  </div></li>
}
export function ReturnLots({lots=[],...props}){
  const open=lots.filter(l=>l.state!=='deposited'),done=lots.filter(l=>l.state==='deposited')
  return <>
    {open.length>0&&<section className="sr-group"><h2>Lots de retour · {open.length}</h2><ul className="sr-list">{open.map(l=><Lot key={l.id} lot={l} {...props}/>)}</ul></section>}
    {done.length>0&&<details className="sr-group"><summary>Colis déposés · {done.length}</summary><ul className="sr-list">{done.map(l=><Lot key={l.id} lot={l} {...props}/>)}</ul></details>}
  </>
}
