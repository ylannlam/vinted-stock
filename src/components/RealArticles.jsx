import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {act,query,formatDate,formatMoney} from '../lib/scalency'
import {listingSizes,MAX_LISTING_PHOTOS} from '../lib/listingStudio'
import {listingColors} from '../lib/scalencyQuick'
import {needing,realConditions,soonAt,spread,startSlots,waitingText} from '../lib/realArticles'
import {categoryIndex} from '../lib/categoryPicker'
import ListingCategoryPicker from './ListingCategoryPicker'
import {sendShot,ShotButtons,Shots} from './RealShots'
import '../scalency.css'
import './RealArticles.css'

const stateText={preparing:'Envoi en cours',scheduled:'Chez Scalency, en attente',published:'En ligne',attention:'À vérifier'}
const plural=(n,word)=>n+' '+word+(n>1?'s':'')
function Field({label,children,wide}){return <label className={'sc-field'+(wide?' ra-wide':'')}><span>{label}</span>{children}</label>}
function Colors({value,onChange}){
  return <div className="sc-field ra-wide"><span>Couleur (2 au maximum)</span><span className="sc-colors">{listingColors.map(c=><label key={c.id}><input type="checkbox" checked={value.includes(c.id)}
    disabled={!value.includes(c.id)&&value.length>=2} onChange={e=>onChange(e.target.checked?[...value,c.id]:value.filter(id=>id!==c.id))}/>{c.title}</label>)}</span></div>
}
const conditionChoices=<><option value="">Choisir l’état réel</option>{realConditions.map(c=><option key={c}>{c}</option>)}</>

const local=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const hoursKey='real-hours'
const readHours=()=>{try{return JSON.parse(localStorage.getItem(hoursKey))||{}}catch{return {}}}

