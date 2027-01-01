import {useCachedState} from '../lib/useCachedState'
import {readAllRows} from '../lib/workspace'
import {addRows} from '../lib/stockMoves'
import {Pagination} from './WorkspaceUI'
import AccountRow from './AccountRow'
import MoreMenu from './MoreMenu'
import {accountFacts} from '../lib/accountFacts'
import {useAccountFacts} from '../lib/useAccountFacts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import {nextCreationStep, readyWithoutTracking } from '../lib/accountTracking'
import { ACCOUNT_VIEWS, accountGroup, isAccountDue, selectAccounts } from '../lib/accountOverview'
import AccountFormModal from './AccountFormModal'
import AccountDetails from './AccountDetails'
import {act,query} from '../lib/scalency'
import {creationSteps} from '../lib/accountTracking'
import '../clean.css'
import './Accounts.css'

const sorts=[['priority','Le plus urgent'],['adspower','N° Scalency'],['name','Pseudo A → Z'],['newest','Plus récents']]
const captions={ready:'Ceux qui demandent un geste en haut.',isolation:'Un compte neuf ne reçoit que tes vrais articles, jamais le catalogue.',
  blocked:'5 jours après le blocage, on vérifie la réponse de Vinted.',shadowban:'Rangés. Ils ne reçoivent plus rien.'}
const plural=(n,one,many=one+'s')=>n+' '+(n>1?many:one)

