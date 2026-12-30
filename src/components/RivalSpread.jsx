import {useEffect,useRef,useState} from 'react'
import {act,formatMoney} from '../lib/scalency'
import {supplierPhoto} from '../lib/realArticles'
import {rivalPhotoCount} from '../lib/rivalPost'
import {marginOf,marginSteps,myResults,sourceOf,spreadIssue,spreadRoom,spreadSizes,staleDays,stillOpen,validPrice,waitingCount,winnerSales} from '../lib/rivalSpread'
import {autoLast,autoOn,launchRows,planRows,readSpread,saveMargin,saveSize,savedSize,setAuto,withMargin} from '../lib/rivalLaunch'
import '../scalency.css'
import './RealArticles.css'
import './RivalPost.css'

// « Répartir » de l'onglet Concurrents : un seul bouton, comme dans le Catalogue. Le site choisit ce que les concurrents ont
// vendu et dont le robot est sûr, lui donne un compte et une heure, puis crée chaque annonce et ses photos. Chaque annonce
// part seule sur Vinted dès que ses photos sont prêtes. Deux côtés : les articles sur les comptes Articles, les vêtements
// sur les comptes Vêtements.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=d=>new Date(d).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}).replace(':',' h ')
const words={articles:{title:'Répartir les articles',one:'article',many:'articles',sure:['article sûr à poster','articles sûrs à poster'],accounts:['compte Articles','comptes Articles'],mine:'Mes articles postés'},
  clothes:{title:'Répartir les vêtements',one:'vêtement',many:'vêtements',sure:['vêtement sûr à poster','vêtements sûrs à poster'],accounts:['compte Vêtements','comptes Vêtements'],mine:'Mes vêtements postés'}}

// Le nombre d'annonces par jour d'un compte Articles : ce sont ces places que la répartition remplit.
function PerDay({a,reload}){
  const [text,setText]=useState(String(a.cap.limit)),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false)
  const valid=/^\d{1,2}$/.test(text.trim()),n=Number(text),changed=valid&&n!==a.cap.limit
  async function save(ev){
    ev.preventDefault()
    if(busy||!changed)return
    setBusy(true);setError('');setSaved(false)
    try{
      // Le compte garde son rythme (démarrage ou normal) : seul le nombre de ce rythme change.
      const starter=a.cap.mode==='starter'
      await act('cadence-save',{account:a.id,mode:a.cap.mode,starter:starter?n:a.cap.starter,normal:starter?a.cap.normal:n})
      setSaved(true)
      await reload().catch(()=>{})
    }catch(e){setError(e.message||'Enregistrement impossible. Réessaie.')}finally{setBusy(false)}
  }
  return <form className="rs-perday" onSubmit={save}>
    <input type="text" inputMode="numeric" maxLength={2} value={text} disabled={busy} aria-invalid={!valid} aria-label={'Annonces par jour de '+a.login} onChange={e=>{setText(e.target.value);setSaved(false);setError('')}}/>
    <em>par jour</em>
    {changed&&<button disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button>}
    {!valid&&<small role="alert">Un nombre de 0 à 99.</small>}
    {saved&&!changed&&valid&&<small role="status">Enregistré.</small>}
    {error&&<small role="alert">{error}</small>}
  </form>
}

// Les comptes qui reçoivent des articles : une case par compte. Les autres restent des comptes Vêtements.
function Accounts({accounts,reload,close}){
  const [busy,setBusy]=useState(''),[error,setError]=useState('')
  async function set(a,kind){
    if(busy)return
    setBusy(a.id);setError('')
    try{await act('account-kind',{account:a.id,kind});await reload()}catch(e){setError(e.message)}finally{setBusy('')}
  }
  return <div className="rs-box" id="comptes-articles">
    <p className="ra-note">Coche les comptes qui reçoivent des articles. Un compte coché ne reçoit plus de robes du Catalogue ; les autres restent des comptes Vêtements. Pour chaque compte coché, règle son nombre d’annonces par jour : « Répartir » remplit ces places.</p>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {accounts.length?<ul className="rs-accounts">{accounts.map(a=><li key={a.id}><label>
      <input type="checkbox" checked={a.kind==='articles'} disabled={!!busy} onChange={e=>set(a,e.target.checked?'articles':'clothes')}/>
      <span>{a.login}</span><small>{busy===a.id?'Enregistrement…':a.kind==='articles'?'Compte Articles':'Compte Vêtements'}</small></label>
      {a.kind==='articles'&&a.cap&&<PerDay a={a} reload={reload}/>}</li>)}</ul>
      :<p className="ra-note">Aucun compte disponible : un compte neuf ou bloqué ne peut pas être choisi.</p>}
    <div className="sc-tools"><button type="button" onClick={close}>Fermer</button></div>
  </div>
}

