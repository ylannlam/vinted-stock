import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {act,formatDate,formatMoney} from '../lib/scalency'
import {dropLink,dropSource,supplierPhoto} from '../lib/realArticles'
import {rivalFilesIssue,rivalPhase,rivalPhotoCount} from '../lib/rivalPost'
import {accountOf,board,daysOnline,firstStage,gainOf,slow,stageAccounts,stageEmpty,stageHelp,stageNames,stages} from '../lib/rivalBoard'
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
        written.current=await catalogRequest('POST',{action:'rival-text',title:item.title,description:item.description||'',category:(item.category||[]).join(' › '),color:item.color||'',condition:item.condition||'',size:String(item.size||'').trim(),sale:String(item.id)})
      }
      const text=written.current
      setStep('Création de l’annonce…')
      const article=await act('drop-create',{id:id.current,sale:String(item.id),sold:String(item.title||'').slice(0,200),title:text.title,description:text.description,price:amountText.trim().replace(',','.'),condition:text.condition,
        catalog_id:item.category_id||'',color:item.color||'',temu:item.temu?.url||'',cost:cost||0,source,...(item.size?{size:String(item.size).trim()}:{}),...(item.clothes===true?{clothes:true}:{})})
      let note='« '+article.fields.title+' » est dans « Mes annonces ».'
      if(!shoot.able)note+=' '+(shoot.muse?shoot.problem||'Lance ses photos depuis la liste.':photos.extension?'L’extension photo est trop ancienne : mets-la à jour, puis lance les photos.':'Lance ses photos depuis le navigateur où l’extension ChatGPT est installée.')
      else{
        setStep('Envoi à '+shoot.name+'…')
        try{await startRivalPhotos(article);note+=' '+shoot.name+' crée ses '+rivalPhotoCount+' photos : elles arrivent toutes seules sur l’annonce.'}
        catch(e){note+=' Mais ses photos n’ont pas pu être lancées : '+e.message}
      }
      onDone(note)
    }catch(e){setError(e.message)}finally{gate.current=false;setStep('')}
  }
  return <div className="sc-work ra rp rp-post" ref={panel}><section className="sc-panel ra-form" aria-label="Poster cet article">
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
        <li>L’annonce attend dans « Mes annonces », étape « À faire » : tu la relis, puis tu choisis le compte. Rien ne part sur Vinted avant.</li></ol>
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
    {!fitting.length&&<p className="ra-note">{clothes?'Aucun compte Vêtements disponible.':'Aucun compte Articles disponible : coche tes comptes dans « Comptes Articles », en haut de la page.'} Un compte neuf ne reçoit que des articles réels.</p>}
    <p className="ra-note">Scalency doit être ouvert sur ton PC à cette heure.</p></form>
}
function RedoForm({article:a,working,redo,shoot}){
  const [temu,setTemu]=useState(a.fields.drop?.source?.temu||''),typed=temu.trim(),wrong=!!typed&&!supplierPhoto(typed)
  return <form className="rp-inline" onSubmit={e=>{e.preventDefault();if(!wrong)redo(typed)}}>
    <label className="sc-field"><span>Adresse de la photo du produit</span><input value={temu} onChange={e=>setTemu(e.target.value)} placeholder="https://img.kwcdn.com/product/…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={wrong}/></label>
    <EngineChoice shoot={shoot} disabled={working}/>
    <button className="sc-primary" disabled={wrong||working||!shoot.able}>Refaire les {rivalPhotoCount} photos</button>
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
    return shoot.name+' crée les '+rivalPhotoCount+' photos de '+title+'.'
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
  // Chaque geste possible ; le premier utile est le bouton principal, les autres sont rangés dans « Autres actions ».
  const acts=draft?[
    can.includes('start')&&{key:'start',lead:true,node:<button type="button" disabled={working||!shoot.able} onClick={()=>run(a.id,'Envoi à '+shoot.name+'…',async()=>{await startRivalPhotos(a);return shoot.name+' crée les '+rivalPhotoCount+' photos de '+title+'.'})}>Créer les photos</button>},
    can.includes('recover')&&{key:'recover',lead:true,node:<button type="button" disabled={working||!photos.usable} onClick={()=>run(a.id,'Reprise…',async()=>{await recoverRivalPhotos(a.id);return ''})}>Récupérer les photos</button>},
    a.ready&&!moving&&{key:'send',lead:!auto,node:<button type="button" disabled={working} aria-expanded={mine==='send'} onClick={()=>toggle('send')}>Programmer</button>},
    {key:'review',lead:!a.ready&&phase.kind==='done',node:<button type="button" disabled={working} onClick={()=>toggle('review')}>{a.ready?'Relire':'Compléter'}</button>},
    (can.includes('redo')||phase.kind==='done')&&{key:'redo',lead:phase.kind==='failed',node:<button type="button" disabled={working||!shoot.able} aria-expanded={mine==='redo'} onClick={()=>toggle('redo')}>Refaire les photos</button>},
    can.includes('cancel')&&{key:'cancel',node:<button type="button" disabled={working} onClick={()=>run(a.id,'Annulation…',async()=>{await cancelRivalPhotos(a.id);return 'Création des photos annulée.'})}>Annuler les photos</button>},
    can.includes('open')&&{key:'open',node:<a href={photos.states[a.id].url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>},
  ]:[
    a.checkable&&{key:'check',lead:true,node:<button type="button" disabled={working} onClick={check}>Vérifier chez Scalency</button>},
    a.returnable&&{key:'back',lead:true,node:<button type="button" disabled={working} onClick={giveBack}>Remettre à programmer</button>},
    a.movable&&{key:'move',lead:!a.lost,quiet:true,node:<button type="button" disabled={working} aria-expanded={mine==='move'} onClick={()=>toggle('move')}>Changer l’heure</button>},
    a.movable&&{key:'out',lead:!!a.lost,node:<button type="button" disabled={working} onClick={giveBack}>Retirer de la file</button>},
    a.state==='published'&&a.vinted_id&&{key:'vinted',lead:true,quiet:true,node:<a href={'https://www.vinted.fr/items/'+a.vinted_id} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>},
  ]
  // Vendue : il reste à la commander, le lien du produit passe donc devant.
  const shop=a.sold?dropLink(a.fields.drop?.temu):null
  const all=acts.filter(Boolean),first=all.find(x=>x.lead),rest=all.filter(x=>x!==first)
  const tone=label==='Départ annulé'?'warn':label==='Prête à programmer'||a.state==='published'?'ok':phase.kind==='failed'||phase.kind==='attention'||label==='À compléter'||a.state==='attention'||a.checkable||a.lost?'warn':''
  return <li className="rb-row">
    <Shots article={a}/>
    <div className="rb-what"><b>{a.fields.title}</b><small>{[formatMoney(a.fields.price),gain!==null?'marge '+formatMoney(gain):'',a.category].filter(Boolean).join(' · ')}</small></div>
    <div className="rb-where">{place?<><b>{place.login}</b>{when&&<small>{when}</small>}</>:<small>Compte à choisir</small>}</div>
    <div className={'rp-state '+tone} role="status"><span>{working?busy.label:label}</span>{detail&&<small>{detail}</small>}
      {auto&&<small className="rp-plan">Elle part seule sur son compte dès qu’elle est prête.</small>}
      {plan?.stopped&&!a.ready&&<small>Départ annulé : {plan.stopped}</small>}</div>
    <div className="rp-actions">
      {shop&&<span><a href={shop.url} target="_blank" rel="noreferrer">Voir sur {shop.name} ↗</a></span>}
      {first&&<span className={first.quiet?'':'rb-lead'}>{first.node}</span>}
      {rest.length>0&&<details className="rb-more"><summary>Autres actions</summary><div>{rest.map(x=><span key={x.key}>{x.node}</span>)}</div></details>}
      {draft&&<button type="button" className="ra-link" disabled={working} onClick={remove}>Supprimer</button>}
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
// Les cinq étapes en haut de l'onglet : combien d'annonces à chacune. Un clic ouvre la liste de l'étape.
export function Stages({counts,current,onPick}){
  return <nav className="rb-strip" aria-label="Mes annonces, par étape">{stages.map(s=><button type="button" key={s} className={s==='todo'&&counts[s]?'warn':''} aria-pressed={current===s} aria-label={stageNames[s]+' : '+counts[s]} onClick={()=>onPick(s)}>
    <strong>{counts[s]}</strong><span>{stageNames[s]}</span></button>)}</nav>
}
// Des photos sont arrivées : le crédit Muse affiché est relu.
const busyKey=data=>String((data?.articles||[]).filter(a=>a.count).length)
const pageSize=30
// « Mes annonces » : la liste d'une étape, compte par compte si besoin. kind : « articles » ou « clothes ».
export function Prepared({data,photos,reload,say,kind='articles',stage=''}){
  const shoot=usePhotoEngine(photos,busyKey(data))
  const [open,setOpen]=useState(null),[busy,setBusy]=useState({id:'',label:''}),[error,setError]=useState(''),gate=useRef(false)
  const [only,setOnly]=useState(''),[pages,setPages]=useState(1),tried=useRef(new Set())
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
  // Fin de relecture : la liste est relue ; si l'annonce y a été supprimée, sa création de photos est abandonnée aussi.
  async function reviewed(id,text){
    setOpen(null);if(text)say(text)
    const now=await reload()
    if(now&&!now.articles.some(a=>a.id===id))cancelRivalPhotos(id).catch(()=>{})
  }
  const made=board(data?.articles,photos,kind),current=stages.includes(stage)?stage:firstStage(made.counts)
  useEffect(()=>{setPages(1)},[current,only,kind])
  const articles=data?.articles||[],reviewing=open?.kind==='review'&&articles.some(a=>a.id===open.id)?open.id:''
  return <div className="sc-work ra rp" id="mes-annonces">
  {reviewing&&<Shown key={reviewing}><Review id={reviewing} onClose={()=>setOpen(null)} onDone={text=>reviewed(reviewing,text)}/></Shown>}
  <section className="sc-panel" aria-label="Mes annonces">
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {/* Les cinq étapes restent montées : passer de l'une à l'autre est immédiat, et un formulaire ouvert le reste. */}
    {stages.map(s=>{
      const list=made.rows[s],people=stageAccounts(list),chosen=people.some(p=>p.id===only)?only:''
      const rows=list.filter(a=>!chosen||accountOf(a)?.id===chosen),shown=rows.slice(0,(s===current?pages:1)*pageSize)
      // Le choix ChatGPT ou Muse n'apparaît que s'il sert : une annonce attend ses photos. Pour refaire des photos, il est dans le formulaire.
      const drafts=s==='todo'&&list.some(a=>a.state==='draft'&&!a.count)
      return <div key={s} hidden={s!==current} data-stage={s}>
        <div className="rb-head"><div><h2>{stageNames[s]} · {list.length}</h2><p className="ra-note">{made.total?list.length?stageHelp[s]:stageEmpty[s]:'Aucune annonce pour l’instant : lance une répartition, ou clique sur « Poster » sous une vente d’un concurrent.'}</p></div>
          {people.length>1&&<label className="rs-size"><span>Compte</span><select value={chosen} onChange={e=>setOnly(e.target.value)}><option value="">Tous les comptes ({list.length})</option>{people.map(p=><option key={p.id} value={p.id}>{p.login} ({p.n})</option>)}</select></label>}</div>
        {drafts&&<EngineChoice shoot={shoot} disabled={!!busy.id}/>}
        {drafts&&shoot.problem&&<p className="sc-error" role="status">{shoot.problem}</p>}
        {shown.length>0&&<ul className="rp-rows rb-rows">{shown.map(a=><Row key={a.id} article={a} accounts={data.accounts||[]} photos={photos} run={run} busy={busy} open={open} setOpen={setOpen} shoot={shoot}/>)}</ul>}
        {rows.length>shown.length&&<p className="rb-next"><button type="button" onClick={()=>setPages(pages+1)}>Voir les {Math.min(pageSize,rows.length-shown.length)} suivantes</button> <small>{shown.length} sur {rows.length}</small></p>}
      </div>})}
  </section></div>
}
