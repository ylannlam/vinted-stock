import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {act,formatDate,formatMoney} from '../lib/scalency'
import {dropSource,supplierPhoto} from '../lib/realArticles'
import {rivalFilesIssue,rivalPhase,rivalPhotoCount} from '../lib/rivalPost'
import {cancelRivalPhotos,recoverRivalPhotos,startRivalPhotos} from '../lib/rivalPhotos'
import {EngineChoice,usePhotoEngine} from './PhotoEngine'
import {Review} from './RealArticles'
import '../scalency.css'
import './RealArticles.css'
import './RivalPost.css'

// Bouton « Poster » d'une vente d'un concurrent. Rien ne part sur Vinted ici : le site écrit notre annonce, ChatGPT ou Muse crée
// 3 photos à partir de la photo Temu (le produit) et des photos de l'annonce vendue (l'inspiration), puis l'annonce attend
// dans « Annonces préparées » d'être relue et programmée sur un compte.
const price=/^\d{1,5}(?:[.,]\d{1,2})?$/
const amount=value=>Number(String(value).replace(',','.'))
const temuHelp='Sur Temu ou SHEIN : clic droit sur la photo du produit, puis « Copier l’adresse de l’image ». Elle commence par https://img.kwcdn.com/product/ (Temu) ou https://img.ltwebstatic.com/ (SHEIN).'
const noExtension='L’extension photo pour ChatGPT n’est pas détectée dans ce navigateur : les photos se lanceront depuis le navigateur où elle est installée.'
const soldPhotos=item=>dropSource({sold:item.photos?.length?item.photos:[item.image]}).sold

