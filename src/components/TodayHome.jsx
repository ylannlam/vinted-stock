import {useEffect,useMemo,useRef,useState} from 'react'
import {query} from '../lib/scalency'
import {useCachedState} from '../lib/useCachedState'
import {deadlineInfo} from '../lib/packing'
import {robotLines,todayLines} from '../lib/today'
import DailyPublicationCount from './DailyPublicationCount'
import MorningPush from './MorningPush'
import ScalencyLinkNotice from './ScalencyLinkNotice'
import SmallPhoto from './SmallPhoto'
import './TodayHome.css'

const every=300000
const when=deadline=>{const {tone,days}=deadlineInfo(deadline);return [tone==='late'?'En retard':days===0?'Aujourd’hui':days===1?'Demain':days==null?'Sans date':'Dans '+days+' jours',tone]}
const stepText={pack:'Robe là',label:'Sans bordereau',coming:'Robe en route',buy:'Robe à commander',check:'À vérifier sur Vinted'}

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
  const {now,later}=useMemo(()=>todayLines({day,groups,health,admin,at:clock}),[day,groups,health,admin,clock])
  const robots=robotLines({day,health:admin?health:null,now:clock}),next=day?.sales?.next||[]
  const partial=[...(day?.missing||[]),...(admin&&health?.error?['comptes']:[])]
  return <div className="day">
    {admin&&<ScalencyLinkNotice/>}
    {error&&<p className="day-note" role="alert">{day?'Accueil pas à jour : ':'Accueil indisponible : '}{error}</p>}
    {day&&!fresh&&!error&&clock-Date.parse(day.at)>120000&&<p className="day-note day-old" role="status">Chiffres de {new Date(day.at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',weekday:'long',hour:'2-digit',minute:'2-digit'})} · mise à jour…</p>}
    {partial.length>0&&<p className="day-note" role="status">Pas pu être lu cette fois : {partial.join(', ')}. Ce qui en dépend manque ci-dessous.</p>}
    <div className="day-grid">
      <section className="day-card" aria-label="À faire">
        <h2>À faire maintenant</h2>
        {now.map((row,i)=><Line key={row.key} row={row} main={!i}/>)}
        {!now.length&&<p className="day-empty">{(day||error)&&ready?'Tout est fait pour l’instant.':'Lecture de la journée…'}</p>}
        {later.length>0&&<><h2>Peut attendre</h2>{later.map(row=><Line key={row.key} row={row}/>)}</>}
      </section>
      <div className="day-side">
        {next.length>0&&<section className="day-card"><h2>Prochains envois<a href="#ventes">Tout voir</a></h2>
          <ul className="day-next">{next.map(row=>{const [label,tone]=when(row.deadline);return <li key={row.id}><a href="#ventes" title={row.title}>
            {row.photo?<SmallPhoto src={row.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<i aria-hidden="true"/>}
            <span><b>{row.title||'Commande'}</b><small>{[row.account,stepText[row.step]].filter(Boolean).join(' · ')}</small></span><em className={tone}>{label}</em></a></li>})}</ul></section>}
        {robots.length>0&&<section className="day-card"><h2>Automatismes</h2>
          <ul className="day-robots">{robots.map(r=><li key={r.key} className={r.tone}><a href={'#'+r.href}><b>{r.name}</b><small>{r.text}</small></a></li>)}</ul></section>}
        {admin&&<DailyPublicationCount/>}
        <MorningPush/>
      </div>
    </div>
  </div>
}
