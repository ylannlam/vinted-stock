import {useCallback,useEffect,useState} from 'react'
import {query,act} from '../lib/scalency'
import {readViewCache,viewCacheEpoch,writeViewCache} from '../lib/viewCache'

// Le dernier rapport est partagé 5 min (la durée admise par le serveur) entre les écrans (accueil, atelier, publications) : en passant de l'un à l'autre,
// la liste des comptes s'affiche tout de suite, puis elle est relue. Si cette relecture échoue, le rapport repris de
// l'autre écran est retiré (comme avant : annuaire indisponible). Les contrôles avant publication restent côté serveur.
const sharedHealth=()=>{const entry=readViewCache(query,'account-health');return entry&&Date.now()-entry.at<300000?entry.value:null}
export function useAccountHealth(enabled=true){
  const [report,setReport]=useState(sharedHealth),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  const refresh=useCallback(()=>setRevision(v=>v+1),[])
  useEffect(()=>{
    if(!enabled)return
    let live=true,reading=false,confirmed=revision>0,settled=false
    async function read(){
      if(reading)return
      reading=true
      const epoch=viewCacheEpoch()
      try{
        const value=await query('account-health')
        settled=true
        if(!Array.isArray(value?.accounts))throw new Error('Liste des comptes indisponible.')
        writeViewCache(query,'account-health',{at:Date.now(),value},epoch)
        if(live){confirmed=true;setReport(value);setError('')}
      }catch(e){settled=true;if(live){if(!confirmed)setReport(null);setError(e.message||'Scalency est indisponible.')}}
      finally{reading=false}
    }
    const tick=()=>{if(document.visibilityState==='visible')read()}
    // Aucun rapport encore : la dernière copie connue s'affiche sans attendre Scalency, qui la remplace juste après.
    if(!sharedHealth())query('account-health',{quick:'1'}).then(value=>{
      if(live&&!settled&&Array.isArray(value?.accounts))setReport(current=>current||value)
    }).catch(()=>{})
    read()
    const timer=setInterval(tick,60000)
    document.addEventListener('visibilitychange',tick)
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[enabled,revision])
  return {report,error,refresh}
}
export function isPublicationProfile(account){
  return account?.linked===true&&!['banned','unlinked','starter','articles'].includes(account.block?.kind)
}
export function excludedPublicationAccount(health,id){
  // Une copie provisoire ne retire jamais le compte choisi : un compte tout juste relié peut y manquer.
  return !!id&&!!health.report&&!health.report.partial&&!health.report.accounts.some(account=>account.id===String(id)&&isPublicationProfile(account))
}
export function publicationProfiles(profiles,health){
  if(!health.report||health.error)return []
  const ids=new Set(health.report.accounts.filter(isPublicationProfile).map(account=>account.id))
  return profiles.filter(profile=>ids.has(profile.id))
}
export function preparationBlock(health,id){
  if(!id)return 'Choisis le compte de publication.'
  const current=health.report?.accounts.find(a=>a.id===String(id))
  if(current?.block&&current.block.kind!=='unknown')return current.block.label
  if(health.error||current?.block?.kind==='unknown')return 'État du compte indisponible'
  if(!health.report||!current&&health.report.partial)return 'Vérification du compte…'
  return current?'':'Compte introuvable dans Scalency'
}
// Only what the robot observed can be cleared here; a status of the Comptes tab is changed in the Comptes tab.
export function WorksButton({account,health}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  if(!account?.block?.observed)return null
  async function confirm(){
    if(!window.confirm(account.login+' : tu as vérifié dans Vinted que le compte fonctionne de nouveau ?'))return
    setBusy(true);setError('')
    try{await act('account-works',{account:account.id,seen:account.block.observedLatest||account.block.observedAt||null});health.refresh()}catch(e){setError(e.message||'Échec.')}finally{setBusy(false)}
  }
  return <> <button type="button" className="bs-link" disabled={busy} onClick={confirm}>{busy?'Enregistrement…':'Le compte fonctionne : reprendre'}</button>{error&&<span role="alert"> {error}</span>}</>
}
const when=value=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Paris'}).format(new Date(value))
export function AccountHealthNotice({health,id,overview=false,showOtherBans=true}){
  const entries=health.report?.accounts||[]
  const selected=entries.find(a=>a.id===String(id))
  const warning=id?preparationBlock(health,id):''
  const others=overview?entries.filter(a=>a.id!==String(id)&&
    (a.block?.kind==='banned'?showOtherBans:['temporary','restricted','blocked','review','shadowban','publication'].includes(a.block?.kind))):[]
  if(!warning&&!others.length&&!health.error){
    if(!selected)return null
    return <p className="sc-account-clear" role="status"><strong>{selected.login}</strong> · Aucun blocage de publication connu de l’atelier
      {' · '}<time dateTime={health.report.checkedAt}>{new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}).format(new Date(health.report.checkedAt))}</time></p>
  }
  return <aside className="sc-account-warning" aria-live="polite">
    {warning&&<p><strong>{selected?.login&&selected.login+' · '}{warning}</strong>{selected?.block?.kind==='starter'?<> — <a href="#comptes/articles">ouvrir Articles réels</a></>:selected?.block?.kind==='articles'?<> — <a href="#concurrents">ouvrir Concurrents</a></>:health.report||health.error?' — Préparation et mise en file suspendues.':''}
      {selected?.block?.observedAt&&' Blocage constaté par Scalency le '+when(selected.block.observedAt)+' (heure de Paris).'}
      {selected?.block?.until&&' Fin indiquée le '+when(selected.block.until)+' (heure de Paris).'}
      {selected?.block?.detail&&' '+selected.block.detail}<WorksButton account={selected} health={health}/></p>}
    {others.map(a=><p key={a.id}><strong>{a.login}</strong> · {a.block.label}{a.block.until&&' · fin '+when(a.block.until)}{a.block.detail&&' — '+a.block.detail}<WorksButton account={a} health={health}/></p>)}
    {health.error&&<p>La vérification auprès de Scalency a échoué.</p>}
    {(health.error||health.report)&&<button type="button" className="bs-link" onClick={health.refresh}>Revérifier les comptes</button>}
  </aside>
}
