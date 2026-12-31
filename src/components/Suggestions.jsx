import {useCallback,useEffect,useState} from 'react'
import {catalogRequest} from '../lib/api'
import '../clean.css'
import SmallPhoto from './SmallPhoto'
import './ShopBoard.css'

// Robes trouvées sur SHEIN par le robot. Rien n'entre au Catalogue sans « Garder » ici.
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=value=>new Date(value).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
const dayHour=value=>new Date(value).toLocaleString('fr-FR',{weekday:'long',hour:'2-digit',minute:'2-digit'})
const sources={popular:'Populaire sur SHEIN',new:'Nouveauté SHEIN',similar:'Ressemble à ta robe'}
export const reasonOf=from=>from?.kind&&sources[from.kind]?sources[from.kind]+' : '+(from.label||''):'Trouvée sur SHEIN'
export const reviewsOf=n=>n>=1000?'1 000+ avis':plural(n,'avis','avis')

const reasons={max_price:['trop chère','trop chères'],price:['sans prix lisible','sans prix lisible'],rating:['note trop basse','note trop basse'],reviews:['pas assez d’avis','pas assez d’avis'],
  category:['pas une robe du rayon','pas des robes du rayon'],sold_out:['épuisée','épuisées'],known:['déjà connue','déjà connues']}
// La dernière page de résultats : combien de robes lues, combien gardées, pourquoi les autres ne le sont pas.
export function lastPage(last){
  if(!last)return ''
  if(last.problem)return 'Dernière page de résultats : illisible.'
  if(!last.read)return 'Dernière page de résultats : aucune robe lue.'
  const why=Object.entries(last.why||{}).filter(([k])=>reasons[k]).sort((a,b)=>b[1]-a[1]).map(([k,n])=>n+' '+reasons[k][n>1?1:0])
  return 'Dernière page de résultats : '+plural(last.read,'robe lue','robes lues')+', '+(last.added?plural(last.added,'gardée','gardées'):'aucune gardée')+(why.length?' ('+why.join(', ')+')':'')+'.'
}
// Où en est le robot, en une phrase.
export function robotLine(data){
  const {robot,config,waiting}=data
  if(!config.on)return 'Recherche éteinte : le robot ne cherche plus de robes.'
  if(robot.waiting)return 'SHEIN demande une vérification depuis le '+dayHour(robot.waiting)+' : fais-la dans la fenêtre SHEIN du robot, sur le PC portable. La recherche reprend aussitôt.'
  if(robot.paused_until)return (robot.reason==='empty'?'Une page de résultats est revenue vide (souvent une vérification SHEIN)':'SHEIN a refusé une page au robot')+' : la recherche est en pause jusqu’à '+dayHour(robot.paused_until)+'. Le reste du robot continue.'
  if(robot.full)return 'Le robot attend : trie d’abord les suggestions ci-dessous, il en cherchera d’autres ensuite.'
  if(!robot.last_at)return 'Le robot n’a pas encore cherché. Il cherche tout seul quand il est allumé et qu’il n’a aucune fiche à lire.'
  return 'Aujourd’hui : '+plural(robot.pages,'page ouverte','pages ouvertes')+' sur '+robot.daily+' au plus, '+plural(robot.found,'robe retenue','robes retenues')+'. Dernière page à '+hour(robot.last_at)+'.'
    +(waiting?' '+(waiting>1?waiting+' robes attendent la vérification de leurs tailles.':'1 robe attend la vérification de ses tailles.'):'')
}

// Une robe : un bouton « Garder » (elle entre au Catalogue) et une croix (elle ne revient plus).
function Card({item,busy,onKeep,onReject}){
  return <article className="shop-card">
    <div className="shop-photo">
      {item.image?<SmallPhoto src={item.image} alt={item.title} referrerPolicy="no-referrer"/>:<span className="shop-placeholder">Sans photo</span>}
    </div>
    <div className="shop-card-body">
      <p className="shop-card-title">{item.title}</p>
      <div className="shop-card-price"><strong>{euros(item.price)}</strong><span>★ {String(item.rating).replace('.',',')} · {reviewsOf(item.reviews)}</span></div>
      <p className="shop-card-date">Tailles disponibles : {item.sizes.join(' · ')}</p>
      <p className="shop-card-date">{reasonOf(item.from)}</p>
      <a className="shop-vinted" href={item.url} target="_blank" rel="noreferrer">Voir sur SHEIN ↗</a>
      <div className="sg-act"><button type="button" className="shop-primary" disabled={busy} onClick={onKeep}>Garder</button>
        <button type="button" className="shop-button" disabled={busy} aria-label={'Refuser '+item.title} title="Refuser : elle ne sera plus proposée" onClick={onReject}>✕</button></div>
    </div>
  </article>
}

