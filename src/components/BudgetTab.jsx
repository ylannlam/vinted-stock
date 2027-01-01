import {useCachedState} from '../lib/useCachedState'
import {incomeNote,incomeToShow} from '../lib/budgetIncome'
import { useEffect, useRef, useState } from 'react'
import { validateTracker } from '../../server/drop-tracker'
import { budgetTotals, euro, mergeExpenses, combinedBudgetRows, budgetPeriodRows, isRefund, supplierOf, supplierTotals } from '../lib/budget'
import {orderLink} from '../lib/temuOrders'
import {findOperations,monthName,readAmount,shiftMonth} from '../lib/budgetScreen'
import {AiSpending} from './AtelierParts'
import {listingStudioRequest} from '../lib/api'
import SalesFinance from './SalesFinance'
import StockWindow from './StockWindow'
import MoreMenu from './MoreMenu'
import '../clean.css'
import './Stock.css'
import './Budget.css'
const defaultRequest = (...args) => import('../lib/api').then(m=>m.authenticatedFetch(...args))
const today = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
const usual = ['Emballage','Outils / abonnements','Comptes Vinted','Frais de port','Stock Shein','Stock Temu','Employés']
const many = (n,word) => n+' '+word+(n>1?'s':'')
const shortDay = date => new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'})
const firstRows = 12

// Une opération saisie à la main : le montant d'abord, la catégorie d'un clic.
function Operation({draft,categories,busy,error,onSave,onDelete,onClose}) {
  const [row,setRow]=useState({...draft,amount:draft.amount===''?'':String(draft.amount).replace('.',',')}), [sure,setSure]=useState(false)
  const set=patch=>setRow(r=>({...r,...patch})), edit=!!onDelete, amount=readAmount(row.amount)
  return <StockWindow title={edit?'Modifier':row.type==='out'?'Nouvelle dépense':'Nouveau revenu'} busy={busy} keep={!!row.amount||!!row.label} onClose={onClose}
    onSubmit={e=>{e.preventDefault();if(amount>0)onSave({...row,cat:row.cat.trim()||'Sans catégorie',label:row.label.trim(),amount})}}
    action={<><button type="submit" className="st-main" disabled={busy||!(amount>0)}>{busy?'Enregistrement…':'Enregistrer'}</button>{edit&&<button type="button" className={'bu-del'+(sure?' sure':'')} disabled={busy} onClick={()=>sure?onDelete(row):setSure(true)}>{sure?'Oui, supprimer':'Supprimer'}</button>}</>}>
    <div className="bu-switch" role="group" aria-label="Type d’opération">{[['out','Dépense'],['in','Revenu']].map(([key,label])=><button key={key} type="button" aria-pressed={row.type===key} onClick={()=>set({type:key})}>{label}</button>)}</div>
    <label className="bu-field big">Montant (€)<input aria-label="Montant (€)" autoFocus inputMode="decimal" autoComplete="off" placeholder="0,00" value={row.amount} onChange={e=>set({amount:e.target.value})}/></label>
    <div className="bu-pills" role="group" aria-label="Catégorie">{categories.map(c=><button key={c} type="button" aria-pressed={row.cat===c} onClick={()=>set({cat:row.cat===c?'':c})}>{c}</button>)}</div>
    <div className="bu-two"><label className="bu-field">Note<input aria-label="Note" maxLength={2000} value={row.label} onChange={e=>set({label:e.target.value})}/></label>
      <label className="bu-field">Date<input aria-label="Date" type="date" required value={row.date} onChange={e=>set({date:e.target.value})}/></label></div>
    {error&&<p role="alert" className="st-error">{error}</p>}
  </StockWindow>
}
function MonthLimit({value,busy,error,onSave,onClose}) {
  const [text,setText]=useState(value?String(value).replace('.',','):''), amount=text.trim()?readAmount(text):0
  return <StockWindow title="Budget du mois" busy={busy} onClose={onClose} onSubmit={e=>{e.preventDefault();if(amount>=0)onSave(amount)}} action={<button type="submit" className="st-main" disabled={busy||!(amount>=0)}>{busy?'Enregistrement…':'Enregistrer'}</button>}>
    <label className="bu-field big">À ne pas dépasser (€)<input aria-label="Budget du mois en euros" autoFocus inputMode="decimal" autoComplete="off" value={text} onChange={e=>setText(e.target.value)}/></label>
    {error&&<p role="alert" className="st-error">{error}</p>}
  </StockWindow>
}

