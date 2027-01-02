import {useEffect,useRef,useState} from 'react'
import {useCachedState} from '../lib/useCachedState'
import {query} from '../lib/scalency'
import {parisDay,validDay} from '../lib/publications'
import {addDays,dayTitle,timeLabel} from '../lib/publicationPlan'
import {publicationProgress} from '../lib/publicationTracking'
import {blockOf,publicationDay} from '../lib/publicationDay'
import {isPublicationProfile} from './ScalencyAccountHealth'

function status(row){
  if(row.job_status){
    const info=publicationProgress({status:row.job_status,new_item_id:row.item_id,not_before:row.due})
    if(info.label==='Publiée')return {...info,label:'Postée'}
    if(['En file','Planifiée'].includes(info.label))return {...info,label:'À venir'}
    return info
  }
  if(row.local_status==='queued'&&row.job_id)return {label:'À venir',tone:'planned'}
  if(row.local_status==='stopped')return {label:'Arrêtée',tone:'muted'}
  if(['uncertain','failed'].includes(row.local_status))return {label:'À vérifier',tone:'warning'}
  if(row.local_status==='pending')return {label:row.due?'À venir':'En attente d’envoi',tone:'pending'}
  return {label:'Transmission en cours',tone:'pending'}
}
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=ms=>timeLabel(new Date(ms).toISOString())
const programme=(card,day)=>'#annonces?'+new URLSearchParams({account:card.id,programmer:'1',jour:day})
const readyText=n=>plural(n,'annonce prête à programmer','annonces prêtes à programmer')