export default function Suggestions(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[working,setWorking]=useState(''),[notice,setNotice]=useState('')
  const [words,setWords]=useState(null),[sure,setSure]=useState(false)
  // quiet : relecture après un échec, sans effacer le message qui vient d'être affiché.
  const load=useCallback(async(quiet=false)=>{
    setBusy(true);if(!quiet)setError('')
    try{setData(await catalogRequest('GET',undefined,'?view=suggestions'))}catch(e){if(!quiet)setError(e.message)}finally{setBusy(false)}
  },[])
  useEffect(()=>{load()},[load])
  async function decide(decision,ids){
    if(!ids.length||working)return
    setWorking(decision);setError('');setNotice('');setSure(false)
    try{
      const done=await catalogRequest('POST',{action:'suggestion-decide',ids,decision})
      setData(before=>before&&{...before,items:before.items.filter(i=>!ids.includes(i.id))})
      setNotice(decision==='accept'
        ?plural(done.count,'robe ajoutée','robes ajoutées')+' au Catalogue. Le robot SHEIN lit '+(done.count>1?'leurs fiches':'sa fiche')+' : '+(done.count>1?'elles apparaissent':'elle apparaît')+' dans le Catalogue dès que c’est fait.'
        :plural(done.count,'robe refusée','robes refusées')+' : '+(done.count>1?'elles ne seront':'elle ne sera')+' plus proposée'+(done.count>1?'s':'')+'.')
    }catch(e){setError(e.message);load(true)}finally{setWorking('')}
  }
  async function configure(change,label){
    if(working)return
    setWorking(label);setError('');setNotice('')
    try{
      const config=await catalogRequest('POST',{action:'suggestion-config',...change})
      setWords(null)
      setData(before=>before&&{...before,config,robot:change.resume?{...before.robot,paused_until:null,reason:null}:before.robot})
    }catch(e){setError(e.message)}finally{setWorking('')}
  }
  const c=data?.criteria
  const n=data?.items.length||0
  return <main className="shop-work cl-wide">
    <header className="shop-header"><div><h1>Suggestions</h1>
      <p>{data?plural(n,'robe à trier','robes à trier')+'. ':''}« Garder » la met dans ton <a href="#catalogue">Catalogue</a>. La croix la refuse : elle ne revient plus.</p></div>
      <div className="sg-head">{n>0&&<button className="shop-button" disabled={!!working} aria-expanded={sure} onClick={()=>setSure(!sure)}>Refuser tout le reste ({n})</button>}
        <button className="shop-button" disabled={busy} onClick={()=>load()}>{busy?'Actualisation…':'Actualiser'}</button></div></header>
    {sure&&n>0&&<p className="shop-alert" role="group" aria-label="Confirmation">{n>1?'Les '+n+' robes affichées ne seront':'La robe affichée ne sera'} plus jamais proposée{n>1?'s':''}.{' '}
      <button className="shop-button" disabled={!!working} onClick={()=>decide('reject',data.items.map(i=>i.id))}>Oui, refuser {n>1?'les '+n:'cette robe'}</button>{' '}
      <button className="shop-link" onClick={()=>setSure(false)}>Annuler</button></p>}
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!data&&!error&&<p role="status" className="shop-empty">Chargement des suggestions…</p>}
    {data&&<>
      <p className="shop-hidden-intro" role="status">{robotLine(data)}
        {data.config.on&&data.robot.paused_until&&<> <button className="shop-link" disabled={!!working} onClick={()=>configure({resume:true},'resume')}>Reprendre la recherche maintenant</button></>}</p>
      <details className="shop-hidden-intro"><summary>Critères et réglages de la recherche</summary>
      {lastPage(data.robot.last_list)&&<p style={{marginTop:10}}>{lastPage(data.robot.last_list)}</p>}
      <p style={{marginTop:10}}><strong>Critères :</strong> robe à {Number.isFinite(c.ceiling)?euros(c.ceiling)+' au plus':'tout prix'} · note de {String(c.minRating).replace('.',',')} ou plus avec au moins {c.minReviews} avis · au moins {c.minSizes} tailles disponibles parmi {c.sizes.join(', ')} · pas déjà dans ton Catalogue.</p>
        <div className="shop-filterbar" style={{marginTop:10}}>
          <label style={{display:'flex',alignItems:'center',gap:8}}><input type="checkbox" style={{minHeight:0,width:19,height:19}} checked={data.config.on} disabled={!!working} onChange={e=>configure({on:e.target.checked},'on')}/><span>Recherche allumée</span></label>
          <label className="shop-search"><span>Mots cherchés sur SHEIN (séparés par des virgules)</span>
            <input value={words??data.config.words.join(', ')} onChange={e=>setWords(e.target.value)} placeholder="robe de soirée, robe longue"/></label>
          <button className="shop-button" disabled={words===null||!!working} onClick={()=>configure({words},'words')}>Enregistrer les mots</button>
        </div></details>
      {notice&&<p className="shop-sku-notice" role="status">{notice}</p>}
      {data.items.length?<div className="shop-grid">{data.items.map(i=><Card key={i.id} item={i} busy={!!working} onKeep={()=>decide('accept',[i.id])} onReject={()=>decide('reject',[i.id])}/>)}</div>
        :<p className="shop-empty">Aucune suggestion à trier pour l’instant. Le robot en ajoute au fil de la journée, quand il est allumé.</p>}
    </>}
  </main>
}