// Prix proposé au départ : celui de l'annonce vendue, écrit comme sur Vinted (39,90 et non 39,9).
const shown=value=>{const n=Number(value);return n>0?(Number.isInteger(n)?String(n):n.toFixed(2).replace('.',',')):''}
export function PostPanel({item,login,photos,onClose,onDone}){
  const [temu,setTemu]=useState(item.temu?.image||''),[amountText,setAmount]=useState(shown(item.price))
  const [step,setStep]=useState(''),[error,setError]=useState('')
  const shoot=usePhotoEngine(photos)
  const id=useRef(crypto.randomUUID()),written=useRef(null),gate=useRef(false),panel=useRef(null)
  useEffect(()=>{panel.current?.scrollIntoView?.({block:'start',behavior:'smooth'})},[])
  const sold=soldPhotos(item),typed=temu.trim(),wrong=!!typed&&!supplierPhoto(typed),source={temu:typed,sold}
  const issue=wrong?'Adresse de photo refusée. '+temuHelp:rivalFilesIssue(source)
  const shop=item.temu?.shop==='shein'?'SHEIN':'Temu'
  const priceOk=price.test(amountText.trim())&&amount(amountText)>0,cost=item.temu?.price>0?item.temu.price:null
  async function create(){
    if(gate.current||issue||!priceOk)return
    gate.current=true;setError('')
    try{
      // Une seule demande à l'IA par article, même si la suite échoue et qu'on recommence.
      if(!written.current){
        setStep('Écriture du titre et de la description…')
        written.current=await catalogRequest('POST',{action:'rival-text',title:item.title,description:item.description||'',category:(item.category||[]).join(' › '),color:item.color||'',condition:item.condition||''})
      }
      const text=written.current
      setStep('Création de l’annonce…')
      const article=await act('drop-create',{id:id.current,sale:String(item.id),title:text.title,description:text.description,price:amountText.trim().replace(',','.'),condition:text.condition,
        catalog_id:item.category_id||'',color:item.color||'',temu:item.temu?.url||'',cost:cost||0,source,...(item.clothes===true?{clothes:true}:{})})
      let note='« '+article.fields.title+' » est dans les annonces préparées.'
      if(!shoot.able)note+=' '+(shoot.muse?shoot.problem||'Lance ses photos depuis la liste.':photos.extension?'L’extension photo est trop ancienne : mets-la à jour, puis lance les photos.':'Lance ses photos depuis le navigateur où l’extension ChatGPT est installée.')
      else{
        setStep('Envoi à '+shoot.name+'…')
        try{await startRivalPhotos(article);note+=' '+shoot.name+' crée ses '+rivalPhotoCount+' photos : elles arrivent toutes seules sur l’annonce.'}
        catch(e){note+=' Mais ses photos n’ont pas pu être lancées : '+e.message}
      }
      onDone(note)
    }catch(e){setError(e.message)}finally{gate.current=false;setStep('')}
  }
  return <div className="sc-work ra rp" ref={panel}><section className="sc-panel ra-form" aria-label="Poster cet article">
    <div className="sc-title"><h2>Poster cet article</h2><button type="button" disabled={!!step} onClick={onClose}>Fermer</button></div>
    <fieldset disabled={!!step}>
      <div className="rp-pair">
        <div className="rp-side"><h3>Annonce vendue par {login}</h3>
          <div className="rp-shots">{sold.length?sold.map((src,i)=><img key={src} src={src} alt={'Photo '+(i+1)+' de l’annonce vendue'} referrerPolicy="no-referrer" loading="lazy"/>):<span className="rp-none">Sans photo</span>}</div>
          <p><b>{item.title||'Annonce sans titre'}</b></p>
          <p className="ra-note">{item.price?'Vendu '+formatMoney(item.price):'Prix non lu'}{sold.length>0&&' · '+(sold.length>1?'ces '+sold.length+' photos servent':'cette photo sert')+' d’inspiration pour le décor'}</p>
        </div>
        <div className="rp-side"><h3>Produit sur {shop}</h3>
          <div className="rp-shots">{typed&&!wrong?<img src={supplierPhoto(typed)} alt={'Photo du produit sur '+shop} referrerPolicy="no-referrer"/>:<span className="rp-none">Pas de photo du produit</span>}</div>
          {item.temu?.url?<p><a href={item.temu.url} target="_blank" rel="noreferrer">Voir sur {shop} ↗</a>{cost&&<b>{' · '+formatMoney(cost)}</b>}{item.temu.title&&<small style={{display:'block'}}>{item.temu.title.slice(0,110)}</small>}</p>
            :<p className="ra-note">Le robot n’a pas trouvé ce produit sur Temu ni sur SHEIN.</p>}
          {item.temu?.image&&<p className="ra-note">{item.temu.sure?'Le robot pense que c’est le même produit.':'Le robot n’est pas sûr que ce soit le même produit.'} Vérifie le modèle et le nombre de pièces : c’est cette photo que {shoot.name} reproduit.</p>}
          <label className="sc-field"><span>Adresse de la photo du produit</span>
            <input value={temu} onChange={e=>setTemu(e.target.value)} placeholder="https://img.kwcdn.com/product/…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={wrong}/></label>
          <p className="ra-note">{typed?temuHelp:'Sans cette photo, le produit est repris des photos de l’annonce vendue. '+temuHelp}</p>
        </div>
      </div>
      <label className="sc-field" style={{maxWidth:220}}><span>Prix de vente (€)</span><input value={amountText} onChange={e=>setAmount(e.target.value)} inputMode="decimal" aria-invalid={!priceOk}/></label>
      {cost&&priceOk&&<p className="ra-note">Acheté {item.temu.from?'à partir de ':''}{formatMoney(cost)} sur {shop} : il reste {formatMoney(Math.round((amount(amountText)-cost)*100)/100)} avant les frais.</p>}
      <EngineChoice shoot={shoot}/>
      <ol className="rp-steps"><li>Le site écrit un nouveau titre et une nouvelle description.</li>
        <li>{shoot.name} crée {rivalPhotoCount} photos{shoot.muse?'.':' (elles comptent dans ton quota d’images ChatGPT).'}</li>
        <li>L’annonce attend dans « Annonces préparées » : tu la relis, puis tu choisis le compte. Rien ne part sur Vinted avant.</li></ol>
      {shoot.problem&&<p className="sc-error" role="status">{shoot.problem}</p>}
      {!shoot.muse&&!photos.usable&&<p className="sc-error" role="status">{photos.extension?'L’extension photo de ce navigateur est trop ancienne ('+photos.extension+') : l’annonce sera créée sans ses photos.':noExtension}</p>}
      {issue&&<p className="sc-error" role="alert">{issue}</p>}
      {!priceOk&&<p className="sc-error" role="alert">Indique un prix de vente, par exemple 24,90.</p>}
      {error&&<p className="sc-error" role="alert">{error}</p>}
      <div className="sc-tools"><button type="button" className="sc-primary" disabled={!!issue||!priceOk} onClick={create}>{step||(shoot.able?'Créer l’annonce et les photos':'Créer l’annonce (photos plus tard)')}</button>
        <button type="button" onClick={onClose}>Annuler</button></div>
    </fieldset></section></div>
}

