import {useEffect,useState} from 'react'
import {act,formatDate,query} from '../lib/scalency'
import './ScalencyLinkNotice.css'

// Scalency coupe les notifications après 20 échecs : l'écran le dit au lieu de les croire actives.
// L'état est relu au plus toutes les 30 minutes par page.
let known=null
export default function ScalencyLinkNotice(){
  const [state,setState]=useState(known?.value||null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    if(known&&Date.now()-known.at<1800000)return
    let live=true
    query('connection').then(value=>{known={at:Date.now(),value};if(live)setState(value)}).catch(()=>{})
    return()=>{live=false}
  },[])
  if(!state||!state.configured||state.webhook)return null
  async function enable(){
    setBusy(true);setError('')
    try{await act('webhook');known={at:Date.now(),value:{...state,webhook:true}};setState(known.value)}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <p className="sc-link-notice" role="status"><span>{state.cut
    ?'Les notifications de Scalency sont coupées'+(state.since?' depuis le '+formatDate(state.since):'')+' : les ventes et publications n’arrivent qu’à l’ouverture d’un écran.'
    :'Les notifications de Scalency ne sont pas activées.'}{error&&<b> {error}</b>}</span>
    <button type="button" disabled={busy} onClick={enable}>{busy?'Activation…':state.cut?'Réactiver':'Activer'}</button></p>
}
