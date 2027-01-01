import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {authenticatedFetch,catalogRequest} from '../lib/api'
import {siteDown} from '../lib/siteDown.js'
import {authorizePhotoDeposit,forgetPhotoDeposit,receivePhotoDeposit} from '../lib/generatedPhotoDeposit'
import {MUSE_PHOTOS,museChain,museLot,museStop,museStore,patient} from '../lib/musePhotos.js'
import {usePersistedState} from '../lib/usePersistedState'

const dollars=n=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' $'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
// Ce navigateur, pour les robes réservées : ChatGPT (l'extension) et Muse ne prennent jamais la même robe.
function museStation(){
  try{
    const kept=localStorage.getItem('muse-station')
    if(/^[0-9a-f-]{36}$/.test(kept||''))return kept
    const id=crypto.randomUUID()
    localStorage.setItem('muse-station',id)
    return id
  }catch{return crypto.randomUUID()}
}
async function generate(request){
  // Une image prend 6 à 15 secondes ; le délai laisse passer un second essai côté serveur.
  const response=await authenticatedFetch('/api/catalog',{method:'POST',body:JSON.stringify({action:'muse-photo',...request}),signal:AbortSignal.timeout(170000)})
  const result=await response.json().catch(()=>({}))
  if(!response.ok)throw Object.assign(new Error(result.error||'Muse est indisponible. Réessaie.'),{status:response.status,down:siteDown(response,result)})
  return result
}
// Même dépôt que l'extension ChatGPT : envoi des fichiers, puis enregistrement sur l'annonce (prix, mise de côté, rédaction).
// Image payée : son envoi est refait trois fois avant d'abandonner. Un refus du site (robe remplacée…) n'est pas répété.
async function send(data,delay){
  for(let turn=0;;turn++){
    try{return await patient(()=>receivePhotoDeposit(data))}
    catch(error){
      if(turn>=3||error?.down||error?.status>=400&&error.status<500)throw error
      await new Promise(resolve=>setTimeout(resolve,delay*(turn+1)))
    }
  }
}
async function deposit(target,images,delay){
  const token=crypto.randomUUID(),reference=crypto.randomUUID()
  authorizePhotoDeposit(token,{sku:target.sku,reference,minimum:images.length,id:target.id,account:target.account,size:target.size,productId:target.productId})
  try{
    const photos=await Promise.all(images.map(image=>send({operation:'upload',token,id:target.id,reference,base64:image.base64,mime:image.mime},delay)))
    // Site coupé : les images sont payées, le dépôt attend son retour, même si l'arrêt a été demandé.
    const submit=()=>patient(()=>receivePhotoDeposit({operation:'submit',token,id:target.id,reference,photos}))
    // Réponse perdue pendant la rédaction de l'annonce : la même demande reprend le dépôt déjà commencé.
    try{await submit()}catch(error){if(!error?.transient)throw error;await submit()}
  }finally{forgetPhotoDeposit(token)}
}

// Robes réservées par ce navigateur le temps du lot, puis rendues si elles n'ont pas abouti.
const claims=body=>catalogRequest('POST',{action:'photo-claims',station:museStation(),...body})