// Le mot de passe n'est jamais chargé avec la liste : seulement à la demande, dans la fiche.
const columns='id,pseudo,email,telephone,telephone_type,telephone_email,methode_connexion,statut,deban_at,notes,creation_stage,creation_next_at,browser,ads_power_num,created_at,is_ready,is_shadowbanned,deleted_at,blocked_at,ready_at,password_changed_at'
export default function VintedAccountsTab({client=supabase,initialView='ready',readSteps=()=>query('',{},{action:'account-steps'}),finish=account=>act('account-start',{account,mode:'normal'}),readFacts}) {
  const [saved,setAccounts]=useCachedState(client,'accounts',[])
  const [steps,setSteps]=useState(null),stepsAt=useRef(0)
  // Comptes reliés à Scalency : leurs étapes suivent les annonces en ligne, et une annonce programmée n'est plus « à poster ».
  const accounts=useMemo(()=>{
    const byFiche=new Map((steps?.accounts||[]).map(s=>[s.fiche,s]))
    return saved.map(a=>{const s=byFiche.get(a.id);return s&&creationSteps.includes(a.creation_stage)?{...a,followed:s.account,online:s.online,target:s.target,planned_at:a.creation_stage==='wait'?null:s.planned_at}:a})
  },[saved,steps])
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [view,setView]=useState(initialView),[search,setSearch]=useState(''),[sort,setSort]=useState('priority'),found=useAccountFacts(readFacts)
  const [selectedId,setSelectedId]=useState(null),[editAccount,setEditAccount]=useState(undefined)
  const [now,setNow]=useState(Date.now())
  const [page,setPage]=useState(0),newIds=useRef([])
  useEffect(()=>setPage(0),[view,search,sort])
  useEffect(()=>{
    fetchAll();const timer=setInterval(()=>setNow(Date.now()),30000)
    // De retour de Scalency : on regarde si l'annonce est en ligne, une fois par minute au plus.
    const back=()=>{if(document.visibilityState==='visible'&&stepsAt.current&&Date.now()-stepsAt.current>60000)followAll()}
    document.addEventListener('visibilitychange',back)
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',back)}
  },[])

  const readAccounts=()=>readAllRows(()=>client.from('vinted_accounts').select(columns,{count:'exact'}).is('deleted_at',null).order('created_at',{ascending:false}).order('id'))
  async function followAll(){
    stepsAt.current=Date.now()
    try{
      const result=await readSteps()
      if(result.updated?.length)setAccounts(await readAccounts())
      setSteps(result)
    }catch{setSteps(old=>({...(old||{accounts:[]}),late:true}))}
  }

  async function fetchAll() {
    setLoading(true);setError('')
    try {
      const rows=await readAccounts()
      setAccounts(rows)
      if(rows.some(a=>accountGroup(a)==='isolation'&&creationSteps.includes(a.creation_stage)))followAll()
    } catch(e){setError(e.message||'Impossible de charger les comptes.')}finally{setLoading(false)}
  }
  async function mutate(action,message) {
    if(busy)return false
    setBusy(true);setError('');setNotice('')
    try {await action();setNotice(message);setNow(Date.now());return true}
    catch(e){setError(e.message||'La modification n’a pas été enregistrée.');return false}
    finally{setBusy(false)}
  }
  function replaceAccount(account){setAccounts(prev=>prev.map(a=>a.id===account.id?account:a))}
  async function updateAccount(id,fields){
    const {data,error}=await client.from('vinted_accounts').update(fields).eq('id',id).select(columns).single()
    if(error)throw error;replaceAccount(data)
  }
  async function handleSave(form){
    const ok=await mutate(async()=>{
      const {id,...raw}=form
      const fields=Object.fromEntries(Object.entries(raw)
        .filter(([key,value])=>key!=='password' && (!id || value!==editAccount[key]))
        .map(([key,value])=>[key,value===''?null:value]))
      if(id){if(Object.keys(fields).length)await updateAccount(id,fields)}
      else {const [made]=await addRows(client,'vinted_accounts',[fields],newIds.current,columns);setAccounts(prev=>[made,...prev])}
    },'Compte enregistré.')
    if(ok){setEditAccount(undefined);setView(accountGroup(form));setSearch('')}
  }
  async function advance(account){
    const patch=nextCreationStep(account)
    if(!patch)return
    // Compte relié à Scalency : « prêt » ouvre aussi le catalogue, comme le bouton de la page Articles réels.
    if(account.followed&&patch.creation_stage==='ready'){
      const early=Date.parse(account.creation_next_at)>Date.now()
      if(!window.confirm(account.pseudo+' recevra les robes du catalogue comme les autres comptes.'+(early?' Son isolement n’est pas terminé.':'')+' Continuer ?'))return
      await mutate(async()=>{await finish(account.followed);setAccounts(await readAccounts())},`${account.pseudo} est prêt et passe en normal.`)
      return
    }
    await mutate(async()=>{
      const {data,error}=await client.from('vinted_accounts').update(patch).eq('id',account.id).eq('creation_stage',account.creation_stage).eq('is_shadowbanned',false).select(columns).maybeSingle()
      if(error)throw error
      if(!data)throw Error('Ce compte a changé. Actualisez la liste avant de recommencer.')
      replaceAccount(data)
    },`Étape enregistrée pour ${account.pseudo}.`)
  }
  async function markReady(account){
    const patch=readyWithoutTracking(account)
    if(!patch)return
    await mutate(async()=>{
      let query=client.from('vinted_accounts').update(patch).eq('id',account.id).eq('is_shadowbanned',false)
      query=account.creation_stage==null?query.is('creation_stage',null):query.eq('creation_stage',account.creation_stage)
      query=account.statut==null?query.is('statut',null):query.eq('statut',account.statut)
      const {data,error}=await query.select(columns).maybeSingle()
      if(error)throw error
      if(!data)throw Error('Ce compte a changé. Actualisez la liste avant de recommencer.')
      replaceAccount(data)
    },`${account.pseudo} est maintenant dans les comptes prêts.`)
  }
  async function remove(id){
    const ok=await mutate(async()=>{const {error}=await client.from('vinted_accounts').update({deleted_at:new Date().toISOString()}).eq('id',id);if(error)throw error;setAccounts(prev=>prev.filter(a=>a.id!==id))},<>Compte placé dans la corbeille. <a href="#historique" className="underline">Voir l’historique</a></>)
    if(ok){setSelectedId(null)}
  }
  async function archive(account){
    const ok=await mutate(()=>updateAccount(account.id,{is_shadowbanned:true,is_ready:false}),'Compte rangé dans Abandonnés.')
    if(ok){setView('shadowban');setSearch('')}
  }
  // Le geste part de l'état affiché : un compte remis en service ou banni depuis un autre appareil n'est pas écrasé.
  async function updateFrom(account,fields){
    const same=(q,key)=>account[key]==null?q.is(key,null):q.eq(key,account[key])
    const {data,error}=await same(same(client.from('vinted_accounts').update(fields).eq('id',account.id),'creation_stage'),'statut').select(columns).maybeSingle()
    if(error)throw error
    if(!data)throw Error('Ce compte a changé. Actualisez la liste avant de recommencer.')
    replaceAccount(data)
  }
  async function startReminder(account){await mutate(()=>updateFrom(account,{[accountGroup(account)==='blocked'?'blocked_at':'ready_at']:new Date().toISOString()}),'Compte à rebours démarré.')}
  const stillBlocked=account=>mutate(()=>updateFrom(account,{creation_stage:'blocked',creation_next_at:new Date(Date.now()+5*86400000).toISOString()}),account.pseudo+' : prochain contrôle dans 5 jours.')
  async function readPassword(id){const {data,error}=await client.from('vinted_accounts').select('password').eq('id',id).maybeSingle();if(error)throw error;return data?.password||''}
  async function passwordChanged(account){await mutate(()=>updateAccount(account.id,{password_changed_at:new Date().toISOString()}),'Changement de mot de passe confirmé.')}
  // Beaucoup de rappels en retard : ils se règlent ensemble, sans ouvrir chaque ligne.
  const lateWords=accounts.filter(a=>accountGroup(a)==='ready'&&isAccountDue(a,now))
  async function allPasswordsChanged(){
    if(!window.confirm('Noter le mot de passe comme changé pour ces '+lateWords.length+' comptes ? Rien n’est modifié sur Vinted.'))return
    await mutate(async()=>{
      const {data,error}=await client.from('vinted_accounts').update({password_changed_at:new Date().toISOString()}).in('id',lateWords.map(a=>a.id)).select(columns)
      if(error)throw error
      const saved=new Map(data.map(a=>[a.id,a]));setAccounts(prev=>prev.map(a=>saved.get(a.id)||a))
    },'Changements de mot de passe confirmés.')
  }
  const counts=Object.fromEntries(ACCOUNT_VIEWS.map(v=>[v.key,accounts.filter(a=>accountGroup(a)===v.key).length]))
  const facts=useMemo(()=>accountFacts(found,now),[found,now])
  // Un geste à faire d'abord, puis les comptes en pause chez Vinted, puis les autres.
  const paused=a=>accountGroup(a)==='ready'&&!!facts.get(a.pseudo).block,weight=a=>isAccountDue(a,now)?0:paused(a)?1:2
  const displayed=selectAccounts(accounts,{view,search,sort,now})
  if(sort==='priority')displayed.sort((a,b)=>weight(a)-weight(b))
  // Un geste peut vider la dernière page : on revient à la précédente.
  const here=Math.min(page,Math.max(0,Math.ceil(displayed.length/50)-1))
  const selected=accounts.find(a=>a.id===selectedId)
  const pausedCount=accounts.filter(paused).length,toCheck=accounts.filter(a=>accountGroup(a)==='blocked'&&isAccountDue(a,now)).length
  const starting=accounts.filter(a=>accountGroup(a)==='isolation'),toPlan=starting.reduce((n,a)=>n+(a.target&&a.creation_stage!=='wait'?Math.max(0,a.target-(a.online||0)-(a.planned_at?1:0)):0),0),startDue=starting.filter(a=>isAccountDue(a,now)).length
  const notes={ready:[lateWords.length&&plural(lateWords.length,'mot de passe à changer','mots de passe à changer'),pausedCount&&pausedCount+' en pause'].filter(Boolean).join(' · ')||'rien à faire',
    isolation:toPlan?plural(toPlan,'annonce')+' à programmer':startDue?plural(startDue,'geste')+' à faire':starting.length?'rien à faire maintenant':'aucun compte neuf',
    blocked:toCheck?plural(toCheck,'réponse')+' de Vinted à vérifier':'rien à vérifier',shadowban:'rangés, à ne plus utiliser'}
  const actions={open:a=>{setSelectedId(a.id);setError('')},edit:openEdit,advance,markReady,startReminder,passwordChanged,stillBlocked,
    copyEmail:a=>navigator.clipboard?.writeText(a.email).then(()=>setNotice('E-mail de '+a.pseudo+' copié.'),()=>setError('La copie n’a pas marché.')),
    abandon:a=>{if(window.confirm('Ranger '+a.pseudo+' dans Abandonnés ? Il ne recevra plus rien.'))archive(a)}}
  function openEdit(account){newIds.current=[];setSelectedId(null);setError('');setEditAccount(account)}

  return <main className="workspace-page cl-wide max-w-screen-2xl mx-auto p-4 sm:p-6 space-y-5">
    <header className="ac-head"><h1>Comptes</h1>
      <input className="ac-find" type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Chercher un compte" aria-label="Chercher un compte : pseudo, e-mail, téléphone, numéro ou navigateur"/>
      <div className="ac-acts"><button type="button" className="ac-main" disabled={busy} onClick={()=>openEdit(null)}>+ Ajouter un compte</button>
        <MoreMenu label="Autres actions des comptes">
          <a href="#comptes/articles">Articles réels</a><a href="#comptes/fonds">Fonds et prompts</a><a href="#comptes/scalency">Comptes Scalency</a><hr/>
          <p>Ranger par</p>{sorts.map(([k,label])=><button key={k} type="button" aria-pressed={sort===k} onClick={()=>setSort(k)}>{label}</button>)}<hr/>
          <button type="button" disabled={loading||busy} onClick={fetchAll}>Actualiser</button>
        </MoreMenu></div>
    </header>
    <nav aria-label="État des comptes" className="cl-tiles ac-tiles">{ACCOUNT_VIEWS.map(v=><button key={v.key} type="button" aria-pressed={view===v.key} onClick={()=>setView(v.key)}><b>{counts[v.key]}</b><span>{v.label}</span><small>{notes[v.key]}</small></button>)}</nav>
    {error&&<p role="alert" className="border border-red-200 bg-red-50 text-red-700 p-3 rounded-lg text-sm">{error}</p>}
    {notice&&<p role="status" className="text-sm text-teal-700">{notice}</p>}
    {view==='isolation'&&steps?.late&&<p role="status" className="ac-alert">Scalency ne répond pas : les étapes peuvent être en retard. « Actualiser » pour revérifier.</p>}
    <section>
      <div className="ac-title"><h2>{ACCOUNT_VIEWS.find(v=>v.key===view).label} · {displayed.length}</h2><p>{search?<>sur {counts[view]} · <button type="button" onClick={()=>setSearch('')}>Effacer la recherche</button></>:captions[view]}</p>
        {view==='ready'&&lateWords.length>2&&<button type="button" className="ac-side" disabled={busy} onClick={allPasswordsChanged}>Tout confirmer ({lateWords.length})</button>}
        {view==='isolation'&&<a className="ac-side" href="#comptes/articles">Réserve d’articles réels ›</a>}</div>
      {displayed.length?<div className="ac-box">{displayed.slice(here*50,(here+1)*50).map(a=><AccountRow key={a.id} account={a} facts={facts.get(a.pseudo)} now={now} busy={busy} actions={actions}/>)}</div>
        :<p className="ac-empty" role="status">{loading&&!accounts.length?'Chargement des comptes…':search?'Aucun compte ne correspond à cette recherche.':'Aucun compte ici.'}</p>}
    </section>
    {displayed.length>50&&<Pagination page={here} count={displayed.length} onChange={setPage} busy={busy||loading}/>}
    {selected&&<AccountDetails key={selected.id} account={selected} busy={busy} error={error} now={now} onClose={()=>setSelectedId(null)} onEdit={openEdit} onAdvance={advance} onMarkReady={markReady} onDelete={remove}
      onStartReminder={startReminder} onPasswordChanged={passwordChanged} onStillBlocked={stillBlocked} readPassword={readPassword} onShadowban={()=>archive(selected)} />}
    {editAccount!==undefined&&<AccountFormModal account={editAccount} onClose={()=>setEditAccount(undefined)} onSave={handleSave} error={error}/>}
  </main>
}