const waitingRow={text:'En attente',state:''}
function Plan({inputs,photos,reload,say,close,setMargin}){
  const kind=inputs.kind,w=words[kind]
  const [size,setSize]=useState(()=>savedSize(kind))
  const [rows,setRows]=useState(()=>planRows(inputs,size)),[progress,setProgress]=useState({}),[running,setRunning]=useState(false),[done,setDone]=useState(false)
  const gate=useRef(false),stop=useRef(false),ids=useRef(new Map()),[stopping,setStopping]=useState(false)
  const idOf=key=>{if(!ids.current.has(key))ids.current.set(key,crypto.randomUUID());return ids.current.get(key)}
  const issue=spreadIssue(inputs),loss=r=>{const m=marginOf(r.item,r.price);return m!==null&&m<=0}
  const wrong=rows.some(r=>!validPrice(r.price)),losing=!wrong&&rows.some(loss),left=rows.filter(r=>progress[r.key]?.state!=='ok')
  const resize=n=>{setSize(n);saveSize(kind,n);setRows(planRows(inputs,n))}
  async function launch(){
    if(gate.current||!left.length||wrong||losing||!photos.usable)return
    gate.current=true;stop.current=false;setRunning(true);setStopping(false);say('')
    const {made,failed,halted}=await launchRows(left,{kind,idOf,stopped:()=>stop.current,note:(row,text,state)=>setProgress(p=>({...p,[row.key]:{text,state}}))})
    await reload().catch(()=>{})
    gate.current=false;setRunning(false);setDone(true)
    const sent=plural(made,'annonce créée','annonces créées')
    if(made&&!failed&&!halted&&!stop.current){say(sent+'. ChatGPT crée leurs photos : chaque annonce part seule sur son compte dès que ses photos sont prêtes.');close()}
    else if(made)say(sent+'. Regarde la liste : certaines lignes n’ont pas abouti.')
  }
  const day=inputs.window.today?'aujourd’hui':'demain'
  const held=waitingCount(inputs.ready,inputs.articles)
  // Toutes les places demandées : ce qui empêche de les remplir est dit.
  const all=size===0&&!issue&&!running&&!done,fit=spreadRoom(inputs),short=all&&rows.length>0&&rows.length<fit.places
  // Un compte rempli jusqu'à la dernière heure de départ alors qu'il lui reste des places.
  const cut=all&&inputs.accounts.some(a=>a.kind===kind&&a.free>fit.room&&rows.filter(r=>r.account===a.id).length>=fit.room)
  return <div className="rs-box">
    <div className="rs-head"><h3>Répartition pour {day} · {plural(rows.length,'annonce','annonces')}</h3>
      <div className="rs-sets">
        <label className="rs-size"><span>Marge minimum</span><select value={inputs.margin} disabled={running||done} onChange={e=>setMargin(Number(e.target.value))}>{marginSteps.map(n=><option key={n} value={n}>{n?n+' €':'Aucune'}</option>)}</select></label>
        <label className="rs-size"><span>Nombre d’annonces</span><select value={size} disabled={running||done} onChange={e=>resize(Number(e.target.value))}>{spreadSizes.map(n=><option key={n} value={n}>{n||'Toutes les places'}</option>)}</select></label>
      </div></div>
    {issue&&<p className="sc-error" role="alert">{issue}</p>}
    {!issue&&!rows.length&&<p className="ra-note">Rien à répartir : tout ce qui est sûr est déjà en attente ou en ligne sur tes comptes.</p>}
    {rows.length>0&&<ul className="rs-rows">{rows.map(r=>{
      const state=progress[r.key]||(running?waitingRow:null),temu=supplierPhoto(r.item.temu?.image||''),sold=sourceOf(r.item).sold[0],margin=marginOf(r.item,r.price)
      return <li key={r.key}>
        <span className="rs-shots">{sold?<img src={sold} alt="Photo de l’annonce vendue" referrerPolicy="no-referrer" loading="lazy"/>:<i/>}{temu?<img src={temu} alt="Photo du produit chez le fournisseur" referrerPolicy="no-referrer" loading="lazy"/>:<i/>}</span>
        <div className="ra-name"><b>{r.item.title}</b>
          <small>{r.group.items.length>1?'Vendu '+r.group.items.length+' fois':'Vendu 1 fois'}{kind==='clothes'&&r.item.size?' · taille '+r.item.size:''}{r.item.temu?.price>0&&' · acheté '+formatMoney(r.item.temu.price)+' sur '+(r.item.temu.shop==='shein'?'SHEIN':'Temu')}</small>
          {r.mine>0&&<small className="rs-win">Déjà vendu {r.mine} fois chez toi</small>}
          {rows.some(x=>x!==r&&x.group===r.group)&&<small className="rs-win">Winner : sur 2 comptes</small>}</div>
        <label className="rs-price"><span>Prix (€)</span><input value={r.price} disabled={running||!!progress[r.key]} inputMode="decimal" aria-invalid={!validPrice(r.price)||loss(r)} aria-label={'Prix de vente de '+r.item.title}
          onChange={e=>setRows(list=>list.map(x=>x.key===r.key?{...x,price:e.target.value}:x))}/>
          {margin!==null&&<small className={margin>0?'rs-gain':'rs-loss'}>{margin>0?'marge '+formatMoney(margin):'à perte'}</small>}</label>
        <div className="rs-where"><b>{r.login}</b><small>{day} à {hour(r.at)}</small></div>
        {state?<span className={'rs-state '+(state.state==='ok'?'ok':state.state==='bad'?'bad':'')} role="status">{state.text}</span>
          :<button type="button" className="ra-link" aria-label={'Retirer '+r.item.title+' de la répartition'} onClick={()=>setRows(list=>list.filter(x=>x.key!==r.key))}>Retirer</button>}
      </li>})}</ul>}
    {cut&&<p className="ra-note">Un compte reçoit au plus {plural(fit.room,'annonce','annonces')} {day} : 45 minutes d’écart entre deux départs, jusqu’à 21 h 30. Ses autres places attendent la prochaine répartition.</p>}
    {short&&<p className="ra-note">Il reste {plural(fit.places-rows.length,'place libre','places libres')} : pas assez d’{w.many} sûrs pour tout remplir. Un {w.one} vendu {winnerSales} fois ou plus va sur 2 comptes, les autres sur un seul.</p>}
    {held>0&&!running&&!done&&<p className="ra-note">{plural(held,w.one+' déjà en attente n’est plus proposé',w.many+' déjà en attente ne sont plus proposés')} : annonce préparée ou programmée.</p>}
    {rows.length>0&&!done&&<p className="ra-note">Chaque annonce utilise {rivalPhotoCount} images de ton quota ChatGPT, soit {left.length*rivalPhotoCount} images en tout. Dès que ses photos sont prêtes, l’annonce part seule sur son compte à l’heure indiquée. Garde le site ouvert sur ce PC pendant la création des photos.</p>}
    {inputs.thin>0&&!running&&!done&&<p className="ra-note">{plural(inputs.thin,w.one+' écarté',w.many+' écartés')} : marge sous {inputs.margin} €, ou prix d’achat pas encore lu.</p>}
    {inputs.unsure>0&&!running&&!done&&<p className="ra-note">{plural(inputs.unsure,'autre '+w.one+' est laissé','autres '+w.many+' sont laissés')} de côté : le robot hésite sur le produit. Vérifie-les et poste-les avec le bouton « Poster ».</p>}
    {!photos.usable&&<p className="sc-error" role="status">{photos.extension?'L’extension photo de ce navigateur est trop ancienne ('+photos.extension+') : mets-la à jour depuis la page Préparation.':'L’extension photo pour ChatGPT n’est pas détectée ici : ouvre le site dans le navigateur où elle est installée pour lancer la répartition.'}</p>}
    {wrong&&<p className="sc-error" role="alert">Indique un prix pour chaque annonce, par exemple 24,90.</p>}
    {losing&&<p className="sc-error" role="alert">Un prix est sous le prix d’achat : monte-le, ou retire la ligne.</p>}
    <div className="sc-tools">
      {!done&&<button type="button" className="sc-primary" disabled={running||!left.length||wrong||losing||!photos.usable||!!issue} onClick={launch}>{running?'Répartition en cours…':'Lancer la répartition ('+plural(left.length,'annonce','annonces')+')'}</button>}
      {running?<button type="button" disabled={stopping} onClick={()=>{stop.current=true;setStopping(true)}}>{stopping?'Arrêt après l’annonce en cours…':'Arrêter'}</button>
        :<button type="button" onClick={close}>{done?'Fermer':'Annuler'}</button>}
    </div>
  </div>
}

