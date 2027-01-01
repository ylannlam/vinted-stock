import {useEffect,useRef,useState} from 'react'
import {ErrorNotice,Pagination,buttonClass,fieldClass} from './WorkspaceUI'
import {changeLines,historyKind} from '../lib/historyText'
import {useCachedState} from '../lib/useCachedState'
import '../clean.css'
const nothing={rows:[],count:0}
const defaultRequest=(...args)=>import('../lib/api').then(m=>m.workspaceRequest(...args))
const verbs={created:'Ajout',updated:'Modification',trashed:'Mise à la corbeille',restored:'Restauration',deleted:'Suppression'}
export default function HistoryTab({isAdmin,onRestored,request=defaultRequest}){
 const [view,setView]=useState('activity'),[who,setWho]=useState('people'),[kind,setKind]=useState('items'),[page,setPage]=useState(0),[data,setData]=useCachedState(request,JSON.stringify(['history',view,view==='activity'?who:kind,page]),nothing),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const sequence=useRef(0)
 async function load(){const seq=++sequence.current;setBusy(true);try{const next=await request(view,{kind,page,...(view==='activity'?{who}:{})});if(seq===sequence.current){setError('');
  // Le dernier élément de la page vient d'être restauré : on revient à la page précédente.
  if(page&&!next.rows.length&&next.count)setPage(Math.min(page-1,Math.ceil(next.count/50)-1));else setData(next)}}catch(e){if(seq===sequence.current)setError(e.message)}finally{if(seq===sequence.current)setBusy(false)}}
 useEffect(()=>{load();return()=>{sequence.current++}},[view,kind,page,who])
 async function restore(row){setBusy(true);try{const result=await request('trash',{}, {action:'restore',kind,id:row.id});setNotice(result.locations_released?'Élément restauré. Un emplacement occupé a été libéré sur sa fiche : attribue-lui un nouvel emplacement.':'Élément restauré.');onRestored?.();await load()}catch(e){setError(e.message);setBusy(false)}}
 return <main className="workspace-page cl-wide max-w-screen-2xl mx-auto p-4 sm:p-6 space-y-5"><header className="flex flex-wrap justify-between items-start gap-3"><div><h1>Historique</h1><p className="text-sm text-slate-500 mt-2">Qui a changé quoi, et la corbeille pour récupérer un élément supprimé.</p></div><button disabled={busy} className={buttonClass} onClick={load}>Actualiser</button></header>
  <div className="flex flex-wrap gap-2">{[['activity','Historique'],['trash','Corbeille']].map(([id,label])=><button key={id} aria-pressed={view===id} className={`${buttonClass} ${view===id?'!bg-teal-700 !text-white':''}`} onClick={()=>{setView(id);setPage(0)}}>{label}</button>)}{view==='activity'&&<label className="flex items-center gap-2 px-2 text-sm"><input type="checkbox" checked={who==='all'} onChange={e=>{setWho(e.target.checked?'all':'people');setPage(0)}}/>Montrer aussi la synchronisation</label>}{view==='trash'&&<select aria-label="Type d’éléments supprimés" className={`${fieldClass} !w-auto`} value={kind} onChange={e=>{setKind(e.target.value);setPage(0)}}><option value="items">Articles de stock</option><option value="commandes">Commandes de stock</option>{isAdmin&&<option value="vinted_accounts">Comptes</option>}</select>}</div>
  <ErrorNotice error={error} retry={load} busy={busy}/>{notice&&<p role="status" className="rounded-xl bg-teal-50 p-3 text-sm text-teal-800">{notice}</p>}
  <p className="text-xs text-slate-500">{view==='activity'?'Les mots de passe et les informations de connexion ne sont jamais affichés dans ce journal.':'La restauration conserve les photos et les documents. Les fonds et prompts archivés restent accessibles dans les archives de l’Atelier.'}</p>
  <section className="rounded-2xl border bg-white divide-y">{data.rows.map(row=>{const lines=view==='activity'?changeLines(row):[]
   return <article key={row.id} className="p-4 flex flex-wrap justify-between items-start gap-3"><div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{row.label||row.pseudo||(kind==='commandes'?`Commande ${row.tracking_number}`:`Article ${row.size} · ${row.emplacement||'sans emplacement'}`)}</h2>
    <p className="text-sm text-slate-500 mt-1">{view==='activity'?[historyKind(row),verbs[row.action]||row.action,row.actor_name].filter(Boolean).join(' · ')+' · ':'Supprimé le '}{new Date(row.created_at||row.deleted_at).toLocaleString('fr-FR',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})}</p>
    {lines.length>0&&<ul className="mt-2 text-sm space-y-0.5 break-words">{lines.slice(0,3).map(l=><li key={l}>{l}</li>)}</ul>}
    {lines.length>3&&<details className="mt-1 text-sm"><summary className="cursor-pointer text-slate-500">{lines.length-3} autre{lines.length>4?'s':''} changement{lines.length>4?'s':''}</summary><ul className="mt-1 space-y-0.5 break-words">{lines.slice(3).map(l=><li key={l}>{l}</li>)}</ul></details>}</div>
    {view==='trash'&&<button disabled={busy} className={buttonClass} onClick={()=>restore(row)}>Restaurer</button>}</article>})}{!data.rows.length&&<p className="p-12 text-center text-sm text-slate-500">{busy?'Chargement…':view==='trash'?'La corbeille est vide.':'Aucun changement enregistré pour le moment.'}</p>}</section>
  <Pagination count={data.count} page={page} onChange={setPage} busy={busy}/>
 </main>
}
