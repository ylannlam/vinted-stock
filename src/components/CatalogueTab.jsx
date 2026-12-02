import {useCachedState} from '../lib/useCachedState'
import { useEffect, useRef, useState } from 'react'
import { availabilityLabels, isStale, missingProductFields, observationChange, sheinProduct, sheinSearchUrl, variantLabel } from '../lib/catalog'
import { safeUrl } from '../lib/fulfillment'
import SheinRobot from './SheinRobot'
import {PreparationGoals} from './SheinPreparations'
import CollectionManager from './CollectionManager'
import TrackingPeriod from './TrackingPeriod'
import CoefficientSimulator from './CoefficientSimulator'
import ScalencyRelations from './ScalencyRelations'
import {query as scalencyQuery} from '../lib/scalency'
import {BestSellerList,ProductDetails} from './CatalogueLibrary'
import {AddReferencesPanel,CategoryChips,LibraryCard,PostedCard,PricingPanel} from './LibraryParts'
import {collectorBridge as wakeBridge} from '../lib/collectorBridge'
import {groupPosted,productCategory,bestSellers} from '../lib/library'
import {visibleCatalog} from '../lib/catalogRemoval'
const defaultRequest = (...args) => import('../lib/api').then(m => m.catalogRequest(...args))
const defaultCollectorRequest = (...args) => import('../lib/api').then(m => m.collectorRequest(...args))
const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-teal-600 bg-white'
const button = 'border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white hover:bg-gray-50 disabled:opacity-40'
const primary = 'rounded-lg px-4 py-2 text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40'
const money = value => value == null ? 'Non relevé' : new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(Number(value))
const date = value => value ? new Date(value).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}) : 'Aucun relevé'

function Dialog({ title, close, busy, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.querySelector('input,button,select')?.focus()
    return () => { document.body.style.overflow = overflow; previous?.focus() }
  }, [])
  function keys(e) {
    if (e.key==='Escape' && !busy) close()
    if (e.key!=='Tab') return
    const nodes=[...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')]
    if (!nodes.length) {e.preventDefault();return}
    if(e.shiftKey && document.activeElement===nodes[0]) {e.preventDefault();nodes.at(-1).focus()}
    if(!e.shiftKey && document.activeElement===nodes.at(-1)) {e.preventDefault();nodes[0].focus()}
  }
  return <div className="fixed inset-0 z-50 bg-slate-900/40 overflow-y-auto p-3 sm:p-6" onKeyDown={keys}>
    <section ref={ref} role="dialog" aria-modal="true" aria-label={title} className="mx-auto my-4 max-w-3xl rounded-2xl bg-white p-5 sm:p-6 shadow-xl space-y-4">
      <div className="flex items-center justify-between gap-4"><h2 className="font-semibold text-lg">{title}</h2><button type="button" onClick={close} disabled={busy} className={button}>Fermer</button></div>{children}
    </section>
  </div>
}

function Photo({url}) {return safeUrl(url) ? <img className="w-14 h-16 rounded-lg object-cover bg-gray-100 shrink-0" src={url} alt="" referrerPolicy="no-referrer" loading="lazy" onError={e=>{e.currentTarget.style.visibility='hidden'}}/> : <div className="w-14 h-16 rounded-lg bg-gray-100 grid place-items-center text-gray-400 shrink-0" aria-hidden="true">◇</div>}
function Delta({product}) {
  const delta=observationChange(product)
  return <span className={`text-xs ${delta?.amount>0?'text-rose-700':delta?.amount<0?'text-teal-700':'text-gray-500'}`}>{delta ? delta.amount===0 ? 'Prix stable · même variante' : `${delta.amount>0?'+':''}${money(delta.amount)} · même variante` : 'Pas encore de comparaison'}</span>
}