// Ce que tes annonces venues des Concurrents ont donné : en ligne, vendues, et celles qui ne partent pas.
function Results({prepared,kind}){
  const r=myResults(prepared.articles,kind),w=words[kind]
  if(!r.online&&!r.sold.length)return null
  const line=a=><li key={a.id}>{a.photo?<img className="sc-thumb" src={a.photo} alt="" loading="lazy"/>:<span className="sc-thumb blank" aria-hidden="true">?</span>}
    <div className="ra-name"><b>{a.title}</b><small>{[a.login,a.price?formatMoney(a.price):'',a.gain>0?'marge '+formatMoney(a.gain):'',a.days?'en ligne depuis '+a.days+' jours':''].filter(Boolean).join(' · ')}</small></div></li>
  return <details className="rs-box rs-mine">
    <summary><b>{w.mine}</b> · {r.online} en ligne · {plural(r.sold.length,'vendu','vendus')}{r.slow.length>0&&' · '+plural(r.slow.length,'arrêté','arrêtés')}</summary>
    {r.sold.length>0?<><p className="ra-note">Vendus chez toi. Leur place est libre : la prochaine répartition les remet en premier.</p><ul className="rs-list" aria-label="Vendus chez toi">{r.sold.map(line)}</ul></>
      :<p className="ra-note">Aucune vente pour l’instant.</p>}
    {r.slow.length>0&&<><p className="ra-note">En ligne depuis {staleDays} jours ou plus sans aucune vente : ils restent sur Vinted, mais ne sont plus repostés sur d’autres comptes.</p><ul className="rs-list" aria-label="Sans vente">{r.slow.map(line)}</ul></>}
  </details>
}

