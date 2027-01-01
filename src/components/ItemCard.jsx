import {useRef,useState} from 'react'
import StockPhoto from './StockPhoto'
import MoreMenu from './MoreMenu'

const dayOf=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'}),on=(word,at)=>at&&!Number.isNaN(Date.parse(at))?word+' le '+dayOf.format(new Date(at)):word
// L'étape de l'article, écrite sous sa taille ; rien pour un article disponible.
const state=item=>item.status==='a_recevoir'?'À recevoir':item.status==='vendu'?on('Vendue',item.sold_at):item.status==='envoye'?on('Envoyée',item.sent_at):''
// Une question à la fois, posée sur la carte, avant chaque geste qui change l'étape de l'article.
const questions={
  receive:['L’article est bien arrivé ?','Oui, reçu'],
  sent:['Le colis est parti ?','Oui, envoyé'],
  stock:['Remettre en stock ? La vente sera annulée.','Remettre en stock'],
  refused:['Colis refusé ? L’article revient en stock avec un nouvel emplacement.','Remettre en stock'],
  trash:['Mettre à la corbeille ? Tu pourras le restaurer dans l’Historique.','Corbeille'],
}

// Une carte = une grande photo, une ligne, un seul bouton. Tout le reste est dans « ⋯ ».
export default function ItemCard({item,supplierPhoto,isLotSelected,picking,onToggleLot,onMarkSold,onMarkSent,onMarkUnsent,onRemettreEnVente,onRemettreEnStock,onDelete,onUpdateEmplacement,onBordereauDrop,onPhotoDrop,onEdit,onPreparePhoto,onMarkReceived}){
  const [ask,setAsk]=useState(null),[placing,setPlacing]=useState(false),[drag,setDrag]=useState(null),[bare,setBare]=useState(!item.photo_url&&!supplierPhoto)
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
      <StockPhoto key={JSON.stringify([item.id,item.photo_url,item.shein_url])} item={item} supplierPhoto={supplierPhoto} onMissing={setBare}/>
      {stock&&onToggleLot&&(picking||isLotSelected)&&<label className="st-pick"><input type="checkbox" checked={!!isLotSelected} onChange={()=>onToggleLot(item.id)} aria-label={'Ajouter au lot : '+name}/></label>}
    </div>
    <div className="st-body">
      <div className="st-line"><strong>{item.size}</strong>
        {placing?<input autoFocus type="text" defaultValue={item.emplacement??''} maxLength={20} placeholder="A1" aria-label="Rayon" onBlur={e=>place(e.target.value.trim())}
            onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')setPlacing(false)}}/>
          :stock?<button type="button" className={'st-place'+(item.emplacement?'':' none')} title={item.emplacement?'Changer de rayon':'Choisir un rayon'} onClick={()=>setPlacing(true)}>· {item.emplacement||'sans rayon'}</button>
          :item.emplacement?<span>· {item.emplacement}</span>:null}
        <MoreMenu label={'Autres actions : '+name}>
          {stock&&bare&&<button type="button" onClick={()=>onMarkSold(item)}>Marquer vendu</button>}
          <button type="button" onClick={()=>onEdit(item)}>Modifier</button>
          {stock&&<button type="button" onClick={()=>setPlacing(true)}>{item.emplacement?'Changer de rayon':'Choisir un rayon'}</button>}
          {labels&&item.bordereau_url&&<button type="button" disabled={printing} onClick={print}>{printing?'Ouverture…':'Imprimer le bordereau'}</button>}
          {labels&&<button type="button" onClick={()=>pdf.current?.click()}>{item.bordereau_url?'Changer le bordereau':'Ajouter le bordereau'}</button>}
          {(stock||ordered)&&onPreparePhoto&&<button type="button" onClick={()=>onPreparePhoto({...item,type:'stock',title:`Article ${item.size} · ${item.emplacement||'sans emplacement'}`})}>Préparer ses photos</button>}
          {stock&&onToggleLot&&<button type="button" onClick={()=>onToggleLot(item.id)}>{isLotSelected?'Retirer du lot':'Ajouter à un lot'}</button>}
          {item.shein_url&&<a href={item.shein_url} target="_blank" rel="noopener noreferrer">Voir sur SHEIN ↗</a>}
          <a href={'#stock?piece='+encodeURIComponent(item.id)}>Fiches liées</a>
          {sold&&<button type="button" onClick={()=>setAsk('stock')}>Remettre en stock</button>}
          {sent&&<button type="button" onClick={()=>onMarkUnsent(item)}>Remettre à envoyer</button>}
          {sent&&<button type="button" onClick={()=>setAsk('refused')}>Colis refusé</button>}
          <hr/><button type="button" className="danger" onClick={()=>setAsk('trash')}>Supprimer</button>
        </MoreMenu></div>
      {state(item)&&<p className="st-when">{state(item)}{labels&&!sent&&!item.bordereau_url&&' · sans bordereau'}</p>}
      {ordered&&<button type="button" className="st-main" onClick={()=>setAsk('receive')}>Marquer reçu</button>}
      {stock&&(bare?<button type="button" className="st-soft" onClick={()=>onEdit(item)}>Ajouter une photo</button>:<button type="button" className="st-main" onClick={()=>onMarkSold(item)}>Marquer vendu</button>)}
      {sold&&<button type="button" className="st-main" onClick={()=>setAsk('sent')}>Marquer envoyé</button>}
      {labels&&<input ref={pdf} type="file" accept="application/pdf" onChange={pick} hidden/>}
      {error&&<p role="alert" className="st-error">{error} <button type="button" onClick={()=>setError('')}>Fermer</button></p>}
    </div>
    {ask&&<div className="st-ask" role="alertdialog" aria-label={questions[ask][0]} onKeyDown={e=>{if(e.key==='Escape')setAsk(null)}}><p>{questions[ask][0]}</p>
      <button type="button" autoFocus className="st-main" onClick={()=>{setAsk(null);answers[ask]()}}>{questions[ask][1]}</button><button type="button" onClick={()=>setAsk(null)}>Annuler</button></div>}
    {(drag||uploading)&&<div className="st-ask" role="status"><p>{uploading?'Envoi du fichier…':drag}</p></div>}
  </article>
}
