import ListingCategoryPicker from './ListingCategoryPicker'
import {categoryIndex} from '../lib/categoryPicker'
import {useState,useEffect,useMemo,useRef} from 'react'
import ListingSeoOutput from './ListingSeoOutput'
import {updateSeoDetails} from '../lib/vintedSeo'
import ScalencyQuickAccount from './ScalencyQuickAccount'
import {listingColors,vintedCondition,withBioCondition,conditionForCatalog,sameBrand} from '../lib/scalencyQuick'
import ScalencyRelations from './ScalencyRelations'
import {act,query} from '../lib/scalency'
import {uploadListingGroups} from '../lib/listingPhotoUpload'
import {listingStudioRequest,uploadListingPhoto} from '../lib/api'
import {draftPrice,priceOriginLabel} from '../lib/library'
import {movePhoto} from '../lib/photoOrder'
import PhotoOrderControls from './PhotoOrderControls'
import {emptyListing,validateListingPhoto,listingSizes,matchingSize} from '../lib/listingStudio'
import {applyListingPresets} from '../lib/listingSettings'

import {AccountHealthNotice,excludedPublicationAccount,preparationBlock,publicationProfiles,useAccountHealth} from './ScalencyAccountHealth'

function ChoosePiece({onChoose,busy}){
  const [page,setPage]=useState(0),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[error,setError]=useState('')
  useEffect(()=>{let live=true;query('stock',{page}).then(r=>{if(live){setRows(r.rows);setTotal(r.total);setError('')}}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[page])
  return <section className="sc-panel"><label className="sc-field"><span>Choisir la pièce physique</span><select disabled={busy} value="" onChange={e=>{if(e.target.value)onChoose(e.target.value)}}><option value="">Emplacement · catégorie · taille</option>{rows.map(r=><option key={r.id} value={r.id}>{[r.emplacement,r.category,r.size].filter(Boolean).join(' · ')}</option>)}</select></label>{total>36&&<div className="sc-tools"><button disabled={!page||busy} onClick={()=>setPage(p=>p-1)}>Précédent</button><span>{page+1} / {Math.ceil(total/36)}</span><button disabled={(page+1)*36>=total||busy} onClick={()=>setPage(p=>p+1)}>Suivant</button></div>}{error&&<p role="alert">{error}</p>}</section>
}
function Field({label,children}){return <label className="sc-field"><span>{label}</span>{children}</label>}
export default function ScalencyDraft({id,sku,piece,product,onClose,onQueued,onGenerate,onReviewed,onProfileSaved,initialAccount,sharedHealth,detailed=false,focused=false,nextAfterSave=false}){
  const [fields,setFields]=useState({...emptyListing(),sku:sku||''}),[photos,setPhotos]=useState([]),[version,setVersion]=useState(null)
  const [cats,setCats]=useState(null),[options,setOptions]=useState(null)
  const categories=useMemo(()=>categoryIndex(cats||[]),[cats])
  const [date,setDate]=useState(''),[approved,setApproved]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[ready,setReady]=useState(!id)
  const [quick,setQuick]=useState(!id&&!detailed),[prepared,setPrepared]=useState(false),[review,setReview]=useState(false),[profiles,setProfiles]=useState([]),[owner,setOwner]=useState('')
  const [choosing,setChoosing]=useState(false)
  const [source,setSource]=useState({piece:piece||null,product:product||null,label:'',manual:null}),[savedState,setSavedState]=useState('draft')
  const [priceOrigin,setPriceOrigin]=useState(''),priceEdited=useRef(!!id)
  // Vrai pendant la lecture du prix de grille de la taille choisie : on n'enregistre pas le prix de l'ancienne taille.
  const [pricePending,setPricePending]=useState(false)
 const uid=useRef(id||crypto.randomUUID()),gate=useRef(false),localUrls=useRef([])
  const sizeOrigin=useRef('default'),accountChosen=useRef(false)
  const ownHealth=useAccountHealth(!sharedHealth)
  const health=sharedHealth||ownHealth
  const availableProfiles=publicationProfiles(profiles,health)
  const excluded=excludedPublicationAccount(health,fields.account_id)
  const pickerAccount=health.report&&!health.error&&!excluded?fields.account_id:''
  const blocked=preparationBlock(health,fields.account_id)
  useEffect(()=>{
    if(!excluded||id||version!==null)return
    accountChosen.current=true
    setFields(f=>({...f,account_id:''}))
    setPrepared(false);setApproved(false);setMessage('')
  },[excluded,id,version])
  const defaultSize=profiles.find(a=>a.id===fields.account_id)?.default_size||''
  useEffect(()=>{
    if(id||version!==null||sizeOrigin.current!=='default')return
    setFields(f=>{
      const sizeId=matchingSize(defaultSize,options)
      return f.size_text===defaultSize&&f.size_id===sizeId?f:{...f,size_text:defaultSize,size_id:sizeId}
    })
  },[id,version,fields.account_id,defaultSize,options])
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;localUrls.current.forEach(URL.revokeObjectURL)}},[])
  useEffect(()=>{let live=true
    const apply=(row)=>{if(!live)return;setFields({...emptyListing(),...row.fields});setVersion(row.version);setPhotos(row.photos.map((p,i)=>({...p,url:row.urls[i]})));setReady(true);setSavedState(row.state);setSource({piece:row.stock_item_id,product:row.catalog_product_id,label:''})}
    if(!id&&(piece||product||sku)){setReady(false);query('draft-source',{...(piece?{piece}:{}),...(product?{product}:{}),...(sku?{sku}:{})}).then(r=>{if(!live)return;setSource({piece:r.stock?.id||null,product:r.product?.id||null,label:[r.product?.title,r.stock?.emplacement].filter(Boolean).join(' · '),manual:r.product?.sale_price??null});if(r.stock?.size&&sizeOrigin.current!=='manual')sizeOrigin.current='stock';setFields(f=>({...f,sku:sku||r.product?.supplier_sku||'',size_text:sizeOrigin.current==='stock'&&r.stock?.size?r.stock.size:f.size_text}));setReady(true)}).catch(e=>{if(live)setError(e.message)})}
    if(id)query('draft',{id}).then(apply).catch(e=>live&&setError(e.message))
    query('quick-profiles').then(r=>{
      if(!live)return
      setProfiles(r.accounts);setOwner(r.owner)
      let last='';try{last=localStorage.getItem('scalency-last-account:'+r.owner)||''}catch{}
      if(!id){const found=r.accounts.find(a=>a.id===(initialAccount||last))||(r.accounts.length===1?r.accounts[0]:null)
        if(found&&!accountChosen.current)setFields(f=>({...f,account_id:found.id}))}
    }).catch(e=>live&&setError(e.message))
    query('catalog-tree').then(r=>{if(live)setCats(r.data||[])}).catch(e=>{if(live){setCats([]);setError(e.message)}})
    return()=>{live=false}
  },[id,piece,product,sku])
  useEffect(()=>{
    let live=true
    setOptions(null)
    if(fields.catalog_id)query('category',{id:fields.catalog_id}).then(r=>{
      if(!live)return
      setOptions(r)
      if(savedState==='draft')setFields(f=>f.catalog_id===fields.catalog_id
        ?applyListingPresets({...withBioCondition(f),status_id:conditionForCatalog(r)},r,{condition:vintedCondition,package:'Petit'})
        :f)
    }).catch(e=>live&&setError(e.message))
    return()=>{live=false}
  },[fields.catalog_id,savedState])
  // Nouvelle annonce : prix manuel de la fiche, sinon prix de grille de la taille choisie, jamais par-dessus une saisie.
  useEffect(()=>{
    if(id||!ready||priceEdited.current||!source.product){setPricePending(false);return}
    const apply=next=>{setPricePending(false);if(!next||priceEdited.current)return;setPriceOrigin(next.origin);setFields(f=>f.price===next.price?f:{...f,price:next.price})}
    if(source.manual!=null){apply(draftPrice({manual:source.manual}));return}
    if(!fields.sku){apply(draftPrice({}));return}
    let live=true
    setPricePending(true)
    const timer=setTimeout(()=>listingStudioRequest('POST',{action:'shein',sku:fields.sku,...(fields.size_text?{size:fields.size_text}:{})})
      .then(r=>{if(live)apply(draftPrice({grid:r?.status==='found'&&r.product?.id===source.product?r.sale_price:null}))})
      .catch(()=>{if(live)apply(draftPrice({}))}),300)
    return()=>{live=false;clearTimeout(timer)}
  },[id,ready,source.product,source.manual,fields.sku,fields.size_text])
  const edit=(key,value)=>{
    if(key==='size_text')sizeOrigin.current='manual'
    setFields(f=>{
      const next={...f,[key]:value}
      if(key==='size_text')Object.assign(next,updateSeoDetails(f,{size:value}))
      return next
    })
    setApproved(false);setMessage('')
  }
  async function run(fn){if(gate.current)return;gate.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError(e.message)}finally{gate.current=false;setBusy(false)}}
  async function save(reviewForBatch=false){
    // Every action that saves goes through here: never the price of the previous size.
    if(pricePending&&!priceEdited.current)throw Error('Le prix de la taille choisie est en cours de lecture. Réessaie dans un instant.')
    const values=quick&&selectedBrand?{...fields,brand_title:selectedBrand,brand_id:null}:fields
    const r=await act(reviewForBatch?'save-review':'save',{id:uid.current,version,fields:values,piece:source.piece,product:source.product,photos:photos.map(({url,...p})=>p)})
    setVersion(r.version);if(reviewForBatch)onReviewed?.(r);return r.version
  }
  async function validate(){const v=await save();await act('validate',{id:uid.current,version:v,schedule:date?new Date(date).toISOString():null});setApproved(true);setMessage('Scalency a validé cette annonce. Tu peux confirmer sa publication.')}
  async function upload(files){
    if(files.length+photos.length>20)throw Error('20 photos maximum.')
    files.forEach(file=>validateListingPhoto(file))
    await query('account-health',{account:fields.account_id})
    setApproved(false)
    await uploadListingGroups(files,uploadListingPhoto,added=>{
      const next=added.map(({file,photo})=>{
        const url=URL.createObjectURL(file)
        localUrls.current.push(url)
        return {...photo,url}
      })
      setPhotos(old=>[...old,...next])
    },()=>mounted.current)
  }
  function reorder(next){setPhotos(next);setApproved(false);setPrepared(false)}
  function selectAccount(account){
    accountChosen.current=true
    setFields(f=>({...f,account_id:account,...(quick?{brand_id:null,brand_title:''}:{})}));setPrepared(false);setApproved(false);setMessage('')
    if(owner)try{localStorage.setItem('scalency-last-account:'+owner,account)}catch{}
  }
  async function quickSend(){
    const v=await save()
    if(onGenerate){onGenerate({id:uid.current,version:v,fields});return}
    const r=await act('batch-generate',{id:uid.current,version:v})
    setVersion(r.version);setFields(r.fields);setPrepared(true);setReview(true)
    setMessage(r.missing.length?'À compléter : '+r.missing.join(', '):'Annonce prête pour le récapitulatif.')
  }
  const sizes=listingSizes(options)
  const selectedBrand=profiles.find(a=>a.id===fields.account_id)?.brand
  const quickEditable=quick&&savedState==='draft'
  return <article className="sc-editor"><div className="sc-title"><h2>{id?(savedState==='draft'?'Modifier le brouillon':'Fiche annonce'):'Nouvelle annonce'}</h2><button onClick={onClose} disabled={busy}>Fermer</button></div>
    {error&&<p role="alert" className="sc-error">{error}</p>}{message&&<p role="status" className="sc-success">{message}</p>}
    {source.label&&<p className="sc-success">{source.label}</p>}
    <fieldset disabled={busy||!ready||savedState!=='draft'}>{savedState==='draft'&&<div className="sc-mode"><button aria-pressed={quick} onClick={()=>{setQuick(true);setApproved(false)}}>Saisie rapide</button><button aria-pressed={!quick} onClick={()=>{setQuick(false);setApproved(false)}}>Formulaire détaillé</button></div>}
    {quickEditable&&<ScalencyQuickAccount readOnly={focused} accounts={availableProfiles} health={health} account={pickerAccount} onSelect={selectAccount} onSaved={(key,changes)=>{setPrepared(false);setProfiles(rows=>rows.map(a=>a.id===key?{...a,...changes}:a));onProfileSaved?.(key,changes)}}/>}
      {!quick&&<Field label="Compte Vinted"><select disabled={!health.report} value={savedState==='draft'?pickerAccount:fields.account_id} onChange={e=>selectAccount(e.target.value)}><option value="">Choisir un compte relié</option>{(savedState==='draft'?availableProfiles:profiles).map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</select></Field>}
    <AccountHealthNotice health={health} id={fields.account_id}/>
    {!fields.account_id&&<p>Choisis le compte de publication pour préparer la fiche.</p>}
    <fieldset disabled={!!blocked}>
    {!focused&&!quick&&savedState==='draft'&&<div className="sc-tools"><button onClick={()=>setChoosing(v=>!v)}>{choosing?'Fermer la sélection':source.piece?'Changer de pièce':'Choisir une pièce du stock'}</button>{source.piece&&<button onClick={()=>{setSource(s=>({...s,piece:null,label:''}));setApproved(false)}}>Détacher la pièce</button>}</div>}
    {choosing&&<ChoosePiece busy={busy} onChoose={pieceId=>run(async()=>{
      const r=await query('draft-source',{piece:pieceId})
      setSource({piece:r.stock.id,product:r.product?.id||null,label:[r.product?.title,r.stock.emplacement,r.stock.size].filter(Boolean).join(' · '),manual:r.product?.sale_price??null})
      // An automatic price belonged to the previous piece; a price typed by hand is kept.
      if(!priceEdited.current){setPriceOrigin('');setFields(f=>({...f,price:''}))}
      sizeOrigin.current=r.stock.size?'stock':'default'
      const size=r.stock.size||defaultSize
      setFields(f=>({...f,sku:r.product?.supplier_sku||'',size_text:size,size_id:matchingSize(size,options)||null,price:f.price||String(r.product?.sale_price??'')}))
      setApproved(false);setChoosing(false)
    })}/>}<Field label="Photos, dans l’ordre de publication"><input type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{const files=[...e.target.files];e.target.value='';setPrepared(false);run(()=>upload(files))}}/></Field>
    <div className="sc-photos">{photos.map((p,i)=><div key={p.path} className="sc-photo"><span className="sc-photo-frame"><img src={p.url} alt={'Photo '+(i+1)}/>{i===0&&<small className="sc-photo-cover">Couverture</small>}</span>
      <PhotoOrderControls className="sc-photo-actions" index={i} count={photos.length} onMove={to=>reorder(movePhoto(photos,i,to))} onRemove={()=>reorder(photos.filter(x=>x.path!==p.path))}/></div>)}</div>
    <div className="sc-fields">
      <Field label="SKU (facultatif)"><input value={fields.sku} onChange={e=>{setPrepared(false);edit('sku',e.target.value)}}/></Field>
      <Field label="Prix (€)"><input type="number" min=".01" step=".01" value={fields.price} onChange={e=>{priceEdited.current=true;setPriceOrigin('');edit('price',e.target.value)}}/>{pricePending&&!priceEdited.current?<small className="sc-muted">Prix de la taille choisie en cours de lecture…</small>:priceOrigin&&<small className="sc-muted">{priceOriginLabel(priceOrigin)}</small>}</Field>
      {<Field label="Taille sur l’étiquette"><input value={fields.size_text} onChange={e=>{edit('size_text',e.target.value);const m=matchingSize(e.target.value,options);edit('size_id',m||null)}}/></Field>}
    </div>
    {quickEditable&&<div className="sc-quick-submit"><p>Petit colis · {fields.account_id&&selectedBrand?'Publication sur '+(profiles.find(a=>a.id===fields.account_id)?.login||'ce compte'):'Choisis le compte et sa marque'}</p>
      <button className="sc-primary" disabled={!selectedBrand||!(Number(fields.price)>0)||!photos.length||(pricePending&&!priceEdited.current)} onClick={()=>run(async()=>{try{await quickSend()}catch(e){setMessage('Le brouillon est conservé.');setReview(true);throw e}})}>{busy?'Préparation en cours…':'Remplir'}</button>
      <button onClick={()=>setReview(v=>!v)}>{review?'Masquer les détails':'Afficher les détails'}</button></div>}
    {(!quick||review)&&<><div className="sc-tools">{!quick&&<button onClick={()=>run(async()=>{const v=await save();const r=await act('generate',{id:uid.current,version:v});edit('title',r.title);edit('description',r.description);setMessage('Texte préparé. Tu peux le relire et le modifier.')})}>Rédiger le titre et la bio</button>}</div>
    <Field label="Titre"><input maxLength={100} value={fields.title} onChange={e=>edit('title',e.target.value)}/></Field>
    <Field label="Description"><textarea rows={4} maxLength={2000} value={fields.description} onChange={e=>edit('description',e.target.value)}/></Field>
    <div className="sc-field"><span>Catégorie Vinted</span>
      <ListingCategoryPicker index={categories} loading={cats===null} value={fields.catalog_id}
        fallbackLabel={options?.catalog?.id===fields.catalog_id ? options?.ancestors?.at(-1)?.title||options?.catalog?.title : ''}
        onChange={catalog_id=>{
          setFields(f=>({...f,catalog_id,size_id:null,status_id:null,package_size_id:null,item_attributes:[]}))
          setApproved(false);setMessage('')
        }}/></div>
    <div className="sc-fields"><Field label="État Vinted"><input readOnly value={savedState==='draft'?(options&&!conditionForCatalog(options)?'Indisponible dans cette catégorie':vintedCondition):(options?.conditions?.find(c=>c.id===fields.status_id)?.title||'')}/></Field>
    <Field label="Taille Vinted"><select value={fields.size_id||''} onChange={e=>{const id=Number(e.target.value)||null;edit('size_id',id);edit('size_text',sizes.find(s=>s.id===id)?.title.split('/')[0]?.trim()||'')}}><option value="">Choisir</option>{sizes.map((s,i)=><option key={s.id+'-'+i} value={s.id}>{s.title}</option>)}</select></Field>
    <div className="sc-field"><span>Couleurs (deux maximum)</span><span className="sc-colors">{listingColors.map(c=><label key={c.id}><input type="checkbox" checked={fields.color_ids?.includes(c.id)||false} disabled={!fields.color_ids?.includes(c.id)&&fields.color_ids?.length>=2} onChange={e=>edit('color_ids',e.target.checked?[...(fields.color_ids||[]),c.id]:fields.color_ids.filter(id=>id!==c.id))}/>{c.title}</label>)}</span></div>
    {(options?.attributes||[]).filter(a=>a.required).map(a=><Field key={a.code} label={a.title}><select value={fields.item_attributes?.find(x=>x.code===a.code)?.ids[0]||''} onChange={e=>edit('item_attributes',[...fields.item_attributes.filter(x=>x.code!==a.code),...(e.target.value?[{code:a.code,ids:[Number(e.target.value)]}]:[])])}><option value="">Choisir</option>{(a.options||[]).map(v=><option value={v.id} key={v.id}>{v.title}</option>)}</select></Field>)}
    <Field label="Marque"><input readOnly={quick} value={quick?selectedBrand||'':fields.brand_title||''} onChange={e=>{edit('brand_id',null);edit('brand_title',e.target.value)}}/></Field>
    {!quick&&onReviewed&&selectedBrand&&!sameBrand(fields,selectedBrand)&&<button type="button"
      onClick={()=>{edit('brand_id',null);edit('brand_title',selectedBrand)}}>Utiliser la marque du compte « {selectedBrand} »</button>}
    <Field label="Format du colis"><select value={fields.package_size_id||''} onChange={e=>edit('package_size_id',Number(e.target.value)||null)}><option value="">Choisir</option>{(options?.package_sizes||[]).map(s=><option key={s.id} value={s.id}>{s.title||s.name||s.id}</option>)}</select></Field>
    {!focused&&<Field label="Programmer (facultatif)"><input type="datetime-local" value={date} onChange={e=>{setDate(e.target.value);setApproved(false)}}/></Field>}</div>
    <div className="sc-tools">{onReviewed&&!date?<button className="sc-primary" onClick={()=>run(()=>save(true))}>{nextAfterSave?'Enregistrer, annonce suivante':'Enregistrer pour le récapitulatif'}</button>:<button onClick={()=>run(async()=>{await save();setMessage('Brouillon enregistré sur ton site.')})}>Enregistrer le brouillon</button>}
    {!focused&&!quick&&(approved?<button className="sc-primary" onClick={()=>run(async()=>{const result=await act('publish',{id:uid.current,version,schedule:date?new Date(date).toISOString():null});onQueued(result)})}>Confirmer la mise en file</button>:<button className={onReviewed&&!date?undefined:'sc-primary'} onClick={()=>run(validate)}>Vérifier avec Scalency</button>)}</div></>}</fieldset></fieldset>
    <ListingSeoOutput title={fields.title} description={fields.description}/>
    {!focused&&(id||version!==null)&&<ScalencyRelations entity="draft" id={uid.current} revision={version}/>}
  </article>
}
