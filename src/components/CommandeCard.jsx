import {useState} from 'react'
import MoreMenu from './MoreMenu'
import SmallPhoto from './SmallPhoto'

const dayOf=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'})
// Une commande attendue = une ligne : combien d'articles, quand, ses photos, et « Recevoir ».
export default function CommandeCard({commande,items,onSelect,onReception,onDelete}){
  const [confirm,setConfirm]=useState(false),count=items.length,photos=items.filter(i=>i.photo_url)
  const sizes=[...new Set(items.map(i=>i.size).filter(Boolean))].join(', ')
  return <article className="st-order" aria-label={'Commande '+commande.tracking_number}>
    <b className="st-count" aria-hidden="true">{count}</b>
    <button type="button" className="st-order-text" onClick={()=>onSelect(commande)}><strong>Commande du {dayOf.format(new Date(commande.created_at))}</strong>
      <span>{count?count+' article'+(count>1?'s':'')+(sizes?' · '+sizes:''):'Aucun article pour l’instant'} · <i>{commande.tracking_number}</i></span></button>
    <div className="st-order-photos" aria-hidden="true">{photos.slice(0,5).map(i=><SmallPhoto key={i.id} src={i.photo_url} alt=""/>)}{photos.length>5&&<em>+{photos.length-5}</em>}</div>
    {confirm?<div className="st-order-acts" role="alertdialog" aria-label="Supprimer cette commande ?" onKeyDown={e=>{if(e.key==='Escape')setConfirm(false)}}><span>Supprimer cette commande ?</span>
        <button type="button" autoFocus className="st-danger" onClick={()=>{setConfirm(false);onDelete(commande.id)}}>Supprimer</button><button type="button" className="st-soft" onClick={()=>setConfirm(false)}>Annuler</button></div>
      :<div className="st-order-acts"><button type="button" className="st-main" onClick={()=>onReception(commande,items)}>Recevoir</button>
        <MoreMenu label={'Autres actions : commande '+commande.tracking_number}><button type="button" onClick={()=>onSelect(commande)}>Voir la commande</button><hr/>
          <button type="button" className="danger" onClick={()=>setConfirm(true)}>Supprimer</button></MoreMenu></div>}
  </article>
}