// Répartition du matin : la liste du jour part seule, sans relecture, dans ce navigateur.
const autoText=last=>!last?'':last.running?(new Date(last.at).toDateString()===new Date().toDateString()?'Ce matin : '+plural(last.planned||0,'annonce est','annonces sont')+' en cours de création.'
    :'Dernière fois, le '+new Date(last.at).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+' : '+plural(last.planned||0,'annonce lancée','annonces lancées')+', page fermée avant la fin.')
  :last.made?'Dernière fois, le '+new Date(last.at).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+' à '+hour(last.at)+' : '+plural(last.made,'annonce créée','annonces créées')+(last.failed?', '+plural(last.failed,'échec','échecs'):'')+'.'
  :'Dernière fois, le '+new Date(last.at).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+' : rien de lancé. '+(last.why||'')
function Auto({kind,usable}){
  const [on,setOn]=useState(()=>autoOn(kind)),[last,setLast]=useState(()=>autoLast(kind))
  useEffect(()=>{
    const again=()=>setLast(autoLast(kind))
    window.addEventListener('stock-vinted:rival-auto',again)
    return ()=>window.removeEventListener('stock-vinted:rival-auto',again)
  },[kind])
  const toggle=next=>{setAuto(kind,next);setOn(next);if(next)import('../lib/rivalAuto').then(m=>m.startRivalAuto()).catch(()=>{})}
  return <div className="rs-auto">
    <label><input type="checkbox" checked={on} onChange={e=>toggle(e.target.checked)}/><span>Répartition automatique chaque matin</span></label>
    {on&&<small>Chaque jour à partir de 9 h, dès que le site est ouvert dans ce navigateur, la liste du jour ({savedSize(kind)?savedSize(kind)+' annonces au plus':'toutes les places de tes comptes'}) part seule, sans relecture. Elle utilise ton quota ChatGPT.
      {!usable&&' L’extension photo n’est pas détectée ici : rien ne partira de ce navigateur.'} {autoText(last)}</small>}
  </div>
}

