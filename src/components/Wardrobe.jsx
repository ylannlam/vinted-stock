import {useMemo,useState} from 'react'
import CopySkuButton from './CopySkuButton'
import {act} from '../lib/scalency'
import {calendar,listingRows,price,recordKey,sortListings,statusLabels,textMatch} from '../lib/shopView'
import {FilterTabs,PageBar,PrintArticles,SelectionBar,ShopCover,ShopFilters,ShopHeader,useShopSelection} from './ShopControls'
import ResourceDialog from './ResourceDialog'
import ShopRanking from './ShopRanking'
import HiddenListings from './HiddenListings'
import useShopBoard from './useShopBoard'
import '../clean.css'
import MoreMenu from './MoreMenu'
import './ShopBoard.css'

const orderLabels={cancelled:'Commande annulée',expired:'Commande expirée',refunded:'Commande remboursée',returning:'Retour en cours',returned:'Article retourné',suspended:'Commande suspendue'}
function dressingOrderLabel(order){
  if(order?.stage==='completed')return 'Vente terminée'
  if(order?.stage==='pending')return 'Vente en cours'
  return orderLabels[order?.state]||orderLabels[order?.status]||'Commande à vérifier'
}
const outText=row=>row.soldOut.why==='all'?'Épuisée chez SHEIN, toutes tailles':'Taille '+row.soldOut.size+' épuisée chez SHEIN'
function Card({row,selected,toggle,open,soldView,onEditSku}){
  const name=row.title||'Annonce '+row.id,vinted='https://www.vinted.fr/items/'+encodeURIComponent(row.id)
  return <article className={'shop-card'+(selected?' selected':'')}>
    <div className="shop-photo"><button className="shop-photo-open" aria-label={'Ouvrir '+name} onClick={open}><ShopCover src={row.photo} thumbnail={row.thumbnail} title={name} card/></button>
      <label className="shop-check"><input type="checkbox" checked={selected} onChange={toggle} aria-label={'Sélectionner '+name}/></label>
      <span className={'shop-badge '+row.state}>{statusLabels[row.state]?.replace('Vendues','Vendue').replace('Masquées','Masquée').replace('Brouillons','Brouillon')}</span>
    </div>
    <div className="shop-card-body"><button className="shop-card-title" onClick={open}>{name}</button>
      <div className="shop-sku-row">{(row.sku||!onEditSku)&&<p className={'shop-sku'+(!row.sku?' missing':'')}>{row.sku?'SKU '+row.sku:'SKU à identifier'}</p>}<CopySkuButton key={row.sku} sku={row.sku}/></div>
      <p className="shop-card-price"><strong>{price(row.price,row.currency)}</strong><span>{row.account}</span></p>
      {soldView&&<p className="shop-card-date">{dressingOrderLabel(row.orderInfo)}</p>}
      {row.soldOut&&<p className="shop-soldout">{outText(row)}</p>}
      {!row.isDraft&&<p className="shop-metrics"><span>{row.views??'—'} vues</span><span>♡ {row.favourites??'—'} favoris</span></p>}
      <p className="shop-card-date">{row.date?(row.isDraft?'Modifié le ':row.approx?'Vers le ':'Publié le ')+calendar(row.date):'Date de publication inconnue'}</p>
      {/* Refonte épurée : un seul bouton, la chose à faire ; le reste dans « ⋯ ». */}
      <div className="wd-act">
        {onEditSku&&!row.sku?<button type="button" className="shop-primary" aria-label={'Renseigner le SKU de '+name} onClick={onEditSku}>Renseigner le SKU</button>
          :row.isDraft?<a className="shop-button" href={'#annonces?'+new URLSearchParams({account:row.accountId||'',draft:row.id})}>Modifier le brouillon</a>
          :<a className="shop-button" href={vinted} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>}
        <MoreMenu label={'Autres actions pour '+name}>
          <button type="button" onClick={open}>Voir la fiche</button>
          {onEditSku&&row.sku&&<button type="button" aria-label={'Modifier le SKU de '+name} onClick={onEditSku}>Modifier le SKU</button>}
          {onEditSku&&!row.sku&&!row.isDraft&&<a href={vinted} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>}
        </MoreMenu>
      </div>
    </div>
  </article>
}
function SkuEditor({row,onSaved,onClose}){
  const [sku,setSku]=useState(row.sku||''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  async function save(event){
    event.preventDefault()
    if(busy||!sku.trim())return
    setBusy(true);setError('')
    try{
      const result=await act('listing-sku',{id:row.id,accountId:row.accountId,sku:sku.trim()})
      onSaved(row,result)
    }catch(err){setError(err.message);setBusy(false)}
  }
  return <ResourceDialog title={row.sku?'Modifier le SKU':'Renseigner le SKU'} busy={busy} onClose={()=>{if(!busy)onClose()}}>
    <p>{row.title||'Annonce '+row.id} · {row.account}</p>
    <form className="shop-sku-form" onSubmit={save}>
      <label>SKU<input required autoFocus maxLength={200} value={sku} disabled={busy} onChange={e=>setSku(e.target.value)}/></label>
      {error&&<p className="shop-alert" role="alert">{error}</p>}
      <button className="shop-primary" disabled={busy||!sku.trim()}>{busy?'Enregistrement…':'Enregistrer sur Scalency'}</button>
    </form>
  </ResourceDialog>
}
function ListingDetail({row,onEditSku,onClose}){
  return <ResourceDialog title={row.title||'Fiche article'} onClose={onClose}><div className="shop-product-detail"><div className="shop-detail-photo"><ShopCover title={row.title} src={row.photo}/></div>
    <div><strong>{price(row.price,row.currency)}</strong><p>{row.account} · {row.status}</p><dl>
    {[['SKU',row.sku],['Taille',row.size],['Emplacement',row.location],['Numéro',row.id],['Vues',row.views],['Favoris',row.favourites]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v==null||v===''?'—':v}{k==='SKU'&&<CopySkuButton sku={v}/>}</dd></div>)}</dl>
    {row.soldOut&&<p className="shop-soldout">{outText(row)}, lu le {calendar(row.soldOut.seen)}. Si elle se vend, tu ne pourras pas l’acheter : retire-la de Vinted, ou attends le retour en stock.
      {/^https:\/\/(fr|www)\.shein\.com\//.test(row.soldOut.url||'')&&<> <a href={row.soldOut.url} target="_blank" rel="noreferrer">Voir la fiche SHEIN ↗</a></>}</p>}
    {row.sku&&<a href={'#dressing/sku?'+new URLSearchParams({sku:row.sku})}>Voir les ventes de ce SKU</a>}
    {row.isDraft?<a href={'#annonces?'+new URLSearchParams({account:row.accountId||'',draft:row.id})}>Modifier le brouillon</a>:<>
      <a href={'https://www.vinted.fr/items/'+encodeURIComponent(row.id)} target="_blank" rel="noreferrer">Ouvrir sur Vinted ↗</a>
      {row.inventory&&<a href={'#dressing?'+new URLSearchParams({id:row.id,account:row.accountId})}>Voir la fiche stock</a>}
      {onEditSku&&<button type="button" className="shop-edit-sku" onClick={onEditSku}>{row.sku?'Modifier le SKU':'Renseigner le SKU'}</button>}</>}
    </div></div></ResourceDialog>
}
export function Gallery({board,admin,params,reread,accounts,soldView}){
  const all=useMemo(()=>listingRows(board).filter(r=>!soldView||r.dressingSold),[board,soldView])
  const [account,setAccount]=useState(()=>params.login||(params.account?(all.find(r=>r.accountId===params.account)?.account||params.account):''))
  const [search,setSearch]=useState(params.q||'')
  const [skuFilter,setSkuFilter]=useState('all'),[supply,setSupply]=useState(params.stock==='epuise'?'out':'all')
  const [sort,setSort]=useState(['recent']),[status,setStatus]=useState('all'),[age,setAge]=useState('all'),[page,setPage]=useState(0)
  const [detail,setDetail]=useState(null),[print,setPrint]=useState(null)
  const [editingSku,setEditingSku]=useState(null),[notice,setNotice]=useState('')
  function editSku(row){setDetail(null);setNotice('');setEditingSku(row)}
  async function savedSku(row,result){
    setEditingSku(null)
    const confirmed='SKU '+result.sku+' enregistré sur Scalency pour '+(row.title||'l’annonce '+row.id)+'.'
    setNotice(confirmed)
    if(!result.cachePending){
      try{await reread();return}catch{}
    }
    setNotice(confirmed+' Actualise le dressing pour mettre la carte à jour.')
  }
  const selection=useShopSelection()
  const update=setter=>value=>{setter(value);setPage(0);selection.clear()}
  const cutoff=Date.now()-30*86400000
  const match=all.filter(r=>(!account||r.account===account)&&textMatch(r,search)&&(skuFilter==='all'||(skuFilter==='known'?!!r.sku:!r.sku))&&(supply==='all'||!!r.soldOut)&&(age==='all'||r.date&&(age==='new'?Date.parse(r.date)>=cutoff:Date.parse(r.date)<cutoff)))
  const outCount=all.filter(r=>r.soldOut).length
  const counts={all:match.length}
  for(const r of match)counts[r.state]=(counts[r.state]||0)+1
  const rows=sortListings(match.filter(r=>status==='all'||r.state===status),sort)
  const picked=rows.filter(r=>selection.keys.has(recordKey(r))),size=36,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  const displayed=rows.slice(here*size,(here+1)*size)
  return <><ShopFilters fold search={search} setSearch={update(setSearch)} hint="Titre, compte, SKU ou n° d’annonce" account={account} setAccount={update(setAccount)} accounts={accounts}
    sort={sort} setSort={value=>{setSort(value);setPage(0)}} options={[[ 'recent','Plus récentes'],['likes','Plus de favoris'],['views','Plus de vues'],['price','Prix décroissant']]}>
    <label><span>Ancienneté</span><select value={age} onChange={e=>update(setAge)(e.target.value)}><option value="all">Toutes les dates</option><option value="new">30 jours ou moins</option><option value="old">Plus de 30 jours</option></select></label>
    <label><span>Référence</span><select value={skuFilter} onChange={e=>update(setSkuFilter)(e.target.value)}><option value="all">Tous les SKU</option><option value="known">Avec SKU</option><option value="missing">SKU à identifier</option></select></label>
    {!soldView&&(outCount>0||supply==='out')&&<label><span>Chez SHEIN</span><select value={supply} onChange={e=>update(setSupply)(e.target.value)}><option value="all">Toutes</option><option value="out">Taille épuisée ({outCount})</option></select></label>}</ShopFilters>
    {!soldView&&<FilterTabs tiles options={statusLabels} counts={counts} value={status} onChange={update(setStatus)} label="État de l'annonce"/>}
    <SelectionBar count={picked.length} totalVisible={rows.length} noun="annonces" selection={selection} pageKeys={displayed.map(recordKey)}>
      <button className="shop-primary" disabled={!picked.length} onClick={()=>setPrint(picked.map(r=>({...r,reference:r.isDraft?'Brouillon':'Annonce n° '+r.id})))}>Imprimer les fiches{picked.length?' ('+picked.length+')':''}</button>
    </SelectionBar>
    {notice&&<p className="shop-sku-notice" role="status">{notice}</p>}
    {rows.length?<div className="shop-grid">{displayed.map(r=><Card key={recordKey(r)} row={r} soldView={soldView} selected={selection.keys.has(recordKey(r))} toggle={()=>selection.toggle(recordKey(r))} open={()=>setDetail(r)} onEditSku={admin&&!r.isDraft?()=>editSku(r):undefined}/>)}</div>:
      <p className="shop-empty">Aucune annonce avec ces filtres.</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
    {detail&&<ListingDetail row={detail} onEditSku={admin&&!detail.isDraft?()=>editSku(detail):undefined} onClose={()=>setDetail(null)}/>}
    {editingSku&&<SkuEditor row={editingSku} onSaved={savedSku} onClose={()=>setEditingSku(null)}/>}
    {print&&<PrintArticles rows={print} onClose={()=>setPrint(null)}/>}
  </>
}
export default function Wardrobe({params,admin}){
  const {board,busy,error,refresh,reread}=useShopBoard()
  const ranking=params.section==='sku',soldView=params.section==='vendues',hiddenView=admin&&params.section==='masquees'
  const accounts=useMemo(()=>board?[...new Set([...board.groups.flatMap(g=>[...g.listings,...g.sales].map(r=>r.account)),...board.drafts.map(r=>r.account)])].filter(Boolean).sort():[],[board])
  return <main className="shop-work cl-wide"><ShopHeader title="Dressing" busy={busy} refresh={refresh}>
    <nav className="shop-views" aria-label="Dressing"><a href="#dressing" aria-current={!ranking&&!soldView&&!hiddenView?'page':undefined}>Annonces</a><a href="#dressing/vendues" aria-current={soldView?'page':undefined}>Vendues sur Scalency</a><a href="#dressing/sku" aria-current={ranking?'page':undefined}>Meilleures ventes par SKU</a>{admin&&<a href="#dressing/masquees" aria-current={hiddenView?'page':undefined}>Masquées par Vinted</a>}</nav></ShopHeader>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!board&&!error&&<p role="status" className="shop-empty">Chargement du dressing…</p>}
    {board&&(hiddenView?<HiddenListings board={board}/>:ranking?<ShopRanking board={board} initialSku={params.sku} accounts={accounts} admin={admin} reread={reread}/>:<Gallery key={soldView?'vendues':'annonces'} soldView={soldView} board={board} params={params} accounts={accounts} admin={admin} reread={reread}/>)}
  </main>
}