// loadAllRows(accept) : les robes à préparer de tous les comptes ; allCount : leur nombre. Sans eux, seul le compte ouvert est proposé.
export default function MusePhotos({rows,getTask,getViews,loadAllRows=null,allCount=0,autoDelay=4000,retryDelay=3000}){
  const run=useSyncExternalStore(museStore.subscribe,museStore.get)
  const [status,setStatus]=useState(null),[error,setError]=useState('')
  // Case cochée : page ouverte, toutes les robes à préparer partent seules, compte après compte. Décochée au départ : Muse est payant.
  const [auto,setAuto]=usePersistedState('muse-chain',false)
  useEffect(()=>{
    let current=true
    patient(()=>catalogRequest('GET',undefined,'?view=muse-status'),{stopped:()=>!current}).then(s=>{if(current){setStatus(s);setError('')}}).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[run.runs])
  // Fermer l'onglet pendant un lot perdrait les images déjà payées et pas encore déposées.
  useEffect(()=>{
    if(!run.busy)return
    const warn=event=>{event.preventDefault();event.returnValue=''}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[run.busy])
  const waiting=rows.filter(r=>!r.submitted_at&&!r.images_generated)
  const total=loadAllRows?allCount:0,active=run.busy||run.chain
  const price=status?.price||0.01,cost=waiting.length*MUSE_PHOTOS*price,allCost=total*MUSE_PHOTOS*price
  const left=status?.ready?Math.max(0,status.cap-status.spent):0
  const api={getTask,getViews,generate,deposit:(target,images)=>deposit(target,images,retryDelay),claim:ids=>claims({ids}).then(r=>r.taken||[]),release:release=>claims({release})}
  async function launch(){
    if(active||!waiting.length||!status?.ready)return
    setError('')
    await museLot(waiting.slice(0,100),api)
  }
  // Clic sur « Tous les comptes » : tout repart, y compris les robes qui avaient échoué pendant cette visite.
  async function launchAll(){
    if(active||!total||!status?.ready)return
    setError('')
    const end=await museChain(loadAllRows,api,{again:true})
    if(end.error)setError(end.error)
  }
  // Départ automatique : dès que des robes attendent, après un court délai qui laisse le temps de décocher.
  // idle : le dernier passage n'a plus rien trouvé à lancer. La file n'est relue que si le nombre de robes en attente change
  // (une robe arrive ou part), jamais en boucle pour des robes qui ne peuvent pas partir.
  const automatic=auto&&!!loadAllRows&&!!status?.ready
  const [idle,setIdle]=useState(false),retry=useRef(null)
  useEffect(()=>()=>clearTimeout(retry.current),[])
  useEffect(()=>{setIdle(false)},[total])
  useEffect(()=>{
    if(!automatic||active||run.halted||!total||idle)return
    const timer=setTimeout(()=>{
      void museChain(loadAllRows,api,{keep:true}).then(end=>{
        setIdle(true)
        if(!end.error)return
        // Lecture de la file interrompue : nouvel essai dans une minute.
        setError(end.error)
        clearTimeout(retry.current)
        retry.current=setTimeout(()=>setIdle(false),60000)
      })
    },autoDelay)
    return ()=>clearTimeout(timer)
  },[automatic,active,run.halted,total,idle])
  const robes=run.order.map(id=>({id,...run.robes[id]})),done=robes.filter(r=>r.state==='done').length
  const closed=robes.filter(r=>['done','error','skipped','left'].includes(r.state)).length
  const issues=robes.filter(r=>['error','skipped'].includes(r.state)),notStarted=robes.filter(r=>r.state==='left').length,guessed=robes.filter(r=>r.state==='done'&&r.guessed).length
  return <section className="sh-source sh-photo-robot" aria-label="Photos avec Muse">
    <div className="sh-robot-bar"><h2>Photos avec Muse</h2>
      <span className={'sh-robot-state'+(active?' on':'')}>{run.stopping?'Arrêt en cours':active?'En marche':!status?'Vérification…':status.ready?'Prêt':'À brancher'}</span>
      <p>{waiting.length?plural(waiting.length,'robe à faire','robes à faire')+' sur ce compte':'Aucune robe à faire sur ce compte'}{total>0&&' · '+total+' sur tous les comptes'}</p>
      <div className="sh-robot-main">
        {/* Arrêter coupe aussi le départ automatique : sinon la génération repartirait aussitôt. */}
        {active?<button type="button" className="sh-stop" disabled={run.stopping} onClick={()=>{if(auto)setAuto(false);museStop()}}>{run.stopping?'Arrêt en cours…':'Arrêter'}</button>
          :<>{total>0&&<button type="button" disabled={!status?.ready} onClick={launchAll} title="Toutes les robes à préparer, compte après compte">Tous les comptes ({total}) · {dollars(allCost)}</button>}
            <button type="button" className="sh-primary" disabled={!status?.ready||!waiting.length} onClick={launch}>
            {waiting.length?'Générer '+plural(waiting.length,'robe','robes')+' · '+dollars(cost):'Générer'}</button></>}
      </div></div>
    <p className="sh-muted">Le site crée la face et le dos de chaque robe avec le fond et le prompt du compte, sans ChatGPT ni extension, puis dépose les photos sur l’annonce. Garde Stock Vinted ouvert pendant le lot.</p>
    {status?.ready&&<p>{dollars(MUSE_PHOTOS*price)} la robe · aujourd’hui {dollars(status.spent)} sur {dollars(status.cap)} · crédit restant {dollars(status.balance)}</p>}
    {loadAllRows&&<div className="sh-robot-settings"><div className="sh-robot-actions">
      <label className="sh-check" title="Page ouverte : toutes les robes à préparer partent seules, compte après compte."><input type="checkbox" checked={!!auto} disabled={run.stopping} onChange={()=>{setIdle(false);setAuto(!auto)}}/> Génération automatique</label>
      <small>{auto?'Page ouverte : toutes les robes à préparer partent seules, compte après compte, jusqu’au plafond du jour.':'Coche pour que toutes les robes partent seules, sans cliquer compte par compte.'}</small></div></div>}
    {status?.ready&&!active&&(auto?allCost:cost)>left+1e-9&&<p className="sh-warning" role="status">Le plafond du jour laisse {dollars(left)} : la génération s’arrêtera avant la fin.</p>}
    {status&&!status.ready&&<p className="sh-warning" role="status">{status.reason==='key'?'Muse n’est pas encore branché : la clé manque sur le serveur.':status.error||'Muse est indisponible pour le moment.'}</p>}
    {error&&<p className="sh-warning" role="alert">{error}</p>}
    {robes.length>0&&<div className="sh-robot-result" role="status">
      <strong>{run.busy?'Lot en cours':'Dernier lot'} · {done} / {robes.length} {robes.length>1?'robes déposées':'robe déposée'}</strong>
      <progress aria-label="Robes traitées" value={closed} max={robes.length}/>
      <span>{plural(run.images,'image payée','images payées')} ({dollars(run.images*price)})</span>
      {issues.length>0&&<span> · {issues.length} à revoir</span>}
      {notStarted>0&&<span> · {plural(notStarted,'robe pas lancée','robes pas lancées')}</span>}
      {run.cut&&run.busy&&<p className="sh-warning">Le site redémarre : le lot attend et reprend tout seul. Garde cette page ouverte.</p>}
      {run.stopping&&<span> · les robes en cours se terminent, les suivantes ne partent pas</span>}
      {guessed>0&&<span> · {guessed>1?guessed+' robes sans photo de dos sur SHEIN : dos déduits de la face':'1 robe sans photo de dos sur SHEIN : dos déduit de la face'}</span>}
      {run.halted&&<p className="sh-warning">{run.halted}{auto&&!!loadAllRows&&' La génération automatique est en pause : elle reprend quand tu cliques « Tous les comptes ».'}</p>}
      {issues.length>0&&<ul style={{margin:'.4rem 0 0',paddingLeft:'1.1rem'}}>{issues.map(r=><li key={r.id}><strong style={{display:'inline',color:'inherit'}}>{r.sku}{r.size?' · '+r.size:''}</strong> : {r.text}</li>)}</ul>}
    </div>}
  </section>
}
