import {useEffect,useRef,useState} from 'react'
import {act,query} from '../lib/scalency'
import {preparationBlock} from './ScalencyAccountHealth'
import {allAccountsSummary,planAllAccounts,variantOf} from '../lib/batchSelection'
import './ScalencyBatchStudio.css'

// Un seul clic pour tous les comptes : chaque compte reçoit son lot (fiches prêtes, places libres du jour).
const total=plan=>plan.reduce((n,p)=>n+p.send.length,0)
// Trois comptes à la fois : le bilan arrive environ trois fois plus vite, sans surcharger le serveur.
async function inGroups(items,size,work){
  for(let i=0;i<items.length;i+=size)await Promise.all(items.slice(i,i+size).map((item,j)=>work(item,i+j)))
}
function Dialog({plan,busy,progress,note,results,lotBase,buttonClass,onClose,onSend}){
  const dialog=useRef(null)
  useEffect(()=>{const el=dialog.current;el.showModal();return ()=>el.close()},[])
  const n=total(plan)
  return <dialog className="bs-discard-dialog bs-all-dialog" ref={dialog} aria-labelledby="bs-all-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <h2 id="bs-all-title">{results?'Résultat de l’envoi':'Poster tous les comptes'}</h2>
    {results?<ul>{results.map(r=><li key={r.account} className={r.ok?'':'bs-problem'}><strong>{r.login}</strong> · {r.text}
      {r.lotId&&<> · <a href={lotBase+'?lot='+r.lotId}>Suivre le lot</a></>}</li>)}</ul>:<>
      {note&&<p className="bs-problem" role="status">{note}</p>}
      <p>{allAccountsSummary(plan)}</p>
      <ul>{plan.map(p=><li key={p.account} className={p.send.length?'':'bs-meta'}><strong>{p.login}</strong> · {p.send.length?
        p.send.length+' annonce'+(p.send.length>1?'s':'')+(p.waiting?' · '+p.waiting+' resteront pour un autre jour':''):p.reason}
        {p.duplicates>0&&<span className="bs-problem"> · {p.duplicates} doublon{p.duplicates>1?'s':''} possible{p.duplicates>1?'s':''} gardé{p.duplicates>1?'s':''} en brouillon</span>}</li>)}</ul>
      <p className="bs-meta">{busy?'Garde cet onglet ouvert jusqu’au bilan · '+progress:'Garde cet onglet ouvert jusqu’au bilan. Ensuite, le serveur transmet les annonces à Scalency au rythme de chaque compte, même onglet fermé.'}</p></>}
    <div className="bs-actions"><button type="button" autoFocus disabled={busy} onClick={onClose}>{results?'Fermer':'Annuler'}</button>
      {!results&&<button type="button" className={buttonClass} disabled={busy||!n} onClick={onSend}>{busy?'Envoi en cours…':'Mettre en file ('+n+')'}</button>}</div>
  </dialog>
}

async function readyRows(account){
  // Jusqu'à 3 pages de 100 : des doublons en tête de liste ne doivent pas cacher les fiches suivantes.
  const rows=[]
  for(let page=0;page<3;page++){
    const r=await query('batch-drafts',{account,ready:'1',summary:'1',page})
    rows.push(...r.rows)
    if(rows.length>=r.total||r.rows.length<r.pageSize)break
  }
  return rows
}

