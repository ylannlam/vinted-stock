import {useState} from 'react'
import {lotStates,lotUnits,returnPage} from '../lib/returnLots'
import {parcelSteps} from '../lib/sheinReturns'
import {dress,euro,many,shortDay} from './ReturnPicker'
import SmallPhoto from './SmallPhoto'

const when=value=>value?new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):''
const lateText={drop:n=>'Demandé il y a '+n+' jours et pas encore scanné par Mondial Relay : dépose le colis, sinon SHEIN ne remboursera pas.',
  move:n=>'Aucun mouvement depuis '+n+' jours : ouvre le suivi sur SHEIN.',pay:n=>'Reçu par SHEIN il y a '+n+' jours, toujours pas remboursé : contacte leur service client.'}
function Goods({items}){
  return <ul className="sr-mini">{items.map((i,k)=>{const n=i.units||i.quantity||1;return <li key={(i.id||i.row||i.sku)+k}>{i.photo&&<SmallPhoto src={i.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>}<span>{dress(i)}<br/>{[i.color,i.size,n>1?'× '+n:''].filter(Boolean).join(' · ')}</span></li>})}</ul>
}
function Steps({parcel}){
  const at=parcelSteps.findIndex(([id])=>id===parcel.step)
  return <ol className="sr-steps">{parcelSteps.map(([id,label],i)=><li key={id} className={i<=at?'done':undefined} aria-current={i===at?'step':undefined}>{label}<span>{i<=at&&parcel.dates[id]?shortDay(parcel.dates[id]):''}</span></li>)}</ol>
}
function Money({parcel:p}){
  if(p.step!=='refunded')return <p className="sr-facts">{p.expected==null?'Montant payé à vérifier':euro(p.expected)+' attendus'}{p.tracking?' · suivi '+p.tracking:''}</p>
  return <p className={p.short?'sr-warn':'sr-facts'}>{p.amount==null?'Remboursé, montant non lu':euro(p.amount)+' remboursés'}{p.short?' sur '+euro(p.expected)+' payés : il manque '+euro(p.short)+(p.fee?' (frais de retour '+euro(p.fee)+')':'')+'.':''}</p>
}
// Une demande SHEIN, du clic au remboursement. « parcel » : ce que SHEIN dit du colis, pour un retour fait par le robot ou à la main.
export function ReturnCard({lot,parcel,busy,onAction,onLabel}){
  const [asked,setAsked]=useState(false),[gone,setGone]=useState(false),state=lot&&(lotStates[lot.state]||{label:lot.state,tone:'neutral'})
  const act=(op,label,main,more)=><button type="button" className={main?'sr-main':undefined} disabled={busy} onClick={()=>onAction(op,lot,more)}>{label}</button>
  const items=lot?lot.items:parcel.goods,n=lot?lotUnits(lot):parcel.goods.reduce((s,g)=>s+g.quantity,0)
  const refs=parcel?parcel.refs:[...new Set(lot.items.map(i=>i.ref))]
  const links=lot?.returns?.length?lot.returns.map(r=>[r.ref,returnPage(r.ref,r.return_order_id)]):refs.map(ref=>[ref,returnPage(ref)])
  const before=lot&&['queued','running','checked','review','uncertain','submitting'].includes(lot.state)
  return <li className={'sr-card'+(lot&&['review','uncertain'].includes(lot.state)||parcel?.late?' alert':'')}><div className="sr-body">
    <h3>{many(n,'robe')} · {lot?(lot.auto?'préparé seul le ':'demandé le ')+when(lot.created_at):'retour fait à la main'}</h3>
    {lot&&(before||!parcel)&&<p><span className={'sr-left '+state.tone}>{state.label}</span>{lot.mode==='check'&&['queued','running'].includes(lot.state)?' Essai : rien ne sera envoyé.':''}</p>}
    {parcel&&!before&&<Steps parcel={parcel}/>}
    {parcel&&!before&&<Money parcel={parcel}/>}
    {parcel?.late&&!before&&<p className="sr-warn">{lateText[parcel.late](parcel.waited)}</p>}
    {lot?.message&&<p className={lot.state==='review'?'sr-warn':'sr-facts'}>{lot.message}</p>}
    {lot?.state==='uncertain'&&<p className="sr-warn">Le robot a cliqué sur « Soumettre » mais n’a pas retrouvé le retour. Regarde sur SHEIN : il ne recommencera jamais tout seul.</p>}
    <Goods items={items}/>
    {[[lot?.left?.filter(i=>i.why!=='sold')||[],n=>' SHEIN ne l'+(n>1?'es':'a')+' propose pas au retour.'],[lot?.left?.filter(i=>i.why==='sold')||[],n=>' Vendue'+(n>1?'s':'')+' entre-temps : garde-l'+(n>1?'es':'a')+' pour '+(n>1?'leurs ventes':'sa vente')+'.']].map(([left,why],k)=>left.length>0&&
      <p key={k} className="sr-warn">{many(left.length,'robe laissée de côté','robes laissées de côté')}, {left.length>1?'elles sont revenues':'elle est revenue'} dans la liste : {left.map(i=>[dress(i),i.size].filter(Boolean).join(' ')).join(', ')}.{why(left.length)}</p>)}
    {lot&&['submitted','ready'].includes(lot.state)&&Object.keys(lot.missing||{}).length>0&&<p className="sr-warn">SHEIN ne montre plus ce retour. S’il a été annulé là-bas, clique « Retour annulé sur SHEIN » : les robes reviendront dans la liste.</p>}
    <div className="sr-actions">
      {lot?.has_label&&<button type="button" className={lot.state==='deposited'?undefined:'sr-main'} disabled={busy} onClick={()=>onLabel(lot)}>Imprimer le bon d’envoi</button>}
      {lot&&['ready','submitted'].includes(lot.state)&&act('return_lot_deposited','Colis déposé')}
      {lot&&['checked','review'].includes(lot.state)&&(asked?<><strong>{lot.fee?'Payer '+euro(lot.fee)+' de frais et envoyer ce retour ?':'Envoyer ce retour à SHEIN ?'}</strong>{act('return_lot_submit',lot.fee?'Oui, accepter les frais':'Oui, faire le retour',true,lot.fee?{accept_fee:lot.fee}:undefined)}<button type="button" disabled={busy} onClick={()=>setAsked(false)}>Non</button></>
        :<button type="button" className="sr-main" disabled={busy} onClick={()=>setAsked(true)}>{lot.fee?'Accepter '+euro(lot.fee)+' et envoyer':lot.state==='checked'?'Faire le retour':'Réessayer'}</button>)}
      {lot?.state==='uncertain'&&<>{act('return_lot_recheck','Relire SHEIN',true)}{act('return_lot_not_sent','Le retour n’est pas parti')}</>}
      {lot&&['queued','review','checked'].includes(lot.state)&&act('return_lot_cancel','Annuler')}
      {lot&&['submitted','ready','deposited'].includes(lot.state)&&(gone?<><strong>Ce retour a bien été annulé sur SHEIN ? Les robes reviendront dans la liste.</strong>{act('return_lot_gone','Oui, il est annulé')}<button type="button" disabled={busy} onClick={()=>setGone(false)}>Non</button></>
        :<button type="button" disabled={busy} onClick={()=>setGone(true)}>Retour annulé sur SHEIN</button>)}
      {(!lot||['submitted','ready','uncertain','deposited'].includes(lot.state))&&links.map(([ref,href])=><a key={ref+href} href={href} target="_blank" rel="noopener noreferrer">Voir sur SHEIN{links.length>1?' · '+ref:''}</a>)}
    </div>
  </div></li>
}
// Réunit la demande du robot et le colis lu chez SHEIN : une seule carte par retour.
export function returnCards(lots=[],parcels=[]){
  const used=new Set(),cards=lots.map(lot=>{
    const parcel=parcels.find(p=>lot.returns?.some(r=>p.ids.includes(r.return_order_id)))||null
    if(parcel)used.add(parcel.id)
    return {key:lot.id,lot,parcel}
  })
  return [...cards,...parcels.filter(p=>!used.has(p.id)).map(parcel=>({key:parcel.id,lot:null,parcel}))].map(c=>({...c,done:c.parcel?.step==='refunded'}))
}
