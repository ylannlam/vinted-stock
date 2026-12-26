import {useEffect,useState,useSyncExternalStore} from 'react'
import {authenticatedFetch,catalogRequest} from '../lib/api'
import {authorizePhotoDeposit,forgetPhotoDeposit,receivePhotoDeposit} from '../lib/generatedPhotoDeposit'
import {MUSE_PHOTOS,museRun,museStop,museStore} from '../lib/musePhotos.js'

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
  if(!response.ok)throw Object.assign(new Error(result.error||'Muse est indisponible. Réessaie.'),{status:response.status})
  return result
}
// Même dépôt que l'extension ChatGPT : envoi des fichiers, puis enregistrement sur l'annonce (prix, mise de côté, rédaction).
async function deposit(target,images){
  const token=crypto.randomUUID(),reference=crypto.randomUUID()
  authorizePhotoDeposit(token,{sku:target.sku,reference,minimum:images.length,id:target.id,account:target.account,size:target.size,productId:target.productId})
  try{
    const photos=await Promise.all(images.map(image=>receivePhotoDeposit({operation:'upload',token,id:target.id,reference,base64:image.base64,mime:image.mime})))
    const submit=()=>receivePhotoDeposit({operation:'submit',token,id:target.id,reference,photos})
    // Réponse perdue pendant la rédaction de l'annonce : la même demande reprend le dépôt déjà commencé.
    try{await submit()}catch(error){if(!error?.transient)throw error;await submit()}
  }finally{forgetPhotoDeposit(token)}
}

export default function MusePhotos({rows,getTask,getViews}){
  const run=useSyncExternalStore(museStore.subscribe,museStore.get)
  const [status,setStatus]=useState(null),[error,setError]=useState('')
  useEffect(()=>{
    let current=true
    Promise.resolve().then(()=>catalogRequest('GET',undefined,'?view=muse-status')).then(s=>{if(current){setStatus(s);setError('')}}).catch(e=>{if(current)setError(e.message)})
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
  const price=status?.price||0.01,cost=waiting.length*MUSE_PHOTOS*price
  const left=status?.ready?Math.max(0,status.cap-status.spent):0
  async function launch(){
    if(run.busy||!waiting.length||!status?.ready)return
    setError('')
    let batch=waiting.slice(0,100),skipped=[]
    // Robes déjà parties vers ChatGPT ou lancées sur un autre ordinateur : laissées là-bas. Ce contrôle n'empêche jamais un lancement.
    const taken=await Promise.resolve().then(()=>catalogRequest('POST',{action:'photo-claims',station:museStation(),ids:batch.map(r=>r.id)})).then(r=>r.taken||[]).catch(()=>[])
    if(taken.length){
      skipped=batch.filter(r=>taken.includes(r.id)).map(row=>({row,text:'Déjà en cours avec ChatGPT ou sur un autre ordinateur.'}))
      batch=batch.filter(r=>!taken.includes(r.id))
    }
    const result=await museRun(batch,{getTask,getViews,generate,deposit},{skipped})
    const release=batch.filter(r=>result.robes[r.id]?.state!=='done').map(r=>r.id)
    if(release.length)void Promise.resolve().then(()=>catalogRequest('POST',{action:'photo-claims',station:museStation(),release})).catch(()=>{})
  }
  const robes=run.order.map(id=>({id,...run.robes[id]})),done=robes.filter(r=>r.state==='done').length
  const closed=robes.filter(r=>['done','error','skipped','left'].includes(r.state)).length
  const issues=robes.filter(r=>['error','skipped'].includes(r.state)),notStarted=robes.filter(r=>r.state==='left').length,guessed=robes.filter(r=>r.state==='done'&&r.guessed).length
  return <section className="sh-source sh-photo-robot" aria-label="Photos avec Muse">
    <div className="sh-robot-bar"><h2>Photos avec Muse</h2>
      <span className={'sh-robot-state'+(run.busy?' on':'')}>{run.stopping?'Arrêt en cours':run.busy?'En marche':!status?'Vérification…':status.ready?'Prêt':'À brancher'}</span>
      <p>{waiting.length?plural(waiting.length,'robe à faire','robes à faire')+' sur ce compte':'Aucune robe à faire sur ce compte'}</p>
      <div className="sh-robot-main">
        {run.busy?<button type="button" className="sh-stop" disabled={run.stopping} onClick={museStop}>{run.stopping?'Arrêt en cours…':'Arrêter'}</button>
          :<button type="button" className="sh-primary" disabled={!status?.ready||!waiting.length} onClick={launch}>
            {waiting.length?'Générer '+plural(waiting.length,'robe','robes')+' · '+dollars(cost):'Générer'}</button>}
      </div></div>
    <p className="sh-muted">Le site crée la face et le dos de chaque robe avec le fond et le prompt du compte, sans ChatGPT ni extension, puis dépose les photos sur l’annonce. Garde Stock Vinted ouvert pendant le lot.</p>
    {status?.ready&&<p>{dollars(MUSE_PHOTOS*price)} la robe · aujourd’hui {dollars(status.spent)} sur {dollars(status.cap)} · crédit restant {dollars(status.balance)}</p>}
    {status?.ready&&waiting.length>0&&cost>left+1e-9&&!run.busy&&<p className="sh-warning" role="status">Le plafond du jour laisse {dollars(left)} : la génération s’arrêtera avant la fin de ce lot.</p>}
    {status&&!status.ready&&<p className="sh-warning" role="status">{status.reason==='key'?'Muse n’est pas encore branché : la clé manque sur le serveur.':status.error||'Muse est indisponible pour le moment.'}</p>}
    {error&&<p className="sh-warning" role="alert">{error}</p>}
    {robes.length>0&&<div className="sh-robot-result" role="status">
      <strong>{run.busy?'Lot en cours':'Dernier lot'} · {done} / {robes.length} {robes.length>1?'robes déposées':'robe déposée'}</strong>
      <progress aria-label="Robes traitées" value={closed} max={robes.length}/>
      <span>{plural(run.images,'image payée','images payées')} ({dollars(run.images*price)})</span>
      {issues.length>0&&<span> · {issues.length} à revoir</span>}
      {notStarted>0&&<span> · {plural(notStarted,'robe pas lancée','robes pas lancées')}</span>}
      {run.stopping&&<span> · les robes en cours se terminent, les suivantes ne partent pas</span>}
      {guessed>0&&<span> · {guessed>1?guessed+' robes sans photo de dos sur SHEIN : dos déduits de la face':'1 robe sans photo de dos sur SHEIN : dos déduit de la face'}</span>}
      {run.halted&&<p className="sh-warning">{run.halted}</p>}
      {issues.length>0&&<ul style={{margin:'.4rem 0 0',paddingLeft:'1.1rem'}}>{issues.map(r=><li key={r.id}><strong style={{display:'inline',color:'inherit'}}>{r.sku}{r.size?' · '+r.size:''}</strong> : {r.text}</li>)}</ul>}
    </div>}
  </section>
}