// Un compte, ou tous les comptes neufs d'un coup : les articles prêts, du plus ancien au plus récent, étalés sur les 2 jours.
// Tout reste modifiable avant l'envoi.
function Launch({onDone,onClose,...opened}){
  // Figés à l'ouverture : une actualisation de la page ne change pas ce qui est en cours d'envoi.
  const [{accounts,ready,all}]=useState(opened)
  const [rows,setRows]=useState(()=>{const hours=readHours();return spread(accounts,ready).flatMap(({account,articles})=>startSlots(account,hours).slice(0,articles.length)
    .map((s,i)=>({key:account.id+'/'+s.key,slot:s.key,account,n:account.sent+i+1,at:local(s.at),soon:!!s.soon,id:articles[i].id,sent:false,error:''})))})
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),gate=useRef(false)
  const [first]=accounts,change=(key,patch)=>setRows(list=>list.map(r=>r.key===key?{...r,...patch}:r))
  const article=id=>ready.find(a=>a.id===id),todo=rows.filter(r=>!r.sent&&r.id)
  const groups=accounts.map(account=>({account,rows:rows.filter(r=>r.account.id===account.id)})),served=groups.filter(g=>g.rows.length),short=accounts.reduce((n,a)=>n+a.target-a.sent,0)-rows.length
  const on=list=>all?' sur '+plural(new Set(list.map(r=>r.account.id)).size,'compte'):' pour '+first.login
  async function hold(seconds,progress){
    const until=Date.now()+(Math.min(75,seconds)+1)*1000
    for(let left;(left=until-Date.now())>0;){
      setBusy(progress+' · Scalency demande une pause, reprise dans '+Math.ceil(left/1000)+' s')
      await new Promise(resolve=>setTimeout(resolve,Math.min(1000,left)))
    }
  }
  async function launch(){
    if(gate.current)return
    gate.current=true;setError('');setRows(list=>list.map(r=>({...r,error:''})))
    const gone=rows.filter(r=>r.sent),total=gone.length+todo.length,stuck=new Map()
    let refused=0
    try{
      for(const row of todo){
        // Refusée sur un compte : la suite de ce compte attend, les autres comptes continuent. Trois refus de suite : tout s'arrête.
        if(stuck.has(row.account.id))continue
        if(refused>=3)break
        setBusy('Annonce '+(gone.length+1)+' sur '+total+'…')
        // Formulaire resté ouvert : le départ proposé est repoussé pour rester dans les 5 à 30 min.
        let at=row.at,version=article(row.id).version
        for(let pauses=0;;){
          if(row.soon&&new Date(at)-Date.now()<4*60000){at=local(soonAt());change(row.key,{at})}
          try{
            await act('real-send',{id:row.id,version,account:row.account.id,schedule:at?new Date(at).toISOString():null})
            gone.push(row);refused=0;change(row.key,{sent:true});break
          }catch(e){
            // Scalency limite les écritures par minute : rien n'est parti, l'article est intact. On attend le délai demandé, puis on reprend.
            if(e.retryAfterSeconds>0&&pauses<5){
              pauses++;await hold(e.retryAfterSeconds,gone.length+' sur '+total)
              version=await query('real-article',{id:row.id}).then(r=>r.version,()=>version)
              continue
            }
            stuck.set(row.account.id,e.message);refused++;change(row.key,{error:e.message});break
          }
        }
      }
      if(stuck.size){
        setError((gone.length?plural(gone.length,'annonce')+' déjà chez Scalency'+(all?on(gone):'')+'. ':'')+(all?'Refusé pour '+accounts.filter(a=>stuck.has(a.id)).map(a=>a.login).join(', ')+'.'+(refused>=3?' Envoi arrêté après 3 refus de suite.':''):[...stuck.values()][0]))
        return
      }
      // Heures habituelles : retenues seulement compte par compte, sinon le dernier compte de la liste les imposerait à tous.
      if(!all)try{localStorage.setItem(hoursKey,JSON.stringify({...readHours(),...Object.fromEntries(rows.filter(r=>r.at&&!r.soon).map(r=>[r.slot,r.at.slice(11,16)]))}))}catch{/* heures par défaut la prochaine fois */}
      onDone(plural(gone.length,'annonce')+(gone.length>1?' programmées':' programmée')+on(gone)+'.')
    }finally{gate.current=false;setBusy('')}
  }
  const title=all?'Répartir sur '+plural(served.length,'compte'):(first.sent?'Suite':'Démarrage')+' de '+first.login
  return <section className="sc-panel ra-form" aria-label={all?'Répartir les articles':'Lancer '+first.login}><div className="sc-title"><h2>{title}</h2><button type="button" onClick={()=>rows.some(r=>r.sent)?onDone(''):onClose()} disabled={!!busy}>Fermer</button></div>
    <fieldset disabled={!!busy}>{served.map(g=><div key={g.account.id} className={all?'ra-group':undefined}>{all&&<h3>{g.account.login}</h3>}<ol className="ra-launch">{g.rows.map(r=>{const a=article(r.id);return <li key={r.key}>
      {a?.photo?<img className="sc-thumb" src={a.photo} alt=""/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
      <label className="sc-field"><span>Annonce {r.n} sur {r.account.target}</span><select value={r.id} disabled={r.sent} onChange={e=>change(r.key,{id:e.target.value,error:''})}><option value="">Ne rien envoyer</option>
        {ready.filter(x=>x.id===r.id||!rows.some(o=>o.id===x.id)).map(x=><option key={x.id} value={x.id}>{x.fields.title} · {formatMoney(x.fields.price)}</option>)}</select>{a?.category&&<small>{a.category} · {a.fields.real.condition}</small>}{all&&r.error&&<small className="ra-why">{r.error}</small>}</label>
      {r.sent?<strong className="ra-sent">Chez Scalency</strong>:<label className="sc-field"><span>Départ (vide = tout de suite)</span><input type="datetime-local" value={r.at} onChange={e=>change(r.key,{at:e.target.value,soon:false})}/>{r.soon&&<small>Au hasard, dans 5 à 30 min</small>}</label>}</li>})}</ol></div>)}
      {short>0&&<p className="ra-note">Il manque {plural(short,'article')} prêt{short>1?'s':''} pour finir {all?'tous les comptes':'ce compte'}.{all&&served.length<groups.length&&' Rien pour l’instant pour '+groups.filter(g=>!g.rows.length).map(g=>g.account.login).join(', ')+'.'} <a href="#comptes/ajout">Ajouter un article</a></p>}
      {error&&<p className="sc-error" role="alert">{error}</p>}
      <button type="button" className="sc-primary" disabled={!todo.length} onClick={launch}>{busy||(todo.length?'Programmer '+plural(todo.length,'annonce')+(all?on(todo):''):'Aucun article choisi')}</button>
      {todo.length>5&&<p className="ra-note">Scalency accepte environ 5 annonces par minute : l’envoi fait des pauses et reprend tout seul. Garde cette page ouverte.</p>}
      <p className="ra-note">Scalency doit être ouvert sur ton PC à ces heures.</p></fieldset></section>
}

