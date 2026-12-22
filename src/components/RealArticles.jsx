import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {act,query,formatDate,formatMoney} from '../lib/scalency'
import {uploadListingPhoto} from '../lib/api'
import {clothingSizeSuggestions,listingSizes,MAX_LISTING_PHOTOS,validateListingPhoto} from '../lib/listingStudio'
import {listingColors} from '../lib/scalencyQuick'
import {parcelSizes,realConditions} from '../lib/realArticles'
import {movePhoto} from '../lib/photoOrder'
import {categoryIndex} from '../lib/categoryPicker'
import PhotoOrderControls from './PhotoOrderControls'
import ListingCategoryPicker from './ListingCategoryPicker'
import '../scalency.css'
import './RealArticles.css'

const blank={what:'',brand:'',condition:'',size:'M',price:'',colors:[],notes:'',parcel:'Petit',location:''}
const stateText={draft:'À relire',preparing:'Envoi en cours',scheduled:'Chez Scalency, en attente',published:'En ligne',attention:'À vérifier'}
const plural=(n,word)=>n+' '+word+(n>1?'s':'')
function Field({label,children,wide}){return <label className={'sc-field'+(wide?' ra-wide':'')}><span>{label}</span>{children}</label>}
function Colors({value,onChange}){
  return <div className="sc-field ra-wide"><span>Couleur (2 au maximum)</span><span className="sc-colors">{listingColors.map(c=><label key={c.id}><input type="checkbox" checked={value.includes(c.id)}
    disabled={!value.includes(c.id)&&value.length>=2} onChange={e=>onChange(e.target.checked?[...value,c.id]:value.filter(id=>id!==c.id))}/>{c.title}</label>)}</span></div>
}
const conditionChoices=<><option value="">Choisir l’état réel</option>{realConditions.map(c=><option key={c}>{c}</option>)}</>

// Demain à 18 h : proposé quand une annonce de ce compte est déjà partie aujourd'hui.
function tomorrow(){
  const d=new Date(Date.now()+86400000);d.setHours(18,0,0,0)
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
}

