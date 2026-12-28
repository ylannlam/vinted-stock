import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {rankSort,toggleSort} from '../lib/shopView'
import {FilterTabs,PageBar} from './ShopControls'
import SmallPhoto from './SmallPhoto'
import './ShopBoard.css'

// Concurrents Vinted : le robot lit leurs dressings chaque heure, cette page montre ce qu'ils ont vendu.
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=value=>new Date(value).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
const dayHour=value=>new Date(value).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
const sameDay=(a,b)=>new Date(a).toDateString()===new Date(b).toDateString()
const periods={today:'Aujourd’hui',yesterday:'Hier',week:'7 jours',month:'30 jours'}
const sorts={recent:'Vendus récemment',fast:'Vendus le plus vite',price:'Prix',likes:'Favoris'}
const size=60
// Le robot passe une fois par heure : la vente a eu lieu entre deux lectures.
export const soldBetween=(item,now=Date.now())=>!item.since?'Vendu avant '+(sameDay(item.at,now)?hour(item.at):dayHour(item.at))
  :sameDay(item.since,item.at)?'Vendu '+(sameDay(item.at,now)?'':'le '+new Date(item.at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' ')+'entre '+hour(item.since)+' et '+hour(item.at)
  :'Vendu entre le '+dayHour(item.since)+' et le '+dayHour(item.at)
// Le robot passe chaque heure : la durée est connue à une heure près.
export const soldIn=hours=>!hours?'':hours<48?'Vendu en '+hours+' h environ':'Vendu en '+Math.round(hours/24)+' jours environ'
const values={recent:i=>Date.parse(i.at)||0,fast:i=>i.hours?-i.hours:-Infinity,price:i=>i.price||0,likes:i=>i.likes||0}
const problems={account_missing:'Compte introuvable sur Vinted (fermé ou bloqué).',empty:'Dressing vide à la dernière lecture (vacances ou compte bloqué).',page_unavailable:'Page illisible à la dernière lecture. Nouvel essai dans l’heure.'}
export function accountLine(a,now=Date.now()){
  if(a.problem)return problems[a.problem]||problems.page_unavailable
  if(!a.read_at)return 'Pas encore lu : le robot passe dans les dix minutes s’il est allumé.'
  const late=now-Date.parse(a.read_at)>3*3600000
  return (late?'Pas relu depuis le '+dayHour(a.read_at)+' : vérifie que le robot est allumé.':'Lu à '+hour(a.read_at)+'.')
    +(a.complete?'':' Dressing pas lu en entier : ses ventes ne sont pas toutes vues.')
}
export function statusLine(data){
  if(!data.on)return 'Suivi éteint : le robot ne lit plus les dressings.'
  if(data.paused_until)return (data.reason==='human_check'?'Vinted demande une vérification au robot':'Vinted a refusé une page au robot')+' : le suivi est en pause jusqu’au '+dayHour(data.paused_until)+'. SHEIN continue.'
    +(data.reason==='human_check'?' Tu peux faire la vérification dans la fenêtre Vinted du robot, puis reprendre ici.':'')
  if(!data.accounts.length)return 'Aucun compte suivi pour l’instant. Colle un lien de profil ci-dessous.'
  return plural(data.accounts.length,'compte suivi','comptes suivis')+' sur '+data.max+' possibles. Le robot les lit une fois par heure, quand il est allumé.'
}
const total=items=>items.reduce((sum,i)=>sum+(i.price||0),0)

function Card({item,login}){
  return <article className="shop-card">
    <a className="shop-photo" style={{display:'block'}} href={item.url} target="_blank" rel="noreferrer" aria-label={'Ouvrir l’annonce : '+item.title}>
      {item.image?<SmallPhoto src={item.image} alt="" referrerPolicy="no-referrer"/>:<span className="shop-placeholder">Sans photo</span>}
      <span className="shop-badge sold">Vendu</span>
    </a>
    <div className="shop-card-body">
      <p className="shop-card-title">{item.title||'Annonce sans titre'}</p>
      <div className="shop-card-price"><strong>{item.price?euros(item.price):'Prix non lu'}</strong><span>{[item.size,item.likes?item.likes+' ♥':''].filter(Boolean).join(' · ')}</span></div>
      {item.hours&&<p className="shop-card-date"><strong>{soldIn(item.hours)}</strong></p>}
      <p className="shop-card-date">{soldBetween(item)}</p>
      <p className="shop-card-date">{login}</p>
    </div>
  </article>
}

export default function Rivals(){
  const [data,setData]=useState(null),[period,setPeriod]=useState('today'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[working,setWorking]=useState(''),[notice,setNotice]=useState('')
  const [links,setLinks]=useState(''),[only,setOnly]=useState(''),[sort,setSort]=useState(['recent']),[page,setPage]=useState(0)
  const asked=useRef(0)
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
  const accounts=data?.accounts||[],chosen=accounts.some(a=>a.id===only)?only:''
  const sales=accounts.filter(a=>!chosen||a.id===chosen).flatMap(a=>a.sold.map(i=>({...i,login:a.login})))
  const ordered=rankSort(sales,sort,values,(a,b)=>a.at<b.at?1:a.at>b.at?-1:0,'recent'),shown=Math.min(page,Math.max(0,Math.ceil(ordered.length/size)-1))
  return <main className="shop-work">
    <header className="shop-header"><div><h1>Concurrents</h1>
      <p>Ce que d’autres comptes Vinted ont vendu, avec la photo, le prix affiché et la taille.</p></div>
      <button className="shop-button" disabled={busy} onClick={load}>{busy?'Actualisation…':'Actualiser'}</button></header>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!data&&!error&&<p role="status" className="shop-empty">Chargement des concurrents…</p>}
    {data&&<>
      <p className="shop-hidden-intro" role="status">{statusLine(data)}
        {data.on&&data.paused_until&&<> <button className="shop-link" disabled={!!working} onClick={()=>send({action:'rival-config',resume:true},'resume')}>Reprendre maintenant</button></>}</p>
      <form className="shop-filterbar" onSubmit={add} style={{marginBottom:14}}>
        <label className="shop-search"><span>Compte à suivre (lien du profil Vinted, un ou plusieurs)</span>
          <input value={links} onChange={e=>setLinks(e.target.value)} placeholder="https://www.vinted.fr/member/…"/></label>
        <button className="shop-primary" disabled={!links.trim()||!!working}>{working==='add'?'Ajout…':'Suivre'}</button>
        <label style={{display:'flex',alignItems:'center',gap:8,minHeight:40}}><input type="checkbox" style={{minHeight:0,width:19,height:19}} checked={data.on} disabled={!!working} onChange={e=>send({action:'rival-config',on:e.target.checked},'on')}/><span>Suivi allumé</span></label>
      </form>
      {notice&&<p className="shop-sku-notice" role="status">{notice}</p>}
      {accounts.length>0&&<>
        <div className="shop-rank-toolbar"><div className="shop-view-switch" role="group" aria-label="Période">
          {Object.entries(periods).map(([key,label])=><button type="button" key={key} aria-pressed={period===key} onClick={()=>{setPeriod(key);setPage(0)}}>{label}</button>)}</div></div>
        <div className="shop-rank-scroll"><table className="shop-rank">
          <thead><tr><th scope="col">Compte</th><th scope="col">Vendus</th><th scope="col">Total affiché</th><th scope="col">En ligne</th><th scope="col" aria-label="Actions"/></tr></thead>
          <tbody>{accounts.map(a=><tr key={a.id}>
            <th scope="row"><a className="shop-vinted" style={{marginTop:0,fontSize:'.9rem',fontWeight:650}} href={a.url} target="_blank" rel="noreferrer">{a.login} ↗</a><small>{accountLine(a)}</small></th>
            <td><strong>{a.sold.length}</strong></td><td>{a.sold.length?euros(total(a.sold)):'–'}</td><td>{a.online??'–'}</td>
            <td><button type="button" className="shop-link" disabled={!!working} aria-label={'Ne plus suivre '+a.login} onClick={()=>send({action:'rival-remove',id:a.id},'remove',()=>setNotice(a.login+' n’est plus suivi. Ses ventes déjà vues sont gardées : remets son lien pour les retrouver.'))}>Ne plus suivre</button></td>
          </tr>)}</tbody></table></div>
        {accounts.length>1&&<FilterTabs label="Compte" options={{'':'Tous',...Object.fromEntries(accounts.map(a=>['c'+a.id,a.login]))}} value={chosen&&'c'+chosen}
          counts={{'':accounts.reduce((n,a)=>n+a.sold.length,0),...Object.fromEntries(accounts.map(a=>['c'+a.id,a.sold.length]))}} onChange={k=>{setOnly(k.slice(1));setPage(0)}}/>}
        {sales.length>1&&<div className="shop-filterbar" style={{marginTop:14}}><div className="shop-sorts" role="group" aria-label="Trier par"><span>Trier par <small>· plusieurs choix possibles</small></span>
          <div>{Object.entries(sorts).map(([key,label])=><button type="button" key={key} aria-pressed={sort.includes(key)} onClick={()=>{setSort(toggleSort(sort,key));setPage(0)}}>{label}</button>)}</div></div></div>}
        {sort.includes('fast')&&sales.some(i=>!i.hours)&&<p className="shop-sort-note" role="status">La durée est connue pour les articles mis en ligne après le début du suivi. Les autres passent à la fin.</p>}
        {sales.length?<><div className="shop-grid" style={{marginTop:14}}>{ordered.slice(shown*size,(shown+1)*size).map(i=><Card key={i.login+i.id+i.at} item={i} login={i.login}/>)}</div><PageBar page={shown} setPage={setPage} total={ordered.length} size={size}/></>
          :<p className="shop-empty" style={{marginTop:14}}>Aucune vente vue {period==='month'?'sur 30 jours':period==='week'?'sur 7 jours':period==='yesterday'?'hier':'aujourd’hui'}.</p>}
      </>}
    </>}
  </main>
}