export default function PostAllAccounts({profiles,health,cadence,disabled,lotBase='#publication',buttonClass='sc-primary',onDone}){
  const [plan,setPlan]=useState(null),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false)
  const [results,setResults]=useState(null),[error,setError]=useState(''),[note,setNote]=useState(''),[progress,setProgress]=useState('')
  const lock=useRef(false),inputs=useRef(null)
  const blockOf=id=>preparationBlock(health,id)
  async function prepare(){
    if(lock.current)return
    lock.current=true;setLoading(true);setError('');setResults(null);setNote('')
    try{
      const ready={},duplicates={},errors={}
      await inGroups(profiles.filter(p=>!blockOf(p.id)),3,async p=>{
        try{
          const rows=await readyRows(p.id)
          ready[p.id]=rows
          // Une seule fiche par SKU et taille est contrôlée (les autres restent en brouillon) : sinon
          // lot-duplicates signale les deux fiches l'une contre l'autre. 100 fiches par appel au plus.
          const seen=new Set(),heads=rows.filter(r=>{const k=variantOf(r);if(!k)return true;if(seen.has(k))return false;seen.add(k);return true})
          duplicates[p.id]={}
          for(let i=0;i<heads.length;i+=100)Object.assign(duplicates[p.id],await act('lot-duplicates',{account:p.id,ids:heads.slice(i,i+100).map(r=>r.id)}))
        }catch(e){errors[p.id]=e.message||'Connexion interrompue.'}
      })
      inputs.current={accounts:profiles,ready,duplicates,errors}
      setPlan(planAllAccounts({...inputs.current,cadence:cadence.rows,blockOf}))
    }catch(e){setError(e.message)}
    finally{lock.current=false;setLoading(false)}
  }
  async function send(){
    if(lock.current||!plan)return
    lock.current=true;setBusy(true);setNote('')
    let sentSome=false
    try{
      // Places du jour relues juste avant l'envoi : si elles ont changé, on montre le nouveau total à confirmer.
      setProgress('Vérification des places du jour…')
      const fresh=planAllAccounts({...inputs.current,cadence:await query('cadence').catch(e=>{throw Error('Places du jour illisibles : rien n’est parti. '+(e.message||''))}),blockOf})
      const changed=fresh.some((p,i)=>p.send.length!==plan[i].send.length)
      if(changed){setPlan(fresh);setNote('Les places du jour ont changé depuis la préparation. Vérifie le nouveau total puis confirme.');return}
      const todo=fresh.filter(x=>x.send.length),done=[]
      let finished=0
      setProgress('0 compte sur '+todo.length)
      await inGroups(todo,3,async(p,i)=>{
        try{
          const lot=await act('accept-lot',{account:p.account,entries:p.send.map(({id,version})=>({id,version}))})
          sentSome=true
          done[i]={account:p.account,login:p.login,ok:true,lotId:lot.id,text:p.send.length+' annonce'+(p.send.length>1?'s':'')+' en file'}
        }catch(e){done[i]={account:p.account,login:p.login,ok:false,text:e.message}}
        setProgress(++finished+' compte'+(finished>1?'s':'')+' sur '+todo.length)
      })
      setResults(done)
    }catch(e){setNote(e.message)}
    finally{lock.current=false;setBusy(false);setProgress('');if(sentSome)onDone?.()}
  }
  function close(){setPlan(null);setResults(null);setNote('')}
  const unavailable=!health.report||!!health.error||cadence.loading||!!cadence.error||!profiles.length
  // Un bouton grisé dit toujours pourquoi.
  const why=health.error?'État des comptes illisible : '+(health.error.message||health.error):cadence.error?'Places du jour illisibles : '+(cadence.error.message||cadence.error)
    :!health.report||cadence.loading?'Lecture des comptes et des places du jour…':!profiles.length?'Aucun compte relié ne peut publier.':''
  return <div className="bs-all">
    <button type="button" className={buttonClass} title="Met en file les fiches prêtes de chaque compte, dans la limite des places du jour." disabled={disabled||unavailable||loading||busy} onClick={prepare}>{loading?'Recherche des fiches prêtes…':'Poster tous les comptes'}</button>
    {why&&!loading&&<small className="bs-meta" role="status">{why}</small>}
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {plan&&<Dialog plan={plan} busy={busy} progress={progress} note={note} results={results} lotBase={lotBase} buttonClass={buttonClass} onClose={close} onSend={send}/>}
  </div>
}