function Entry({account,onDone,onClose}){
  const [form,setForm]=useState(blank),[photos,setPhotos]=useState([]),[busy,setBusy]=useState(''),[error,setError]=useState('')
  const id=useRef(crypto.randomUUID()),urls=useRef([])
  useEffect(()=>()=>urls.current.forEach(URL.revokeObjectURL),[])
  const set=(key,value)=>setForm(f=>({...f,[key]:value}))
  function add(files){
    setError('')
    const next=[]
    for(const file of files){
      try{validateListingPhoto(file)}catch(e){setError(e.message);continue}
      if(photos.length+next.length>=MAX_LISTING_PHOTOS){setError('Maximum '+MAX_LISTING_PHOTOS+' photos.');break}
      const url=URL.createObjectURL(file);urls.current.push(url);next.push({file,url})
    }
    setPhotos(old=>[...old,...next])
  }
  async function submit(event){
    event.preventDefault()
    if(busy)return
    setError('')
    try{
      // Une photo déjà envoyée n'est pas renvoyée si la suite échoue.
      const sent=photos.slice()
      for(let i=0;i<sent.length;i++){
        if(sent[i].uploaded)continue
        setBusy('Photo '+(i+1)+' sur '+sent.length+'…')
        sent[i]={...sent[i],uploaded:await uploadListingPhoto(sent[i].file)};setPhotos(sent.slice())
      }
      setBusy('Écriture de l’annonce…')
      const row=await act('real-create',{id:id.current,account:account.id,...form,color_ids:form.colors,photos:sent.map(p=>p.uploaded)})
      onDone(row.id)
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  return <section className="sc-panel ra-form" aria-label="Nouvel article réel"><div className="sc-title"><h2>Nouvel article pour {account.login}</h2><button type="button" onClick={onClose} disabled={!!busy}>Fermer</button></div>
    <form onSubmit={submit}><fieldset disabled={!!busy}>
      <Field label="Tes photos, la première sert de couverture" wide><input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={e=>{add([...e.target.files]);e.target.value=''}}/></Field>
      {photos.length>0&&<div className="sc-photos">{photos.map((p,i)=><div key={p.url} className="sc-photo"><span className="sc-photo-frame"><img src={p.url} alt={'Photo '+(i+1)}/>{i===0&&<small className="sc-photo-cover">Couverture</small>}</span>
        <PhotoOrderControls className="sc-photo-actions" index={i} count={photos.length} onMove={to=>setPhotos(list=>movePhoto(list,i,to))} onRemove={()=>setPhotos(list=>list.filter(x=>x.url!==p.url))}/></div>)}</div>}
      <div className="ra-grid">
        <Field label="C’est quoi ?"><input required minLength={3} maxLength={80} value={form.what} onChange={e=>set('what',e.target.value)} placeholder="Robe longue fleurie"/></Field>
        <Field label="Marque écrite sur l’étiquette"><input maxLength={50} value={form.brand} onChange={e=>set('brand',e.target.value)} placeholder="Vide = sans marque"/></Field>
        <Field label="État réel"><select required value={form.condition} onChange={e=>set('condition',e.target.value)}>{conditionChoices}</select></Field>
        <Field label="Taille sur l’étiquette"><input required maxLength={80} list="ra-sizes" value={form.size} onChange={e=>set('size',e.target.value)}/><datalist id="ra-sizes">{clothingSizeSuggestions.map(s=><option key={s} value={s}/>)}</datalist></Field>
        <Field label="Prix (€)"><input required type="number" min=".5" max="99999" step=".01" inputMode="decimal" value={form.price} onChange={e=>set('price',e.target.value)}/></Field>
        <Field label="Taille du colis"><select value={form.parcel} onChange={e=>set('parcel',e.target.value)}>{parcelSizes.map(p=><option key={p}>{p}</option>)}</select></Field>
        <Colors value={form.colors} onChange={colors=>set('colors',colors)}/>
        <Field label="Détails à dire à l’acheteur (défaut, mesures…)" wide><textarea rows={3} maxLength={600} value={form.notes} onChange={e=>set('notes',e.target.value)} placeholder="Portée deux fois, petite trace à l’intérieur"/></Field>
        <Field label="Où est-il rangé chez toi ? (facultatif)"><input maxLength={120} value={form.location} onChange={e=>set('location',e.target.value)} placeholder="B12"/></Field>
      </div>
      {error&&<p className="sc-error" role="alert">{error}</p>}
      <button className="sc-primary" disabled={!photos.length}>{busy||'Écrire l’annonce'}</button>
      {!photos.length&&<p className="ra-note">Ajoute au moins une photo.</p>}
    </fieldset></form></section>
}

function Review({id,account,onDone,onClose}){
  const [row,setRow]=useState(null),[fields,setFields]=useState(null),[options,setOptions]=useState(null),[cats,setCats]=useState(null)
  const [missing,setMissing]=useState([]),[dirty,setDirty]=useState(false),[date,setDate]=useState(()=>account?.today?tomorrow():''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const index=useMemo(()=>categoryIndex(cats||[]),[cats]),gate=useRef(false)
  useEffect(()=>{
    let live=true
    query('real-article',{id}).then(r=>{if(live){setRow(r);setFields(r.fields);setMissing(r.missing)}}).catch(e=>{if(live)setError(e.message)})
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
    const saved=await act('real-save',{id,version:row.version,fields})
    setRow(r=>({...r,...saved,urls:r.urls}));setFields(saved.fields);setMissing(saved.missing);setDirty(false)
    return saved
  }
  const send=()=>run('Envoi à Scalency…',async()=>{
    const saved=await save()
    if(saved.missing.length)throw Error('À compléter : '+saved.missing.join(', ')+'.')
    await act('real-send',{id,version:saved.version,schedule:date?new Date(date).toISOString():null})
    onDone(date?'Annonce programmée chez Scalency.':'Annonce envoyée à Scalency.')
  })
  const remove=()=>{if(window.confirm('Supprimer cette annonce préparée ?'))run('Suppression…',async()=>{await act('real-delete',{id,version:row.version});onDone('Annonce supprimée.')})}
  const sizes=listingSizes(options),full=account&&account.sent>=account.target
  return <section className="sc-panel ra-form" aria-label="Relire l’annonce"><div className="sc-title"><h2>Relire l’annonce{account?' de '+account.login:''}</h2><button type="button" disabled={!!busy} onClick={()=>{if(!dirty||window.confirm('Fermer sans enregistrer tes corrections ?'))onClose()}}>Fermer</button></div>
    {!fields?<p role="status">{error||'Chargement de l’annonce…'}</p>:<fieldset disabled={!!busy}>
      <div className="sc-photos">{row.urls?.map((url,i)=><img key={url} src={url} alt={'Photo '+(i+1)}/>)}</div>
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
        <Field label="Taille du colis"><select value={fields.real.parcel} onChange={e=>editReal({parcel:e.target.value})}>{parcelSizes.map(p=><option key={p}>{p}</option>)}</select></Field>
        {(options?.attributes||[]).filter(a=>a.required).map(a=><Field key={a.code} label={a.title}><select value={fields.item_attributes?.find(x=>x.code===a.code)?.ids[0]||''}
          onChange={e=>edit({item_attributes:[...(fields.item_attributes||[]).filter(x=>x.code!==a.code),...(e.target.value?[{code:a.code,ids:[Number(e.target.value)]}]:[])]})}><option value="">Choisir</option>{(a.options||[]).map(o=><option key={o.id} value={o.id}>{o.title}</option>)}</select></Field>)}
        <Colors value={fields.color_ids||[]} onChange={color_ids=>edit({color_ids})}/>
      </div>
      {missing.length>0&&<p className="sc-error" role="status">À compléter : {missing.join(', ')}.{dirty&&' Enregistre pour revérifier.'}</p>}
      {error&&<p className="sc-error" role="alert">{error}</p>}{notice&&<p className="sc-success" role="status">{notice}</p>}
      {full&&<p className="sc-error" role="status">Objectif atteint pour ce compte : {account.sent} sur {account.target}.</p>}
      <Field label="Départ (vide = tout de suite)"><input type="datetime-local" value={date} onChange={e=>setDate(e.target.value)}/></Field>
      <div className="sc-tools"><button type="button" className="sc-primary" disabled={full} onClick={send}>{busy||(date?'Programmer sur Scalency':'Publier avec Scalency')}</button>
        <button type="button" disabled={!dirty} onClick={()=>run('Enregistrement…',async()=>{await save();setNotice('Annonce enregistrée.')})}>Enregistrer</button>
        <button type="button" onClick={remove}>Supprimer</button></div>
    </fieldset>}</section>
}

export default function RealArticles(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[open,setOpen]=useState(null),[busy,setBusy]=useState('')
  const [pick,setPick]=useState(''),[target,setTarget]=useState(2),panel=useRef(null)
  const load=useCallback(()=>query('real-articles').then(r=>{setData(r);setError('')}).catch(e=>setError(e.message)),[])
  useEffect(()=>{
    load()
    const back=()=>{if(document.visibilityState==='visible')load()}
    document.addEventListener('visibilitychange',back)
    return ()=>document.removeEventListener('visibilitychange',back)
  },[load])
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
  const done=text=>{setOpen(null);if(text)setNotice(text);load()}
  const accounts=data?.accounts||[],articles=data?.articles||[],others=data?.others||[],fresh=others.filter(a=>a.fresh)
  const accountOf=id=>accounts.find(a=>a.id===id)
  const order={draft:0,attention:1,preparing:2,scheduled:3,published:4},rows=[...articles].sort((a,b)=>(order[a.state]??5)-(order[b.state]??5))
  return <main className="sc-work ra"><header><h1>Articles réels</h1><p>Un compte neuf ne reçoit aucune robe du catalogue : seulement les articles que tu lui donnes ici.</p></header>
    {error&&<p className="sc-error" role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>}{notice&&<p className="sc-success" role="status">{notice}</p>}
    {!data&&!error&&<p role="status">Chargement des comptes…</p>}
    {data&&<>
      <section className="sc-panel"><h2>Comptes neufs</h2>
        {!accounts.length&&<p className="ra-note">Aucun compte neuf pour l’instant. Un compte que tu relies à Scalency à partir de maintenant arrive ici tout seul.</p>}
        <ul className="ra-accounts">{accounts.map(a=><li key={a.id}>
          <div className="ra-name"><b>{a.login}</b><small>{a.blocked||(a.ready?'Prêt à passer en normal':a.day?'Jour '+a.day+' du démarrage':'Pas encore commencé')}</small></div>
          <div className="ra-count"><strong>{a.sent} sur {a.target}</strong><small>{plural(a.online,'annonce')} en ligne</small></div>
          <label className="ra-goal"><span>Objectif sur 2 jours</span><select value={a.target} disabled={!!busy} onChange={e=>start(a.id,'starter',Number(e.target.value))}><option value={2}>2 annonces</option><option value={3}>3 annonces</option></select></label>
          <div className="ra-actions"><button type="button" className={a.ready?'':'sc-primary'} disabled={!!a.blocked||a.sent>=a.target} onClick={()=>setOpen({kind:'new',id:a.id})}>Ajouter un article</button>
            <button type="button" className={a.ready?'sc-primary':''} disabled={busy===a.id} onClick={()=>finish(a)}>Passer en normal</button></div></li>)}</ul>
        {others.length>0&&<form className="ra-add" onSubmit={async e=>{e.preventDefault();const found=others.find(a=>a.id===pick);if(await start(pick,'starter',target))setNotice(found.login+' est coupé du catalogue.')}}>
          <Field label="Mettre un compte existant en compte neuf"><select required value={pick} onChange={e=>setPick(e.target.value)}><option value="">Choisir un compte</option>
            {fresh.length>0&&<optgroup label="Sans aucune annonce connue">{fresh.map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</optgroup>}
            <optgroup label="Autres comptes">{others.filter(a=>!a.fresh).map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</optgroup></select></Field>
          <Field label="Objectif sur 2 jours"><select value={target} onChange={e=>setTarget(Number(e.target.value))}><option value={2}>2 annonces</option><option value={3}>3 annonces</option></select></Field>
          <button disabled={!pick||!!busy}>Couper du catalogue</button></form>}
      </section>
      <div ref={panel} className="ra-panel">{open?.kind==='new'&&accountOf(open.id)&&<Entry key={key} account={accountOf(open.id)} onClose={()=>setOpen(null)} onDone={id=>{load();setOpen({kind:'review',id})}}/>}
        {open?.kind==='review'&&<Review key={key} id={open.id} account={accountOf(articles.find(r=>r.id===open.id)?.fields.account_id)} onClose={()=>done('')} onDone={done}/>}</div>
      {rows.length>0&&<section className="sc-panel"><h2>Mes articles</h2><ul className="ra-list">{rows.map(r=><li key={r.id}>
        {r.photo?<img className="sc-thumb" src={r.photo} alt="" loading="lazy"/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
        <div className="ra-name"><b>{r.fields.title}</b><small>{r.login} · {formatMoney(r.fields.price)} · {r.fields.real.condition}</small></div>
        <div className={'ra-state '+r.state}><span>{stateText[r.state]||r.state}</span><small>{r.state==='published'?formatDate(r.published_at):r.state==='scheduled'?formatDate(r.scheduled_at):r.message}</small></div>
        {r.state==='draft'?<button type="button" onClick={()=>setOpen({kind:'review',id:r.id})}>Relire et envoyer</button>:r.state==='attention'?<a href="#publication">Voir le suivi</a>:<span/>}</li>)}</ul></section>}
    </>}</main>
}
