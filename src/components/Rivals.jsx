import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {rankSort,toggleSort} from '../lib/shopView'
import {groupSales} from '../lib/rivalGroups'
import {matchGroups,matchOf,temuLine,temuMargin,temuNote} from '../lib/rivalTemu'
import {act,query} from '../lib/scalency'
import {watchRivalPhotos} from '../lib/rivalPhotos'
import {goAll,plannedReady} from '../lib/rivalGo'
import {claudeLine} from '../lib/claudeCost'
import {board,firstStage} from '../lib/rivalBoard'
import RivalSpread,{Accounts} from './RivalSpread'
import RivalSort from './RivalSort'
import RivalTrain,{trainLine} from './RivalTrain'
import {PostPanel,Prepared,Stages} from './RivalPost'
import {FilterTabs,PageBar} from './ShopControls'
import SmallPhoto from './SmallPhoto'
import './ShopBoard.css'
import '../clean.css'

// Concurrents Vinted : le robot lit leurs dressings, cette page montre ce qu'ils ont vendu, vente par vente ou article par article.
// Il cherche aussi de lui-même de nouveaux comptes drop : ceux qu'il ajoute sont marqués, avec un bouton « Pas du drop ».
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=value=>new Date(value).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
const dayHour=value=>new Date(value).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
const sameDay=(a,b)=>new Date(a).toDateString()===new Date(b).toDateString()
const moment=value=>dayHour(value).replace(/,? (?=\d\d:\d\d$)/,' à ')
const periods={today:'Aujourd’hui',yesterday:'Hier',week:'7 jours',month:'30 jours'}
const sorts={recent:'Vendus récemment',fast:'Vendus le plus vite',price:'Prix',likes:'Favoris',margin:'Marge'}
const size=60,top=10
// Les quatre parties de l'onglet : une seule à l'écran, les autres gardent leur état.
const parts={spread:'Répartir',mine:'Mes annonces',sales:'Ventes des concurrents',setup:'Comptes et robots'}
const savedPart=()=>{try{const p=localStorage.getItem('stock-vinted:rival-part');return parts[p]?p:'spread'}catch{return 'spread'}}
// Le robot passe une fois par heure : la vente a eu lieu entre deux lectures.
export const soldBetween=(item,now=Date.now())=>!item.since?'Vendu avant '+(sameDay(item.at,now)?hour(item.at):dayHour(item.at))
  :sameDay(item.since,item.at)?'Vendu '+(sameDay(item.at,now)?'':'le '+new Date(item.at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' ')+'entre '+hour(item.since)+' et '+hour(item.at)
  :'Vendu entre le '+dayHour(item.since)+' et le '+dayHour(item.at)
// Le robot passe chaque heure : la durée est connue à une heure près.
export const soldIn=hours=>!hours?'':hours<48?'Vendu en '+hours+' h environ':'Vendu en '+Math.round(hours/24)+' jours environ'
const values={recent:i=>Date.parse(i.at)||0,fast:i=>i.hours?-i.hours:-Infinity,price:i=>i.price||0,likes:i=>i.likes||0,margin:i=>temuMargin(i)??-Infinity}
const problems={account_missing:'Compte introuvable sur Vinted (fermé ou bloqué).',empty:'Dressing vide à la dernière lecture (vacances ou compte bloqué).',page_unavailable:'Page illisible à la dernière lecture. Nouvel essai dans l’heure.'}
export function accountLine(a,now=Date.now()){
  if(a.problem)return problems[a.problem]||problems.page_unavailable
  if(!a.read_at)return 'Pas encore lu : le robot y passe dès que possible, s’il est allumé.'
  // Un compte sans vente récente est relu moins souvent : il n'est en retard qu'au-delà de deux de ses passages.
  const every=a.every||1,late=now-Date.parse(a.read_at)>(2*every+1)*3600000
  return (late?'Pas relu depuis le '+dayHour(a.read_at)+' : vérifie que le robot est allumé.':'Lu '+(sameDay(a.read_at,now)?'à '+hour(a.read_at):'le '+dayHour(a.read_at))+'.')
    +(every>1?' Sans vente récente : relu toutes les '+every+' h.':'')
    +(a.complete?'':' Dressing pas lu en entier : ses ventes ne sont pas toutes vues.')
}
export function statusLine(data){
  if(!data.on)return 'Suivi éteint : le robot ne lit plus les dressings.'
  if(data.paused_until)return (data.reason==='human_check'?'Vinted demande une vérification au robot':'Vinted a refusé une page au robot')+' : il réessaie tout seul à '+hour(data.paused_until)+', puis toutes les 10 minutes. SHEIN continue.'
    +(data.reason==='human_check'?' Tu peux faire la vérification dans la fenêtre Vinted du robot, puis reprendre ici.':'')
  if(!data.accounts.length)return 'Aucun compte suivi pour l’instant. Colle un lien de profil ci-dessous.'
  return plural(data.accounts.length,'compte suivi','comptes suivis')+'. Quand il est allumé, le robot lit chaque heure ceux qui vendent, et les autres moins souvent.'
    +(data.late>=3?' Le robot a du retard sur '+data.late+' comptes : il lit d’abord ceux qui vendent.':'')
}
// Un robot par côté : en marche ou muet, et ce qu'il lui reste à chercher sur Temu et SHEIN.
export function robotLine(r,queues,now=Date.now()){
  const left=queues?.[r.role]||0,word=r.role==='clothes'?['vêtement à chercher','vêtements à chercher']:['article à chercher','articles à chercher']
  const when=sameDay(r.seen_at,now)?hour(r.seen_at):'le '+moment(r.seen_at)
  const tail=' · '+(left?plural(left,...word):'rien en attente')+'.'
  // Les vêtements lus par la seconde fenêtre du robot du portable : rien à relancer ailleurs.
  if(r.window)return r.name+' : '+(r.online?'en marche dans Chrome, sur le PC portable':'à l’arrêt depuis '+when)+tail+(r.online?'':' La fenêtre des articles lit ses comptes en attendant.')
  return r.name+' : '+(r.online?'en marche':r.closed?'arrêté, sa fenêtre noire a été fermée '+(sameDay(r.seen_at,now)?'à '+when:when):'muet depuis '+when)+tail
    +(r.online?'':r.closed?' Sur son PC, relance « run.bat ».':' Sur son PC, vérifie que sa fenêtre noire est ouverte.')
}
// Le contrôle que le robot fait à chaque démarrage : ce qui ne marche pas, sinon ce qu'il faut savoir.
export function robotCheckLine(r,now=Date.now()){
  const c=r.check
  if(!c)return ''
  const at=sameDay(c.at,now)?'de '+hour(c.at):'du '+moment(c.at)
  if(c.fails?.length)return 'Contrôle de démarrage '+at+' : à corriger. '+c.fails.join(' ')
  return 'Contrôle de démarrage '+at+' : tout marche.'+(c.notes?.length?' À savoir : '+c.notes.join(' '):'')
}
const total=items=>items.reduce((sum,i)=>sum+(i.price||0),0)
// Recherche automatique : ce que le robot a examiné aujourd'hui, et pourquoi un vendeur a été gardé ou écarté.
const verdicts={followed:'Ajouté au suivi',ask:'En attente de ton avis',later:'À revoir plus tard : photos pas encore contrôlées',photos:'Écarté : ses photos montrent de vraies marques, de l’ancien ou de l’occasion',cheap:'Écarté : trop d’articles sous 25 €',mixed:'Écarté : compte mélangé (vraies marques ou objets anciens)',
  dead:'Écarté : il ne vend pas et ses annonces ne plaisent pas',clothes:'Écarté : surtout des vêtements',objects:'Écarté : surtout des objets',small:'Écarté : trop peu d’annonces',doubt:'Écarté : pas assez de signes de drop',no:'Écarté : pas du drop'}
const numbers=v=>[plural(v.sales||0,'vente','ventes')+' en 30 jours',String(v.likes||0).replace('.',',')+' ♥ par annonce'].join(' · ')
export function scoutLine(scout,on=true){
  if(!scout)return ''
  if(!scout.on||!on)return 'Recherche automatique éteinte : le robot ne cherche pas de nouveaux comptes.'
  return 'Recherche automatique : le robot cherche de nouveaux comptes drop entre deux lectures. Aujourd’hui : '
    +(scout.sellers?plural(scout.sellers,'vendeur examiné','vendeurs examinés')+', '+(scout.added?plural(scout.added,'compte ajouté','comptes ajoutés'):'aucun compte ajouté')
      +(scout.retired?', '+plural(scout.retired,'compte sans vente retiré','comptes sans vente retirés')+' pour faire de la place':'')+'.':'aucun vendeur examiné pour l’instant.')
}
export const foundLine=found=>!found?'':'Trouvé par le robot le '+new Date(found.at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' : '+numbers(found)
  +(found.objects>=0?' · '+Math.round(found.objects*100)+' % d’objets':'')+'.'

// Sous le prix : le même produit sur Temu ou SHEIN, son prix et la marge. Son titre dit si c'est un lot.
function TemuNote({item}){
  const note=temuNote(item)
  if(!note)return null
  return <p className="shop-card-date">{note.href?<><a className="shop-link" href={note.href} target="_blank" rel="noreferrer">{note.link} ↗</a>{note.text&&<strong>{' · '+note.text}</strong>}
    {note.title&&<span style={{display:'block'}}>{note.title.length>70?note.title.slice(0,70)+'…':note.title}</span>}</>:note.text}</p>
}
// La fiche de l'annonce vendue, telle que Vinted l'affichait : rubrique, couleur, état, description, photos. C'est le modèle
// pour préparer notre annonce.
export function Sheet({item}){
  const facts=[item.color,item.condition,item.material].filter(Boolean).join(' · '),photos=item.photos||[]
  if(!item.category?.length&&!facts&&!item.description&&photos.length<2)return null
  return <details className="shop-card-date">
    <summary className="shop-link" style={{cursor:'pointer'}}>Fiche de l’annonce</summary>
    {item.category?.length>0&&<p><strong>Rubrique :</strong> {item.category.join(' › ')}</p>}
    {facts&&<p>{facts}</p>}
    {item.description&&<p style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}}>{item.description}</p>}
    {photos.length>1&&<p style={{display:'flex',flexWrap:'wrap',gap:4}}>{photos.map((src,k)=><a key={src} href={src} target="_blank" rel="noreferrer" aria-label={'Ouvrir la photo '+(k+1)}>
      <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" width="44" height="58" style={{objectFit:'cover',borderRadius:6,display:'block'}}/></a>)}</p>}
  </details>
}
// « Poster » : préparer notre annonce pour cet article. `made` : combien d'annonces sont déjà préparées pour cette vente.
function PostButton({item,made,onPost}){
  if(!onPost)return null
  return <>{made>0&&<p className="shop-card-date"><strong>Annonce déjà préparée</strong></p>}
    <button type="button" className="shop-button rp-post" aria-label={(made?'Poster encore : ':'Poster : ')+(item.title||'cet article')} onClick={()=>onPost(item)}>{made?'Poster encore':'Poster'}</button></>
}
function Card({item,login,made,onPost}){
  return <article className="shop-card">
    <a className="shop-photo" style={{display:'block'}} href={item.url} target="_blank" rel="noreferrer" aria-label={'Ouvrir l’annonce : '+item.title}>
      {item.image?<SmallPhoto src={item.image} alt="" referrerPolicy="no-referrer"/>:<span className="shop-placeholder">Sans photo</span>}
      <span className="shop-badge sold">Vendu</span>
    </a>
    <div className="shop-card-body">
      <p className="shop-card-title">{item.title||'Annonce sans titre'}</p>
      <div className="shop-card-price"><strong>{item.price?euros(item.price):'Prix non lu'}</strong><span>{[item.size,item.likes?item.likes+' ♥':''].filter(Boolean).join(' · ')}</span></div>
      <TemuNote item={item}/>
      {item.hours&&<p className="shop-card-date"><strong>{soldIn(item.hours)}</strong></p>}
      <p className="shop-card-date">{soldBetween(item)}</p>
      <p className="shop-card-date">{login}</p>
      <Sheet item={item}/>
      <PostButton item={item} made={made} onPost={onPost}/>
    </div>
  </article>
}

const names=list=>list.slice(0,3).join(', ')+(list.length>3?' et '+plural(list.length-3,'autre','autres'):'')
function GroupCard({group,made,onPost}){
  const [first]=group.items
  return <article className="shop-card">
    <a className="shop-photo" style={{display:'block'}} href={first.url} target="_blank" rel="noreferrer" aria-label={'Ouvrir la dernière annonce vendue : '+first.title}>
      {group.image?<SmallPhoto src={group.image} alt="" referrerPolicy="no-referrer"/>:<span className="shop-placeholder">Sans photo</span>}
      <span className="shop-badge sold">{group.items.length>1?'Vendu '+group.items.length+' fois':'Vendu 1 fois'}</span>
    </a>
    <div className="shop-card-body">
      <p className="shop-card-title">{first.title||'Annonce sans titre'}</p>
      <div className="shop-card-price"><strong>{!group.max?'Prix non lu':group.min===group.max?euros(group.max):euros(group.min)+' à '+euros(group.max)}</strong><span>{plural(group.accounts.length,'compte','comptes')}</span></div>
      <TemuNote item={group.items.find(i=>i.temu?.price)||first}/>
      {group.fastest&&<p className="shop-card-date"><strong>Au plus vite : {soldIn(group.fastest).toLowerCase()}</strong></p>}
      <p className="shop-card-date">{names(group.accounts)}</p>
      <PostButton item={first} made={made} onPost={onPost}/>
    </div>
  </article>
}

export default function Rivals(){
  const [data,setData]=useState(null),[period,setPeriod]=useState('today'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[working,setWorking]=useState(''),[notice,setNotice]=useState('')
  const [links,setLinks]=useState(''),[only,setOnly]=useState(''),[sort,setSort]=useState(['recent']),[page,setPage]=useState(0),[view,setView]=useState('sales'),[all,setAll]=useState(false),[match,setMatch]=useState(''),[seen,setSeen]=useState(false),[kind,setKind]=useState('articles'),[sorting,setSorting]=useState(false),[training,setTraining]=useState(false),[part,setPart]=useState(savedPart),[stage,setStage]=useState('')
  const asked=useRef(0)
  // « Poster » : la vente en cours de préparation, les annonces déjà préparées, et où en sont leurs photos dans ChatGPT.
  const [posting,setPosting]=useState(null),[prepared,setPrepared]=useState(null),[photos,setPhotos]=useState({extension:null,usable:false,jobs:{},states:{}}),arrived=useRef(-1)
  const loadPrepared=useCallback(()=>query('drop-articles').then(r=>{setPrepared(r);return r}).catch(()=>null),[])
  useEffect(()=>{loadPrepared()},[loadPrepared])
  useEffect(()=>watchRivalPhotos(next=>{
    setPhotos(next)
    // Des photos viennent d'arriver sur une annonce (ici ou dans un autre onglet) : la liste se recharge.
    const done=Object.values(next.jobs).filter(j=>j.deposited).length
    if(arrived.current>=0&&done>arrived.current)loadPrepared()
    arrived.current=done
  }),[loadPrepared])
  // Une annonce répartie dont les photos sont arrivées part sur son compte ; une panne passagère est retentée chaque minute.
  useEffect(()=>{
    const again=()=>{loadPrepared()}
    window.addEventListener('stock-vinted:rival-sent',again)
    return ()=>window.removeEventListener('stock-vinted:rival-sent',again)
  },[loadPrepared])
  useEffect(()=>{
    if(!plannedReady(prepared?.articles).length)return
    let live=true
    goAll(prepared.articles,act).then(changed=>{if(live&&changed)loadPrepared()})
    const timer=setTimeout(()=>{if(live)loadPrepared()},60000)
    return ()=>{live=false;clearTimeout(timer)}
  },[prepared,loadPrepared])
  const made=item=>(prepared?.articles||[]).filter(a=>a.fields?.drop?.sale===String(item.id)).length
  const load=useCallback(async()=>{
    // Changer vite de période : seule la dernière réponse demandée s'affiche.
    const mine=++asked.current
    setBusy(true);setError('')
    try{const next=await catalogRequest('GET',undefined,'?view=rivals&period='+period);if(mine===asked.current)setData(next)}
    catch(e){if(mine===asked.current)setError(e.message)}finally{if(mine===asked.current)setBusy(false)}
  },[period])
  useEffect(()=>{load()},[load])
  async function send(body,label,done){
    if(working)return
    setWorking(label);setError('');setNotice('')
    try{const result=await catalogRequest('POST',body);done?.(result);await load()}catch(e){setError(e.message)}finally{setWorking('')}
  }
  const add=e=>{e.preventDefault();if(links.trim())send({action:'rival-add',links},'add',r=>{setLinks('');setNotice(plural(r.added,'compte ajouté','comptes ajoutés')+'. La première lecture sert de repère : les ventes sont comptées à partir de la suivante.')})}
  // Les comptes qui vendent le plus sur la période d'abord : avec des centaines de comptes, ce sont eux qu'on veut voir.
  const accounts=[...data?.accounts||[]].sort((a,b)=>b.sold.length-a.sold.length),chosen=accounts.some(a=>a.id===only)?only:''
  // Le choix du vendeur compte les ventes du côté affiché (articles ou vêtements) : les nombres sont ceux de la page.
  const mineOf=a=>a.sold.filter(i=>!!i.clothes===(kind==='clothes')).length,sellers=accounts.map(a=>({id:a.id,login:a.login,n:mineOf(a)})).filter(a=>a.n||a.id===chosen)
  // Deux côtés : les articles et les vêtements. Ils ne vont pas sur les mêmes comptes.
  const every=accounts.filter(a=>!chosen||a.id===chosen).flatMap(a=>a.sold.map(i=>({...i,login:a.login})))
  const sales=every.filter(i=>!!i.clothes===(kind==='clothes'))
  const ranked=view==='articles'?groupSales(sales):rankSort(sales,sort,values,(a,b)=>a.at<b.at?1:a.at>b.at?-1:0,'recent')
  // Les articles rangés entre eux selon la recherche du produit ; dans chaque groupe, l'ordre choisi reste le même.
  const stateOf=i=>matchOf(...i.items||[i]),groups=Object.keys(matchGroups).map(key=>[key,ranked.filter(i=>stateOf(i)===key)]).filter(g=>g[1].length)
  const sorted=groups.length>1||groups.some(g=>g[0]!=='pending'),kept=groups.some(g=>g[0]===match)?match:''
  const ordered=groups.filter(g=>!kept||g[0]===kept).flatMap(g=>g[1]),shown=Math.min(page,Math.max(0,Math.ceil(ordered.length/size)-1))
  const alert=!!data&&(!data.on||!!data.paused_until),temuAlert=!!data?.temu&&(!data.temu.on||!!data.temu.waiting||!!data.temu.paused_until||data.temu.phone?.paused.length>0)
  const silent=(data?.robots||[]).filter(r=>!r.online||r.check?.ok===false)
  const pick=next=>{setPart(next);try{localStorage.setItem('stock-vinted:rival-part',next)}catch{}}
  // Mes annonces, étape par étape : le bandeau du haut les compte, la partie « Mes annonces » en montre une.
  const mine=board(prepared?.articles,photos,kind),current=stage||firstStage(mine.counts)
  const badge={mine:mine.total?' · '+mine.total:'',sales:data?' · '+sales.length:'',setup:kind==='clothes'?data?.train?.left?' · '+data.train.left+' à juger':'':data?.unsorted?' · '+data.unsorted+' à trier':''}
  const scout=kind==='clothes'?data?.scout_clothes||data?.scout:data?.scout
  return <main className="shop-work rv cl-wide">
    <header className="shop-header"><div><h1>Concurrents</h1>
      <p>Ce que d’autres comptes Vinted ont vendu, et tes annonces faites à partir de leurs ventes.</p></div>
      <div className="rv-head"><div className="shop-view-switch" role="group" aria-label="Genre">
        {Object.entries({articles:'Articles',clothes:'Vêtements'}).map(([key,label])=><button type="button" key={key} aria-pressed={kind===key} onClick={()=>{setKind(key);setPage(0);setStage('')}}>{label}</button>)}</div>
        <button className="shop-button" disabled={busy} onClick={()=>{load();loadPrepared()}}>{busy?'Actualisation…':'Actualiser'}</button></div></header>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!data&&!error&&<p role="status" className="shop-empty">Chargement des concurrents…</p>}
    {data&&<>
      {/* En haut : seulement ce qui ne marche pas. Le détail des robots est dans « Comptes et robots ». */}
      {alert&&<p className="shop-hidden-intro" role="status">{statusLine(data)}
        {data.on&&data.paused_until&&<> <button className="shop-link" disabled={!!working} onClick={()=>send({action:'rival-config',resume:true},'resume')}>Reprendre maintenant</button></>}</p>}
      {temuAlert&&<p className="shop-hidden-intro" role="status">{temuLine(data.temu,dayHour)}
        {data.temu.on&&(data.temu.paused_until||data.temu.phone?.paused.length>0)&&<> <button className="shop-link" disabled={!!working} onClick={()=>send({action:'rival-config',temu_resume:true},'temu-resume')}>Réessayer maintenant</button></>}</p>}
      {silent.length>0&&part!=='setup'&&<p className="rv-silent" role="status">{silent.map(r=>r.name).join(' et ')} : {silent.length>1?'à relancer':silent[0].online?'contrôle de démarrage à corriger':silent[0].closed?'arrêté':'muet'}. <button type="button" className="shop-link" onClick={()=>pick('setup')}>Voir quoi faire</button></p>}
      {kind==='clothes'&&data.train&&(training?<RivalTrain train={data.train} onClose={()=>{setTraining(false);load()}}/>
        :(data.train.left>0||!data.train.ready)&&<div className="rt-call"><p><strong>Entraînement du robot.</strong> {trainLine(data.train)}</p>
          <button type="button" className="shop-primary" onClick={()=>setTraining(true)}>{data.train.left?'Juger '+plural(data.train.left,'compte','comptes'):'Montrer un bon compte'}</button></div>)}
      {/* Refonte épurée : les quatre parties sont des cases, avec leur nombre. Le texte lu reste « Mes annonces · 3 ». */}
      <div className="rv-parts cl-tiles" role="group" aria-label="Parties de l’onglet Concurrents">{Object.entries(parts).map(([key,label])=><button type="button" key={key} aria-pressed={part===key} onClick={()=>pick(key)}><span>{label}<i>{badge[key]?' · ':''}</i></span><b>{(badge[key]||'').slice(3)}</b></button>)}</div>
      <Stages counts={mine.counts} current={part==='mine'?current:''} onPick={s=>{setStage(s);pick('mine')}}/>
      {notice&&<p className="shop-sku-notice rv-notice" role="status"><span>{notice}</span> <button type="button" className="shop-link" onClick={()=>setNotice('')}>Fermer</button></p>}

      <div hidden={part!=='spread'} data-part="spread">
        <RivalSpread key={kind} kind={kind} prepared={prepared} photos={photos} reload={loadPrepared} say={setNotice} onAccounts={()=>pick('setup')} onLaunched={()=>{setStage('making');pick('mine')}}/>
        {prepared?.claude&&<p className="ra-note">{claudeLine(prepared.claude)}</p>}
      </div>

      <div hidden={part!=='mine'} data-part="mine">
        <Prepared data={prepared} photos={photos} reload={loadPrepared} say={setNotice} kind={kind} stage={current}/>
      </div>

      <div hidden={part!=='setup'} data-part="setup">
        <div className="sc-work ra rp rs">
        <section className="sc-panel" aria-label="Robots et recherches"><h2>Robots</h2>
          {data.robots?.length>0?<ul className="rv-robots" aria-label="Robots">{data.robots.map(r=><li key={r.role} className={r.online&&r.check?.ok!==false?'':'off'}><span>{robotLine(r,data.temu?.queues)}{r.check&&<small className={r.check.ok?'':'bad'}>{robotCheckLine(r)}</small>}</span></li>)}</ul>
            :<p className="ra-note">Aucun robot n’a encore donné de nouvelles.</p>}
          {!alert&&<p className="shop-hidden-intro" role="status">{statusLine(data)}</p>}
          {data.temu&&!temuAlert&&<p className="shop-hidden-intro" role="status">{temuLine(data.temu,dayHour)}</p>}
          {scout&&<p className="shop-hidden-intro" role="status">{scoutLine(scout,data.on)}
            {scout.recent.length>0&&<> <button type="button" className="shop-link" aria-expanded={seen} onClick={()=>setSeen(!seen)}>{seen?'Masquer les vendeurs examinés':'Voir les '+plural(scout.recent.length,'dernier vendeur examiné','derniers vendeurs examinés')}</button></>}</p>}
          {scout&&seen&&<ul className="shop-hidden-intro" aria-label="Derniers vendeurs examinés" style={{paddingLeft:18,listStyle:'disc'}}>
            {scout.recent.map(v=><li key={v.id}><a className="shop-link" href={'https://www.vinted.fr/member/'+v.id} target="_blank" rel="noreferrer">{v.login||v.id} ↗</a> — <strong>{verdicts[v.verdict]||verdicts.no}</strong> · {numbers(v)}</li>)}</ul>}
          <div className="rv-switches">
            <label><input type="checkbox" checked={data.on} disabled={!!working} onChange={e=>send({action:'rival-config',on:e.target.checked},'on')}/><span>Suivi allumé</span></label>
            {data.scout&&<label><input type="checkbox" checked={data.scout.on} disabled={!!working||!data.on} onChange={e=>send({action:'rival-config',scout:e.target.checked},'scout')}/><span>Recherche automatique</span></label>}
            {data.temu&&<label><input type="checkbox" checked={data.temu.on} disabled={!!working} onChange={e=>send({action:'rival-config',temu:e.target.checked},'temu')}/><span>Recherche des produits (Temu et SHEIN)</span></label>}
          </div>
        </section>
        {prepared&&<section className="sc-panel" aria-label="Comptes Articles"><h2>Mes comptes Articles · {(prepared.accounts||[]).filter(a=>a.kind==='articles').length}</h2>
          <Accounts accounts={prepared.accounts||[]} reload={loadPrepared}/></section>}
        <section className="sc-panel" id="comptes-suivis" aria-label="Comptes suivis"><div className="rs-top"><h2>Comptes concurrents suivis · {accounts.length}</h2>
          {data.unsorted>0&&<button type="button" aria-expanded={sorting} onClick={()=>{setSorting(!sorting);if(sorting)load()}}>{sorting?'Fermer le tri':'Trier les comptes ('+data.unsorted+' à vérifier)'}</button>}</div>
          <form className="shop-filterbar" onSubmit={add} style={{margin:'12px 0 14px'}}>
            <label className="shop-search"><span>Compte à suivre (lien du profil Vinted, un ou plusieurs)</span>
              <input value={links} onChange={e=>setLinks(e.target.value)} placeholder="https://www.vinted.fr/member/…"/></label>
            <button className="shop-primary" disabled={!links.trim()||!!working}>{working==='add'?'Ajout…':'Suivre'}</button>
          </form>
          {accounts.length>0&&<>
            <div className="shop-rank-scroll"><table className="shop-rank">
              <thead><tr><th scope="col">Compte</th><th scope="col">Vendus</th><th scope="col">Total affiché</th><th scope="col">En ligne</th><th scope="col" aria-label="Actions"/></tr></thead>
              <tbody>{accounts.slice(0,all?accounts.length:top).map(a=><tr key={a.id}>
                <th scope="row"><a className="shop-vinted" style={{marginTop:0,fontSize:'.9rem',fontWeight:650}} href={a.url} target="_blank" rel="noreferrer">{a.login} ↗</a><small>{accountLine(a)}</small>{a.found&&<small>{foundLine(a.found)}</small>}</th>
                <td><strong>{a.sold.length}</strong></td><td>{a.sold.length?euros(total(a.sold)):'–'}</td><td>{a.online??'–'}</td>
                <td>{a.found
                  ?<button type="button" className="shop-link" disabled={!!working} aria-label={a.login+' n’est pas un compte drop : le retirer'} onClick={()=>send({action:'rival-reject',id:a.id},'reject',()=>setNotice(a.login+' est retiré. La recherche automatique ne le reprendra plus.'))}>Pas du drop</button>
                  :<button type="button" className="shop-link" disabled={!!working} aria-label={'Ne plus suivre '+a.login} onClick={()=>send({action:'rival-remove',id:a.id},'remove',()=>setNotice(a.login+' n’est plus suivi. Ses ventes déjà vues sont gardées : remets son lien pour les retrouver.'))}>Ne plus suivre</button>}</td>
              </tr>)}</tbody></table></div>
            {accounts.length>top&&<p style={{margin:'8px 0 0'}}><button type="button" className="shop-link" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'Voir seulement les '+top+' premiers':'Voir les '+accounts.length+' comptes'}</button></p>}
          </>}
        </section>
        </div>
        {/* La page n'est relue qu'à la fermeture du tri : chaque clic reste immédiat, même avec des centaines de comptes. */}
        {sorting&&<RivalSort total={data.unsorted||0} onClose={()=>{setSorting(false);load()}}/>}
      </div>

      <div hidden={part!=='sales'} data-part="sales">
        {posting&&<PostPanel key={posting.login+posting.id} item={posting} login={posting.login} photos={photos} onClose={()=>setPosting(null)}
          onDone={text=>{setPosting(null);setNotice(text);loadPrepared()}}/>}
        {!accounts.length&&<p className="shop-empty">Aucun compte suivi pour l’instant : ajoute un lien de profil dans « Comptes et robots ».</p>}
        {accounts.length>0&&<>
        {/* Deux groupes de boutons : sur téléphone, le second passe à la ligne au lieu de déborder. */}
        <div className="shop-rank-toolbar" style={{flexWrap:'wrap'}}>
          <div className="shop-view-switch" role="group" aria-label="Période">
          {Object.entries(periods).map(([key,label])=><button type="button" key={key} aria-pressed={period===key} onClick={()=>{setPeriod(key);setPage(0)}}>{label}</button>)}</div>
          <div className="shop-view-switch" role="group" aria-label="Affichage">
            {Object.entries({sales:'Vente par vente',articles:'Par article'}).map(([key,label])=><button type="button" key={key} aria-pressed={view===key} onClick={()=>{setView(key);setPage(0)}}>{label}</button>)}</div></div>
        {sellers.length>1&&<label className="rs-size rv-seller"><span>Vendeur</span><select value={chosen} onChange={e=>{setOnly(e.target.value);setPage(0)}}>
          <option value="">Tous les vendeurs ({sellers.reduce((n,a)=>n+a.n,0)})</option>{sellers.map(a=><option key={a.id} value={a.id}>{a.login} ({a.n})</option>)}</select></label>}
        {sorted&&<FilterTabs label="Recherche du produit" options={{'':'Tous',...Object.fromEntries(groups.map(([key])=>[key,matchGroups[key]]))}} value={kept}
          counts={{'':ranked.length,...Object.fromEntries(groups.map(([key,list])=>[key,list.length]))}} onChange={k=>{setMatch(k);setPage(0)}}/>}
        {view==='articles'&&sales.length>0&&<p className="shop-sort-note" role="status">Le même article vendu plusieurs fois est regroupé, même quand des comptes différents l’ont vendu. Les plus vendus sont en premier.</p>}
        {view==='sales'&&sales.length>1&&<div className="shop-filterbar" style={{marginTop:14}}><details className="shop-fold"><summary>Trier</summary><div><div className="shop-sorts" role="group" aria-label="Trier par"><span>Trier par <small>· plusieurs choix possibles</small></span>
          <div>{Object.entries(sorts).map(([key,label])=><button type="button" key={key} aria-pressed={sort.includes(key)} onClick={()=>{setSort(toggleSort(sort,key));setPage(0)}}>{label}</button>)}</div></div></div></details></div>}
        {view==='sales'&&sort.includes('margin')&&sales.some(i=>temuMargin(i)===null)&&<p className="shop-sort-note" role="status">La marge est connue quand l’article a été trouvé sur Temu ou SHEIN avec son prix. Les autres passent à la fin. Attention aux lots : le titre du produit dit combien de pièces sont vendues.</p>}
        {view==='sales'&&sort.includes('fast')&&sales.some(i=>!i.hours)&&<p className="shop-sort-note" role="status">La durée est connue pour les articles mis en ligne après le début du suivi. Les autres passent à la fin.</p>}
        {sales.length?<>{groups.map(([key,list])=>{
          const part=ordered.slice(shown*size,(shown+1)*size).filter(i=>stateOf(i)===key)
          return part.length>0&&<section key={key} aria-label={sorted?matchGroups[key]:'Articles vendus'} style={{marginTop:sorted?22:14}}>
            {sorted&&<h2 style={{margin:'0 0 10px',fontSize:'1.05rem',fontWeight:650}}>{matchGroups[key]} · {list.length}</h2>}
            <div className="shop-grid">{part.map(i=>view==='articles'?<GroupCard key={i.key} group={i} made={made(i.items[0])} onPost={setPosting}/>:<Card key={i.login+i.id+i.at} item={i} login={i.login} made={made(i)} onPost={setPosting}/>)}</div></section>})}<PageBar page={shown} setPage={setPage} total={ordered.length} size={size}/></>
          :<p className="shop-empty" style={{marginTop:14}}>{kind==='clothes'?'Aucun vêtement vendu':'Aucun article vendu'} {period==='month'?'sur 30 jours':period==='week'?'sur 7 jours':period==='yesterday'?'hier':'aujourd’hui'}.</p>}
      </>}
      </div>
    </>}
  </main>
}