const local=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const stateText={preparing:'Envoi en cours',scheduled:'Programmée',published:'En ligne',attention:'À vérifier'}
// Les deux petits formulaires d'une annonce : montés à l'ouverture, ils repartent toujours de zéro.
// Un article part sur un compte Articles, un vêtement sur un compte Vêtements : seuls les bons comptes sont proposés.
// kind : « articles » ou « clothes », noté à la création. Une annonce plus ancienne n'en a pas : tous les comptes sont proposés.
function SendForm({accounts,kind,planned,working,send}){
  const clothes=kind==='clothes',fitting=accounts.filter(x=>!kind||x.kind===kind)
  const [account,setAccount]=useState(fitting.some(x=>x.id===planned)?planned:''),[at,setAt]=useState('')
  return <form className="rp-inline" onSubmit={e=>{e.preventDefault();if(account)send(account,at)}}>
    <label className="sc-field"><span>Compte Vinted</span><select required value={account} onChange={e=>setAccount(e.target.value)}><option value="">Choisir un compte</option>{fitting.map(x=><option key={x.id} value={x.id}>{x.login}</option>)}</select></label>
    <label className="sc-field"><span>Départ (vide = tout de suite)</span><input type="datetime-local" min={local(new Date())} value={at} onChange={e=>setAt(e.target.value)}/></label>
    <button className="sc-primary" disabled={!account||working}>Programmer l’annonce</button>
    {!fitting.length&&<p className="ra-note">{clothes?'Aucun compte Vêtements disponible.':'Aucun compte Articles disponible : coche tes comptes dans « Comptes Articles », en haut de la page.'} Un compte neuf ne reçoit que des articles réels.</p>}
    <p className="ra-note">Scalency doit être ouvert sur ton PC à cette heure.</p></form>
}
function RedoForm({article:a,working,redo,shoot}){
  const [temu,setTemu]=useState(a.fields.drop?.source?.temu||''),typed=temu.trim(),wrong=!!typed&&!supplierPhoto(typed)
  return <form className="rp-inline" onSubmit={e=>{e.preventDefault();if(!wrong)redo(typed)}}>
    <label className="sc-field"><span>Adresse de la photo du produit</span><input value={temu} onChange={e=>setTemu(e.target.value)} placeholder="https://img.kwcdn.com/product/…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={wrong}/></label>
    <button className="sc-primary" disabled={wrong||working||!shoot.able}>Refaire les {rivalPhotoCount} photos</button>
    <p className="ra-note">{wrong?'Adresse refusée. ':''}{temuHelp} Les nouvelles photos remplacent les anciennes{shoot.muse?'.':' et comptent dans ton quota d’images ChatGPT.'}</p></form>
}
// Une annonce préparée : où en sont ses photos, et ce qu'on peut en faire.
function Row({article:a,accounts,photos,run,busy,open,setOpen,shoot}){
  const draft=a.state==='draft',phase=draft?rivalPhase(a,photos.jobs[a.id],photos.states[a.id]):{kind:'done',can:[]},can=phase.can||[]
  const moving=phase.kind==='working'||phase.kind==='attention'
  const mine=open?.id===a.id?open.kind:'',toggle=kind=>setOpen(mine===kind?null:{id:a.id,kind})
  // Répartition : l'annonce a déjà son compte et son heure, elle part seule une fois prête.
  const plan=draft?a.fields.drop?.plan:null,auto=plan&&!plan.stopped,where=plan?(a.plan_login||plan.account)+' · '+formatDate(plan.at):''
  const label=!draft?stateText[a.state]||a.state:moving?'Photos en cours':phase.kind==='failed'?'Photos à relancer':a.ready?(auto?'Envoi sur son compte…':'Prête à programmer'):'À compléter'
  const detail=!draft?[a.login,a.state==='published'?formatDate(a.published_at):a.state==='scheduled'?formatDate(a.scheduled_at):a.message].filter(Boolean).join(' · ')
    :phase.text||(a.ready?'':(a.missing||['À relire']).join(', '))
  const send=(account,at)=>run(a.id,'Programmation…',async()=>{
    const when=at?new Date(at):null
    if(when&&!(when>new Date()))throw Error('Choisis une heure à venir, ou laisse vide pour un départ tout de suite.')
    await act('real-send',{id:a.id,version:a.version,account,schedule:when?when.toISOString():null})
    return '« '+a.fields.title+' » est programmée sur '+(accounts.find(x=>x.id===account)?.login||account)+'.'
  })
  const photosAgain=typed=>run(a.id,'Envoi à '+shoot.name+'…',async()=>{
    let next=a
    if(typed!==(a.fields.drop?.source?.temu||''))next={...a,...await act('drop-source',{id:a.id,temu:typed})}
    await startRivalPhotos(next)
    return shoot.name+' crée les '+rivalPhotoCount+' photos de « '+a.fields.title+' ».'
  })
  const remove=()=>{if(window.confirm('Supprimer cette annonce préparée et ses photos ?'))run(a.id,'Suppression…',async()=>{
    await cancelRivalPhotos(a.id).catch(()=>{})
    await act('real-delete',{id:a.id,version:a.version})
    return 'Annonce supprimée.'
  })}
  const working=busy.id===a.id
  return <li>
    {a.photo?<img className="sc-thumb" src={a.photo} alt="" loading="lazy"/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
    <div className="ra-name"><b>{a.fields.title}</b><small>{formatMoney(a.fields.price)}{a.category?' · '+a.category:''}{a.count?' · '+a.count+' photo'+(a.count>1?'s':''):''}</small></div>
    <div className={'rp-state '+(label==='Prête à programmer'||a.state==='published'?'ok':phase.kind==='failed'||phase.kind==='attention'||label==='À compléter'||a.state==='attention'?'warn':'')} role="status"><span>{working?busy.label:label}</span>{detail&&<small>{detail}</small>}
      {auto&&<small className="rp-plan">Répartie sur {where} : elle part seule dès qu’elle est prête.</small>}
      {plan?.stopped&&<small>Répartition arrêtée pour cette annonce : {plan.stopped} Programme-la à la main.</small>}</div>
    {draft?<div className="rp-actions">
      {can.includes('start')&&<button type="button" className="sc-primary" disabled={working||!shoot.able} onClick={()=>run(a.id,'Envoi à '+shoot.name+'…',async()=>{await startRivalPhotos(a);return shoot.name+' crée les '+rivalPhotoCount+' photos de « '+a.fields.title+' ».'})}>Créer les photos</button>}
      {a.ready&&!moving&&<button type="button" className="sc-primary" disabled={working} aria-expanded={mine==='send'} onClick={()=>toggle('send')}>Programmer</button>}
      <button type="button" disabled={working} onClick={()=>toggle('review')}>{a.ready?'Relire':'Compléter'}</button>
      {can.includes('recover')&&<button type="button" disabled={working||!photos.usable} onClick={()=>run(a.id,'Reprise…',async()=>{await recoverRivalPhotos(a.id);return ''})}>Récupérer les photos</button>}
      {(can.includes('redo')||phase.kind==='done')&&<button type="button" disabled={working||!shoot.able} aria-expanded={mine==='redo'} onClick={()=>toggle('redo')}>Refaire les photos</button>}
      {can.includes('cancel')&&<button type="button" disabled={working} onClick={()=>run(a.id,'Annulation…',async()=>{await cancelRivalPhotos(a.id);return 'Création des photos annulée.'})}>Annuler les photos</button>}
      {can.includes('open')&&<a href={photos.states[a.id].url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>}
      <button type="button" className="ra-link" disabled={working} onClick={remove}>Supprimer</button>
      {can.includes('start')&&!shoot.muse&&!photos.usable&&<small>{noExtension}</small>}
    </div>:<div className="rp-actions"><a href="#comptes/articles">Suivre dans Articles réels</a></div>}
    {draft&&mine==='send'&&<SendForm accounts={accounts} kind={a.fields.drop?.kind} planned={plan?.account||''} working={working} send={send}/>}
    {draft&&mine==='redo'&&<RedoForm article={a} working={working} redo={photosAgain} shoot={shoot}/>}
  </li>
}
// Le formulaire de relecture s'ouvre au-dessus de la liste : il est amené à l'écran une fois, à son ouverture.
function Shown({children}){
  const box=useRef(null)
  useEffect(()=>{box.current?.scrollIntoView?.({block:'start',behavior:'smooth'})},[])
  return <div className="ra-panel rp-review" ref={box}>{children}</div>
}
// Des photos sont arrivées : le crédit Muse affiché est relu.
const busyKey=data=>String((data?.articles||[]).filter(a=>a.count).length)
export function Prepared({data,photos,reload,say}){
  const shoot=usePhotoEngine(photos,busyKey(data))
  const [open,setOpen]=useState(null),[busy,setBusy]=useState({id:'',label:''}),[error,setError]=useState(''),gate=useRef(false)
  async function run(id,label,work){
    if(gate.current)return
    gate.current=true;setBusy({id,label});setError('');say('')
    try{const done=await work();setOpen(null);await reload();if(done)say(done)}catch(e){setError(e.message);await reload().catch(()=>{})}finally{gate.current=false;setBusy({id:'',label:''})}
  }
  // Fin de relecture : la liste est relue ; si l'annonce y a été supprimée, sa création de photos est abandonnée aussi.
  async function reviewed(id,text){
    setOpen(null);if(text)say(text)
    const now=await reload()
    if(now&&!now.articles.some(a=>a.id===id))cancelRivalPhotos(id).catch(()=>{})
  }
  const articles=data?.articles||[],reviewing=open?.kind==='review'&&articles.some(a=>a.id===open.id)?open.id:''
  if(!articles.length)return null
  const waiting=articles.filter(a=>a.state==='draft').length
  return <div className="sc-work ra rp" id="annonces-preparees">
  {reviewing&&<Shown key={reviewing}><Review id={reviewing} onClose={()=>setOpen(null)} onDone={text=>reviewed(reviewing,text)}/></Shown>}
  <section className="sc-panel" aria-label="Annonces préparées">
    <h2>Annonces préparées{waiting?' · '+waiting+' en attente':''}</h2>
    {waiting>0&&<EngineChoice shoot={shoot} disabled={!!busy.id}/>}
    {waiting>0&&shoot.problem&&<p className="sc-error" role="status">{shoot.problem}</p>}
    {error&&<p className="sc-error" role="alert">{error}</p>}
    <ul className="rp-rows">{articles.map(a=><Row key={a.id} article={a} accounts={data.accounts||[]} photos={photos} run={run} busy={busy} open={open} setOpen={setOpen} shoot={shoot}/>)}</ul>
  </section></div>
}