// Les annonces d'un compte encore en file chez Scalency : seule l'heure change, l'article et le compte restent.
function Move({login,onDone,onClose,...opened}){
  const [rows,setRows]=useState(()=>opened.waiting.map(a=>{const at=a.scheduled_at?local(new Date(a.scheduled_at)):'';return {id:a.id,title:a.fields.title,photo:a.photo,at,old:at,moved:null}}))
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),gate=useRef(false)
  const todo=rows.filter(r=>!r.moved&&r.at!==r.old),change=(id,patch)=>setRows(list=>list.map(r=>r.id===id?{...r,...patch}:r))
  const told=list=>list.map(r=>'« '+r.title+' » partira le '+formatDate(r.moved)+'.').join(' ')
  async function save(){
    if(gate.current)return
    gate.current=true;setError('');setBusy('Enregistrement…')
    const done=rows.filter(r=>r.moved)
    try{
      for(const r of todo){
        const {at}=await act('real-move',{id:r.id,schedule:r.at?new Date(r.at).toISOString():null})
        done.push({...r,moved:at});change(r.id,{moved:at})
      }
      onDone(told(done))
    }catch(e){setError((done.length?told(done)+' ':'')+e.message)}finally{gate.current=false;setBusy('')}
  }
  return <section className="sc-panel ra-form" aria-label={'Reprogrammer '+login}><div className="sc-title"><h2>Reprogrammer {login}</h2><button type="button" onClick={()=>rows.some(r=>r.moved)?onDone(''):onClose()} disabled={!!busy}>Fermer</button></div>
    <fieldset disabled={!!busy}><ol className="ra-launch">{rows.map(r=><li key={r.id}>
      {r.photo?<img className="sc-thumb" src={r.photo} alt=""/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
      <div className="ra-name"><b>{r.title}</b><small>Prévue le {formatDate(r.old)}</small></div>
      {r.moved?<strong className="ra-sent">Départ le {formatDate(r.moved)}</strong>:<label className="sc-field"><span>Nouveau départ (vide = tout de suite)</span><input type="datetime-local" value={r.at} onChange={e=>change(r.id,{at:e.target.value})}/></label>}</li>)}</ol>
      {error&&<p className="sc-error" role="alert">{error}</p>}
      <button type="button" className="sc-primary" disabled={!todo.length} onClick={save}>{busy||(todo.length?'Reprogrammer '+plural(todo.length,'annonce'):'Aucune heure changée')}</button>
      <p className="ra-note">Entre 00 h 30 et 07 h 45, Scalency repousse le départ au matin.</p></fieldset></section>
}

