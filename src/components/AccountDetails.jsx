import AccountPreparation from './AccountPreparation'
import AccountReminder from './AccountReminder'
import { useEffect, useRef, useState } from 'react'
import { CREATION_STAGES, accountDeadline, hasTemporaryPhone, accountNotes } from '../lib/accountTracking'

export function CopyValue({value,label='Copier'}) {
  const [message,setMessage]=useState('')
  useEffect(()=>{if(!message)return;const timer=setTimeout(()=>setMessage(''),2000);return()=>clearTimeout(timer)},[message])
  if(!value)return null
  return <button type="button" title={label} aria-label={label} className="shrink-0 text-gray-400 hover:text-teal-600 text-xs" onClick={async()=>{try{await navigator.clipboard.writeText(String(value));setMessage('Copié')}catch{setMessage('Copie indisponible')}}}>{message||<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>}</button>
}

export default function AccountDetails({account,busy,error,now,onClose,onEdit,onAdvance,onDelete,onShadowban,onMarkReady,onStartReminder,onPasswordChanged,onStillBlocked,readPassword}) {
  const dialog=useRef(null)
  const [password,setPassword]=useState(null),[confirmDelete,setConfirmDelete]=useState(false)
  useEffect(()=>{const element=dialog.current;element.showModal();return()=>element.close()},[])
  function info(label,value,copy=false){return <div><dt className="text-xs text-gray-400 mb-1">{label}</dt><dd className="text-sm text-gray-800 break-words flex items-center gap-2"><span>{value||'Non renseigné'}</span>{copy&&<CopyValue value={value} label={`Copier ${label.toLowerCase()}`}/>}</dd></div>}
  return <dialog ref={dialog} aria-labelledby="account-details-title" onCancel={onClose} onClick={e=>{if(e.target===e.currentTarget)onClose()}} className="fixed inset-y-0 left-auto right-0 m-0 h-full max-h-none w-full max-w-md border-0 p-0 bg-white shadow-2xl backdrop:bg-black/30">
    <div className="flex flex-col h-full" onClick={e=>e.stopPropagation()}>
      <header className="p-5 border-b border-gray-100 flex justify-between items-start gap-3"><div><p className="text-xs text-gray-400 mb-1">Fiche du compte {account.ads_power_num?`· N° Scalency ${account.ads_power_num}`:''}</p><h2 id="account-details-title" className="text-xl font-bold text-gray-900 break-all">{account.pseudo}</h2></div><button autoFocus onClick={onClose} aria-label="Fermer la fiche" className="w-8 h-8 bg-gray-100 rounded-full text-gray-500">×</button></header>
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {error&&<p role="alert" className="bg-red-50 text-red-700 rounded-lg p-3 text-sm">{error}</p>}
        <section className="bg-gray-50 border border-gray-200 rounded-xl p-4"><h3 className="font-semibold text-sm text-gray-900 mb-3">Préparation du compte</h3><AccountPreparation account={account} busy={busy} onAdvance={onAdvance} onMarkReady={onMarkReady} onEdit={onEdit}/>{accountDeadline(account,now)&&<p className="text-xs text-gray-500 mt-3">Rappel conseillé : {accountDeadline(account,now)}. Tu peux confirmer dès que l’action est faite.</p>}</section>
        <AccountReminder account={account} now={now} busy={busy} onStart={onStartReminder} onPasswordChanged={onPasswordChanged} onStillBlocked={onStillBlocked}/><section><h3 className="font-semibold text-sm text-gray-900 mb-3">Connexion et coordonnées</h3><dl className="grid grid-cols-2 gap-4">
          <div className="col-span-2">{info('Email',account.email,true)}</div>{info(hasTemporaryPhone(account)?'Téléphone (numéro temporaire)':'Téléphone',account.telephone,true)}{info('Connexion',account.methode_connexion)}
          {account.telephone_type&&info('Service téléphone',({lyca:'Lyca',onoff:'Onoff',autre:'Autre'})[account.telephone_type] || account.telephone_type)}{account.telephone_type==='onoff'&&account.telephone_email&&info('Email du compte Onoff',account.telephone_email,true)}
          {readPassword&&<div className="col-span-2"><dt className="text-xs text-gray-400 mb-1">Mot de passe</dt><dd className="flex flex-wrap items-center gap-3">{password?.value?<><span className="font-mono text-sm break-all">{password.value}</span><CopyValue value={password.value} label="Copier le mot de passe"/><button onClick={()=>setPassword(null)} className="text-xs text-teal-600">Masquer</button></>:password?<span className="text-sm text-gray-500">{password.error||'Aucun mot de passe enregistré.'}</span>:<button onClick={async()=>{try{setPassword({value:await readPassword(account.id)})}catch{setPassword({error:'Lecture impossible. Réessaie.'})}}} className="text-xs text-teal-600">Afficher</button>}</dd></div>}
        </dl></section>
        <section><h3 className="font-semibold text-sm text-gray-900 mb-3">Environnement</h3><dl className="grid grid-cols-2 gap-4 mb-3">{info('N° Scalency',account.ads_power_num?`#${account.ads_power_num}`:null)}{info('Navigateur',account.browser)}</dl>
        </section>
        <section><h3 className="font-semibold text-sm text-gray-900 mb-3">Suivi</h3><dl className="grid grid-cols-2 gap-4">{info('Statut Vinted',({actif:'Actif',en_preparation:'En préparation',banni_temp:'Banni temporairement',banni_def:'Banni définitivement',suspendu:'Suspendu'})[account.statut]||account.statut)}{info('Étape interne',CREATION_STAGES.find(s=>s.value===account.creation_stage)?.label)}{info('Créé le',account.created_at?new Date(account.created_at).toLocaleDateString('fr-FR'):null)}{info('Échéance',account.creation_next_at?new Date(account.creation_next_at).toLocaleString('fr-FR'):null)}{account.deban_at&&info('Débanni le',new Date(account.deban_at).toLocaleDateString('fr-FR'))}</dl></section>
        <section><h3 className="font-semibold text-sm text-gray-900 mb-2">Notes</h3><p className="text-sm text-gray-500 whitespace-pre-wrap break-words">{accountNotes(account.notes)||'Aucune note.'}</p></section>
        {!account.is_shadowbanned&&<button disabled={busy} onClick={onShadowban} className="w-full border border-gray-300 bg-gray-100 text-gray-700 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-40">Abandonner ce compte · ne plus l’utiliser</button>}
        {confirmDelete?<div className="bg-red-50 p-3 rounded-lg text-sm text-red-700"><p>Mettre à la corbeille « {account.pseudo} » du suivi ?</p><p className="mt-1 text-xs">Cela ne ferme pas le compte sur Vinted.</p><div className="flex gap-3 mt-3"><button disabled={busy} onClick={()=>onDelete(account.id)} className="font-semibold disabled:opacity-40">{busy?'Suppression…':'Confirmer la suppression'}</button><button disabled={busy} onClick={()=>setConfirmDelete(false)}>Annuler</button></div></div>:<button disabled={busy} onClick={()=>setConfirmDelete(true)} className="text-sm text-red-600 border border-red-200 rounded-lg px-3 py-2 hover:bg-red-50 disabled:opacity-40">Mettre ce compte à la corbeille</button>}
      </div>
      <footer className="border-t border-gray-100 p-4 bg-white"><a className="block mb-3 text-sm text-teal-700 underline" href={'#comptes/fonds?account='+encodeURIComponent(account.id)} onClick={onClose}>Fond et prompts de {account.pseudo}</a><button disabled={busy} onClick={()=>onEdit(account)} className="w-full bg-teal-500 text-white rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50">Modifier le compte</button></footer>
    </div>
  </dialog>
}
