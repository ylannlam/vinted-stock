import {useRef,useState} from 'react'
import StockPhoto from './StockPhoto'

const states={a_recevoir:'À recevoir',vendu:'À envoyer',envoye:'Envoyée'}
// Une question à la fois, posée sur la carte, avant chaque geste qui change l'étape de l'article.
const questions={
  receive:['L’article est bien arrivé ?','Oui, reçu'],
  sent:['Le colis est parti ?','Oui, envoyé'],
  stock:['Remettre en stock ? La vente sera annulée.','Remettre en stock'],
  refused:['Colis refusé ? L’article revient en stock avec un nouvel emplacement.','Remettre en stock'],
  trash:['Mettre à la corbeille ? Tu pourras le restaurer dans l’Historique.','Corbeille'],
}

export default function ItemCard({item,supplierPhoto,isLotSelected,onToggleLot,onMarkSold,onMarkSent,onMarkUnsent,onRemettreEnVente,onRemettreEnStock,onDelete,onUpdateEmplacement,onBordereauDrop,onPhotoDrop,onEdit,onPreparePhoto,onMarkReceived}){
  const [ask,setAsk]=useState(null),[placing,setPlacing]=useState(false),[drag,setDrag]=useState(null)
  const [uploading,setUploading]=useState(false),[printing,setPrinting]=useState(false),[error,setError]=useState('')
  const pdf=useRef(null)
  const ordered=item.status==='a_recevoir',stock=item.status==='en_stock',sold=item.status==='vendu',sent=item.status==='envoye'
  const labels=sold||sent
  const name='taille '+item.size+(item.emplacement?', rayon '+item.emplacement:'')

  async function print(){
    const tab=window.open('','_blank') // ouvert pendant le clic pour éviter le blocage
    setPrinting(true);setError('')
    try{const {openBordereau}=await import('../lib/bordereaux');await openBordereau(item.bordereau_url,{tab,print:true})}
    catch(e){if(tab&&!tab.closed)tab.close();setError(e.message)}finally{setPrinting(false)}
  }
  async function send(work){setUploading(true);setError('');try{await work()}catch(e){setError(e.message)}finally{setUploading(false)}}
  function pick(e){
    const file=e.target.files[0];e.target.value=''
    if(!file)return
    if(file.type!=='application/pdf'){setError('Le fichier doit être un PDF.');return}
    send(()=>onBordereauDrop(item.id,file))
  }
  function drop(e){
    e.preventDefault();setDrag(null)
    const file=e.dataTransfer.files[0]
    if(file?.type.startsWith('image/')&&onPhotoDrop)send(()=>onPhotoDrop(item.id,file))
    else if(file?.type==='application/pdf'&&labels)send(()=>onBordereauDrop(item.id,file))
  }
  const answers={receive:()=>onMarkReceived(item),sent:()=>onMarkSent(item),stock:()=>onRemettreEnStock(item),refused:()=>onRemettreEnVente(item),trash:()=>onDelete(item.id)}
  function place(value){setPlacing(false);if(value!==(item.emplacement??''))onUpdateEmplacement(item.id,value||null)}

  return <article className={'st-card'+(isLotSelected?' selected':'')+(drag?' dropping':'')} aria-label={'Article '+name}
    onDragEnter={e=>{e.preventDefault();const type=e.dataTransfer.items[0]?.type??'';setDrag(type.startsWith('image/')?'Changer la photo':type==='application/pdf'&&labels?'Déposer le bordereau':null)}}
    onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDrag(null)}} onDrop={drop}>
    <div className="st-photo">
      <StockPhoto key={JSON.stringify([item.id,item.photo_url,item.shein_url])} item={item} supplierPhoto={supplierPhoto} faded={sent} onEdit={onEdit}/>
      {stock&&onToggleLot&&<label className="st-pick"><input type="checkbox" checked={isLotSelected} onChange={()=>onToggleLot(item.id)} aria-label={'Ajouter au lot : '+name}/></label>}
      {states[item.status]&&<span className={'st-state '+item.status}>{states[item.status]}</span>}
    </div>
    <div className="st-body">
      <p className="st-line"><strong>{item.size}</strong>
        {placing?<input autoFocus type="text" defaultValue={item.emplacement??''} maxLength={20} placeholder="A1" aria-label="Rayon" onBlur={e=>place(e.target.value.trim())}
            onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')setPlacing(false)}}/>
          :stock?<button type="button" className="st-place" onClick={()=>setPlacing(true)}>{item.emplacement?'Rayon '+item.emplacement:'Choisir un rayon'}</button>
          :<span>{item.emplacement?'Rayon '+item.emplacement:'Sans rayon'}</span>}</p>
      {ordered&&<button type="button" className="st-main" onClick={()=>setAsk('receive')}>Marquer reçu</button>}
      {stock&&<button type="button" className="st-main" onClick={()=>onMarkSold(item)}>Marquer vendu</button>}
      {sold&&<button type="button" className="st-main" onClick={()=>setAsk('sent')}>Marquer envoyé</button>}
      {labels&&<div className="st-pair">{item.bordereau_url&&<button type="button" disabled={printing} onClick={print}>{printing?'Ouverture…':'Imprimer'}</button>}
        <button type="button" onClick={()=>pdf.current?.click()}>{item.bordereau_url?'Changer le bordereau':'Ajouter le bordereau'}</button>
        <input ref={pdf} type="file" accept="application/pdf" onChange={pick} hidden/></div>}
      <div className="st-links">
        <button type="button" onClick={()=>onEdit(item)}>Modifier</button>
        {item.shein_url&&<a href={item.shein_url} target="_blank" rel="noopener noreferrer">SHEIN ↗</a>}
        {(stock||ordered)&&onPreparePhoto&&<button type="button" onClick={()=>onPreparePhoto({...item,type:'stock',title:`Article ${item.size} · ${item.emplacement||'sans emplacement'}`})}>Photos</button>}
        <a href={'#stock?piece='+encodeURIComponent(item.id)}>Fiches liées</a>
        {sold&&<button type="button" onClick={()=>setAsk('stock')}>Remettre en stock</button>}
        {sent&&<><button type="button" onClick={()=>onMarkUnsent(item)}>Remettre à envoyer</button><button type="button" onClick={()=>setAsk('refused')}>Colis refusé</button></>}
        <button type="button" onClick={()=>setAsk('trash')}>Supprimer</button>
      </div>
      {error&&<p role="alert" className="st-error">{error} <button type="button" onClick={()=>setError('')}>Fermer</button></p>}
    </div>
    {ask&&<div className="st-ask" role="alertdialog" aria-label={questions[ask][0]} onKeyDown={e=>{if(e.key==='Escape')setAsk(null)}}><p>{questions[ask][0]}</p>
      <button type="button" autoFocus className="st-main" onClick={()=>{setAsk(null);answers[ask]()}}>{questions[ask][1]}</button><button type="button" onClick={()=>setAsk(null)}>Annuler</button></div>}
    {(drag||uploading)&&<div className="st-ask" role="status"><p>{uploading?'Envoi du fichier…':drag}</p></div>}
  </article>
}