export default function RivalSpread({kind='articles',prepared,photos,reload,say}){
  const [open,setOpen]=useState(''),[inputs,setInputs]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState('')
  const asked=useRef(0)
  if(!prepared)return null
  const w=words[kind],clothes=kind==='clothes',accounts=prepared.accounts||[],mine=accounts.filter(a=>a.kind===kind),places=mine.reduce((n,a)=>n+(a.free||0),0),known=mine.some(a=>a.free!==null)
  async function plan(){
    if(loading)return
    const turn=++asked.current
    setLoading(true);setError('');setOpen('')
    try{
      const found=await readSpread(kind)
      if(turn!==asked.current)return
      setInputs(found);setOpen('plan')
    }catch(e){if(turn===asked.current)setError(e.message||'Répartition indisponible. Réessaie.')}finally{if(turn===asked.current)setLoading(false)}
  }
  const setMargin=n=>{saveMargin(kind,n);setInputs(now=>withMargin(now,n))}
  // Connu après une première liste : ce qui est sûr sur 30 jours de ventes, moins ce qui est déjà en place.
  const count=inputs?stillOpen(inputs.ready,prepared.articles).length:null
  const summary=[count===null?'':plural(count,...w.sure),plural(mine.length,...w.accounts),
    mine.length?known?plural(places,'place aujourd’hui','places aujourd’hui'):'places du jour indisponibles':''].filter(Boolean).join(' · ')
  return <div className="sc-work ra rp rs"><section className="sc-panel" aria-label={w.title}>
    <div className="rs-top"><div><h2>{w.title}</h2><p className="rs-sum" role="status">{summary}</p></div>
      <div className="sc-tools">
        <button type="button" className={mine.length?'sc-primary':''} disabled={loading||open==='plan'||!mine.length} onClick={plan}>{loading?'Préparation de la liste…':'Répartir sur tous les comptes'}</button>
        {!clothes&&<button type="button" className={mine.length?'':'sc-primary'} aria-expanded={open==='accounts'} aria-controls="comptes-articles" disabled={open==='plan'} onClick={()=>setOpen(open==='accounts'?'':'accounts')}>Comptes Articles ({mine.length})</button>}
      </div></div>
    {!mine.length&&open!=='accounts'&&<p className="ra-note">{clothes?'Aucun compte Vêtements disponible : un compte neuf, bloqué ou coché « Articles » ne reçoit pas de vêtements.':'Pour commencer, choisis les comptes qui reçoivent des articles : bouton « Comptes Articles ».'}</p>}
    {clothes&&mine.length>0&&open!=='plan'&&<p className="ra-note">Les vêtements vont sur tes comptes Vêtements (ceux qui ne sont pas cochés « Articles »), avec la taille de l’annonce vendue. Ils prennent des places du jour, comme les robes du Catalogue.</p>}
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {open==='accounts'&&!clothes&&<Accounts accounts={accounts} reload={reload} close={()=>setOpen('')}/>}
    {open==='plan'&&inputs&&<Plan key={inputs.window.day+inputs.margin+inputs.ready.length+inputs.articles.length} inputs={inputs} photos={photos} reload={reload} say={say} close={()=>setOpen('')} setMargin={setMargin}/>}
    {mine.length>0&&open!=='plan'&&<Auto kind={kind} usable={photos.usable}/>}
    <Results prepared={prepared} kind={kind}/>
  </section></div>
}
