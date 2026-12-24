import { nextCreationStep, readyWithoutTracking } from '../lib/accountTracking'
import { accountGroup, nextAccountAction } from '../lib/accountOverview'

const steps=account=>['1re annonce',account.target===3?'2e et 3e annonces':'2e annonce','Compte prêt']
const actions={post1:'Confirmer la 1re annonce postée',post2:'Confirmer la 2e annonce postée',wait:'Marquer le compte comme prêt'}

// account.followed : compte relié à Scalency, ses étapes se cochent quand l'annonce est en ligne.
function Followed({account,busy,onAdvance}){
  if(account.creation_stage==='wait')return <button disabled={busy} onClick={()=>onAdvance(account)} className="rounded-lg bg-teal-600 text-white px-3 py-2 text-sm font-semibold hover:bg-teal-700 disabled:opacity-50">Prêt : passer en normal</button>
  return <div className="space-y-2"><p className="text-sm text-gray-600">{account.online>0&&account.target?account.online+' sur '+account.target+' en ligne. ':''}{account.planned_at?'Partie chez Scalency : se coche dès qu’elle est en ligne.':'Se coche toute seule dès que l’annonce est en ligne.'}</p>
    <div className="flex flex-wrap gap-4">{!account.planned_at&&<a href="#comptes/articles" className="text-sm font-semibold text-teal-700 underline">Ajouter un article</a>}<button disabled={busy} onClick={()=>onAdvance(account)} className="text-sm text-gray-500 underline disabled:opacity-50">Cocher à la main</button></div></div>
}

export default function AccountPreparation({account,busy,onAdvance,onMarkReady,onEdit}) {
  const position={post1:0,post2:1,wait:2,ready:3}[account.creation_stage]
  const action=nextCreationStep(account)
  const legacy=readyWithoutTracking(account)
  if(account.is_shadowbanned||['banni_temp','banni_def','suspendu'].includes(account.statut)||account.creation_stage==='blocked')return <p className="text-sm text-gray-600">{nextAccountAction(account)}</p>
  if(accountGroup(account)==='ready')return <span className="inline-block rounded-md bg-teal-50 text-teal-700 px-2 py-1 text-sm font-semibold">Prêt</span>
  return <div className="space-y-3 min-w-64">
    {position!==undefined&&<ol aria-label="Progression de la préparation" className="flex gap-3">{steps(account).map((label,index)=><li key={label} aria-current={index===position?'step':undefined} className={`text-sm flex items-center gap-1.5 ${index<position?'text-teal-700':index===position?'text-gray-900 font-semibold':'text-gray-400'}`}><span className={`w-5 h-5 shrink-0 rounded-full inline-flex items-center justify-center ${index<position?'bg-teal-100':index===position?'bg-amber-100 text-amber-800':'bg-gray-100'}`}>{index<position?'✓':index+1}</span>{label}</li>)}</ol>}
    {action&&account.followed?<Followed account={account} busy={busy} onAdvance={onAdvance}/>:action&&<button disabled={busy} onClick={()=>onAdvance(account)} className="rounded-lg bg-teal-600 text-white px-3 py-2 text-sm font-semibold hover:bg-teal-700 disabled:opacity-50">{actions[account.creation_stage]}</button>}
    {legacy&&<><p className="text-sm text-gray-500">Ancien compte · préparation non renseignée</p><div className="flex flex-wrap gap-3"><button disabled={busy} onClick={()=>onMarkReady(account)} className="rounded-lg bg-teal-600 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50">Marquer comme prêt</button><button disabled={busy} onClick={()=>onEdit(account)} className="text-sm text-teal-700 underline">Renseigner les étapes</button></div></>}
  </div>
}
