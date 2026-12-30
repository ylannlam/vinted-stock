import {useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {act,formatMoney,query} from '../lib/scalency'
import {supplierPhoto} from '../lib/realArticles'
import {rivalPhotoCount} from '../lib/rivalPost'
import {startRivalPhotos} from '../lib/rivalPhotos'
import {postable,shownPrice,sourceOf,spreadDay,spreadIssue,spreadPlan,spreadSizes,stillOpen,validPrice} from '../lib/rivalSpread'
import '../scalency.css'
import './RealArticles.css'
import './RivalPost.css'

// « Répartir les articles » de l'onglet Concurrents : un seul bouton, comme dans le Catalogue. Le site choisit les articles
// vendus par les concurrents dont le robot est sûr, leur donne un compte Articles et une heure, puis crée chaque annonce et
// ses photos. Chaque annonce part seule sur Vinted dès que ses photos sont prêtes.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=d=>new Date(d).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}).replace(':',' h ')
const sizeKey='stock-vinted:rival-spread-size'
const savedSize=()=>{try{const n=Number(localStorage.getItem(sizeKey));return spreadSizes.includes(n)?n:10}catch{return 10}}

// Les comptes qui reçoivent des articles : une case par compte. Les autres restent des comptes Vêtements.
function Accounts({accounts,reload,close}){
  const [busy,setBusy]=useState(''),[error,setError]=useState('')
  async function set(a,kind){
    if(busy)return
    setBusy(a.id);setError('')
    try{await act('account-kind',{account:a.id,kind});await reload()}catch(e){setError(e.message)}finally{setBusy('')}
  }
  return <div className="rs-box" id="comptes-articles">
    <p className="ra-note">Coche les comptes qui reçoivent des articles. Un compte coché ne reçoit plus de robes du Catalogue ; les autres restent des comptes Vêtements.</p>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {accounts.length?<ul className="rs-accounts">{accounts.map(a=><li key={a.id}><label>
      <input type="checkbox" checked={a.kind==='articles'} disabled={!!busy} onChange={e=>set(a,e.target.checked?'articles':'clothes')}/>
      <span>{a.login}</span><small>{busy===a.id?'Enregistrement…':a.kind==='articles'?'Compte Articles':'Compte Vêtements'}</small></label></li>)}</ul>
      :<p className="ra-note">Aucun compte disponible : un compte neuf ou bloqué ne peut pas être choisi.</p>}
    <div className="sc-tools"><button type="button" onClick={close}>Fermer</button></div>
  </div>
}

const waitingRow={text:'En attente',state:''}
function Plan({inputs,photos,reload,say,close}){
  const [size,setSize]=useState(savedSize)
  const build=limit=>spreadPlan({groups:inputs.ready,accounts:inputs.accounts,prepared:inputs.articles,limit,window:inputs.window}).map(r=>({...r,price:shownPrice(r.item.price)}))
  const [rows,setRows]=useState(()=>build(size)),[progress,setProgress]=useState({}),[running,setRunning]=useState(false),[done,setDone]=useState(false)
  const gate=useRef(false),stop=useRef(false),ids=useRef(new Map()),[stopping,setStopping]=useState(false)
  const idOf=key=>{if(!ids.current.has(key))ids.current.set(key,crypto.randomUUID());return ids.current.get(key)}
  const issue=spreadIssue(inputs),wrong=rows.some(r=>!validPrice(r.price)),left=rows.filter(r=>progress[r.key]?.state!=='ok')
  const resize=n=>{setSize(n);try{localStorage.setItem(sizeKey,String(n))}catch{}setRows(build(n))}
  async function launch(){
    if(gate.current||!left.length||wrong||!photos.usable)return
    gate.current=true;stop.current=false;setRunning(true);setStopping(false);say('')
    let made=0,failed=0
    for(const row of left){
      if(stop.current)break
      const note=(text,state='run')=>setProgress(p=>({...p,[row.key]:{text,state}}))
      const item=row.item
      try{
        note('Écriture du titre et de la description…')
        const text=await catalogRequest('POST',{action:'rival-text',title:item.title,description:item.description||'',category:(item.category||[]).join(' › '),color:item.color||'',condition:item.condition||''})
        note('Création de l’annonce…')
        const article=await act('drop-create',{id:idOf(row.key),sale:String(item.id),title:text.title,description:text.description,price:row.price.trim().replace(',','.'),condition:text.condition,
          catalog_id:item.category_id||'',color:item.color||'',temu:item.temu?.url||'',cost:item.temu?.price>0?item.temu.price:0,source:sourceOf(item),plan:{account:row.account,at:row.at.toISOString()}})
        note('Envoi à ChatGPT…')
        try{await startRivalPhotos(article);note('Photos en cours dans ChatGPT','ok');made++}
        // L'extension ne répond plus : inutile de créer les annonces suivantes sans leurs photos.
        catch(e){note('Annonce créée, mais ses photos n’ont pas pu être lancées : '+e.message,'bad');failed++;stop.current=true}
      }catch(e){note(e.message||'Échec.','bad');failed++}
    }
    await reload().catch(()=>{})
    gate.current=false;setRunning(false);setDone(true)
    const sent=plural(made,'annonce créée','annonces créées')
    if(made&&!failed&&!stop.current){say(sent+'. ChatGPT crée leurs photos : chaque annonce part seule sur son compte dès que ses photos sont prêtes.');close()}
    else if(made)say(sent+'. Regarde la liste : certaines lignes n’ont pas abouti.')
  }
  const day=inputs.window.today?'aujourd’hui':'demain'
  return <div className="rs-box">
    <div className="rs-head"><h3>Répartition pour {day} · {plural(rows.length,'annonce','annonces')}</h3>
      <label className="rs-size"><span>Nombre d’annonces</span><select value={size} disabled={running||done} onChange={e=>resize(Number(e.target.value))}>{spreadSizes.map(n=><option key={n} value={n}>{n}</option>)}</select></label></div>
    {issue&&<p className="sc-error" role="alert">{issue}</p>}
    {!issue&&!rows.length&&<p className="ra-note">Rien à répartir : tous les articles sûrs sont déjà préparés sur tes comptes.</p>}
    {rows.length>0&&<ul className="rs-rows">{rows.map(r=>{
      const state=progress[r.key]||(running?waitingRow:null),temu=supplierPhoto(r.item.temu?.image||''),sold=sourceOf(r.item).sold[0]
      return <li key={r.key}>
        <span className="rs-shots">{sold?<img src={sold} alt="Photo de l’annonce vendue" referrerPolicy="no-referrer" loading="lazy"/>:<i/>}{temu?<img src={temu} alt="Photo du produit chez le fournisseur" referrerPolicy="no-referrer" loading="lazy"/>:<i/>}</span>
        <div className="ra-name"><b>{r.item.title}</b>
          <small>{r.group.items.length>1?'Vendu '+r.group.items.length+' fois':'Vendu 1 fois'}{r.item.temu?.price>0&&' · acheté '+formatMoney(r.item.temu.price)+' sur '+(r.item.temu.shop==='shein'?'SHEIN':'Temu')}</small></div>
        <label className="rs-price"><span>Prix (€)</span><input value={r.price} disabled={running||!!progress[r.key]} inputMode="decimal" aria-invalid={!validPrice(r.price)} aria-label={'Prix de vente de '+r.item.title}
          onChange={e=>setRows(list=>list.map(x=>x.key===r.key?{...x,price:e.target.value}:x))}/></label>
        <div className="rs-where"><b>{r.login}</b><small>{day} à {hour(r.at)}</small></div>
        {state?<span className={'rs-state '+(state.state==='ok'?'ok':state.state==='bad'?'bad':'')} role="status">{state.text}</span>
          :<button type="button" className="ra-link" aria-label={'Retirer '+r.item.title+' de la répartition'} onClick={()=>setRows(list=>list.filter(x=>x.key!==r.key))}>Retirer</button>}
      </li>})}</ul>}
    {rows.length>0&&!done&&<p className="ra-note">Chaque annonce utilise {rivalPhotoCount} images de ton quota ChatGPT, soit {left.length*rivalPhotoCount} images en tout. Dès que ses photos sont prêtes, l’annonce part seule sur son compte à l’heure indiquée. Garde le site ouvert sur ce PC pendant la création des photos.</p>}
    {inputs.unsure>0&&!running&&!done&&<p className="ra-note">{plural(inputs.unsure,'autre article est laissé','autres articles sont laissés')} de côté : le robot hésite sur le produit. Vérifie-les et poste-les avec le bouton « Poster ».</p>}
    {!photos.usable&&<p className="sc-error" role="status">{photos.extension?'L’extension photo de ce navigateur est trop ancienne ('+photos.extension+') : mets-la à jour depuis la page Préparation.':'L’extension photo pour ChatGPT n’est pas détectée ici : ouvre le site dans le navigateur où elle est installée pour lancer la répartition.'}</p>}
    {wrong&&<p className="sc-error" role="alert">Indique un prix pour chaque annonce, par exemple 24,90.</p>}
    <div className="sc-tools">
      {!done&&<button type="button" className="sc-primary" disabled={running||!left.length||wrong||!photos.usable||!!issue} onClick={launch}>{running?'Répartition en cours…':'Lancer la répartition ('+plural(left.length,'annonce','annonces')+')'}</button>}
      {running?<button type="button" disabled={stopping} onClick={()=>{stop.current=true;setStopping(true)}}>{stopping?'Arrêt après l’annonce en cours…':'Arrêter'}</button>
        :<button type="button" onClick={close}>{done?'Fermer':'Annuler'}</button>}
    </div>
  </div>
}

export default function RivalSpread({prepared,photos,reload,say}){
  const [open,setOpen]=useState(''),[inputs,setInputs]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[groups,setGroups]=useState(null)
  const asked=useRef(0)
  if(!prepared)return null
  const accounts=prepared.accounts||[],mine=accounts.filter(a=>a.kind==='articles'),places=mine.reduce((n,a)=>n+(a.free||0),0),known=mine.some(a=>a.free!==null)
  async function plan(){
    if(loading)return
    const turn=++asked.current,window=spreadDay(new Date())
    setLoading(true);setError('');setOpen('')
    try{
      const [rivals,drop]=await Promise.all([catalogRequest('GET',undefined,'?view=rivals&period=month'),query('drop-articles',{day:window.day})])
      if(turn!==asked.current)return
      const found=postable(rivals.accounts)
      setGroups(found.ready);setInputs({...found,accounts:drop.accounts||[],articles:drop.articles||[],window});setOpen('plan')
    }catch(e){if(turn===asked.current)setError(e.message||'Répartition indisponible. Réessaie.')}finally{if(turn===asked.current)setLoading(false)}
  }
  // Connu après une première liste : les articles sûrs sur 30 jours de ventes, moins ceux déjà préparés sur 2 comptes.
  const count=groups?stillOpen(groups,prepared.articles).length:null
  const summary=[count===null?'':plural(count,'article sûr à poster','articles sûrs à poster'),plural(mine.length,'compte Articles','comptes Articles'),
    mine.length?known?plural(places,'place aujourd’hui','places aujourd’hui'):'places du jour indisponibles':''].filter(Boolean).join(' · ')
  return <div className="sc-work ra rp rs"><section className="sc-panel" aria-label="Répartir les articles">
    <div className="rs-top"><div><h2>Répartir les articles</h2><p className="rs-sum" role="status">{summary}</p></div>
      <div className="sc-tools">
        <button type="button" className={mine.length?'sc-primary':''} disabled={loading||open==='plan'||!mine.length} onClick={plan}>{loading?'Préparation de la liste…':'Répartir sur tous les comptes'}</button>
        <button type="button" className={mine.length?'':'sc-primary'} aria-expanded={open==='accounts'} aria-controls="comptes-articles" disabled={open==='plan'} onClick={()=>setOpen(open==='accounts'?'':'accounts')}>Comptes Articles ({mine.length})</button>
      </div></div>
    {!mine.length&&open!=='accounts'&&<p className="ra-note">Pour commencer, choisis les comptes qui reçoivent des articles : bouton « Comptes Articles ».</p>}
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {open==='accounts'&&<Accounts accounts={accounts} reload={reload} close={()=>setOpen('')}/>}
    {open==='plan'&&inputs&&<Plan key={inputs.window.day+inputs.ready.length+inputs.articles.length} inputs={inputs} photos={photos} reload={reload} say={say} close={()=>setOpen('')}/>}
  </section></div>
}
