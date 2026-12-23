import {useCallback,useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {safeUrl} from '../lib/fulfillment'
import {preparationLink} from './PreparationGoals'
import SmallPhoto from './SmallPhoto'

export const pickLink=account=>'#catalogue?'+new URLSearchParams({pour:account||''})
export const pickLimit=50
const field='border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-teal-600 min-h-[40px]'
const primary='rounded-lg px-4 py-2 min-h-[40px] text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40'
const robes=n=>n+' robe'+(n>1?'s':'')

// Choisir soi-même les robes d'un compte : le compte et sa taille en haut, les robes cochées dans une barre en bas.
export default function AccountPick({account,selection,products,onSelect,onClear,onChoices,hide,onHide}){
  const [accounts,setAccounts]=useState(null),[size,setSize]=useState(''),[choices,setChoices]=useState(null),[checking,setChecking]=useState(false)
  const [error,setError]=useState(''),[sending,setSending]=useState(false),[done,setDone]=useState(null),[revision,setRevision]=useState(0)
  const gate=useRef(false),order=useRef(null)
  useEffect(()=>{
    let live=true
    catalogRequest('GET',undefined,'?view=daily-goals&quick=1').then(r=>{if(live)setAccounts([...r.accounts].sort((a,b)=>a.login.localeCompare(b.login,'fr')))}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[revision])
  const current=accounts?.find(a=>a.account===account),login=current?.login||account
  // La taille du compte, sauf si une autre est choisie pour cette fois.
  const wanted=size||current?.size||''
  useEffect(()=>{setSize('');setDone(null);setError('')},[account])
  useEffect(()=>{
    setChoices(null);onChoices({})
    if(!account||!wanted)return
    let live=true
    setChecking(true)
    // Laisse le temps d'écrire la taille avant de tout vérifier.
    const timer=setTimeout(()=>catalogRequest('GET',undefined,'?'+new URLSearchParams({view:'pick-choices',account,size:wanted})).then(r=>{if(live){setChoices(r);onChoices(r)}})
      .catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setChecking(false)}),250)
    return ()=>{live=false;clearTimeout(timer);setChecking(false)}
  },[account,wanted,revision,onChoices])
  const byId=new Map(products.map(p=>[p.id,p])),refused=choices?.refused||{}
  const chosen=selection.map(id=>byId.get(id)).filter(Boolean),good=chosen.filter(p=>!refused[p.id]),tooMany=good.length>pickLimit
  const send=useCallback(async(ids,forSize)=>{
    if(gate.current)return
    gate.current=true;setSending(true);setError('');setDone(null)
    // Le même envoi garde son numéro : une réponse perdue puis un nouveau clic ne créent jamais deux fois les robes.
    const key=JSON.stringify([account,forSize,ids])
    if(order.current?.key!==key)order.current={key,id:crypto.randomUUID()}
    const body={action:'pick-for-account',account,size:forSize,product_ids:ids,request_id:order.current.id}
    try{
      const result=await catalogRequest('POST',body).catch(e=>{if(!e.transient)throw e;return catalogRequest('POST',body)})
      order.current=null
      setDone(result);onClear(ids);setRevision(n=>n+1)
    }catch(e){setError(e.message)}finally{gate.current=false;setSending(false)}
  },[account,onClear])
  return <>
    <section aria-label="Choisir les robes d’un compte" className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-teal-950">Compte<select className={field+' block mt-1 min-w-[13rem]'} value={account} disabled={sending||!accounts} onChange={e=>{window.location.hash=pickLink(e.target.value)}}>
          <option value="">{accounts?'Choisir un compte':'Lecture des comptes…'}</option>
          {account&&accounts&&!current&&<option value={account}>{account} · indisponible</option>}
          {(accounts||[]).map(a=><option key={a.account} value={a.account}>{a.login}{a.size?' · '+a.size:''}</option>)}</select></label>
        {account&&<label className="text-sm font-medium text-teal-950">Taille<input className={field+' block mt-1 w-28'} maxLength={80} disabled={sending} value={size} placeholder={current?.size||'Taille'} onChange={e=>setSize(e.target.value.trimStart())}/></label>}
        {choices&&<label className="flex items-center gap-2 text-sm min-h-[40px]"><input type="checkbox" className="accent-teal-700" checked={hide} onChange={e=>onHide(e.target.checked)}/>Cacher celles que je ne peux pas reprendre</label>}
        <a className="text-sm underline text-teal-900 min-h-[40px] inline-flex items-center" href="#catalogue">Quitter</a>
      </div>
      <p className="text-sm text-teal-950" role="status">{!account?'Choisis le compte, puis coche les robes que tu veux générer.'
        :accounts&&!current?'Ce compte n’est pas disponible pour les robes du catalogue (bloqué, délié ou compte neuf).'
        :accounts&&!wanted?'Indique la taille de ce compte.'
        :checking?'Vérification des robes déjà faites pour '+login+'… Tu peux déjà cocher.'
        :current?'Coche les robes à générer. Seule limite : pas deux fois le même article en moins de 36 h. '+(current.needed>0?robes(current.needed)+' manque'+(current.needed>1?'nt':'')+' aujourd’hui sur ce compte.':'Les places du jour sont déjà couvertes : ces robes partiront les jours suivants.'):''}</p>
      {error&&<p role="alert" className="text-sm text-red-800">{error} {!sending&&<button type="button" className="underline" onClick={()=>{setError('');setRevision(n=>n+1)}}>Revérifier</button>}</p>}
      {done&&<div role="status" className="rounded-lg bg-white border border-teal-200 p-3 text-sm space-y-2">
        <p><strong>{done.assigned?robes(done.assigned)+' ajoutée'+(done.assigned>1?'s':'')+' à la préparation de '+login:'Aucune robe ajoutée'}</strong>{done.assigned>0&&' · taille '+done.size}</p>
        {Object.keys(done.refused).length>0&&<ul className="list-disc pl-5">{Object.entries(done.refused).map(([id,why])=><li key={id}>{byId.get(id)?.title||'Robe'} : {why}</li>)}</ul>}
        {done.assigned>0&&<a className={primary+' inline-flex items-center'} href={preparationLink(account,done.lot)}>Ouvrir ces robes pour les générer</a>}</div>}
    </section>
    {account&&chosen.length>0&&<div role="region" aria-label="Robes choisies" className="sticky bottom-3 z-10 order-last rounded-xl border border-teal-200 bg-white p-3 shadow-lg space-y-2">
      <ul className="flex gap-2 overflow-x-auto pb-1">{chosen.map(p=><li key={p.id} className="shrink-0 w-14"><button type="button" disabled={sending} className="relative block" onClick={()=>onSelect(p.id,false)} aria-label={'Retirer '+(p.title||'cette robe')} title={refused[p.id]||p.title}>
        {safeUrl(p.photo_url)?<SmallPhoto src={safeUrl(p.photo_url)} alt="" referrerPolicy="no-referrer" className={'w-14 h-[72px] rounded-lg object-cover bg-gray-100'+(refused[p.id]?' opacity-40':'')}/>:<span className="block w-14 h-[72px] rounded-lg bg-gray-100"/>}
        <span aria-hidden="true" className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white text-sm shadow">×</span></button></li>)}</ul>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={primary} disabled={sending||!good.length||!wanted||!current||tooMany} onClick={()=>send(good.map(p=>p.id),wanted)}>{sending?'Ajout en cours…':'Ajouter '+robes(good.length)+' pour '+login}</button>
        <button type="button" className="underline min-h-[40px]" disabled={sending} onClick={()=>onClear()}>Tout décocher</button>
        {tooMany&&<span role="alert" className="text-red-800">{pickLimit} robes au maximum à la fois.</span>}
        {chosen.length>good.length&&<span className="text-gray-700">{robes(chosen.length-good.length)} déjà faite{chosen.length-good.length>1?'s':''} pour ce compte, laissée{chosen.length-good.length>1?'s':''} de côté.</span>}</div></div>}
  </>
}