function SkuRow({group,data,isAdmin,busy,onLink,onHistory}) {
  const link=data.links.find(l=>l.sku===group.sku),product=data.products.find(p=>p.id===link?.product_id)
  const first=group.items[0],supplier=group.items.map(i=>sheinProduct(i.supplier_url)).find(Boolean)
  const sourceUrl=product?.supplier_url||supplier?.supplier_url
  const searchUrl=sheinSearchUrl(group.sku)
  const states=group.items.map(i=>i.supplier_link_status)
  const issue=states.includes('invalid')?'Le format du lien reçu est invalide.':states.includes('unrecognized')?'Le lien reçu ne désigne pas une fiche Shein complète.':!supplier?'Le lien fournisseur n’a pas été récupéré.':'Les liens de ce SKU sont à vérifier.'
  return <tr className="border-t">
    <td className="p-4"><div className="flex gap-3 items-center"><Photo url={first.photo_url}/><div><p className="font-semibold font-mono">{group.sku}</p><p className="text-xs text-gray-500 max-w-md mt-1">{first.title||'Article sans titre'}</p>{searchUrl&&<a className="inline-block mt-2 text-xs text-teal-700 underline" href={searchUrl} target="_blank" rel="noreferrer">Rechercher ce SKU sur Shein ↗</a>}</div></div></td>
    <td className="p-4">{group.items.length}</td>
    <td className="p-4"><p className="max-w-sm text-xs">{product?.title||'Recherche automatique prévue'}</p>{sourceUrl?<a href={sourceUrl} target="_blank" rel="noreferrer" className="text-xs underline text-teal-700">Ouvrir la fiche Shein ↗</a>:<p className="text-xs text-amber-800 max-w-xs mt-1">Recherche automatique par SKU. {issue} Tu peux corriger le lien si nécessaire.</p>}</td>
    <td className="p-4"><div className="flex flex-wrap gap-2">{isAdmin&&<><button disabled={busy} className={button} onClick={()=>onLink(group,'url')}>{product?'Modifier le lien':'Ajouter le lien Shein'}</button>{!product&&data.products.length>0&&<button disabled={busy} className={button} onClick={()=>onLink(group,'existing')}>Associer une fiche existante</button>}</>}{product&&<button disabled={busy} className="text-xs text-teal-700 underline" onClick={()=>onHistory(product)}>Historique</button>}</div></td>
  </tr>
}

