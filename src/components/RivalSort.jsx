import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import './RivalPost.css'

// Tri des comptes suivis : un compte à la fois, quelques photos de son dressing, et deux boutons. « Drop : je garde » le
// valide pour de bon ; « Pas du drop » le sort du suivi. Ceux que l'IA du robot juge hors sujet arrivent en premier.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
export const sortOpinion=a=>a.verdict==='out'?'L’IA du robot pense que ce n’est pas du drop : '+a.other+' photos sur '+a.n+' montrent une marque, de l’ancien ou de l’occasion.'
  :a.verdict==='doubt'?'L’IA du robot hésite : '+a.other+' photos sur '+a.n+' ne ressemblent pas à du drop.'
  :a.verdict==='drop'?'L’IA du robot pense que c’est du drop.':'L’IA du robot n’a pas encore regardé ce compte.'

export default function RivalSort({total,onClose}){
  const [batch,setBatch]=useState(null),[left,setLeft]=useState(total),[error,setError]=useState(''),[busy,setBusy]=useState(''),[done,setDone]=useState({kept:0,out:0})
  const later=useRef([]),asked=useRef(0),box=useRef(null),gate=useRef(false)
  const load=useCallback(async()=>{
    const turn=++asked.current
    setError('')
    try{
      const next=await catalogRequest('GET',undefined,'?view=rival-sort&limit=6'+(later.current.length?'&skip='+later.current.slice(-200).join(','):''))
      if(turn===asked.current){setBatch(next.accounts);setLeft(next.left)}
    }catch(e){if(turn===asked.current){setError(e.message||'Tri indisponible. Réessaie.');setBatch(b=>b||[])}}
  },[])
  useEffect(()=>{load();box.current?.scrollIntoView?.({block:'start',behavior:'smooth'})},[load])
  const account=batch?.[0]||null
  // Le compte jugé sort de la pile ; la suite se charge quand elle est vide.
  const next=id=>{const rest=(batch||[]).filter(a=>a.id!==id);setBatch(rest);if(!rest.length)load()}
  async function decide(action){
    // Deux clics dans le même instant : une seule demande.
    if(gate.current||!account)return
    gate.current=true;setBusy(action);setError('')
    try{
      await catalogRequest('POST',{action,id:account.id})
      setDone(d=>action==='rival-keep'?{...d,kept:d.kept+1}:{...d,out:d.out+1});setLeft(n=>Math.max(0,n-1));next(account.id)
    }catch(e){setError(e.message||'Échec. Réessaie.')}finally{gate.current=false;setBusy('')}
  }
  const skip=()=>{if(gate.current||!account)return;later.current.push(account.id);next(account.id)}
  const waiting=Math.max(0,left-later.current.length)
  return <div className="sc-work ra rp rs rs-sort" ref={box}><section className="sc-panel" aria-label="Trier les comptes">
    <div className="sc-title"><h2>Trier les comptes</h2><button type="button" onClick={onClose}>Fermer</button></div>
    <p className="rs-sum" role="status">{plural(left,'compte à vérifier','comptes à vérifier')}{done.kept+done.out>0&&' · '+plural(done.kept,'gardé','gardés')+', '+plural(done.out,'retiré','retirés')+' cette fois'}</p>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {!batch&&!error&&<p className="ra-note" role="status">Chargement du premier compte…</p>}
    {batch&&!account&&!error&&<p className="ra-note" role="status">{later.current.length?'Il ne reste que les '+plural(later.current.length,'compte remis','comptes remis')+' à plus tard. Rouvre le tri pour les revoir.':'Tous tes comptes suivis sont vérifiés.'}</p>}
    {account&&<article className="rs-box" aria-label={'Compte '+account.login}>
      <div className="rso-head"><div><h3><a href={account.url} target="_blank" rel="noreferrer">{account.login} ↗</a></h3>
        <p className="ra-note">{[account.online!=null?plural(account.online,'annonce en ligne','annonces en ligne'):'',account.sold_at?'dernière vente vue le '+new Date(account.sold_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):'aucune vente vue',account.found?'trouvé par le robot':'ajouté par toi'].filter(Boolean).join(' · ')}</p></div>
        <p className={'rso-opinion '+account.verdict}>{sortOpinion(account)}</p></div>
      <div className="sc-tools rso-tools">
        <button type="button" className="sc-primary" disabled={!!busy} onClick={()=>decide('rival-keep')}>{busy==='rival-keep'?'Enregistrement…':'Drop : je garde'}</button>
        <button type="button" className="rso-out" disabled={!!busy} onClick={()=>decide('rival-reject')}>{busy==='rival-reject'?'Retrait…':'Pas du drop'}</button>
        <button type="button" disabled={!!busy} onClick={skip}>Plus tard</button>
      </div>
      {account.photos.length?<ul className="rso-photos">{account.photos.map((p,i)=><li key={p.image+i}><img src={p.image} alt="" referrerPolicy="no-referrer" loading="lazy"/><span>{p.title}</span>{p.price!=null&&<b>{euros(p.price)}</b>}</li>)}</ul>
        :<p className="ra-note">Aucune photo en mémoire : son dressing n’a pas encore été lu. Ouvre son profil pour juger, ou remets-le à plus tard.</p>}
      <p className="ra-note">« Pas du drop » sort le compte du suivi : le robot ne le reprendra plus. {waiting>1&&'Encore '+(waiting-1)+' après celui-ci.'}</p>
    </article>}
  </section></div>
}
