import {useEffect,useMemo,useRef,useState} from 'react'
import {query} from '../lib/scalency'
import {useCachedState} from '../lib/useCachedState'
import {homeBoard,robotLines,todayLines} from '../lib/today'
import DailyPublicationCount from './DailyPublicationCount'
import MorningPush from './MorningPush'
import ScalencyLinkNotice from './ScalencyLinkNotice'
import '../clean.css'
import './TodayHome.css'

const every=300000
const euros=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:0})+' €'
const sales=n=>n+' vente'+(n>1?'s':'')
// Au-delà de six lignes, la suite est repliée : l'accueil montre l'important, le reste est à un clic.
const shown=6
function Lines({rows,main}){
  const first=rows.slice(0,shown),rest=rows.slice(shown)
  return <>{first.map((row,i)=><Line key={row.key} row={row} main={main&&!i}/>)}
    {rest.length>0&&<details className="day-rest"><summary>Voir la suite · {rest.length}</summary>{rest.map(row=><Line key={row.key} row={row}/>)}</details>}</>
}
// Un chiffre qui change sous les yeux est remonté (clé) avec la classe « bump » et se fait remarquer un instant.
// Le premier affichage d'une ligne, lui, ne s'anime pas : la classe n'est posée que sur un chiffre qui a remplacé un autre.
function Line({row,main}){
  const last=useRef(row.n),bumped=useRef(null)
  if(last.current!==row.n){bumped.current=row.n;last.current=row.n}
  return <a className={'day-line '+row.tone} href={'#'+row.href}><strong key={row.n} className={bumped.current===row.n?'bump':undefined}>{row.n}</strong><span><b>{row.title}</b><small>{row.text}</small></span><i className={main?'main':undefined}>{row.label}</i></a>
}
// `ready` : les rubriques de l'écran (messages, annonces à retirer…) sont lues. La journée est lue en même temps,
// sans les attendre : avant, les deux lectures se suivaient et l'accueil mettait deux secondes de plus.
export default function TodayHome({groups,ready=true,admin,health,revision=0}){
  const [day,setDay]=useCachedState(query,'day',null,'day'),[error,setError]=useState(''),[clock,setClock]=useState(()=>Date.now())
  // Vrai dès qu'une lecture a réussi depuis l'ouverture de l'écran : avant, les chiffres affichés sont ceux d'une visite précédente.
  const [fresh,setFresh]=useState(false)
  useEffect(()=>{
    let live=true,last=0
    const read=()=>{last=Date.now();return query('day').then(value=>{if(live){setDay(value);setFresh(true);setError('');setClock(Date.now())}}).catch(e=>{if(live)setError(e.message)})}
    // Une lecture toutes les 5 minutes, page visible seulement ; au retour sur la page, pas plus d’une par minute.
    const tick=()=>{if(document.visibilityState==='visible'&&Date.now()-last>60000)read()}
    read()
    const timer=setInterval(tick,every)
    document.addEventListener('visibilitychange',tick)
    return()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[revision,setDay])
  const lines=useMemo(()=>todayLines({day,groups,health,admin,at:clock}),[day,groups,health,admin,clock])
  const robots=robotLines({day,health:admin?health:null,now:clock}),{todo,alerts,later}=homeBoard(lines,robots)
  const sold=day?.sold,known=(day||error)&&ready
  const partial=[...(day?.missing||[]),...(admin&&health?.error?['comptes']:[])]
  return <div className="day">
    {admin&&<ScalencyLinkNotice/>}
    {error&&<p className="day-note" role="alert">{day?'Accueil pas à jour : ':'Accueil indisponible : '}{error}</p>}
    {day&&!fresh&&!error&&clock-Date.parse(day.at)>120000&&<p className="day-note day-old" role="status">Chiffres de {new Date(day.at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',weekday:'long',hour:'2-digit',minute:'2-digit'})} · mise à jour…</p>}
    {partial.length>0&&<p className="day-note" role="status">Pas pu être lu cette fois : {partial.join(', ')}. Ce qui en dépend manque ci-dessous.</p>}
    <section className="day-hero" aria-label="Ventes du jour">
      <div className="now"><small>Ventes aujourd’hui</small><strong>{sold?sold.today.n:'–'}</strong>{sold&&<span>{sold.today.n>1?'ventes':'vente'} · {euros(sold.today.amount)}</span>}</div>
      {sold&&<div className="past"><small>Hier</small><b>{sales(sold.yesterday.n)} · {euros(sold.yesterday.amount)}</b></div>}
      <a href="#ventes">Voir les ventes</a>
    </section>
    <div className="day-grid">
      <section className="day-card day-todo" aria-label="À faire">
        <h2>À faire maintenant</h2>
        <Lines rows={todo} main/>
        {!todo.length&&<p className="day-empty">{known?'Tout est fait pour l’instant.':'Lecture de la journée…'}</p>}
      </section>
      <section className="day-card" aria-label="Alertes">
        <h2>Alertes{alerts.length>0&&' · '+alerts.length}</h2>
        <Lines rows={alerts}/>
        {!alerts.length&&<p className={'day-empty'+(known?' fine':'')}>{known?'Tout va bien.':'Lecture de la journée…'}</p>}
      </section>
    </div>
    {later.length>0&&<details className="day-card day-fold"><summary>Peut attendre · {later.length}</summary>{later.map(row=><Line key={row.key} row={row}/>)}</details>}
    <details className="day-card day-fold"><summary>Automatismes et réglages</summary>
      {robots.length>0&&<ul className="day-robots">{robots.map(r=><li key={r.key} className={r.tone}><a href={'#'+r.href}><b>{r.name}</b><small>{r.text}</small></a></li>)}</ul>}
      <div className="day-tools">{admin&&<DailyPublicationCount/>}<MorningPush/></div>
    </details>
  </div>
}