// La page s'ouvre sur une case par compte : le nombre d'annonces postées en gros, puis ce qui reste à venir.
// account : le compte ouvert, avec ses annonces du jour.
export default function PublicationPlanning({account,health,revision,initialDay}){
  const [selectedDay,setDay]=useState(validDay(initialDay)?initialDay:''),[today,setToday]=useState(parisDay),[failure,setFailure]=useState(null)
  const day=selectedDay||today,key=JSON.stringify(['planning-day',day]),back=useRef(0),shown=useRef(account)
  const [data,setData]=useCachedState(query,key,null)
  useEffect(()=>{
    let active=true,reading=false,first=true
    async function read(){
      if(reading||document.visibilityState==='hidden')return
      const now=parisDay()
      if(today!==now){setToday(now);return}
      reading=true
      let settled=false
      const ask={day,filter:'planned',all:'1'}
      // À l'ouverture : ce que la base sait déjà arrive avant le relevé complet, qui attend Scalency.
      if(first)query('publication-planning',{...ask,quick:'1'}).then(early=>{if(active&&!settled)setData(early)}).catch(()=>{})
      first=false
      try{
        const next=await query('publication-planning',ask)
        settled=true
        if(active){setData(next);setFailure(null)}
      }catch(e){if(active)setFailure({key,message:e.message})}
      finally{reading=false}
    }
    read()
    const timer=setInterval(()=>{if(document.visibilityState==='visible')read()},30000)
    document.addEventListener('visibilitychange',read)
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',read)}
  },[day,revision,today,key])
  // Un compte s'ouvre en haut de la page ; au retour, la liste est là où elle était.
  useEffect(()=>{
    if(shown.current===account)return
    shown.current=account
    window.scrollTo?.(0,account?0:back.current)
  },[account])

  const error=failure?.key===key?failure.message:'',past=day<today,future=day>today
  const profiles=new Map((health.report?.accounts||[]).filter(a=>a.linked).map(a=>[String(a.id),a]))
  const board=data&&health.report?publicationDay({accounts:data.accounts,rows:data.rows,past,blocks:new Map([...profiles].map(([id,a])=>[id,a.block||null])),
    preparing:new Set([...profiles].filter(([,a])=>a.preparing===true).map(([id])=>id))}):null
  const link=id=>{const params=String(new URLSearchParams({...(id?{account:id}:{}),...(day===today?{}:{jour:day})}));return '#publication'+(params&&'?'+params)}
  const canPlan=card=>card.ready>0&&!past&&!card.block&&isPublicationProfile(profiles.get(card.id))
  const big=card=>future?card.coming:card.posted
  const line=card=>{
    const first=card.next?(future?'première ':'prochaine ')+hour(card.next):''
    if(future)return first||(canPlan(card)?readyText(card.ready):'Rien de prévu')
    if(past)return card.posted?'':'Rien ce jour-là'
    if(card.coming)return card.coming+' à venir'+(first?', '+first:', départ en cours')
    if(card.limit&&card.posted>=card.limit)return 'Journée complète'
    return canPlan(card)?readyText(card.ready):'Rien de prévu'
  }
  const count=card=><span className="pd-n"><b>{big(card)}</b>{card.limit>0&&!past&&<small>sur {card.limit}</small>}</span>
  const choose=next=>setDay(next===today?'':next)
  const open=account&&board?[...board.cards,...board.blocked].find(c=>c.id===account):null
  const opened=account&&board&&(open||{id:account,login:profiles.get(account)?.login||'Compte',posted:0,coming:0,limit:0,ready:0,untimed:0,rows:[],block:blockOf(profiles.get(account)?.block)})

  return <section className="pd" aria-label="Annonces postées par compte">
    {error&&<p role="alert" className="sc-error">{error}</p>}
    {data?.syncDelayed&&<p role="status">Scalency tarde à répondre : ce sont les derniers chiffres connus.</p>}
    {!board&&!error&&!health.error&&<p role="status">Chargement…</p>}
    {board&&!account&&<>
      <div className="pd-top"><p className="pd-total"><b>{future?board.coming:board.posted}</b> <span>{future?(board.coming>1?'annonces prévues':'annonce prévue'):(board.posted>1?'annonces postées':'annonce postée')}</span>
        {!future&&!past&&board.coming>0&&<small>{board.coming} encore à venir</small>}</p>
        <div className="pd-days" role="group" aria-label="Jour affiché">
          {[[today,'Aujourd’hui'],[addDays(today,-1),'Hier'],[addDays(today,1),'Demain']].map(([value,label])=><button key={label} type="button" aria-pressed={day===value} onClick={()=>choose(value)}>{label}</button>)}
          <input aria-label="Autre jour" type="date" value={day} onChange={e=>{if(validDay(e.target.value))choose(e.target.value)}}/></div></div>
      {board.blocked.length>0&&<div className="pd-bad">{board.blocked.map(card=><a key={card.id} href={link(card.id)} onClick={()=>{back.current=window.scrollY||0}}>
        <span><b>{card.login}</b> : {card.block.label.toLowerCase()}, {[card.posted&&plural(card.posted,'annonce postée','annonces postées'),card.coming&&plural(card.coming,'encore prévue','encore prévues')].filter(Boolean).join(', ')}</span><span>Voir</span></a>)}</div>}
      <div className="pd-grid">{board.cards.map(card=><a key={card.id} className={big(card)?'':'zero'} href={link(card.id)} onClick={()=>{back.current=window.scrollY||0}}>
        <strong>{card.login}</strong>{count(card)}
        {card.limit>0&&!past&&<span className="pd-bar" aria-hidden="true"><i style={{width:Math.min(100,big(card)/card.limit*100)+'%'}}/></span>}
        <span className="pd-line">{line(card)}{card.failed>0&&<> · <em>{plural(card.failed,'échec','échecs')}</em></>}</span></a>)}</div>
      {!board.cards.length&&<p>Aucun compte relié à afficher.</p>}
      {board.waiting>0&&<p className="pd-foot"><a href="#comptes">{plural(board.waiting,'compte pas encore prêt','comptes pas encore prêts')}</a>, rien ce jour-là.</p>}
      {board.asleep>0&&<p className="pd-foot"><a href="#comptes">{plural(board.asleep,'autre compte bloqué ou suspendu','autres comptes bloqués ou suspendus')}</a>, rien ce jour-là.</p>}
    </>}
    {opened&&<>
      <a className="pd-back" href={link('')}>← Tous les comptes</a>
      <div className="pd-top"><div><h2>{opened.login}</h2>{opened.block&&<p className="pd-block">{opened.block.label}</p>}
        <p className="pd-line">{dayTitle(day)}</p></div>{count(opened)}</div>
      {canPlan(opened)&&<a className="pub-primary pd-plan" href={programme(opened,day)}>{opened.ready===1?'Programmer l’annonce prête':'Programmer les '+Math.min(opened.ready,100)+' prêtes'}</a>}
      <div className="pub-panel">{opened.rows.map(row=>{
        const info=status(row),params=new URLSearchParams(row.job_id?{tab:'queue',job:row.job_id,account:row.account}:{lot:row.lot})
        return <article className="pd-event" key={row.id}><time dateTime={row.event_time}>{timeLabel(row.event_time)}</time>
          <strong>{row.title||row.sku||'Annonce sans titre'}</strong><span className={'pt-badge '+info.tone}>{info.label}</span><a href={'#publication?'+params}>Voir</a></article>
      })}{!opened.rows.length&&!opened.untimed&&<p className="pub-empty">Aucune annonce ce jour-là.</p>}
        {opened.untimed>0&&<p className="pd-untimed">{plural(opened.untimed,'annonce sans heure prévue','annonces sans heure prévue')}, absente{opened.untimed>1?'s':''} de cette liste.</p>}</div>
    </>}
  </section>
}