// Sert aussi aux annonces préparées depuis l'onglet Concurrents (articles Temu) : leur colis se choisit, et elles peuvent
// être corrigées avant que leurs photos soient arrivées.
export function Review({id,onDone,onClose}){
  const [row,setRow]=useState(null),[fields,setFields]=useState(null),[options,setOptions]=useState(null),[cats,setCats]=useState(null)
  const [missing,setMissing]=useState([]),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [shots,setShots]=useState([]),[moved,setMoved]=useState(false),chain=useRef(Promise.resolve())
  const index=useMemo(()=>categoryIndex(cats||[]),[cats]),gate=useRef(false)
  const editShots=change=>{setShots(change);setMoved(true);setDirty(true);setNotice('')}
  function addShots(files){
    const room=MAX_LISTING_PHOTOS-shots.length
    setError(files.length>room?'Maximum '+MAX_LISTING_PHOTOS+' photos par article.':'')
    for(const file of files.slice(0,room)){
      const key=crypto.randomUUID()
      editShots(list=>[...list,{key,wait:true}])
      chain.current=chain.current.then(()=>sendShot(file,id,patch=>setShots(list=>list.map(p=>p.key===key?{...p,...patch}:p))))
    }
  }
  const waiting=shots.some(p=>p.wait),wrong=shots.some(p=>p.error)
  useEffect(()=>{
    let live=true
    query('real-article',{id}).then(r=>{if(live){setRow(r);setFields(r.fields);setMissing(r.missing);setShots((r.paths||[]).map((path,i)=>({key:path,path,thumb:r.urls?.[i]})))}}).catch(e=>{if(live)setError(e.message)})
    query('catalog-tree').then(r=>{if(live)setCats(r.data||[])}).catch(()=>{if(live)setCats([])})
    return ()=>{live=false}
  },[id])
  const category=fields?.catalog_id
  useEffect(()=>{
    let live=true;setOptions(null)
    if(category)query('category',{id:category}).then(r=>{if(live)setOptions(r)}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[category])
  const edit=changes=>{setFields(f=>({...f,...changes}));setDirty(true);setNotice('')},editReal=changes=>edit({real:{...fields.real,...changes}})
  async function run(label,work){
    if(gate.current)return
    gate.current=true;setBusy(label);setError('')
    try{await work()}catch(e){setError(e.message)}finally{gate.current=false;setBusy('')}
  }
  async function save(){
    if(!dirty)return {...row,missing}
    const saved=await act('real-save',{id,version:row.version,fields,...(moved?{photos:shots.map(({path})=>({path}))}:{})})
    setRow(r=>({...r,...saved,urls:r.urls}));setFields(saved.fields);setMissing(saved.missing);setDirty(false);setMoved(false)
    return saved
  }
  const store=()=>run('Enregistrement…',async()=>{const saved=await save();onDone(saved.missing?.length?'Enregistré. Il manque encore : '+saved.missing.join(', ')+'.':'« '+saved.fields.title+' » est prêt à partir.')})
  const remove=()=>{if(window.confirm('Supprimer cette annonce préparée ?'))run('Suppression…',async()=>{await act('real-delete',{id,version:row.version});onDone('Annonce supprimée.')})}
  const sizes=listingSizes(options)
  return <section className="sc-panel ra-form" aria-label="Relire l’annonce"><div className="sc-title"><h2>Relire l’annonce</h2><button type="button" disabled={!!busy} onClick={()=>{if(!dirty||window.confirm('Fermer sans enregistrer tes corrections ?'))onClose()}}>Fermer</button></div>
    {!fields?<p role="status">{error||'Chargement de l’annonce…'}</p>:<fieldset disabled={!!busy}>
      <Shots photos={shots} onChange={editShots}/>{row.state==='draft'&&<ShotButtons onFiles={addShots}/>}
      <div className="ra-grid">
        <Field label="Titre" wide><input maxLength={100} value={fields.title} onChange={e=>edit({title:e.target.value})}/></Field>
        <Field label="Description" wide><textarea rows={8} maxLength={2000} value={fields.description} onChange={e=>edit({description:e.target.value})}/></Field>
        <div className="sc-field ra-wide"><span>Catégorie Vinted</span><ListingCategoryPicker index={index} loading={cats===null} value={fields.catalog_id}
          fallbackLabel={options?.catalog?.id===fields.catalog_id?options?.catalog?.title:''} onChange={catalog_id=>edit({catalog_id,size_id:null,status_id:null,package_size_id:null,item_attributes:[]})}/></div>
        <Field label="Taille Vinted"><select value={fields.size_id||''} disabled={!sizes.length} onChange={e=>{const size_id=Number(e.target.value)||null;edit({size_id,...(size_id?{size_text:sizes.find(s=>s.id===size_id).title.split('/')[0].trim()}:{})})}}>
          <option value="">{sizes.length?'Choisir':'Sans taille'}</option>{sizes.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></Field>
        <Field label="Prix (€)"><input type="number" min=".5" step=".01" inputMode="decimal" value={fields.price} onChange={e=>edit({price:e.target.value})}/></Field>
        <Field label="Marque"><input maxLength={50} value={fields.real.brand} placeholder="Sans marque" onChange={e=>editReal({brand:e.target.value})}/></Field>
        <Field label="État réel"><select value={fields.real.condition} onChange={e=>editReal({condition:e.target.value})}>{conditionChoices}</select></Field>
        {(options?.attributes||[]).filter(a=>a.required).map(a=><Field key={a.code} label={a.title}><select value={fields.item_attributes?.find(x=>x.code===a.code)?.ids[0]||''}
          onChange={e=>edit({item_attributes:[...(fields.item_attributes||[]).filter(x=>x.code!==a.code),...(e.target.value?[{code:a.code,ids:[Number(e.target.value)]}]:[])]})}><option value="">Choisir</option>{(a.options||[]).map(o=><option key={o.id} value={o.id}>{o.title}</option>)}</select></Field>)}
        {fields.drop&&options?.package_sizes?.length>0&&<Field label="Format du colis"><select value={fields.package_size_id||''} onChange={e=>edit({package_size_id:Number(e.target.value)||null})}>
          <option value="">Choisir</option>{options.package_sizes.map(p=><option key={p.id} value={p.id}>{p.title||p.name}</option>)}</select></Field>}
        <Colors value={fields.color_ids||[]} onChange={color_ids=>edit({color_ids})}/>
      </div>
      {missing.length>0&&<p className="sc-error" role="status">À compléter : {missing.join(', ')}.{dirty&&' Enregistre pour revérifier.'}</p>}
      {error&&<p className="sc-error" role="alert">{error}</p>}{notice&&<p className="sc-success" role="status">{notice}</p>}
      <div className="sc-tools"><button type="button" className="sc-primary" disabled={waiting||wrong||(!shots.length&&!(fields.drop&&!moved))} onClick={store}>{busy||(waiting?'Envoi des photos…':'Enregistrer')}</button>{wrong&&<span className="ra-note">Retire la photo refusée pour enregistrer.</span>}
        <button type="button" onClick={remove}>Supprimer</button></div>
    </fieldset>}</section>
}

export default function RealArticles({article=''}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[open,setOpen]=useState(()=>article?{kind:'review',id:article}:null),[busy,setBusy]=useState('')
  const [pick,setPick]=useState(''),[target,setTarget]=useState(2),panel=useRef(null),tried=useRef(new Set())
  const load=useCallback(()=>query('real-articles').then(r=>{setData(r);setError('')}).catch(e=>setError(e.message)),[])
  useEffect(()=>{
    load()
    const back=()=>{if(document.visibilityState==='visible')load()}
    document.addEventListener('visibilitychange',back)
    return ()=>document.removeEventListener('visibilitychange',back)
  },[load])
  // Un compte bloqué avant l'envoi : ses articles reviennent d'eux-mêmes, une seule tentative par article et par visite.
  useEffect(()=>{
    const lost=(data?.articles||[]).filter(a=>a.lost&&!a.fields.drop&&!tried.current.has(a.id))
    if(!lost.length)return
    lost.forEach(a=>tried.current.add(a.id))
    ;(async()=>{
      let back=0,failed=''
      for(const a of lost)try{await act('real-return',{id:a.id});back++}catch(e){failed=e.message}
      await load()
      if(back)setNotice(plural(back,'article')+(back>1?' sont revenus':' est revenu')+' dans la réserve : compte bloqué avant l’envoi.')
      if(failed)setError(failed)
    })()
  },[data,load])
  async function giveBack(a){
    setBusy(a.id);setNotice('');setError('')
    try{await act('real-return',{id:a.id});await load();setNotice('« '+a.fields.title+' » est revenu dans la réserve.')}catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function check(a){
    setBusy(a.id);setNotice('');setError('')
    try{
      const {found}=await act('real-check',{id:a.id});await load()
      setNotice('« '+a.fields.title+(found?' » est bien chez Scalency : son suivi reprend.':' » n’était jamais arrivé chez Scalency : il est revenu dans la réserve.'))
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  const key=open&&open.kind+open.id
  useEffect(()=>{if(key)panel.current?.scrollIntoView({block:'start',behavior:'smooth'})},[key])
  async function start(account,mode,goal){
    setBusy(account);setNotice('');setError('')
    try{await act('account-start',{account,mode,target:goal});await load();if(pick===account)setPick('');return true}catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function finish(account){
    const early=!account.ready&&' Il n’a pas fini son démarrage ('+account.online+' en ligne sur '+account.target+').'
    if(!window.confirm(account.login+' recevra les robes du catalogue comme les autres comptes.'+(early||'')+' Continuer ?'))return
    if(await start(account.id,'normal'))setNotice(account.login+' est passé en normal.')
  }
  // Un compte banni : un clic le sort de toutes les listes du site. Rien n'est touché chez Scalency ni sur Vinted.
  async function retire(account){
    if(!window.confirm('Retirer '+account.login+' de partout ?\n\nIl disparaît des comptes neufs, de la répartition, de la préparation et des alertes. Ses robes encore en attente de préparation sortent de la file.\n\nSes ventes et ses colis restent visibles, sa fiche reste dans l’onglet Comptes, et rien n’est touché chez Scalency ni sur Vinted.'))return
    setBusy(account.id);setNotice('');setError('')
    try{
      const {removed}=await act('account-retire',{account:account.id,retired:true});await load()
      setNotice(account.login+' est retiré de partout.'+(removed?' '+plural(removed,'robe')+' en attente '+(removed>1?'sont sorties':'est sortie')+' de la préparation.':''))
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function putBack(account){
    setBusy(account.id);setNotice('');setError('')
    try{await act('account-retire',{account:account.id,retired:false});await load();setNotice(account.login+' est de retour dans les listes.')}catch(e){setError(e.message)}finally{setBusy('')}
  }
  const done=text=>{setOpen(null);if(text)setNotice(text);load()}
  const retired=data?.retired||[]
  const accounts=data?.accounts||[],articles=data?.articles||[],others=data?.others||[],fresh=others.filter(a=>a.fresh)
  const accountOf=id=>accounts.find(a=>a.id===id)
  const waitingOf=id=>articles.filter(a=>a.state==='scheduled'&&a.movable&&!a.fields.drop&&a.fields.account_id===id).sort((a,b)=>String(a.scheduled_at).localeCompare(String(b.scheduled_at)))
  // Les annonces venues de l'onglet Concurrents (articles Temu) ne sont pas des articles réels : en préparation comme une fois parties, elles se suivent là-bas.
  const order={attention:1,preparing:2,scheduled:3,published:4},rows=articles.filter(a=>a.state!=='draft'&&!a.fields.drop).sort((a,b)=>(order[a.state]??5)-(order[b.state]??5))
  // Le plus ancien part en premier ; « à compléter » reste en tête pour ne pas être oublié.
  const stock=articles.filter(a=>a.state==='draft'&&!a.fields.drop).sort((a,b)=>Number(a.ready)-Number(b.ready)||a.updated_at.localeCompare(b.updated_at)),ready=stock.filter(a=>a.ready)
  const wanting=needing(accounts),needed=wanting.reduce((n,a)=>n+a.target-a.sent,0)
  return <main className="sc-work ra"><header><h1>Articles réels</h1><p>Un compte neuf ne reçoit aucune robe du catalogue : seulement tes articles réels.</p><a className="ra-new" href="#comptes/ajout">Ajouter un article</a></header>
    {error&&<p className="sc-error" role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>}{notice&&<p className="sc-success" role="status">{notice}</p>}
    {!data&&!error&&<p role="status">Chargement des comptes…</p>}
    {data&&<>
      {needed>ready.length&&<p className="sc-error" role="status">Réserve trop courte : {plural(needed,'annonce')} à poster sur tes comptes neufs, {ready.length} {ready.length>1?'articles prêts':'article prêt'}.</p>}
      <section className="sc-panel"><div className="sc-title ra-head"><h2>Comptes neufs</h2>{accounts.length>0&&<button type="button" className={wanting.length&&ready.length?'sc-primary':''} disabled={!!busy||!wanting.length||!ready.length} onClick={()=>setOpen({kind:'spread',id:''})}>
          {!wanting.length?'Aucun compte n’a besoin d’article':!ready.length?'Aucun article prêt à répartir':'Répartir sur tous les comptes'}</button>}</div>
        {!accounts.length&&<p className="ra-note">Aucun compte neuf pour l’instant. Un compte que tu relies à Scalency à partir de maintenant arrive ici tout seul.</p>}
        <ul className="ra-accounts">{accounts.map(a=><li key={a.id}>
          <div className="ra-name"><b>{a.login}</b><small>{a.blocked||(a.ready?'Prêt à passer en normal':a.day?'Jour '+a.day+' du démarrage':'Pas encore commencé')}</small></div>
          <div className="ra-count"><strong>{a.online} sur {a.target} en ligne</strong><small>{waitingText(a)}</small></div>
          <label className="ra-goal"><span>Objectif sur 2 jours</span><select value={a.target} disabled={!!busy} onChange={e=>start(a.id,'starter',Number(e.target.value))}><option value={2}>2 annonces</option><option value={3}>3 annonces</option></select></label>
          <div className="ra-actions">{a.banned?<button type="button" className="sc-primary" disabled={!!busy} onClick={()=>retire(a)}>{busy===a.id?'Retrait…':'Retirer de partout'}</button>
            :a.sent>=a.target&&waitingOf(a.id).length?<button type="button" onClick={()=>setOpen({kind:'move',id:a.id})}>Reprogrammer</button>
            :<button type="button" className={a.ready||wanting.length>1?'':'sc-primary'} disabled={!!a.blocked||a.sent>=a.target||!ready.length} onClick={()=>setOpen({kind:'launch',id:a.id})}>{a.sent?'Programmer la suite':'Lancer le démarrage'}</button>}
            <button type="button" className={a.ready&&!a.banned?'sc-primary':''} disabled={busy===a.id} onClick={()=>finish(a)}>Passer en normal</button></div></li>)}</ul>
        {retired.length>0&&<p className="ra-note ra-retired">{retired.length>1?'Comptes retirés de partout':'Compte retiré de partout'} : {retired.map((a,i)=><span key={a.id}>{i>0&&' · '}{a.login} <button type="button" className="ra-link" disabled={!!busy} onClick={()=>putBack(a)} aria-label={'Remettre '+a.login+' dans les listes'}>Remettre</button></span>)}</p>}
        {others.length>0&&<form className="ra-add" onSubmit={async e=>{e.preventDefault();const found=others.find(a=>a.id===pick);if(await start(pick,'starter',target))setNotice(found.login+' est coupé du catalogue.')}}>
          <Field label="Mettre un compte existant en compte neuf"><select required value={pick} onChange={e=>setPick(e.target.value)}><option value="">Choisir un compte</option>
            {fresh.length>0&&<optgroup label="Sans aucune annonce connue">{fresh.map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</optgroup>}
            <optgroup label="Autres comptes">{others.filter(a=>!a.fresh).map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</optgroup></select></Field>
          <Field label="Objectif sur 2 jours"><select value={target} onChange={e=>setTarget(Number(e.target.value))}><option value={2}>2 annonces</option><option value={3}>3 annonces</option></select></Field>
          <button disabled={!pick||!!busy}>Couper du catalogue</button></form>}
      </section>
      <div ref={panel} className="ra-panel">{open?.kind==='launch'&&accountOf(open.id)&&<Launch key={key} accounts={[accountOf(open.id)]} ready={ready} onClose={()=>setOpen(null)} onDone={done}/>}
        {open?.kind==='spread'&&<Launch key={key} all accounts={wanting} ready={ready} onClose={()=>setOpen(null)} onDone={done}/>}
        {open?.kind==='move'&&waitingOf(open.id).length>0&&<Move key={key} login={waitingOf(open.id)[0].login} waiting={waitingOf(open.id)} onClose={()=>setOpen(null)} onDone={done}/>}
        {open?.kind==='review'&&<Review key={key} id={open.id} onClose={()=>done('')} onDone={done}/>}</div>
      <section className="sc-panel"><h2>Réserve · {ready.length} {ready.length>1?'prêts':'prêt'}{stock.length>ready.length?', '+(stock.length-ready.length)+' à compléter':''}</h2>
        {!stock.length&&<p className="ra-note">Réserve vide. Ajoute tes articles depuis ton téléphone, ils attendront ici.</p>}
        <ul className="ra-list">{stock.map(r=><li key={r.id}>
          {r.photo?<img className="sc-thumb" src={r.photo} alt="" loading="lazy"/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
          <div className="ra-name"><b>{r.fields.title}</b><small>{formatMoney(r.fields.price)} · {r.fields.real.condition}{r.category?' · '+r.category:''}</small></div>
          <div className={'ra-state '+(r.ready?'published':'attention')}><span>{r.ready?'Prêt':'À compléter'}</span><small>{r.ready?r.message:(r.missing||['À relire']).join(', ')}</small></div>
          <button type="button" onClick={()=>setOpen({kind:'review',id:r.id})}>{r.ready?'Modifier':'Compléter'}</button></li>)}</ul></section>
      {rows.length>0&&<section className="sc-panel"><h2>Déjà partis</h2><ul className="ra-list">{rows.map(r=><li key={r.id}>
        {r.photo?<img className="sc-thumb" src={r.photo} alt="" loading="lazy"/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
        <div className="ra-name"><b>{r.fields.title}</b><small>{r.login} · {formatMoney(r.fields.price)} · {r.fields.real.condition}</small></div>
        <div className={'ra-state '+r.state}><span>{stateText[r.state]||r.state}</span><small>{r.state==='published'?formatDate(r.published_at):r.state==='scheduled'?formatDate(r.scheduled_at):r.message}</small></div>
        {r.checkable?<button type="button" disabled={busy===r.id} onClick={()=>check(r)}>{busy===r.id?'Vérification…':'Vérifier chez Scalency'}</button>:r.returnable?<button type="button" disabled={busy===r.id} onClick={()=>giveBack(r)}>Remettre en réserve</button>:r.state==='scheduled'&&r.movable?<button type="button" aria-label={'Reprogrammer '+r.fields.title} onClick={()=>setOpen({kind:'move',id:r.fields.account_id})}>Reprogrammer</button>:r.state==='attention'?<a href="#publication">Voir le suivi</a>:<span/>}</li>)}</ul></section>}
    </>}</main>
}