export default function BudgetTab({request=defaultRequest,onOpenSale,financeRequest}) {
  const [record,setRecord]=useCachedState(request,'budget',null), [reading,setReading]=useState(false), [saving,setSaving]=useState(false), [ready,setReady]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState('')
  const [month,setMonth]=useState(today().slice(0,7)), [kind,setKind]=useState('all'), [supplier,setSupplier]=useState(''), [search,setSearch]=useState(''), [all,setAll]=useState(false)
  const [open,setOpen]=useState(null), [salesOpen,setSalesOpen]=useState(false), [saveError,setSaveError]=useState('')
  // Derniers revenus calculés, gardés d'une visite à l'autre (lecture seule) : leur calcul prend plusieurs secondes.
  // Ils s'affichent tout de suite, datés, puis sont remplacés. Le reste du budget, modifiable, n'est jamais repris d'une visite passée.
  const [lastIncome,setLastIncome]=useCachedState(request,'budget-money',null,'budget-money'), [incomeFresh,setIncomeFresh]=useState(false)
  const file=useRef(null)
  async function load() {
    setReading(true);setError('')
    const read=async part=>{const response=await request('/api/drop-tracker?part='+part);const data=await response.json();if(!response.ok)throw Error(data.error);return data}
    // Les revenus demandent un long calcul : le reste s'affiche, et se modifie, sans les attendre.
    const income=read('income');income.catch(()=>{})
    try {
      const base=await read('base')
      setRecord(old=>({...base,automatic_income:incomeToShow(old?.automatic_income,lastIncome),pending_income:old?.pending_income||lastIncome?.pending,unread_income:old?.unread_income||0}));setReady(true)
      const {automatic_income,pending_income=[],unread_income=0}=await income
      setRecord(old=>({...old,automatic_income,pending_income,unread_income}));setLastIncome({at:Date.now(),rows:automatic_income,pending:pending_income});setIncomeFresh(true)
    }
    catch(e){setError(e.message)}finally{setReading(false)}
  }
  useEffect(()=>{load()},[])
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),6000);return()=>clearTimeout(timer)},[notice])
  const show=next=>{setSaveError('');setNotice('');setOpen(next)}
  async function save(payload,done='Enregistré.') {
    setSaving(true);setSaveError('');setNotice('')
    try {
      const clean=validateTracker(payload)
      const response=await request('/api/drop-tracker',{method:'PUT',body:JSON.stringify({payload:clean,revision:record.revision})})
      const result=await response.json();if(!response.ok)throw Error(result.error)
      // Les revenus ont pu arriver pendant l'enregistrement : seules la saisie et sa révision changent.
      setRecord(old=>({...old,payload:clean,revision:result.revision}));setOpen(null);setNotice(done);return true
    } catch(e){setSaveError(e.message);return false}finally{setSaving(false)}
  }
  function exportBudget(){
    const blob=new Blob([JSON.stringify({expenses:record.payload.expenses,automatic_expenses:record.automatic_expenses||[],automatic_income:record.automatic_income||[],pending_income:record.pending_income||[],automatic_refunds:record.automatic_refunds||[],settings:record.payload.settings},null,2)],{type:'application/json'})
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`budget-vinted-${today()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  async function importBudget(event){
    const selected=event.target.files[0];event.target.value='';if(!selected)return
    try {
      if(selected.size>2e6)throw Error('Le fichier dépasse 2 Mo.')
      const raw=JSON.parse(await selected.text())
      const incoming=validateTracker({...raw,accounts:[]})
      const expenses=mergeExpenses(record.payload.expenses,incoming.expenses)
      await save({...record.payload,expenses,settings:incoming.settings},'Budget importé.')
    }catch(e){setSaveError(e.message)}
  }
  const manual=record?.payload.expenses||[], saveRow=value=>save({...record.payload,expenses:manual.some(x=>x.id===value.id)?manual.map(x=>x.id===value.id?value:x):[...manual,value]})
  const incomeKnown=Array.isArray(record?.automatic_income),staleIncome=incomeNote({known:incomeKnown,fresh:incomeFresh,busy:reading,at:lastIncome?.at})
  const combined=combinedBudgetRows(record?.payload.expenses,record?.automatic_expenses,record?.automatic_income,record?.automatic_refunds)
  // Un achat dont une partie a été annulée ou remboursée, sans remboursement retrouvé ni saisi : la dépense comptée est peut-être trop haute.
  const back=new Set((record?.automatic_refunds||[]).map(r=>r.order_ref)),toCheck=(record?.automatic_expenses||[]).filter(r=>r.review_required&&(!month||r.date.startsWith(month))&&!back.has(r.order_ref)
    &&!manual.some(m=>m.type==='in'&&(m.label||'').toUpperCase().includes(r.order_ref)))
  const periodRows=budgetPeriodRows(combined.rows,month), totals=budgetTotals(periodRows), paid=supplierTotals(periodRows)
  const before=month&&shiftMonth(month,-1), last=before&&budgetTotals(budgetPeriodRows(combined.rows,before))
  // L'argent encore chez Vinted est celui d'aujourd'hui : il ne se montre que sur le mois en cours et « Depuis le début ».
  const current=!month||month===today().slice(0,7), pending=current&&record?.pending_income||[], pendingTotal=budgetTotals(pending).income
  const view=kind==='pending'&&!current?'all':kind
  const rows=view==='pending'?findOperations(pending,{search}):findOperations(periodRows,{search}).filter(r=>view==='all'||(view==='in'?r.type==='in'&&!isRefund(r):(r.type==='out'||isRefund(r))&&(!supplier||supplierOf(r)===supplier)))
  const shown=all?rows:rows.slice(0,firstRows)
  const limit=record?.payload.settings.budget||0, over=totals.expenses-limit
  const newest=combined.rows.reduce((m,r)=>r.date.slice(0,7)>m?r.date.slice(0,7):m,today().slice(0,7))
  const categories=[...new Set([...usual,...manual.map(e=>e.cat)])].filter(c=>c&&c!=='Sans catégorie')
  const move=next=>{setMonth(next);setAll(false)}, pick=(next,from='')=>{setKind(next);setSupplier(from);setAll(false)}
  const locked=!ready||saving, unread=record?.temu?.unread||0
  return <main className="workspace-page cl-wide max-w-screen-2xl mx-auto p-4 bu">
    <header className="bu-head"><h1>Budget</h1>
      <div className="bu-month" role="group" aria-label="Période"><button type="button" aria-label="Mois précédent" onClick={()=>move(shiftMonth(month||today().slice(0,7),-1))}>‹</button><b>{month?monthName(month):'Depuis le début'}</b><button type="button" aria-label="Mois suivant" disabled={!month||month>=newest} onClick={()=>move(shiftMonth(month,1))}>›</button></div>
      <button type="button" className="bu-main" disabled={locked} onClick={()=>show({id:crypto.randomUUID(),date:today(),type:'out',cat:'',label:'',amount:''})}>+ Ajouter</button>
      <input hidden ref={file} type="file" accept="application/json" onChange={importBudget}/>
      <MoreMenu label="Autres actions du budget">{month?<button type="button" onClick={()=>move('')}>Depuis le début</button>:<button type="button" onClick={()=>move(today().slice(0,7))}>Ce mois-ci</button>}<button type="button" disabled={locked} onClick={()=>show('limit')}>Budget du mois{limit?' · '+euro(limit):''}</button><button type="button" onClick={()=>show('ai')}>Dépenses IA</button><button type="button" disabled={reading||saving} onClick={load}>Relire</button><button type="button" disabled={!record||!incomeKnown||saving} onClick={exportBudget}>Exporter</button><button type="button" disabled={locked} onClick={()=>file.current.click()}>Importer</button></MoreMenu>
    </header>
    {error&&<p role="alert" className="bu-alert bad"><span>{error}</span><button type="button" disabled={reading} onClick={load}>Réessayer</button></p>}
    {saveError&&!open&&<p role="alert" className="bu-alert bad">{saveError}</p>}
    {!record?<p role="status" className="bu-empty">{reading?'Chargement…':'Le budget n’a pas pu être chargé.'}</p>:<>
      <section className="bu-sum" aria-label="L’argent du mois">
        <div><span>Revenus</span><b className="in">{incomeKnown?euro(totals.income):'…'}</b>{pending.length>0&&<small>+ {euro(pendingTotal)} en attente</small>}</div>
        <div><span>Dépenses</span><b className="out">{euro(totals.expenses)}</b>{month&&limit>0&&<><i aria-hidden="true"><i style={{width:Math.max(0,Math.min(100,totals.expenses/limit*100))+'%'}} className={over>0?'out':''}/></i><small>{over>0?euro(over)+' de trop sur '+euro(limit):'sur '+euro(limit)}</small></>}</div>
        <div className="gain"><span>{month?'Bénéfice du mois':'Bénéfice'}</span><b className={incomeKnown&&totals.balance<0?'out':'in'}>{incomeKnown?euro(totals.balance):'…'}</b>{last&&incomeKnown&&<small>{monthName(before).split(' ')[0]} : {euro(last.balance)}</small>}</div>
      </section>
      {!incomeKnown&&reading?<p role="status" className="bu-quiet">Calcul des ventes…</p>:staleIncome&&<p role="status" className="bu-quiet">{staleIncome}</p>}
      {record.temu?.failed&&<p role="alert" className="bu-alert bad"><span>Achats Temu pas lus : ils manquent dans les dépenses.</span><button type="button" disabled={reading} onClick={load}>Réessayer</button></p>}
      {toCheck.length>0&&<details className="bu-alert"><summary>{many(toCheck.length,'commande')} à vérifier : remboursement pas retrouvé</summary><ul>{toCheck.map(r=><li key={r.order_ref}><span>{supplierOf(r)} · {shortDay(r.date)} · {euro(r.amount)}<small>{r.order_ref}</small></span><button type="button" disabled={locked} onClick={()=>show({id:crypto.randomUUID(),date:today(),type:'in',cat:'Remboursement '+supplierOf(r),label:'Commande '+r.order_ref,amount:''})}>Noter le remboursement</button></li>)}</ul></details>}
      {unread>0&&<p className="bu-alert">{many(unread,'commande')} Temu sans montant lisible : pas comptée{unread>1?'s':''}.</p>}
      {record.unread_income>0&&<p className="bu-alert">{many(record.unread_income,'vente')} sans montant : pas comptée{record.unread_income>1?'s':''}.</p>}
      {combined.duplicates.length>0&&<p className="bu-alert">{many(combined.duplicates.length,'achat')} déjà saisi{combined.duplicates.length>1?'s':''} à la main : compté{combined.duplicates.length>1?'s':''} une fois, à ton montant ({combined.duplicates.map(r=>supplierOf(r)+' du '+shortDay(r.date)).join(', ')}).</p>}
      {combined.incomeDuplicates.length>0&&<p className="bu-alert">{many(combined.incomeDuplicates.length,'vente')} déjà saisie{combined.incomeDuplicates.length>1?'s':''} à la main : ton montant est gardé.</p>}
      <div className="bu-from" role="group" aria-label="Dépenses par fournisseur">{paid.map(s=>{const on=view==='out'&&supplier===s.name;return <button key={s.name} type="button" aria-pressed={on} onClick={()=>on?pick('all'):pick('out',s.name)}><span>{s.name}</span><b>{euro(s.amount)}</b></button>})}</div>
      <section className="bu-card"><div className="bu-card-head"><div className="bu-tabs" role="group" aria-label="Voir">{[['all','Tout'],['in','Revenus'],['out','Dépenses'],...(pending.length?[['pending','En attente · '+pending.length]]:[])].map(([key,label])=><button key={key} type="button" aria-pressed={view===key} onClick={()=>pick(key)}>{label}</button>)}</div><input type="search" aria-label="Rechercher une opération" placeholder="Rechercher" value={search} onChange={e=>{setSearch(e.target.value);setAll(false)}}/></div>
        {rows.length?<ul className="bu-rows">{shown.map(row=>{const plus=row.type==='in';return <li key={row.id}><time dateTime={row.date}>{shortDay(row.date)}</time><div><strong>{row.label||row.cat}</strong>{row.label&&<small>{row.cat}{row.account?' · '+row.account:''}{row.sold&&row.sold!==row.date?' · vendu le '+shortDay(row.sold):''}</small>}</div><b className={row.pending?'wait':plus?'in':'out'}>{plus?'+':'−'}{euro(row.amount)}</b>
          {row.source==='shein'?<a href={`https://fr.shein.com/user/orders/detail/${row.order_ref}`} target="_blank" rel="noopener noreferrer" aria-label={'Ouvrir la commande '+row.order_ref+' sur SHEIN'}>SHEIN ↗</a>
            :row.source==='temu'?<a href={orderLink(row.order_ref)} target="_blank" rel="noopener noreferrer" aria-label={'Ouvrir la commande '+row.order_ref+' sur Temu'}>Temu ↗</a>
            :row.source==='vinted'?<button type="button" disabled={!onOpenSale} aria-label={'Voir la vente '+row.label} onClick={()=>onOpenSale?.({id:row.line_id,order:row.order_key,account:row.account})}>Voir</button>
            :<button type="button" disabled={locked} aria-label={'Modifier '+(row.label||row.cat)} onClick={()=>show({...row})}>Modifier</button>}</li>})}</ul>:<p className="bu-empty">{search?'Rien trouvé.':incomeKnown?'Rien sur cette période.':'Calcul des ventes…'}</p>}
        {rows.length>shown.length&&<button type="button" className="bu-more" onClick={()=>setAll(true)}>Voir les {rows.length}</button>}
      </section>
      <details className="bu-card bu-sales" onToggle={e=>{if(e.currentTarget.open)setSalesOpen(true)}}><summary>Marge de chaque robe</summary>{salesOpen&&<SalesFinance month={month} onOpenSale={onOpenSale} request={financeRequest}/>}</details>
    </>}
    {notice&&<p role="status" className="bu-note">{notice}</p>}
    {open==='ai'?<StockWindow wide title="Dépenses IA" onClose={()=>show(null)}><div className="bu-ai"><AiSpending request={listingStudioRequest}/></div></StockWindow>
      :open==='limit'?<MonthLimit value={limit} busy={saving} error={saveError} onClose={()=>show(null)} onSave={budget=>save({...record.payload,settings:{budget}})}/>
      :open&&<Operation key={open.id} draft={open} categories={open.cat&&!categories.includes(open.cat)?[open.cat,...categories]:categories} busy={saving} error={saveError} onClose={()=>show(null)} onSave={saveRow} onDelete={manual.some(x=>x.id===open.id)?row=>save({...record.payload,expenses:manual.filter(e=>e.id!==row.id)},'Supprimé.'):undefined}/>}
  </main>
}
