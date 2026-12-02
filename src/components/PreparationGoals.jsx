import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
export const preparationLink=(account,lot)=>'#alicia/preparations'+(account?'?'+new URLSearchParams(lot?{account,lot}:{account}):'')
const fresh=(account={})=>({key:crypto.randomUUID(),account:account.id||'',size:account.default_size||'',quantity:'1'})

function requestKey(entry){
  const key='shein-distribution-retry:'+JSON.stringify([entry.account,entry.size.trim(),Number(entry.quantity)])
  let id
  try{id=sessionStorage.getItem(key)}catch{}
  id=id||entry.key
  try{sessionStorage.setItem(key,id)}catch{}
  return {key,id}
}
export default function PreparationGoals(){
  const [accounts,setAccounts]=useState([]),[entries,setEntries]=useState([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[results,setResults]=useState({})
  const working=useRef(false)
  useEffect(()=>{let live=true
    catalogRequest('GET',undefined,'?view=goals').then(rows=>{if(live){setAccounts(rows);if(rows.length)setEntries([fresh(rows.find(r=>r.default_size)||rows[0])])}})
      .catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)})
    return ()=>{live=false}
  },[])
  function edit(i,values){
    setEntries(rows=>rows.map((r,j)=>i===j?{...r,...values,key:crypto.randomUUID()}:r));setError('')
  }
  async function submit(e){
    e.preventDefault();if(working.current)return
    working.current=true;setBusy(true);setError('')
    try{
      for(const row of entries){
        if(results[row.key])continue
        const {key,id}=requestKey(row)
        const result=await catalogRequest('POST',{action:'distribute',account:row.account,size:row.size.trim(),quantity:Number(row.quantity),request_id:id})
        setResults(old=>({...old,[row.key]:{...result,lot:id}}))
        try{sessionStorage.removeItem(key)}catch{}
      }
    }catch(e){setError(e.message)}finally{working.current=false;setBusy(false)}
  }
  const done=entries.length>0&&entries.every(e=>results[e.key])
  return <section className="sh-prep sh-distribute"><h2>Répartir des articles</h2><p className="sh-muted">Choisis le compte, sa taille et le nombre d’articles à ajouter à sa file.</p>
    {loading?<p role="status">Chargement des comptes…</p>:!!entries.length&&<form onSubmit={submit}>
      {entries.map((row,i)=>{
        const account=accounts.find(a=>a.id===row.account),result=results[row.key]
        return <div key={i} className="sh-order"><fieldset disabled={busy||!!result}>
          <label>Compte<select value={row.account} onChange={e=>{const a=accounts.find(x=>x.id===e.target.value);edit(i,{account:a.id,size:a.default_size||''})}}>
            {accounts.filter(a=>a.id===row.account||!entries.some(e=>e.account===a.id)).map(a=><option key={a.id} value={a.id}>{a.login||a.id}</option>)}</select></label>
          <label>Taille<input value={row.size} list="sh-usual-sizes" maxLength={80} required placeholder="Ex. L" onChange={e=>edit(i,{size:e.target.value})}/></label>
          <label>Articles à ajouter<input type="number" min="1" max="250" step="1" required value={row.quantity} onChange={e=>edit(i,{quantity:e.target.value})}/></label>
          {entries.length>1&&<button type="button" className="sh-quiet" onClick={()=>setEntries(entries.filter((_,j)=>i!==j))}>Retirer</button>}
        </fieldset>
        {!result&&account&&<p className="sh-account-link"><a href={preparationLink(row.account)}>Voir la file de {account.login||row.account} ({account.pending_count||0}) →</a>{account.waiting>0&&' · '+account.waiting+' en attente de référence'}</p>}
        {result&&<div className={'sh-result'+(!result.assigned?' sh-wait':'')} role="status">
          <strong>{result.assigned} sur {result.quantity} ajouté{result.assigned>1?'s':''} à la file de {account.login||account.id}</strong>
          {result.missing>0&&<p>{result.missing} en attente. {result.catalog_count===0?'Le catalogue ne contient encore aucune fiche reconnue.':[
            result.skipped?.already>0&&result.skipped.already+' déjà utilisé(s) sur ce compte',result.skipped?.size>0&&result.skipped.size+' sans taille '+row.size+' disponible',
            result.skipped?.unverified>0&&result.skipped.unverified+' à vérifier par le robot'].filter(Boolean).join(' · ')} La demande sera reprise automatiquement.</p>}
          <a href={preparationLink(row.account,result.lot)}>Ouvrir les articles de {account.login||account.id} →</a>
        </div>}</div>
      })}
      <datalist id="sh-usual-sizes">{['XS','S','M','L','XL','2XL','3XL','4XL'].map(s=><option key={s}>{s}</option>)}</datalist>
      <div className="sh-actions">{!done&&entries.length<accounts.length&&<button type="button" disabled={busy} onClick={()=>setEntries([...entries,fresh(accounts.find(a=>!entries.some(e=>e.account===a.id)))])}>Ajouter un compte</button>}
        {done?<button className="sh-secondary" type="button" onClick={()=>{setEntries([fresh(accounts.find(a=>a.id===entries[0].account))]);setResults({})}}>Nouvelle répartition</button>:
        <button className="sh-primary" disabled={busy}>{busy?'Répartition en cours…':'Répartir les articles'}</button>}</div>
    </form>}
    {!loading&&!entries.length&&!error&&<p>Aucun compte actif disponible.</p>}{error&&<p role="alert">{error}</p>}
  </section>
}