export default function CatalogueTab({initialProduct,isAdmin,request=defaultRequest,collectorRequest=defaultCollectorRequest,collectorBridge,onPreparePhoto,onCreateListing}) {
  const [goalsOpen,setGoalsOpen]=useState(false)
  const [data,setData]=useCachedState(request,'catalog',{products:[],items:[],links:[],sales:[],posted:[],pricing:null,library_ready:false}), [tab,setTab]=useState('sold')
  const [category,setCategory]=useState('all'),[panel,setPanel]=useState(null)
  const [search,setSearch]=useState(''), [filter,setFilter]=useState('all'), [page,setPage]=useState(0)
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState('')
  const [editing,setEditing]=useState(null),[linking,setLinking]=useState(null),[history,setHistory]=useState(null)
  const [historyFilter,setHistoryFilter]=useState('all')
  const [dressPreview,setDressPreview]=useState(null)
  const [details,setDetails]=useState(null),[toolsOpen,setToolsOpen]=useState(false)
  useEffect(()=>{let live=true;if(initialProduct)scalencyQuery('product',{id:initialProduct}).then(p=>{if(live)setDetails(p)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[initialProduct])
  const alive=useRef(true),operation=useRef(false)
  const groups=[...data.items.reduce((map,item)=>{
    if (!item.sku) return map
    if(!map.has(item.sku))map.set(item.sku,{sku:item.sku,items:[]})
    map.get(item.sku).items.push(item);return map
  },new Map()).values()]
  async function load() {
    const first=await request(), products=[...first.products],items=[...first.items],links=[...first.links],sales=[...(first.sales||[])],posted=[...(first.posted||[])]
    const removedKeys=[...(first.removed_keys||[])]
    for(let offset=250;offset<Math.max(first.product_count,first.item_count,first.link_count,first.sales_count||0,first.posted_count||0,first.removed_count||0);offset+=250) {
      if(!alive.current)return
      const next=await request('GET',undefined,`?offset=${offset}`)
      products.push(...next.products);items.push(...next.items);links.push(...next.links);sales.push(...(next.sales||[]));posted.push(...(next.posted||[]))
      removedKeys.push(...(next.removed_keys||[]))
    }
    if(alive.current)setData(visibleCatalog({...first,products,items,links,sales,posted},removedKeys))
  }
  async function run(action) {
    if(operation.current)return
    operation.current=true;setBusy(true);setError('')
    try {await action()} catch(e) {if(alive.current)setError(e.message)}
    finally {operation.current=false;if(alive.current)setBusy(false)}
  }
  function draft(values={},sku='') {
    const fields=['supplier_url','title','supplier_sku','photo_url','price','size','color','availability','observed_at','note','capture_id']
    const clean=Object.fromEntries(fields.filter(k=>typeof values[k]==='string'||(k==='price'&&typeof values[k]==='number')).map(k=>[k,values[k]]))
    setError('');setHistory(null)
    setEditing({supplier_url:'',title:'',supplier_sku:'',photo_url:'',price:'',currency:'EUR',size:'',color:'',availability:'unknown',note:'',
      observed_at:new Date().toISOString(),capture_id:crypto.randomUUID(),...clean,
      source:values.source==='extension_reviewed'?'extension_reviewed':'manual',confirmed:false,sku})
  }
  useEffect(()=>{
    alive.current=true
    run(load)
    const imported=sessionStorage.getItem('shein-import-draft'), importError=sessionStorage.getItem('shein-import-error')
    if(isAdmin && imported) {try{draft(JSON.parse(imported))}catch{setError('Import illisible. Rouvrez la fiche depuis l’extension.')}}
    if(importError) {setError(importError);sessionStorage.removeItem('shein-import-error')}
    return()=>{alive.current=false}
  },[])
  useEffect(()=>{
    if(busy||editing||linking||history||dressPreview)return
    const timer=setInterval(()=>{if(document.visibilityState==='visible')run(load)},15000)
    return()=>clearInterval(timer)
  },[busy,editing,linking,history,dressPreview])
  async function countDresses(){
    const preview=await request('POST',{action:'catalog-preview-dresses'})
    if(alive.current){setNotice('');setDressPreview(preview)}
  }
  async function confirmDresses(){
    const result=await request('POST',{action:'catalog-remove-dresses',token:dressPreview.token})
    setDressPreview(null)
    setNotice(result.removed===1?'1 robe retirée du catalogue.':result.removed+' robes retirées du catalogue.')
    await load()
  }
  useEffect(()=>setPage(0),[tab,search,filter,category])
  // Bibliothèque : catégorie / prix choisis, ajout de références, grille, relevé Dotb.
  const saveMeta=body=>new Promise((resolve,reject)=>run(async()=>{
    try{const saved=await request('POST',{action:'product-meta',...body});setData(d=>({...d,products:d.products.map(p=>p.id===saved.product_id?{...p,category:saved.category,sale_price:saved.sale_price}:p)}));resolve()}catch(e){reject(e);throw e}
  }))
  const addingRef=useRef(false),[adding,setAdding]=useState(false)
  const [following,setFollowing]=useState(null),[progress,setProgress]=useState('')
  const verification=useRef(null)
  const [verifying,setVerifying]=useState(false)
  async function verifyAll() {
    const batch=verification.current||{after:null,queued:0,active:0,skipped:0}
    verification.current=batch
    setFollowing(null);setProgress('');setVerifying(true)
    setNotice('Préparation de la vérification des prix et des mesures par taille…')
    try {
      do {
        const page=await request('POST',{action:'library-verify',after:batch.after})
        batch.queued+=page.queued
        batch.active+=page.active
        batch.skipped+=page.skipped
        batch.after=page.next
        if(alive.current)setNotice(`Mise en file en cours · ${batch.queued} ajoutées · ${batch.active} déjà en file ou en cours.`)
      } while(batch.after)
      verification.current=null
      if(alive.current)setNotice(<>Fiches SHEIN · {batch.queued} en plus dans la file · {batch.active} déjà en file ou en cours · {batch.skipped} sans correspondance SKU fiable.{' '}
        <button type="button" className="underline" onClick={()=>{setToolsOpen(true);setTab('collector')}}>Suivre la vérification</button></>)
    } catch(e) {
      if(alive.current)setNotice(`Mise en file interrompue après ${batch.queued} ajout(s) confirmé(s). Clique de nouveau sur « Vérification complète » pour reprendre.`)
      throw e
    } finally {if(alive.current)setVerifying(false)}
  }
  useEffect(()=>{
    if(!following)return
    let cancelled=false,timer,attempts=0
    async function checkJob(){
      try{
        const {job}=await request('GET',undefined,'?view=collection-status&reference='+encodeURIComponent(following.reference))
        if(cancelled)return
        if(job?.status==='running')setProgress('Le robot lit la fiche SHEIN.')
        if(job?.status==='completed'){
          setProgress('Fiche enregistrée dans la bibliothèque.')
          await run(load)
          return
        }
        if(['failed','blocked','excluded'].includes(job?.status)){
          setProgress(job.message||'Cette fiche est à vérifier.')
          return
        }
      }catch{}
      if(!cancelled&&++attempts<90)timer=setTimeout(checkJob,attempts<12?1400:5000)
    }
    void checkJob()
    return()=>{cancelled=true;clearTimeout(timer)}
  },[following,request])
  async function rereadProduct(product){
    await collectorRequest('POST',{action:'enqueue',references:product.supplier_url})
    setFollowing({reference:product.supplier_url})
    setProgress('Relecture demandée. En attente du navigateur connecté à SHEIN.')
    void (collectorBridge||wakeBridge)('wake').catch(()=>{})
  }
  async function addReferences(text,quiet=false){
    if(addingRef.current)throw Error('Un ajout est déjà en cours.')
    addingRef.current=true
    setAdding(true)
    setFollowing(null);setProgress('')
    setError('')
    setNotice('')
    try{
      const result=await request('POST',{action:'library-add',references:text})
      void (collectorBridge||wakeBridge)('wake').catch(()=>{})
      if(!alive.current)return
      const refs=text.trim().split(/\r?\n/).filter(Boolean)
      if(refs.length===1)setFollowing({reference:refs[0]})
      if(!quiet){setTab('added');setSearch('');setFilter('all');setCategory('all');setPage(0)}
      setNotice(<>{result.queued?`${result.queued} référence(s) en file pour le robot.`:'Ces références sont déjà dans la file de récupération.'}{' '}
        <button type="button" className="underline" onClick={()=>{setToolsOpen(true);setTab('collector')}}>Suivre la récupération</button></>)
    }catch(e){if(quiet&&alive.current)setError(e.message);throw e}
    finally{addingRef.current=false;if(alive.current)setAdding(false)}
  }
  const savePricing=pricing=>run(async()=>{const r=await request('POST',{action:'pricing',pricing});setData(d=>({...d,pricing:r.pricing}));setPanel(null);setNotice('Grille tarifaire enregistrée.')})
  async function saveObservation() {
    const saved=await request('POST',{...editing,action:'observe'})
    if(editing.sku) {
      const existing=data.links.find(l=>l.sku===editing.sku)
      try {await request('PATCH',{action:'link',sku:editing.sku,product_id:saved.product_id,updated_at:existing?.updated_at||null})}
      catch(e){await load();throw Error(`Le relevé est enregistré, mais l’association reste à faire : ${e.message}`)}
    }
    sessionStorage.removeItem('shein-import-draft');setEditing(null);setNotice('Relevé enregistré.');await load()
  }
  function closeDraft(){setEditing(null);sessionStorage.removeItem('shein-import-draft')}
  async function showHistory(product) {
    const result=await request('GET',undefined,`?product_id=${product.id}`)
    setHistory({product,...result});setHistoryFilter('all')
  }
  function openLink(group,mode) {
    const old=data.links.find(l=>l.sku===group.sku),product=data.products.find(p=>p.id===old?.product_id)
    setError('');setLinking({mode,sku:group.sku,product_id:old?.product_id||'',updated_at:old?.updated_at||null,
      supplier_url:product?.supplier_url||group.items.find(i=>i.supplier_url)?.supplier_url||''})
  }
  async function saveLink() {
    if(linking.mode==='url')await request('POST',{action:'supplier',sku:linking.sku,supplier_url:linking.supplier_url,updated_at:linking.updated_at})
    else await request('PATCH',{action:'link',sku:linking.sku,product_id:linking.product_id||null,updated_at:linking.updated_at})
    setLinking(null);setNotice('Fiche Shein associée à ce SKU. Tu pourras ajouter les relevés de prix ensuite.');await load()
  }
  const term=search.trim().toLowerCase()
  const productView=['sold','added','fluctuations'].includes(tab)
  // Best-sellers du moment : au moins 2 ventes sur 30 jours.
  const hot=new Set(bestSellers(data,{days:30}).filter(r=>r.count>=2&&r.product).map(r=>r.product.id))
  const postedGroups=groupPosted(data.posted,{...data,includeSold:true})
  const postedSkus=new Set(postedGroups.map(g=>g.sku.toLowerCase()))
  const productSkus=p=>[p.supplier_sku,...data.links.filter(l=>l.product_id===p.id).map(l=>l.sku)].filter(Boolean).map(s=>s.toLowerCase())
  // Sans la migration de la bibliothèque, tous les produits sont des produits vendus.
  const isSold=p=>!data.library_ready||p.sold
  const isAdded=p=>!isSold(p)&&!postedGroups.some(g=>g.product?.id===p.id)&&!productSkus(p).some(s=>postedSkus.has(s))
  const sectionProducts=data.products.filter(p=>tab==='sold'?isSold(p):tab==='added'?isAdded(p):true)
  const categoryCounts=(tab==='posted'?postedGroups.map(g=>g.product||{title:g.title}):sectionProducts).reduce((a,p)=>{const c=productCategory(p);a[c]=(a[c]||0)+1;return a},{})
  const inCategory=p=>category==='all'||productCategory(p)===category
  const visiblePosted=postedGroups.filter(g=>inCategory(g.product||{title:g.title})&&`${g.title} ${g.sku} ${g.accounts.join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))
  const visibleProducts=sectionProducts.filter(p=>inCategory(p)&&(tab!=='fluctuations'||!!observationChange(p)?.amount)&&`${p.title} ${p.supplier_sku||''} ${p.supplier_id} ${data.links.filter(l=>l.product_id===p.id).map(l=>l.sku).join(' ')}`.toLowerCase().includes(term) &&
    (filter==='all'||filter==='review'&&(isStale(p)||missingProductFields(p).length>0||['blocked','failed'].includes(p.collection_status)||(p.price_scope!=='product'&&p.availability==='unknown'))||filter==='up'&&observationChange(p)?.amount>0||filter==='down'&&observationChange(p)?.amount<0||filter==='best'&&hot.has(p.id)))
  const visibleGroups=groups.filter(g=>`${g.sku} ${g.items.map(i=>i.title).join(' ')}`.toLowerCase().includes(term))
  const visible=productView?visibleProducts:tab==='posted'?visiblePosted:visibleGroups
  const pages=Math.max(1,Math.ceil(visible.length/20)),currentPage=Math.min(page,pages-1)
  const withoutSku=data.items.filter(i=>!i.sku).length
  const historyRows=history?.observations.filter(o=>historyFilter==='all'||JSON.stringify([o.size,o.color])===historyFilter)||[]
  return <main className="workspace-page max-w-screen-2xl mx-auto p-4 sm:p-6 space-y-5 text-slate-800">
    <header className="flex flex-wrap justify-between items-center gap-4"><div><h1 className="text-2xl font-bold">Bibliothèque</h1><p className="text-sm text-slate-500 mt-1">Tes articles vendus, postés et à poster : photos, mesures, prix Shein et prix de vente.</p></div><div className="flex flex-wrap gap-2">{isAdmin&&data.library_ready&&<><button className={primary} onClick={()=>setPanel(panel==='add'?null:'add')}>+ SKU / liens Shein</button><button type="button" className={button} disabled={busy||adding} title="Relire les prix et les mesures par taille des fiches avec un SKU SHEIN identifié" onClick={()=>run(verifyAll)}>{verifying?'Mise en file…':'Vérification complète'}</button><button type="button" className={button} disabled={busy||adding} onClick={()=>run(countDresses)}>Supprimer les robes sans SKU</button><button className={button} onClick={()=>setPanel(panel==='pricing'?null:'pricing')}>Grille tarifaire</button><a className={button} href="#dressing">Dressing Scalency</a></>}<button className={button} disabled={busy} onClick={()=>run(load)}>Actualiser</button><button className={button} aria-expanded={toolsOpen} aria-controls="catalog-tools" onClick={()=>setToolsOpen(!toolsOpen)}>Outils</button></div></header>
    <details className="rounded-2xl border border-slate-200 bg-white [&[open]>summary]:border-b"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-teal-800">Calculer un coefficient de revente (×) avant d’acheter</summary><div className="p-2 sm:p-3"><CoefficientSimulator/></div></details>
    {isAdmin&&!data.library_ready&&!busy&&data.products.length>0&&<p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Bibliothèque à activer : applique la migration <code>20261106130000_library.sql</code> dans Supabase pour voir les articles postés et à poster, les catégories et la grille tarifaire.</p>}
    {isAdmin&&<div className="flex flex-wrap items-start gap-3"><button className={button} onClick={()=>{setToolsOpen(true);setTab('collector');requestAnimationFrame(()=>document.getElementById('catalog-tools')?.scrollIntoView({block:'start'}))}}>Utiliser Opera GX</button><SheinRobot/></div>}
    {isAdmin&&<details className="rounded-xl border bg-white p-4" onToggle={e=>{if(e.target===e.currentTarget)setGoalsOpen(e.currentTarget.open)}}><summary className="cursor-pointer font-semibold">Répartition par compte</summary>{goalsOpen&&<PreparationGoals/>}</details>}
    {panel==='add'&&<AddReferencesPanel busy={adding} onAdd={addReferences} onClose={()=>setPanel(null)}/>}
    {panel==='pricing'&&<PricingPanel pricing={data.pricing} busy={busy} onSave={savePricing} onClose={()=>setPanel(null)}/>}
    {isAdmin&&dressPreview&&<Dialog title="Supprimer les robes sans SKU" close={()=>{setDressPreview(null);setError('')}} busy={busy}>
      <p>{dressPreview.count===0?'Aucune robe sans SKU dans le catalogue.':dressPreview.count===1?'1 robe sans SKU sera retirée du catalogue.':dressPreview.count+' robes sans SKU seront retirées du catalogue.'}</p>
      <p className="text-sm text-slate-600">Le contrôle porte sur le SKU SHEIN et les SKU associés. Les ventes et les annonces en ligne sont conservées.</p>
      {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>run(countDresses)}>Recompter</button>
      {dressPreview.count>0&&<button type="button" className="rounded-lg bg-red-700 px-4 py-2 text-sm text-white disabled:opacity-40" disabled={busy} onClick={()=>run(confirmDresses)}>Confirmer la suppression</button>}</div>
    </Dialog>}
    {error&&!editing&&!linking&&!dressPreview&&<p role="alert" className="border border-red-200 bg-red-50 rounded-xl p-3 text-sm text-red-800">{error}</p>}
    {notice&&<p role="status" className="text-sm text-teal-800">{notice} {progress}</p>}
    {toolsOpen&&<section id="catalog-tools" className="rounded-xl border bg-white p-4 space-y-4"><h2 className="text-sm font-semibold">Récupération et associations</h2><div className="flex flex-wrap gap-2">{[['collector','Connexion Shein'],['sku','Associer les SKU']].map(([key,label])=><button key={key} className={tab===key?primary:button} onClick={()=>{setTab(key);setSearch('');setFilter('all')}}>{label}</button>)}</div><TrackingPeriod period={data.tracking}/></section>}
    <nav aria-label="Vues des produits" className="workspace-view-tabs">{[['sold',`Vendus · ${data.products.filter(isSold).length}`],...(data.library_ready?[['posted',`Postés · ${postedGroups.length}`],['added',`À poster · ${data.products.filter(isAdded).length}`]]:[]),['fluctuations','Fluctuations'],['bestsellers','Meilleures ventes']].map(([key,label])=><button key={key} onClick={()=>{setTab(key);setSearch('');setFilter('all');setCategory('all')}} aria-pressed={tab===key} className={'whitespace-nowrap px-3 py-3 text-sm border-b-2 '+(tab===key?'border-teal-700 text-teal-800 font-semibold':'border-transparent text-slate-500')}>{label}</button>)}</nav>
    {tab==='collector'&&<section className="space-y-3"><h2 className="font-semibold">Connexion et récupération Shein</h2><CollectionManager isAdmin={isAdmin} full request={collectorRequest} bridge={collectorBridge} onCollected={()=>run(load)}/></section>}
    {tab!=='collector'&&<>
      <div className="workspace-search-row"><input aria-label="Rechercher un produit Shein" value={search} onChange={e=>setSearch(e.target.value)} className={`${input} flex-1 min-w-48`} placeholder="Rechercher un produit ou un SKU…"/>{(productView||tab==='posted')&&<CategoryChips value={category} onChange={setCategory} counts={categoryCounts}/>}{productView&&<select aria-label="Filtrer les produits" value={filter} onChange={e=>setFilter(e.target.value)} className={`${input} sm:!w-auto`}><option value="all">Tous les produits</option><option value="review">À vérifier</option><option value="up">Prix en hausse</option><option value="down">Prix en baisse</option><option value="best">Best-sellers du moment ({hot.size})</option></select>}</div>
      {tab==='fluctuations'&&<p className="text-sm text-gray-500">Variation entre deux prix de même portée et de même couleur. Les prix de fiche et ceux d’une taille précise restent comparés séparément.</p>}
      {tab==='sku'&&<p className="text-sm text-gray-500">Chaque SKU vendu est recherché automatiquement sur Shein. {withoutSku>0&&`${withoutSku} ventes n’ont pas encore de SKU. Renseigne-le dans Mes ventes : la recherche démarrera dès l’enregistrement.`}</p>}
      {productView?<>
        <div className="article-grid catalog-grid">{visibleProducts.slice(currentPage*20,(currentPage+1)*20).map(p=>{const skus=productSkus(p);return <LibraryCard key={p.id} product={p} skus={data.links.filter(l=>l.product_id===p.id).map(l=>l.sku)} sales={(data.sales||[]).filter(s=>skus.includes(String(s.sku).toLowerCase())).reduce((n,s)=>n+Number(s.quantity),0)} pricing={data.pricing} isAdmin={isAdmin} busy={busy} onDetails={setDetails} onMeta={saveMeta} onCreateListing={isAdmin?onCreateListing:undefined}/>})}</div>
        {!visibleProducts.length&&<div className="workspace-empty" role="status"><span className="workspace-empty-symbol" aria-hidden="true">◇</span><h2>{busy?'Chargement des produits…':term||filter!=='all'||category!=='all'?'Aucun produit trouvé':tab==='fluctuations'?'Aucune variation pour le moment':tab==='added'?'Rien à poster pour le moment':'Tes produits, en images'}</h2><p>{term||filter!=='all'||category!=='all'?'Essaie un autre mot-clé, une autre catégorie ou un autre filtre.':tab==='fluctuations'?'Les variations apparaîtront après deux relevés de prix comparables.':tab==='added'?'Ajoute des SKU ou des liens Shein : ils apparaîtront ici avec leurs photos, mesures et prix.':'Les photos, les tailles et le prix Shein apparaîtront ici après la récupération des produits vendus.'}</p></div>}
      </>:tab==='posted'?<>
        <div className="article-grid catalog-grid">{visiblePosted.slice(currentPage*20,(currentPage+1)*20).map(g=><PostedCard key={g.key} group={g} pricing={data.pricing} isAdmin={isAdmin} busy={busy} onDetails={setDetails} onMeta={saveMeta} onCollect={g=>addReferences(g.sku,true).catch(()=>{})} onCreateListing={isAdmin?onCreateListing:undefined}/>)}</div>
        {!visiblePosted.length&&<div className="workspace-empty" role="status"><span className="workspace-empty-symbol" aria-hidden="true">◇</span><h2>{busy?'Chargement…':'Aucune annonce en ligne pour cette sélection'}</h2><p>Essaie une autre recherche ou une autre catégorie.</p></div>}
      </>:tab==='bestsellers'?<BestSellerList data={data} search={search} onDetails={setDetails} onCreateListing={onCreateListing}/>:<div className="rounded-xl border bg-white overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-gray-50 text-gray-500 text-xs"><tr>{['Article vendu / SKU','Ventes','Fiche Shein associée','Actions'].map(t=><th key={t} className="p-4 font-medium">{t}</th>)}</tr></thead><tbody>{visibleGroups.slice(currentPage*20,(currentPage+1)*20).map(g=><SkuRow key={g.sku} group={g} data={data} isAdmin={isAdmin} busy={busy} onLink={openLink} onHistory={p=>run(()=>showHistory(p))}/>)}{!visibleGroups.length&&<tr><td colSpan="4" className="p-10 text-center text-gray-500">Aucun SKU vendu pour cette recherche. Les prochaines ventes alimenteront cette liste automatiquement.</td></tr>}</tbody></table></div>}
      {tab!=='bestsellers'&&pages>1&&<div className="flex justify-between items-center text-xs text-gray-500"><span>{visible.length} {productView||tab==='posted'?'articles':'SKU'} · Page {currentPage+1}/{pages}</span><div className="flex gap-2"><button className={button} disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Précédente</button><button className={button} disabled={currentPage+1>=pages} onClick={()=>setPage(currentPage+1)}>Suivante</button></div></div>}
      <p className="text-xs text-gray-500">Ces produits sont ajoutés depuis tes ventes. Les prix relevés peuvent varier au panier.</p>
    </>}
    {details&&<Dialog key="product" title={details.title} close={()=>setDetails(null)} busy={busy}><ScalencyRelations entity="product" id={details.id}/><ProductDetails onRefresh={isAdmin?()=>run(()=>rereadProduct(details)):undefined} refreshing={busy} progress={following?.reference===details.supplier_url?progress:''} onPreparePhoto={isAdmin&&onPreparePhoto?()=>{setDetails(null);onPreparePhoto({type:'catalog',id:details.id,title:details.title,photo_url:details.photo_url,sku:details.supplier_sku})}:undefined} product={data.products.find(p=>p.id===details.id)||details} items={data.items.filter(i=>data.links.some(l=>l.sku===i.sku&&l.product_id===details.id))}/><div className="flex flex-wrap gap-2 border-t pt-4"><button disabled={busy} className={button} onClick={()=>{const product=details;setDetails(null);run(()=>showHistory(product))}}>Historique des prix</button></div></Dialog>}
    {editing&&<Dialog title="Vérifier le relevé Shein" close={closeDraft} busy={busy}><form onSubmit={e=>{e.preventDefault();run(saveObservation)}} className="space-y-4">
      <p className="text-sm text-gray-500">Vérifie la fiche ouverte sur Shein. Un prix illisible reste vide ; il ne devient jamais zéro.</p>
      <div className="grid sm:grid-cols-2 gap-3">{[['supplier_url','Lien complet de la fiche Shein',2000],['title','Nom du produit',500],['supplier_sku','SKU affiché sur Shein',200],['price','Prix affiché (€)',30],['size','Taille observée',80],['color','Couleur observée',100]].map(([key,label,max])=><label key={key} className="text-xs text-gray-600">{label}<input className={`${input} mt-1`} required={['title','supplier_url'].includes(key)} inputMode={key==='price'?'decimal':undefined} maxLength={max} value={editing[key]} onChange={e=>setEditing({...editing,[key]:e.target.value,confirmed:false})}/></label>)}
        <label className="text-xs text-gray-600">Disponibilité de cette taille/couleur<select className={`${input} mt-1`} value={editing.availability} onChange={e=>setEditing({...editing,availability:e.target.value,confirmed:false})}>{Object.entries(availabilityLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label className="text-xs text-gray-600">Associer au SKU historique<select className={`${input} mt-1`} value={editing.sku} onChange={e=>setEditing({...editing,sku:e.target.value,confirmed:false})}><option value="">Sans association pour l’instant</option>{groups.map(g=><option key={g.sku} value={g.sku}>{g.sku}</option>)}</select></label>
      </div>
      {editing.sku&&<p className="text-xs text-teal-800 bg-teal-50 p-3 rounded-lg">Cette fiche sera associée à toutes les annonces portant le SKU {editing.sku}. La taille et la couleur concernent seulement ce relevé.</p>}
      <label className="block text-xs text-gray-600">Note (facultative)<textarea className={`${input} mt-1`} maxLength={500} value={editing.note} onChange={e=>setEditing({...editing,note:e.target.value})}/></label>
      <p className="text-xs text-gray-500">Relevé du {date(editing.observed_at)} · {editing.source==='extension_reviewed'?'Préparé par l’extension':'Saisie manuelle'} · Prix en euros uniquement.</p>
      <label className="flex gap-3 items-start text-sm"><input className="mt-1 accent-teal-700" type="checkbox" required checked={editing.confirmed} onChange={e=>setEditing({...editing,confirmed:e.target.checked})}/>J’ai vérifié le produit, la devise, le prix et les informations de variante sur Shein.</label>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}<button disabled={busy||!editing.confirmed} className={primary}>{busy?'Enregistrement…':'Enregistrer le relevé'}</button>
    </form></Dialog>}
    {linking&&<Dialog title={`Fiche Shein du SKU ${linking.sku}`} close={()=>setLinking(null)} busy={busy}>
      <form className="space-y-4" onSubmit={e=>{e.preventDefault();run(saveLink)}}>
        <p className="text-sm text-gray-500">La fiche sera partagée avec toutes les annonces de ce SKU. Aucun prix ni disponibilité n’est inventé.</p>
        {linking.mode==='url'?<>
          {sheinSearchUrl(linking.sku)&&<a className="inline-block text-sm text-teal-700 underline" href={sheinSearchUrl(linking.sku)} target="_blank" rel="noreferrer">Retrouver ce SKU sur Shein ↗</a>}
          <label className="block text-sm">Lien complet du produit Shein<input autoFocus required className={`${input} mt-2`} maxLength={6000} placeholder="https://fr.shein.com/…-p-123456.html" value={linking.supplier_url} onChange={e=>setLinking({...linking,supplier_url:e.target.value})}/></label>
          <p className="text-xs text-gray-500">Ouvre le résultat correspondant au SKU puis copie son adresse. Il n’est pas nécessaire de saisir un prix pour créer la fiche.</p>
        </>:<label className="block text-sm">Fiche Shein<select className={`${input} mt-2`} value={linking.product_id} onChange={e=>setLinking({...linking,product_id:e.target.value})}><option value="">Aucune association</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.title} · {p.supplier_sku||p.supplier_id}</option>)}</select></label>}
        {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className={primary} disabled={busy}>{linking.mode==='url'?'Enregistrer la fiche et son lien':'Enregistrer l’association'}</button>
        {linking.mode==='url'&&data.products.length>0&&<button className={`${button} ml-2`} type="button" disabled={busy} onClick={()=>setLinking({...linking,mode:'existing'})}>Choisir une fiche existante</button>}
      </form>
    </Dialog>}
    {history&&<Dialog key="history" title="Historique des relevés" close={()=>setHistory(null)} busy={busy}><p className="font-medium">{history.product.title}</p><select aria-label="Variante de l’historique" className={input} value={historyFilter} onChange={e=>setHistoryFilter(e.target.value)}><option value="all">Toutes les variantes</option>{[...new Map(history.observations.map(o=>[JSON.stringify([o.size,o.color]),variantLabel(o)])).entries()].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Date','Variante','Prix','Disponibilité'].map(t=><th key={t} className="py-3 pr-4 text-xs text-gray-500">{t}</th>)}</tr></thead><tbody>{historyRows.map(o=><tr key={o.id} className="border-t"><td className="py-3 pr-4 whitespace-nowrap text-xs">{date(o.observed_at)}</td><td className="py-3 pr-4 text-xs">{variantLabel(o)}{o.note&&<p className="text-gray-500 mt-1">{o.note}</p>}</td><td className="py-3 pr-4 whitespace-nowrap">{money(o.price)}</td><td className="py-3 text-xs">{availabilityLabels[o.availability]}</td></tr>)}</tbody></table>{!historyRows.length&&<p className="py-8 text-center text-gray-500">Aucun relevé pour cette variante.</p>}</div><p className="text-xs text-gray-500">{history.observations.length} relevés récents affichés sur {history.count}. Les montants de variantes différentes ne sont pas comparés entre eux.</p>{isAdmin&&<button className={primary} onClick={()=>draft({supplier_url:history.product.supplier_url,title:history.product.title,supplier_sku:history.product.supplier_sku,photo_url:history.product.photo_url})}>Nouveau relevé</button>}</Dialog>}
  </main>
}
