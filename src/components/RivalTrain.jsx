import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import './RivalPost.css'

// Entraînement du robot des vêtements : un compte à la fois, ses photos, et une réponse, « Bon compte » ou « Pas bon ». Le
// robot en tire ce qui fait un bon compte. Avant dix réponses, il ne suit seul que les comptes drop qui vendent beaucoup.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
export function trainLine(t){
  const n=t.good+t.bad
  if(t.ready)return 'Robot entraîné ('+plural(n,'réponse','réponses')+') : il suit seul les comptes évidents et te demande les autres.'
  if(n<t.goal)return n+' réponse'+(n>1?'s':'')+' sur '+t.goal+'. En attendant, le robot ne suit seul que les comptes drop qui vendent beaucoup.'
  if(t.good<3)return plural(n,'réponse','réponses')+', dont '+plural(t.good,'bon compte','bons comptes')+'. Il en faut au moins 3 bons pour qu’il sache quoi chercher.'
  return plural(n,'réponse','réponses')+'. Le robot en retrouve '+t.agree+' % tout seul : encore quelques-unes, il lui en faut 80 %.'
}
export const accountFacts=a=>[a.fresh?'trouvé par le robot':a.busy?'suivi d’office : il vend beaucoup':'déjà suivi',a.pace>a.sales?'environ '+a.pace+' ventes en 30 jours, d’après ses évaluations':a.sales!=null?plural(a.sales,'vente','ventes')+' en 30 jours':a.sold_at?'dernière vente vue le '+new Date(a.sold_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):'aucune vente vue',
  a.online!=null?plural(a.online,'annonce en ligne','annonces en ligne'):''].filter(Boolean).join(' · ')

export default function RivalTrain({train,onClose}){
  const [batch,setBatch]=useState(null),[state,setState]=useState(train),[error,setError]=useState(''),[busy,setBusy]=useState(''),[links,setLinks]=useState(''),[note,setNote]=useState('')
  const later=useRef([]),asked=useRef(0),box=useRef(null),gate=useRef(false)
  const load=useCallback(async()=>{
    const turn=++asked.current
    setError('')
    try{
      const {accounts,...next}=await catalogRequest('GET',undefined,'?view=rival-train&limit=6'+(later.current.length?'&skip='+later.current.slice(-200).join(','):''))
      if(turn===asked.current){setBatch(accounts);setState(next)}
    }catch(e){if(turn===asked.current){setError(e.message||'Entraînement indisponible. Réessaie.');setBatch(b=>b||[])}}
  },[])
  useEffect(()=>{load();box.current?.scrollIntoView?.({block:'start',behavior:'smooth'})},[load])
  const account=batch?.[0]||null
  const next=id=>{const rest=(batch||[]).filter(a=>a.id!==id);setBatch(rest);if(!rest.length)load()}
  // Deux clics dans le même instant : une seule demande.
  async function send(label,body,done){
    if(gate.current)return
    gate.current=true;setBusy(label);setError('');setNote('')
    try{done(await catalogRequest('POST',body))}catch(e){setError(e.message||'Échec. Réessaie.')}finally{gate.current=false;setBusy('')}
  }
  const judge=good=>account&&send(good?'good':'bad',{action:'rival-train',id:account.id,good},()=>{
    // Le nombre exact, et ce que le robot en a appris, reviennent avec les comptes suivants.
    setState(s=>({...s,good:s.good+(good?1:0),bad:s.bad+(good?0:1),left:Math.max(0,s.left-1)}));next(account.id)
  })
  const show=e=>{e.preventDefault();if(links.trim())send('links',{action:'rival-train-add',links},r=>{
    setLinks('');setNote(plural(r.examples,'bon compte montré','bons comptes montrés')+' au robot. Il lit '+(r.examples>1?'leurs dressings':'son dressing')+' puis cherche des vendeurs qui y ressemblent.');load()
  })}
  const skip=()=>{if(gate.current||!account)return;later.current.push(account.id);next(account.id)}
  return <div className="sc-work ra rp rs rs-sort" ref={box}><section className="sc-panel" aria-label="Entraîner le robot des vêtements">
    <div className="sc-title"><h2>Entraîner le robot des vêtements</h2><button type="button" onClick={onClose}>Fermer</button></div>
    <p className="rs-sum" role="status">{trainLine(state)}</p>
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {!batch&&!error&&<p className="ra-note" role="status">Chargement du premier compte…</p>}
    {batch&&!account&&!error&&<p className="ra-note" role="status">{later.current.length?'Il ne reste que '+plural(later.current.length,'compte remis','comptes remis')+' à plus tard. Rouvre l’entraînement pour '+(later.current.length>1?'les':'le')+' revoir.':'Plus aucun compte à juger. Le robot en cherche d’autres : reviens plus tard.'}</p>}
    {account&&<article className="rs-box" aria-label={'Compte '+account.login}>
      <div className="rso-head"><div><h3><a href={account.url} target="_blank" rel="noreferrer">{account.login} ↗</a></h3>
        <p className="ra-note">{accountFacts(account)}</p></div>
        {account.why.length>0&&<p className="rso-opinion">Le robot a vu : {account.why.join(', ')}.</p>}</div>
      <p className="rt-ask">Est-ce un bon compte drop de vêtements SHEIN ?</p>
      <div className="sc-tools rso-tools">
        <button type="button" className="sc-primary" disabled={!!busy} onClick={()=>judge(true)}>{busy==='good'?'Enregistrement…':'Bon compte'}</button>
        <button type="button" className="rso-out" disabled={!!busy} onClick={()=>judge(false)}>{busy==='bad'?'Enregistrement…':'Pas bon'}</button>
        <button type="button" disabled={!!busy} onClick={skip}>Plus tard</button>
      </div>
      {account.photos.length?<ul className="rso-photos">{account.photos.map((p,i)=><li key={p.image+i}><img src={p.image} alt="" referrerPolicy="no-referrer" loading="lazy"/><span>{p.title}</span>{p.price!=null&&<b>{euros(p.price)}</b>}</li>)}</ul>
        :<p className="ra-note">Aucune photo en mémoire : son dressing n’a pas encore été lu. Ouvre son profil pour juger, ou remets-le à plus tard.</p>}
      <p className="ra-note">« Bon compte » : le robot le suit. « Pas bon » : il ne le reprendra plus.{state.left-later.current.length>1&&' Encore '+(state.left-later.current.length-1)+' après celui-ci.'}</p>
    </article>}
    <form className="rt-links" onSubmit={show}>
      <label><span>Tu connais un bon compte ? Colle le lien de son profil Vinted.</span>
        <input value={links} onChange={e=>setLinks(e.target.value)} placeholder="https://www.vinted.fr/member/…"/></label>
      <button type="submit" disabled={!links.trim()||!!busy}>{busy==='links'?'Envoi…':'Montrer au robot'}</button>
    </form>
    {note&&<p className="ra-note" role="status">{note}</p>}
  </section></div>
}
