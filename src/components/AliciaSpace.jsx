import {lazy,Suspense,useState} from 'react'
const SheinPreparations=lazy(()=>import('./SheinPreparations'))
const ParcelLogistics=lazy(()=>import('./ParcelLogistics'))
const PublicationPlanning = lazy(() => import('./PublicationPlanning'))
import {isPublicationProfile,useAccountHealth} from './ScalencyAccountHealth'
import './PublicationTracker.css'
const AccountPhotos = lazy(() => import('./AccountPhotos'))
const PublicationLots = lazy(() => import('./PublicationLots'))
const ScalencyBatchStudio = lazy(() => import('./ScalencyBatchStudio'))
import '../scalency.css'
import './AliciaSpace.css'

function AliciaPlanning(){
  const [account,setAccount]=useState(''),[revision,setRevision]=useState(0)
  const health=useAccountHealth(),accounts=(health.report?.accounts||[]).filter(isPublicationProfile)
  const selected=accounts.some(a=>a.id===account)?account:''
  return <main className="sc-work pub-console"><h1>Planning</h1>
    <div className="pub-filters"><label>Compte<select value={selected} onChange={e=>setAccount(e.target.value)}>
      <option value="">Tous les comptes</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</select></label>
      <button onClick={()=>{setRevision(n=>n+1);health.refresh()}}>Actualiser</button></div>
    {health.error&&<p role="alert" className="sc-error">{health.error}</p>}
    <PublicationPlanning key={selected} focused account={selected} health={health} revision={revision}/></main>
}

export default function AliciaSpace({params,owner,logisticsOnly=false}){
  const known=logisticsOnly?['colis','preparations']:['preparations','annonces','planning','fonds','suivi','colis']
  // « #alicia » seul ouvre les articles à préparer (les colis pour un compte logistique).
  const section=known.includes(params.section)?params.section:known[0]
  const tabs=logisticsOnly?[['colis','Colis et retours'],['preparations','Articles à préparer']]:[['preparations','Articles à préparer'],['annonces','Atelier annonces'],['planning','Planning'],['fonds','Fonds et prompts'],['suivi','Suivi des lots'],['colis','Colis et retours']]
  return <div className="alicia-space">
    <header className="alicia-bar"><strong>Préparation</strong><nav aria-label="Préparation">{tabs.map(([id,label])=>
      <a key={id} aria-current={id===section?'page':undefined} href={'#alicia/'+id}>{label}</a>)}</nav></header>
    <Suspense fallback={<p role="status" className="p-6">Chargement…</p>}>{section==='preparations'?<SheinPreparations key={owner} owner={owner} initialAccount={params.account||''} initialOrder={params.lot||''}/>:section==='colis'?<ParcelLogistics canSync={!logisticsOnly}/>:section==='planning'?<AliciaPlanning/>:section==='fonds'?<AccountPhotos account={params.account} base="#alicia/fonds"/>:
      section==='suivi'?<main className="sc-work"><h1>Suivi des lots</h1><PublicationLots key={params.lot||''} focused account="" lotId={params.lot||''}/></main>:
      <ScalencyBatchStudio key={JSON.stringify(params)} focused params={params}/>}</Suspense>
  </div>
}
