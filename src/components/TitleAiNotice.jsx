import {useEffect,useState} from 'react'
import {query} from '../lib/scalency'

const day=d=>new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(d)
const clock=d=>new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}).format(d)
export function titleAiMessage(paused,now=new Date()){
  if(!paused)return ''
  const end=new Date(paused.until),when=(day(end)===day(now)?'':'le '+day(end)+' ')+'vers '+clock(end)
  return paused.reason==='quota'
    ?{title:'Quota gratuit de l’IA atteint.',text:'Le site écrit les titres à sa place. L’IA reprend toute seule '+when+'.'}
    :{title:'L’IA des titres ne répond plus (accès refusé par Google).',text:'Le site écrit les titres à sa place. Nouvel essai '+when+'.'}
}
// Shown only while the AI is out; the titles keep being written meanwhile.
export default function TitleAiNotice(){
  const [paused,setPaused]=useState(null)
  useEffect(()=>{
    let live=true
    const read=()=>Promise.resolve().then(()=>query('title-ai')).then(r=>{if(live)setPaused(r?.paused||null)}).catch(()=>{})
    read()
    const timer=setInterval(()=>{if(!document.hidden)read()},120000)
    return ()=>{live=false;clearInterval(timer)}
  },[])
  const message=titleAiMessage(paused)
  return message?<p role="status" style={{background:'#fff7e6',border:'1px solid #f0d9a8',borderRadius:9,padding:'10px 14px',margin:'10px 0',color:'#6b4a12'}}><strong>{message.title}</strong> {message.text}</p>:null
}
