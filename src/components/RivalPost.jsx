import {Fragment,useEffect,useMemo,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {act,formatDate,formatMoney} from '../lib/scalency'
import {dropLink,dropSource,supplierPhoto} from '../lib/realArticles'
import {rivalFilesIssue,rivalPhase,rivalPhotoCount,shotsOf,shotsText} from '../lib/rivalPost'
import {accountOf,board,daysOnline,gainOf,slow,stageAccounts,stageEmpty,stageHelp,stageNames,stages,todoGroups,todoHelp,todoNames} from '../lib/rivalBoard'
import {askPrice,leastOf,resendPlan,shownPrice,shownRatio,soonSlot,sourceOf,under} from '../lib/rivalSpread'
import {sendPatient} from '../lib/rivalGo'
import {savedPricing} from '../lib/rivalLaunch'
import {cancelRivalPhotos,recoverRivalPhotos,startRivalPhotos} from '../lib/rivalPhotos'
import {EngineChoice,usePhotoEngine} from './PhotoEngine'
import {Review} from './RealArticles'
import MoreMenu from './MoreMenu'
import '../scalency.css'
import './RealArticles.css'
import './RivalPost.css'

// Bouton « Poster » d'une vente d'un concurrent. Rien ne part sur Vinted ici : le site écrit notre annonce, ChatGPT ou Muse crée
// 3 photos à partir de la photo Temu (le produit) et des photos de l'annonce vendue (l'inspiration). Ensuite, au choix : elle
// part seule sur le compte choisi, ou elle attend dans « Mes annonces » d'être relue et programmée.
const price=/^\d{1,5}(?:[.,]\d{1,2})?$/
const amount=value=>Number(String(value).replace(',','.'))
const temuHelp='Sur Temu ou SHEIN : clic droit sur la photo du produit, puis « Copier l’adresse de l’image ». Elle commence par https://img.kwcdn.com/product/ (Temu) ou https://img.ltwebstatic.com/ (SHEIN).'
const noExtension='L’extension photo pour ChatGPT n’est pas détectée dans ce navigateur : les photos se lanceront depuis le navigateur où elle est installée.'
const soldPhotos=item=>dropSource({sold:item.photos?.length?item.photos:[item.image]}).sold

// La fiche de l'annonce vendue, telle que Vinted l'affichait : rubrique, couleur, état, description, photos. C'est le modèle
// pour préparer notre annonce.
export function Sheet({item}){
  const facts=[item.size,item.color,item.condition,item.material,item.likes?item.likes+' ♥':''].filter(Boolean).join(' · '),photos=item.photos||[]
  if(!item.category?.length&&!item.color&&!item.condition&&!item.material&&!item.description&&photos.length<2)return null
  return <details className="rc-fold rc-sheet">
    <summary>Fiche de l’annonce</summary>
    {item.category?.length>0&&<p><strong>Rubrique :</strong> {item.category.join(' › ')}</p>}
    {facts&&<p>{facts}</p>}
    {item.description&&<p style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}}>{item.description}</p>}
    {photos.length>1&&<p className="rc-sheet-photos">{photos.map((src,k)=><a key={src} href={src} target="_blank" rel="noreferrer" aria-label={'Ouvrir la photo '+(k+1)}>
      <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer"/></a>)}</p>}
  </details>
}
// Jamais vendu sous 1,8 fois le prix d'achat (2,2 fois pour un vêtement) : la plus petite marge des réglages est aussi le
// minimum d'ici.
const round=n=>Math.round(n*100)/100
const near=at=>{const d=new Date(at),today=d.toDateString()===new Date().toDateString();return (today?'':'le '+d.toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+' ')+'vers '+d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}
// Tout se choisit dans un seul panneau, sur le côté : le prix, le compte et l'heure. « Automatique » prend le compte qui a le
// plus de places. « Je relis d'abord » : l'annonce attend dans « Mes annonces ».
export function PostPanel({item,login,photos,kind='articles',accounts=[],articles=[],onClose,onDone}){
  const found=item.temu?.price>0,cost=found?item.temu.price:null,least=leastOf(kind)
  const [temu,setTemu]=useState(item.temu?.image||''),[amountText,setAmount]=useState(()=>shownPrice(cost?askPrice(item,savedPricing(kind))??item.price:item.price))
  const [step,setStep]=useState(''),[error,setError]=useState('')
  // Les comptes du bon côté qui ont une place, et qui n'ont pas déjà cette vente.
  const has=id=>articles.some(a=>!a.sold&&a.fields?.drop?.sale===String(item.id)&&(a.fields.account_id===id||a.fields.drop.plan?.account===id))
  const open=accounts.filter(a=>a.kind===kind&&a.free>0&&!has(a.id)).sort((a,b)=>b.free-a.free||a.login.localeCompare(b.login,'fr'))
  const [to,setTo]=useState(open.length&&item.temu?.state==='found'&&item.temu.sure===true?'auto':'later'),[at,setAt]=useState('')
  const target=to==='later'?null:to==='auto'?open[0]||null:open.find(a=>a.id===to)||null
  const slot=useMemo(()=>target?soonSlot(articles,target.id,undefined,target.taken):null,[articles,target])
  const shoot=usePhotoEngine(photos)
  const id=useRef(crypto.randomUUID()),written=useRef(null),gate=useRef(false),panel=useRef(null)
  useEffect(()=>{panel.current?.focus?.()},[])
  useEffect(()=>{
    const close=e=>{if(e.key==='Escape'&&!gate.current)onClose()}
    document.addEventListener('keydown',close)
    return ()=>document.removeEventListener('keydown',close)
  },[onClose])
  const sold=soldPhotos(item),typed=temu.trim(),wrong=!!typed&&!supplierPhoto(typed),source={...sourceOf(item),temu:typed},shots=shotsOf(source)
  const issue=wrong?'Adresse de photo refusée. '+temuHelp:rivalFilesIssue(source)
  const shop=item.temu?.shop==='shein'?'SHEIN':'Temu'
  const priceOk=price.test(amountText.trim())&&amount(amountText)>0,low=priceOk&&!!cost&&under(item,amountText.trim(),least),floor=cost?Math.ceil(cost*least*100-1e-6)/100:0
  const late=!!target&&!!at&&!(new Date(at)>new Date())
  const ready=!issue&&priceOk&&!low&&!late
  async function create(){
    if(gate.current||!ready)return
    gate.current=true;setError('')
    try{
      // Une seule demande à l'IA par article, même si la suite échoue et qu'on recommence.
      if(!written.current){
        setStep('Écriture du titre et de la description…')
        written.current=await catalogRequest('POST',{action:'rival-text',title:item.title,description:item.description||'',category:(item.category||[]).join(' › '),color:item.color||'',condition:item.condition||'',size:String(item.size||'').trim(),sale:String(item.id)})
      }
      const text=written.current
      setStep('Création de l’annonce…')
      const article=await act('drop-create',{id:id.current,sale:String(item.id),sold:String(item.title||'').slice(0,200),title:text.title,description:text.description,price:amountText.trim().replace(',','.'),condition:text.condition,
        catalog_id:item.category_id||'',color:item.color||'',temu:item.temu?.url||'',cost:cost||0,source,...(target?{plan:{account:target.id,at:(at?new Date(at):slot).toISOString()}}:{}),...(item.size?{size:String(item.size).trim()}:{}),...(item.clothes===true?{clothes:true}:{})})
      let note='« '+article.fields.title+' » est dans « Mes annonces ».'
      if(!shoot.able)note+=' '+(shoot.muse?shoot.problem||'Lance ses photos depuis la liste.':photos.extension?'L’extension photo est trop ancienne : mets-la à jour, puis lance les photos.':'Lance ses photos depuis le navigateur où l’extension ChatGPT est installée.')
      else{
        setStep('Envoi à '+shoot.name+'…')
        try{await startRivalPhotos(article);note+=' '+shoot.name+' crée '+(shots>1?'ses '+shots+' photos : elles arrivent toutes seules':'sa photo : elle arrive toute seule')+' sur l’annonce.'}
        catch(e){note+=' Mais ses photos n’ont pas pu être lancées : '+e.message}
      }
      if(target)note+=' Une fois prête, elle part seule sur '+target.login+'.'
      onDone(note)
    }catch(e){setError(e.message)}finally{gate.current=false;setStep('')}
  }
  const same=!item.temu?.image?null:item.temu.state==='found'&&item.temu.sure?['ok','✓ Le robot pense que c’est le même produit.']:['warn','Le robot n’est pas sûr que ce soit le même produit.']
  return <div className="rc-over"><div className="rc-scrim" onClick={()=>{if(!step)onClose()}}/>
  <div className="sc-work ra rp rp-post rc-drawer" ref={panel} tabIndex={-1}><section className="ra-form" role="dialog" aria-modal="true" aria-label="Poster cet article">
    <div className="sc-title"><h2>Poster cet article</h2><button type="button" disabled={!!step} onClick={onClose}>Fermer</button></div>
    <fieldset disabled={!!step}>
      <div className="rp-pair">
        <div className="rp-side"><h3>Vendu par {login}</h3>
          <div className="rp-shots">{sold.length?sold.map((src,i)=><img key={src} src={src} alt={'Photo '+(i+1)+' de l’annonce vendue'} referrerPolicy="no-referrer" loading="lazy"/>):<span className="rp-none">Sans photo</span>}</div>
          <p className="rc-big">{item.price?formatMoney(item.price):'Prix non lu'}</p>
          <p className="rc-name">{item.title||'Annonce sans titre'}</p>
        </div>
        <div className="rp-side"><h3>Produit sur {shop}</h3>
          <div className="rp-shots">{typed&&!wrong?<img src={supplierPhoto(typed)} alt={'Photo du produit sur '+shop} referrerPolicy="no-referrer"/>:<span className="rp-none">Pas de photo du produit</span>}</div>
          {item.temu?.url?<><p className="rc-big">{cost?(item.temu.from?'dès ':'')+formatMoney(cost):'Prix non lu'}</p><p className="rc-name"><a href={item.temu.url} target="_blank" rel="noreferrer">Voir sur {shop} ↗</a>{item.temu.title&&<small>{item.temu.title.slice(0,110)}</small>}</p></>
            :<p className="ra-note">Le robot n’a pas trouvé ce produit sur Temu ni sur SHEIN.</p>}
        </div>
      </div>
      {same&&<p className={'rc-same '+same[0]}>{same[1]} Vérifie le modèle et le nombre de pièces : c’est cette photo que {shoot.name} reproduit.</p>}
      <details className="rc-fold" open={!item.temu?.image}><summary>{item.temu?.image?'Changer la photo du produit':'Donner la photo du produit'}</summary>
        <label className="sc-field"><span>Adresse de la photo du produit</span>
          <input value={temu} onChange={e=>setTemu(e.target.value)} placeholder="https://img.kwcdn.com/product/…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={wrong}/></label>
        <p className="ra-note">{typed?temuHelp:'Sans cette photo, le produit est repris des photos de l’annonce vendue. '+temuHelp}</p></details>
      <Sheet item={item}/>
      <label className="sc-field"><span>Prix de vente (€)</span><input value={amountText} onChange={e=>setAmount(e.target.value)} inputMode="decimal" aria-invalid={!priceOk||low}/></label>
      {cost&&priceOk&&<p className="ra-note rc-gain"><b className={low?'low':''}>Marge {formatMoney(round(amount(amountText)-cost))} · {shownRatio(amount(amountText)/cost)}</b> avant les frais. Minimum : {formatMoney(floor)}.</p>}
      <label className="sc-field"><span>Compte Vinted</span><select value={to} onChange={e=>setTo(e.target.value)}>
        {open.length>0&&<option value="auto">Automatique : {open[0].login}</option>}
        <option value="later">Je relis d’abord, je choisis après</option>
        {open.map(a=><option key={a.id} value={a.id}>{a.login} ({a.free} {a.free>1?'places':'place'})</option>)}</select></label>
      {target&&<label className="sc-field"><span>Départ (vide = dès que les photos sont prêtes)</span><input type="datetime-local" min={local(new Date())} value={at} onChange={e=>setAt(e.target.value)}/></label>}
      <EngineChoice shoot={shoot} images={shots}/>
      <p className="rc-hint">Le site écrit un nouveau titre et une nouvelle description. {shoot.name} crée {shots>1?shots+' photos':'1 photo'}{shoot.muse?'':shots>1?' (elles comptent dans ton quota d’images ChatGPT)':' (elle compte dans ton quota d’images ChatGPT)'}. {target
        ?<b>Puis l’annonce part seule sur {target.login}{late?'':' '+near(at||slot)}, sans relecture.</b>
        :<b>Puis elle attend dans « Mes annonces » : tu la relis et tu choisis le compte. Rien ne part sur Vinted avant.</b>}</p>
      {shoot.problem&&<p className="sc-error" role="status">{shoot.problem}</p>}
      {!shoot.muse&&!photos.usable&&<p className="sc-error" role="status">{photos.extension?'L’extension photo de ce navigateur est trop ancienne ('+photos.extension+') : l’annonce sera créée sans ses photos.':noExtension}</p>}
      {issue&&<p className="sc-error" role="alert">{issue}</p>}
      {!priceOk&&<p className="sc-error" role="alert">Indique un prix de vente, par exemple 24,90.</p>}
      {low&&<p className="sc-error" role="alert">Prix trop bas : au moins {formatMoney(floor)}, soit {shownRatio(least)} le prix d’achat.</p>}
      {late&&<p className="sc-error" role="alert">Choisis une heure à venir, ou laisse vide.</p>}
      {error&&<p className="sc-error" role="alert">{error}</p>}
      <div className="sc-tools rc-go"><button type="button" className="sc-primary" disabled={!ready} onClick={create}>{step||(shoot.able?'Créer l’annonce et les photos':'Créer l’annonce (photos plus tard)')}</button>
        <button type="button" onClick={onClose}>Annuler</button></div>
    </fieldset></section></div></div>
}

const local=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const stateText={preparing:'Envoi en cours',scheduled:'Programmée',published:'En ligne',attention:'Refusée après l’envoi'}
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
    {!fitting.length&&<p className="ra-note">{clothes?'Aucun compte Vêtements disponible.':'Aucun compte Articles disponible : coche tes comptes dans « Comptes », partie « Mes comptes Articles ».'} Un compte neuf ne reçoit que des articles réels.</p>}
    <p className="ra-note">Scalency doit être ouvert sur ton PC à cette heure.</p></form>
}
function RedoForm({article:a,working,redo,shoot}){
  const [temu,setTemu]=useState(a.fields.drop?.source?.temu||''),typed=temu.trim(),wrong=!!typed&&!supplierPhoto(typed),shots=shotsOf(a.fields.drop?.source)
  return <form className="rp-inline" onSubmit={e=>{e.preventDefault();if(!wrong)redo(typed)}}>
    <label className="sc-field"><span>Adresse de la photo du produit</span><input value={temu} onChange={e=>setTemu(e.target.value)} placeholder="https://img.kwcdn.com/product/…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={wrong}/></label>
    <EngineChoice shoot={shoot} images={shots} disabled={working}/>
    <button className="sc-primary" disabled={wrong||working||!shoot.able}>Refaire {shotsText(shots)}</button>
    <p className="ra-note">{wrong?'Adresse refusée. ':''}{temuHelp} Les nouvelles photos remplacent les anciennes{shoot.muse?'.':' et comptent dans ton quota d’images ChatGPT.'}</p></form>
}
// Changer l'heure d'une annonce déjà en file chez Scalency.
function MoveForm({article:a,working,move}){
  const [at,setAt]=useState(a.scheduled_at?local(new Date(a.scheduled_at)):'')
  return <form className="rp-inline" onSubmit={e=>{e.preventDefault();move(at)}}>
    <label className="sc-field"><span>Nouveau départ (vide = tout de suite)</span><input type="datetime-local" min={local(new Date())} value={at} onChange={e=>setAt(e.target.value)}/></label>
    <button className="sc-primary" disabled={working}>Changer l’heure</button>
    <p className="ra-note">Entre 00 h 30 et 07 h 45, Scalency repousse le départ au matin.</p></form>
}
// Les photos de l'annonce, toutes visibles avant la mise en ligne : un clic ouvre la photo en grand.
function Shots({article:a}){
  if(a.shots?.length)return <div className="rb-shots">{a.shots.slice(0,rivalPhotoCount).map((p,i)=><a key={p.small} href={p.full} target="_blank" rel="noreferrer" aria-label={'Ouvrir la photo '+(i+1)+' de « '+a.fields.title+' »'}><img src={p.small} alt="" loading="lazy"/></a>)}</div>
  return <div className="rb-shots">{a.photo?<img src={a.photo} alt="" loading="lazy"/>:<span className="rb-none" aria-hidden="true">?</span>}</div>
}
// Une annonce : ses photos, son compte et son heure, où elle en est, et le geste utile en premier.
function Row({article:a,accounts,photos,run,busy,open,setOpen,shoot}){
  const draft=a.state==='draft',phase=draft?rivalPhase(a,photos.jobs[a.id],photos.states[a.id]):{kind:'done',can:[]},can=phase.can||[]
  const moving=phase.kind==='working'||phase.kind==='attention'
  const mine=open?.id===a.id?open.kind:'',toggle=kind=>setOpen(mine===kind?null:{id:a.id,kind})
  // Répartition : l'annonce a déjà son compte et son heure, elle part seule une fois prête.
  const plan=draft?a.fields.drop?.plan:null,auto=plan&&!plan.stopped,place=accountOf(a),gain=gainOf(a),late=slow(a)
  const label=!draft?(a.sold?'Vendue':a.checkable?'Réponse de Scalency perdue':a.lost?'Compte bloqué':stateText[a.state]||a.state):moving?'Photos en cours':phase.kind==='failed'?'Photos à relancer':a.ready?(auto?'Envoi sur son compte…':plan?.stopped?'Départ annulé':'Prête à programmer'):'À compléter'
  const detail=!draft?(a.state==='published'?(a.sold?'':late?'Depuis '+daysOnline(a)+' jours sans vente : elle n’est plus repostée ailleurs.':'')
      :a.state==='scheduled'?(a.lost?'Ce compte ne publie plus. Retire-la de la file pour la programmer sur un autre compte.':''):a.checkable?'Envoyée, mais Scalency n’a pas confirmé : vérifie si elle est bien arrivée.':a.message||'')
    :phase.text||(a.ready?(plan?.stopped?plan.stopped+' Programme-la à la main.':''):(a.missing||['À relire']).join(', '))
  const when=draft?(plan&&!plan.stopped?formatDate(plan.at):''):a.state==='published'?formatDate(a.published_at):a.state==='scheduled'?formatDate(a.scheduled_at):''
  const title='« '+a.fields.title+' »'
  const send=(account,at)=>run(a.id,'Programmation…',async()=>{
    const when=at?new Date(at):null
    if(when&&!(when>new Date()))throw Error('Choisis une heure à venir, ou laisse vide pour un départ tout de suite.')
    await act('real-send',{id:a.id,version:a.version,account,schedule:when?when.toISOString():null})
    return title+' est programmée sur '+(accounts.find(x=>x.id===account)?.login||account)+'.'
  })
  const photosAgain=typed=>run(a.id,'Envoi à '+shoot.name+'…',async()=>{
    let next=a
    if(typed!==(a.fields.drop?.source?.temu||''))next={...a,...await act('drop-source',{id:a.id,temu:typed})}
    await startRivalPhotos(next)
    return shoot.name+' crée '+shotsText(shotsOf(next.fields.drop?.source))+' de '+title+'.'
  })
  const remove=()=>{if(window.confirm('Supprimer cette annonce préparée et ses photos ?'))run(a.id,'Suppression…',async()=>{
    await cancelRivalPhotos(a.id).catch(()=>{})
    await act('real-delete',{id:a.id,version:a.version})
    return 'Annonce supprimée.'
  })}
  const move=at=>run(a.id,'Changement d’heure…',async()=>{
    const moved=await act('real-move',{id:a.id,schedule:at?new Date(at).toISOString():null})
    return title+' partira '+formatDate(moved.at)+'.'
  })
  const giveBack=()=>run(a.id,'Retrait…',async()=>{await act('real-return',{id:a.id});return title+' est sortie de la file : elle attend dans « À faire ».'})
  const check=()=>run(a.id,'Vérification…',async()=>{
    const {found}=await act('real-check',{id:a.id})
    return title+(found?' est bien chez Scalency : son suivi reprend.':' n’était jamais arrivée chez Scalency : elle revient en préparation'+(plan||a.fields.drop?.plan?' et repart seule sur son compte.':'.'))
  })
  const working=busy.id===a.id
  // Vendue : il reste à la commander, le lien du produit passe donc devant.
  const shop=a.sold?dropLink(a.fields.drop?.temu):null
  // L'annonce du concurrent dont cet article est repris.
  const rival=/^\d{1,15}$/.test(String(a.fields.drop?.sale??''))?'https://www.vinted.fr/items/'+a.fields.drop.sale:null
  // Chaque geste possible ; le premier utile est le seul bouton de la ligne, les autres sont dans « ⋯ ».
  const acts=draft?[
    can.includes('start')&&{key:'start',lead:true,node:<button type="button" disabled={working||!shoot.able} onClick={()=>run(a.id,'Envoi à '+shoot.name+'…',async()=>{await startRivalPhotos(a);return shoot.name+' crée '+shotsText(shotsOf(a.fields.drop?.source))+' de '+title+'.'})}>Créer les photos</button>},
    can.includes('recover')&&{key:'recover',lead:true,node:<button type="button" disabled={working||!photos.usable} onClick={()=>run(a.id,'Reprise…',async()=>{await recoverRivalPhotos(a.id);return ''})}>Récupérer les photos</button>},
    a.ready&&!moving&&{key:'send',lead:!auto,node:<button type="button" disabled={working} aria-expanded={mine==='send'} onClick={()=>toggle('send')}>Programmer</button>},
    {key:'review',lead:!a.ready&&phase.kind==='done',node:<button type="button" disabled={working} onClick={()=>toggle('review')}>{a.ready?'Relire':'Compléter'}</button>},
    (can.includes('redo')||phase.kind==='done')&&{key:'redo',lead:phase.kind==='failed',node:<button type="button" disabled={working||!shoot.able} aria-expanded={mine==='redo'} onClick={()=>toggle('redo')}>Refaire les photos</button>},
    can.includes('cancel')&&{key:'cancel',node:<button type="button" disabled={working} onClick={()=>run(a.id,'Annulation…',async()=>{await cancelRivalPhotos(a.id);return 'Création des photos annulée.'})}>Annuler les photos</button>},
    can.includes('open')&&{key:'open',node:<a href={photos.states[a.id].url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>},
    rival&&{key:'rival',node:<a href={rival} target="_blank" rel="noreferrer">Annonce du concurrent ↗</a>},
  ]:[
    a.checkable&&{key:'check',lead:true,node:<button type="button" disabled={working} onClick={check}>Vérifier chez Scalency</button>},
    a.returnable&&{key:'back',lead:true,node:<button type="button" disabled={working} onClick={giveBack}>Remettre à programmer</button>},
    a.movable&&{key:'move',lead:!a.lost,quiet:true,node:<button type="button" disabled={working} aria-expanded={mine==='move'} onClick={()=>toggle('move')}>Changer l’heure</button>},
    a.movable&&{key:'out',lead:!!a.lost,node:<button type="button" disabled={working} onClick={giveBack}>Retirer de la file</button>},
    a.sold&&shop&&{key:'order',lead:true,node:<a href={shop.url} target="_blank" rel="noreferrer">Commander sur {shop.name} ↗</a>},
    !a.sold&&a.state==='published'&&a.vinted_id&&{key:'vinted',lead:true,quiet:true,node:<a href={'https://www.vinted.fr/items/'+a.vinted_id} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>},
    !a.sold&&rival&&{key:'rival',node:<a href={rival} target="_blank" rel="noreferrer">Annonce du concurrent ↗</a>},
  ]
  const all=acts.filter(Boolean),first=all.find(x=>x.lead),rest=all.filter(x=>x!==first)
  const tone=label==='Départ annulé'?'warn':label==='Prête à programmer'||a.state==='published'?'ok':phase.kind==='failed'||phase.kind==='attention'||label==='À compléter'||a.state==='attention'||a.checkable||a.lost?'warn':''
  return <li className="rb-row">
    <Shots article={a}/>
    <div className="rb-what"><b>{a.fields.title}</b><small>{[formatMoney(a.fields.price),gain!==null?'marge '+formatMoney(gain):'',a.category].filter(Boolean).join(' · ')}</small>
      {a.sold&&(a.vinted_id||rival)&&<p className="rb-ads">{a.vinted_id&&<a href={'https://www.vinted.fr/items/'+a.vinted_id} target="_blank" rel="noreferrer">Mon annonce ↗</a>}{rival&&<a href={rival} target="_blank" rel="noreferrer">Annonce du concurrent ↗</a>}</p>}</div>
    <div className="rb-where">{place?<><b>{place.login}</b>{when&&<small>{when}</small>}</>:<small>Compte à choisir</small>}</div>
    <div className={'rp-state '+tone} role="status"><span>{working?busy.label:label}</span>{detail&&<small>{detail}</small>}
      {auto&&<small className="rp-plan">Elle part seule sur son compte dès qu’elle est prête.</small>}
      {plan?.stopped&&!a.ready&&<small>Départ annulé : {plan.stopped}</small>}</div>
    <div className="rp-actions">
      {first&&<span className={'rb-act'+(first.quiet?'':' rb-lead')}>{first.node}</span>}
      {(rest.length>0||draft)&&<MoreMenu label={'Autres actions pour '+title}>{rest.map(x=><Fragment key={x.key}>{x.node}</Fragment>)}
        {draft&&<button type="button" className="danger" disabled={working} onClick={remove}>Supprimer</button>}</MoreMenu>}
      {draft&&can.includes('start')&&!shoot.muse&&!photos.usable&&<small>{noExtension}</small>}
    </div>
    {draft&&mine==='send'&&<SendForm accounts={accounts} kind={a.fields.drop?.kind} planned={plan?.account||''} working={working} send={send}/>}
    {draft&&mine==='redo'&&<RedoForm article={a} working={working} redo={photosAgain} shoot={shoot}/>}
    {!draft&&mine==='move'&&<MoveForm article={a} working={working} move={move}/>}
  </li>
}
// Le formulaire de relecture s'ouvre au-dessus de la liste : il est amené à l'écran une fois, à son ouverture.
function Shown({children}){
  const box=useRef(null)
  useEffect(()=>{box.current?.scrollIntoView?.({block:'start',behavior:'smooth'})},[])
  return <div className="ra-panel rp-review" ref={box}>{children}</div>
}
// Les cinq étapes au-dessus de la liste : combien d'annonces à chacune. « Toutes » les montre à la suite, un clic n'en garde qu'une.
export function Stages({counts,current,onPick}){
  return <nav className="rb-strip" aria-label="Mes annonces, par étape"><button type="button" aria-pressed={!current} onClick={()=>onPick('')}><span>Toutes</span></button>{stages.map(s=><button type="button" key={s} className={s==='todo'&&counts[s]?'warn':''} aria-pressed={current===s} aria-label={stageNames[s]+' : '+counts[s]} data-k={s} onClick={()=>onPick(s)}>
    <span>{stageNames[s]}</span><strong>{counts[s]}</strong></button>)}</nav>
}
// Des photos sont arrivées : le crédit Muse affiché est relu.
const busyKey=data=>String((data?.articles||[]).filter(a=>a.count).length)
const pageSize=30,glance=8
const plural=(n,one,many)=>n+' '+(n>1?many:one)
// Quand partent les annonces de « Programmer les N » : « 9 aujourd’hui, 4 demain ».
function daysText(send,now=new Date()){
  const day=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime(),today=day(now),found=new Map()
  for(const {at} of send)found.set(day(at),(found.get(day(at))||0)+1)
  return [...found].sort((a,b)=>a[0]-b[0]).map(([t,n])=>n+' '+(t===today?'aujourd’hui':t-today<=90000000?'demain':'le '+new Date(t).toLocaleDateString('fr-FR',{day:'numeric',month:'long'}))).join(', ')
}
// « Mes annonces » : toutes les étapes à la suite (les premières de chacune), ou une seule en entier, compte par compte si besoin.
// kind : « articles » ou « clothes ».
export function Prepared({data,photos,reload,say,kind='articles',stage='',onStage=()=>{}}){
  const shoot=usePhotoEngine(photos,busyKey(data))
  const [open,setOpen]=useState(null),[busy,setBusy]=useState({id:'',label:''}),[error,setError]=useState(''),gate=useRef(false)
  const [only,setOnly]=useState(''),[pages,setPages]=useState(1),tried=useRef(new Set()),halt=useRef(false)
  // Un compte bloqué avant l'envoi : ses annonces en file reviennent d'elles-mêmes dans « À faire », une seule tentative par annonce et par visite.
  useEffect(()=>{
    const lost=(data?.articles||[]).filter(a=>a.lost&&!tried.current.has(a.id))
    if(!lost.length)return
    lost.forEach(a=>tried.current.add(a.id))
    ;(async()=>{
      let back=0,failed=''
      for(const a of lost)try{await act('real-return',{id:a.id});back++}catch(e){failed=e.message}
      await reload().catch(()=>{})
      if(back)say((back>1?back+' annonces sont revenues':'1 annonce est revenue')+' dans « À faire » : compte bloqué avant l’envoi.')
      if(failed)setError(failed)
    })()
  },[data,reload,say])
  async function run(id,label,work){
    if(gate.current)return
    gate.current=true;setBusy({id,label});setError('');say('')
    try{const done=await work();setOpen(null);await reload();if(done)say(done)}catch(e){setError(e.message);await reload().catch(()=>{})}finally{gate.current=false;setBusy({id:'',label:''})}
  }
  // Tout un groupe de « À faire » d'un seul clic : une annonce après l'autre. Deux échecs de suite arrêtent la série (extension
  // absente, Muse à sec, Scalency qui refuse tout) ; « Arrêter » la coupe après l'annonce en cours.
  // each(ligne,rang) : le geste ; told(n) : la phrase de fin pour n annonces réussies.
  async function runAll(key,list,verb,each,told){
    if(gate.current||!list.length)return
    gate.current=true;halt.current=false;setOpen(null);setError('');say('')
    let done=0,failed=0,streak=0,why=''
    try{
      for(const [i,line] of list.entries()){
        if(halt.current||streak>1)break
        setBusy({id:'group:'+key,label:verb+' : '+(i+1)+' sur '+list.length+'…'})
        try{await each(line,i,text=>setBusy({id:'group:'+key,label:text}));done++;streak=0}catch(e){failed++;streak++;why=e.message||'Échec.'}
      }
      await reload().catch(()=>{})
      const rest=list.length-done-failed
      if(done)say(told(done)+(rest>0&&!failed?' '+plural(rest,'annonce reste','annonces restent')+' à faire.':''))
      if(failed)setError(plural(failed,'annonce n’a pas abouti','annonces n’ont pas abouti')+' : '+why+(rest>0?' La suite est arrêtée : '+plural(rest,'annonce reste','annonces restent')+' à faire.':''))
    }finally{gate.current=false;setBusy({id:'',label:''})}
  }
  const photosAll=list=>runAll('photos',list,'Envoi à '+shoot.name,(a,i)=>startRivalPhotos(a,{series:i>0}),
    n=>shoot.name+' crée les photos de '+plural(n,'annonce','annonces')+'.'+(shoot.muse?'':' Garde cet onglet affiché à l’écran jusqu’à la fin.'))
  const recoverAll=list=>runAll('recover',list,'Reprise',a=>recoverRivalPhotos(a.id),n=>'Photos reprises pour '+plural(n,'annonce','annonces')+'.')
  const sendAll=plan=>runAll('send',plan,'Programmation',({article:a,account,at},i,tell)=>sendPatient(()=>act('real-send',{id:a.id,version:a.version,account,schedule:at.toISOString()}),
    {paused:()=>tell('Scalency demande une pause : '+(i+1)+' sur '+plan.length+' dans un instant…')}),
    n=>plural(n,'annonce programmée','annonces programmées')+' : chacune sur son compte, à sa première heure libre.')
  // Fin de relecture : la liste est relue ; si l'annonce y a été supprimée, sa création de photos est abandonnée aussi.
  async function reviewed(id,text){
    setOpen(null);if(text)say(text)
    const now=await reload()
    if(now&&!now.articles.some(a=>a.id===id))cancelRivalPhotos(id).catch(()=>{})
  }
  const made=board(data?.articles,photos,kind),current=stages.includes(stage)?stage:''
  useEffect(()=>{setPages(1)},[current,only,kind])
  const articles=data?.articles||[],reviewing=open?.kind==='review'&&articles.some(a=>a.id===open.id)?open.id:''
  return <div className="sc-work ra rp" id="mes-annonces">
  {reviewing&&<Shown key={reviewing}><Review id={reviewing} onClose={()=>setOpen(null)} onDone={text=>reviewed(reviewing,text)}/></Shown>}
  <section aria-label="Mes annonces">
    <div className="rc-bar"><h2>Mes annonces · {made.total}</h2><p>Faites à partir de leurs ventes.</p><Stages counts={made.counts} current={current} onPick={onStage}/></div>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {/* Les cinq étapes restent montées : passer de l'une à l'autre est immédiat, et un formulaire ouvert le reste. */}
    {stages.map(s=>{
      const list=made.rows[s],people=stageAccounts(list),chosen=current&&people.some(p=>p.id===only)?only:''
      const rows=list.filter(a=>!chosen||accountOf(a)?.id===chosen)
      // « À faire » est rangé par geste, un bouton par groupe. Les lignes montrées suivent l'ordre des groupes.
      const groups=s==='todo'?todoGroups(rows,photos):null,ordered=groups?groups.flatMap(g=>g.rows):rows,shown=ordered.slice(0,s===current?pages*pageSize:glance)
      const line=a=><Row key={a.id} article={a} accounts={data.accounts||[]} photos={photos} run={run} busy={busy} open={open} setOpen={setOpen} shoot={shoot}/>
      const seen=current?s===current:list.length>0||!made.total&&s==='todo'
      return <div key={s} className="rb-stage" hidden={!seen} data-stage={s}>
        <div className="rb-head"><div><h3>{stageNames[s]} · {list.length}</h3><p className="ra-note">{made.total?list.length?stageHelp[s]:stageEmpty[s]:'Aucune annonce pour l’instant : lance une répartition, ou clique sur « Poster » sous une vente d’un concurrent.'}</p></div>
          {current&&people.length>1&&<label className="rs-size"><span>Compte</span><select value={chosen} onChange={e=>setOnly(e.target.value)}><option value="">Tous les comptes ({list.length})</option>{people.map(p=><option key={p.id} value={p.id}>{p.login} ({p.n})</option>)}</select></label>}</div>
        {groups?groups.map(g=>{
          const lines=shown.filter(a=>g.rows.includes(a)),going=busy.id==='group:'+g.key,many=g.rows.length>1
          // Photos : le choix ChatGPT ou Muse est ici, avec le nombre d'images du groupe. Muse ne paie jamais plus que son plafond.
          const images=g.key==='photos'?g.rows.reduce((n,a)=>n+shotsOf(a.fields.drop?.source),0):0,tooMany=shoot.muse&&images>shoot.images
          const plan=g.key==='send'?resendPlan(g.rows,{accounts:data.accounts||[],articles}):null
          return <div key={g.key} className="rb-group" data-group={g.key}>
            <div className="rb-ghead"><div><h4>{todoNames[g.key]} · {g.rows.length}</h4><p className="ra-note">{todoHelp[g.key]}</p></div>
              {going?<p className="rb-going" role="status"><span>{busy.label}</span><button type="button" onClick={()=>{halt.current=true}}>Arrêter après celle-ci</button></p>
                :g.key==='photos'&&many?<button type="button" className="sc-primary" disabled={!!busy.id||!shoot.able||tooMany} onClick={()=>photosAll(g.rows)}>Créer les photos des {g.rows.length}</button>
                :g.key==='recover'&&many?<button type="button" className="sc-primary" disabled={!!busy.id||!photos.usable} onClick={()=>recoverAll(g.rows)}>Récupérer les photos des {g.rows.length}</button>
                :plan&&plan.send.length>1?<button type="button" className="sc-primary" disabled={!!busy.id} onClick={()=>sendAll(plan.send)}>Programmer les {plan.send.length}</button>:null}</div>
            {g.key==='photos'&&<EngineChoice shoot={shoot} images={many?images:0} disabled={!!busy.id}/>}
            {g.key==='photos'&&shoot.problem&&<p className="sc-error" role="status">{shoot.problem}</p>}
            {g.key==='photos'&&many&&tooMany&&!shoot.problem&&<p className="sc-error" role="status">Muse peut faire {plural(shoot.images,'image','images')} de plus aujourd’hui, pas {images}. Passe à ChatGPT, ou lance-les une par une.</p>}
            {g.key==='photos'&&many&&!shoot.muse&&<p className="ra-note">Pendant la création, garde cet onglet affiché à l’écran : en arrière-plan, le navigateur l’endort et les photos n’arrivent plus.</p>}
            {plan&&plan.send.length>1&&<p className="ra-note">Départs : {daysText(plan.send)}. Un compte sans place aujourd’hui reçoit les siennes demain matin{plan.left.length?' ; '+plural(plan.left.length,'annonce sans compte reste','annonces sans compte restent')+' à programmer une par une':''}.</p>}
            {lines.length>0&&<ul className="rp-rows rb-rows">{lines.map(line)}</ul>}
          </div>})
          :shown.length>0&&<ul className="rp-rows rb-rows">{shown.map(line)}</ul>}
        {rows.length>shown.length&&<p className="rb-next"><button type="button" onClick={()=>current?setPages(pages+1):onStage(s)}>{current?'Voir les '+Math.min(pageSize,rows.length-shown.length)+' suivantes':'Voir les '+rows.length}</button> <small>{shown.length} sur {rows.length}</small></p>}
      </div>})}
  </section></div>
}
