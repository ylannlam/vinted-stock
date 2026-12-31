import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import './RivalPost.css'

// Tri des comptes trouvés par le robot : une carte par compte, quelques photos de son dressing, et deux boutons. « Drop : je
// garde » le valide pour de bon ; « Pas du drop » le sort du suivi. Ceux que l'IA du robot juge hors sujet arrivent en premier.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const thinks={out:'Le robot pense : pas du drop',doubt:'Le robot hésite',drop:'Le robot pense : drop'}
export const sortOpinion=a=>a.verdict==='out'?a.other+' photos sur '+a.n+' montrent une marque, de l’ancien ou de l’occasion.'
  :a.verdict==='doubt'?a.other+' photos sur '+a.n+' ne ressemblent pas à du drop.'
  :a.verdict==='drop'?'Ses photos ressemblent à du drop.':'L’IA du robot n’a pas encore regardé ce compte.'
const facts=a=>[a.online!=null?plural(a.online,'annonce en ligne','annonces en ligne'):'',a.sold_at?'dernière vente vue le '+new Date(a.sold_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):'aucune vente vue',a.found?'trouvé par le robot':'ajouté par toi'].filter(Boolean).join(' · ')

// onChange(gardé, compte, reste) : la page met à jour ses nombres sans tout relire à chaque clic.
export default function RivalSort({total,onChange=()=>{}}){
  const [list,setList]=useState(null),[left,setLeft]=useState(total),[error,setError]=useState(''),[busy,setBusy]=useState(''),[loading,setLoading]=useState(false),[done,setDone]=useState({kept:0,out:0})
  const later=useRef([]),asked=useRef(0),gate=useRef(false),here=useRef([])
  here.current=list||[]
  // La suite s'ajoute sous les comptes déjà affichés.
  const load=useCallback(async()=>{
    const turn=++asked.current,skip=[...later.current,...here.current.map(a=>a.id)]
    setError('');setLoading(true)
    try{
      const next=await catalogRequest('GET',undefined,'?view=rival-sort&limit=6'+(skip.length?'&skip='+skip.slice(-200).join(','):''))
      if(turn!==asked.current)return
      setList(l=>[...l||[],...next.accounts.filter(a=>!(l||[]).some(x=>x.id===a.id))]);setLeft(next.left)
    }catch(e){if(turn===asked.current){setError(e.message||'Tri indisponible. Réessaie.');setList(l=>l||[])}}
    finally{if(turn===asked.current)setLoading(false)}
  },[])
  useEffect(()=>{load()},[load])
  // Le compte jugé sort de la liste ; la suite se charge quand elle est vide.
  const drop=id=>{const rest=here.current.filter(a=>a.id!==id);here.current=rest;setList(rest);if(!rest.length)load()}
  async function decide(account,action){
    // Deux clics dans le même instant : une seule demande.
    if(gate.current)return
    gate.current=true;setBusy(account.id+action);setError('')
    try{
      await catalogRequest('POST',{action,id:account.id})
      const kept=action==='rival-keep',rest=Math.max(0,left-1)
      setDone(d=>kept?{...d,kept:d.kept+1}:{...d,out:d.out+1});setLeft(rest);onChange(kept,account,rest);drop(account.id)
    }catch(e){setError(e.message||'Échec. Réessaie.')}finally{gate.current=false;setBusy('')}
  }
  const skip=account=>{if(gate.current)return;later.current.push(account.id);drop(account.id)}
  const more=Math.max(0,left-later.current.length-(list||[]).length)
  return <section className="rc-sort" aria-label="Trier les comptes">
    <div className="rc-bar"><h2>À trier · {left}</h2><p role="status">{done.kept+done.out>0?plural(done.kept,'gardé','gardés')+', '+plural(done.out,'retiré','retirés')+' cette fois':'C’est toi qui décides. « Pas du drop » sort le compte du suivi pour de bon.'}</p></div>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {!list&&!error&&<p className="ra-note" role="status">Chargement des comptes…</p>}
    {list&&!list.length&&!loading&&!error&&<p className="ra-note" role="status">{later.current.length?'Il ne reste que les '+plural(later.current.length,'compte remis','comptes remis')+' à plus tard. Reviens sur « Comptes » pour les revoir.':'Tous tes comptes suivis sont vérifiés.'}</p>}
    {list?.length>0&&<div className="rc-accounts">{list.map(a=><article key={a.id} className="rc-account" aria-label={'Compte '+a.login}>
      <div className="rc-account-top"><h3><a href={a.url} target="_blank" rel="noreferrer">{a.login} ↗</a></h3><button type="button" className="shop-link" disabled={!!busy} onClick={()=>skip(a)}>Plus tard</button></div>
      <p className={'rso-opinion '+(a.verdict||'')}><b>{thinks[a.verdict]||'Pas encore d’avis'}</b> {sortOpinion(a)}</p>
      <p className="rc-facts">{facts(a)}</p>
      {a.photos.length?<ul className="rso-photos">{a.photos.slice(0,8).map((p,i)=><li key={p.image+i} title={p.title}><img src={p.image} alt={p.title||''} referrerPolicy="no-referrer" loading="lazy"/>{p.price!=null&&<b>{euros(p.price)}</b>}</li>)}</ul>
        :<p className="ra-note">Aucune photo en mémoire : son dressing n’a pas encore été lu. Ouvre son profil pour juger, ou remets-le à plus tard.</p>}
      <div className="rc-two">
        <button type="button" className="shop-primary" disabled={!!busy} onClick={()=>decide(a,'rival-keep')}>{busy===a.id+'rival-keep'?'Enregistrement…':'Drop : je garde'}</button>
        <button type="button" className="shop-button rso-out" disabled={!!busy} onClick={()=>decide(a,'rival-reject')}>{busy===a.id+'rival-reject'?'Retrait…':'Pas du drop'}</button>
      </div>
    </article>)}</div>}
    {more>0&&list?.length>0&&<p className="rc-more"><button type="button" className="shop-button" disabled={loading} onClick={load}>{loading?'Chargement…':more>1?'Voir les '+more+' autres':'Voir le dernier'}</button></p>}
  </section>
}
