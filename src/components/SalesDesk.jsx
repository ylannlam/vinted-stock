import {Suspense,lazy,useEffect,useMemo,useState} from 'react'
import useShopBoard from './useShopBoard'
import {PageBar,PrintArticles,SelectionBar,ShopFilters,ShopHeader,useShopSelection} from './ShopControls'
import ResourceDialog from './ResourceDialog'
import PackingLabels from './PackingLabels'
import PackingRow from './PackingRow'
import ScalencyLinkNotice from './ScalencyLinkNotice'
import ScalencyPurchaseCart from './ScalencyPurchaseCart'
import {saleBucket,sortSales,textMatch} from '../lib/shopView'
import {purchaseDay,shiftPurchaseDay} from '../lib/dailyPurchases'
import {nextParcel,arrivalInfo,arrivalMap,withTemuArrivals,deadlineInfo,markPacked,packFailure,packGroups,packStage,packStages,parcelLines,rackOf,sortByRack} from '../lib/packing'
import {logisticsRequest} from '../lib/logisticsRequest'
import {cartAlert} from '../lib/sheinCart'
import {act} from '../lib/scalency'
import {salesPeriodLabel} from '../lib/shopPeriod'
import './ShopBoard.css'
import './Packing.css'
// Chargé seulement quand on ouvre « Commandes Temu ».
const TemuOrders=lazy(()=>import('./TemuOrders'))

const key=r=>JSON.stringify([r.account,r.id])
const plural=(n,one,many)=>n+' '+(n>1?many:one)
// Ouvrir une vente puis revenir à la liste : onglet, compte, recherche, tri, page et cases cochées sont retrouvés
// (mémoire de la page, 15 minutes). Un lien qui cible un compte repart d'une liste neuve.
const kept={at:0}
// Robes livrées par SHEIN : relues au plus toutes les 5 minutes, ou sur « Actualiser ».
// Dans la même lecture : l'état du panier SHEIN tenu par le robot (cartKept), sans requête de plus.
let arrivalsAt=0,arrivalsKept=null,cartKept=null,temuKept=null
function useArrivals(checkedAt){
  const [state,setState]=useState({map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false})
  useEffect(()=>{
    let live=true
    if(arrivalsKept&&Date.now()-arrivalsAt<300000){setState(before=>before.map===arrivalsKept&&before.cart===cartKept?before:{map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false});return}
    logisticsRequest({view:'arrivals'}).then(r=>{arrivalsKept=arrivalMap(r.rows);cartKept=r.cart||null;temuKept=r.temu||null;arrivalsAt=Date.now();if(live)setState({map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false})})
      .catch(()=>{if(live)setState(before=>({...before,failed:true}))})
    return ()=>{live=false}
  },[checkedAt])
  return {...state,setCart:cart=>{cartKept=cart;setState(before=>({...before,cart}))}}
}
// Lien de l'accueil (« ventes?etape=retard ») : la bonne étape et le bon filtre, sur une liste neuve.
export function openingView(step,sales){
  const late=stage=>sales.some(r=>saleBucket(r)==='dispatch'&&packStage(r)===stage&&deadlineInfo(r.deadline).tone==='late')
  return {retard:{tab:late('pack')||!late('waiting')?'pack':'waiting',focus:'late'},emballer:{tab:'pack',focus:'arrived'},urgent:{tab:'pack',focus:'soon'},deposer:{tab:'packed'},bordereau:{tab:'waiting'}}[step]||null
}
function SalesGrid({board,params,reread}){
  const [back]=useState(()=>openingView(params.etape,board.sales)||(params.login||params.account||Date.now()-kept.at>900000?{}:{...kept}))
  const accounts=useMemo(()=>[...new Set(board.sales.filter(r=>saleBucket(r)==='dispatch').map(r=>r.account).filter(Boolean))].sort(),[board])
  const [account,setAccount]=useState(params.login||board.sales.find(r=>r.accountId===params.account)?.account||params.account||back.account||''),[search,setSearch]=useState(back.search||'')
  const [tab,setTab]=useState(back.tab||'pack'),[focus,setFocus]=useState(back.focus||''),[sort,setSort]=useState(back.sort||'due'),[page,setPage]=useState(back.page||0)
  const [labels,setLabels]=useState(null),[sheets,setSheets]=useState(null),[photo,setPhoto]=useState(null)
  // Emballage enregistré à l'instant : affiché tout de suite, puis confirmé par la lecture suivante du tableau.
  const [marks,setMarks]=useState(()=>new Map()),[busy,setBusy]=useState(()=>new Set()),[notice,setNotice]=useState(null),[error,setError]=useState('')
  const selection=useShopSelection(back.keys),{map:shein,temu:temuOrders,cart,setCart,failed:noArrivals}=useArrivals(board.salesCheckedAt)
  // Les ventes d'articles repris d'un concurrent reçoivent l'état de leur commande Temu.
  const arrivals=useMemo(()=>withTemuArrivals(shein,board.sales,temuOrders),[shein,board.sales,temuOrders])
  const [cartBusy,setCartBusy]=useState(false),robotAlert=cartAlert(cart)
  // « Remettre au panier », « Réessayer », « L'acheter quand même » : la demande part au robot, qui ajoute à son prochain passage.
  async function cartDo(ids,action){
    setCartBusy(true);setError('')
    // Une ligne remise à zéro n'a plus de mémoire tant que le robot n'est pas repassé : la vente affiche « le robot va l'ajouter ».
    try{let robot;for(const id of ids)robot=(await logisticsRequest({},{op:'cart_line',id,do:action})).robot
      if(robot)setCart({...robot,lines:{...Object.fromEntries(ids.map(id=>[id,{status:'waiting'}])),...robot.lines}})}
    catch(e){setError(e.message)}
    finally{setCartBusy(false)}
  }
  useEffect(()=>{Object.assign(kept,{at:Date.now(),account,search,tab,focus,sort,page,keys:selection.keys})},[account,search,tab,focus,sort,page,selection.keys])
  useEffect(()=>{setMarks(before=>{
    const next=new Map([...before].filter(([id,value])=>{const r=board.sales.find(s=>s.id===id);return r&&!!(r.packed||r.localPacked)!==value}))
    return next.size===before.size?before:next
  })},[board])
  const change=setter=>value=>{setter(value);setPage(0)}
  // Ventes = seulement ce que Scalency dit encore à envoyer. Les ventes annulées, expédiées ou terminées n'y sont jamais.
  const sales=useMemo(()=>board.sales.filter(r=>saleBucket(r)==='dispatch').map(r=>({...r,isPacked:marks.has(r.id)?marks.get(r.id):!!(r.packed||r.localPacked)})),[board,marks])
  // Statut que le site ne connaît pas : la vente n'est dans aucune étape. Elle est montrée à part plutôt que cachée.
  const strange=useMemo(()=>board.sales.filter(r=>saleBucket(r)==='other'&&Date.now()-Date.parse(r.date)<45*86400000),[board])
  // Commande sans lignes : l'annonce retrouvée (r.article) sert à l'affichage et à la recherche, jamais aux quantités.
  const shown=r=>r.lines.length?r.lines:[r.article||{title:r.title}]
  const found=sales.filter(r=>(!account||account===r.account)&&textMatch(r.article?{...r,lines:shown(r)}:r,search))
  const staged=found.filter(r=>packStage(r,r.isPacked)===tab)
  const today=purchaseDay(),yesterday=shiftPurchaseDay(today,-1),soldOn=r=>Number.isFinite(Date.parse(r.date))?purchaseDay(r.date):''
  const focuses=[['','Toutes',()=>true],['late','En retard',r=>deadlineInfo(r.deadline).tone==='late'],['soon','Urgentes : d’ici demain',r=>deadlineInfo(r.deadline).soon],['arrived','Robe livrée',r=>arrivalInfo(r,arrivals)?.state==='arrived'],
    ['today','Vendues aujourd’hui',r=>soldOn(r)===today],['yesterday','Vendues hier',r=>soldOn(r)===yesterday]]
  const inOrder=list=>sort==='place'?sortByRack(sortSales(list,'due'),arrivals):sortSales(list,sort)
  const rows=inOrder(staged.filter((focuses.find(f=>f[0]===focus)||focuses[0])[2])),racks=rows.some(r=>rackOf(r,arrivals))
  const size=32,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1)),displayed=rows.slice(here*size,(here+1)*size)
  // Une recherche ne décoche rien : on peut chercher chaque robe l'une après l'autre, la cocher, puis tout imprimer.
  const picked=inOrder(sales.filter(r=>packStage(r,r.isPacked)===tab&&selection.keys.has(key(r)))),hidden=picked.filter(r=>!rows.includes(r)).length
  const printable=picked.filter(r=>r.hasLabel),returnable=picked.filter(r=>!r.packed)
  const go=next=>{setTab(next);setFocus('');setPage(0);selection.clear()}
  async function mark(list,packed,{printed=false}={}){
    const ids=list.map(r=>r.id)
    setBusy(before=>new Set([...before,...ids]));setError('');setNotice(null)
    const {failed,local}=await markPacked(list,packed,{send:act,printed,onDone:(row,value)=>setMarks(before=>new Map(before).set(row.id,value))})
    const done=list.filter(r=>!failed.some(f=>f.row.id===r.id)),message=packFailure(failed,packed)
    setBusy(before=>new Set([...before].filter(id=>!ids.includes(id))))
    selection.remove(done.map(key))
    if(done.length)setNotice({rows:done,packed})
    if(message)setError(message)
    if(done.length)reread().catch(()=>{})
    return {failed,local,error:message}
  }
  // Une ligne annulée d'un lot ne va pas dans le colis : elle n'est pas imprimée.
  const printSheets=()=>setSheets(picked.flatMap(r=>parcelLines(r).map(line=>({...line,account:r.account,reference:'Commande '+r.id}))))
  const count=stage=>found.filter(r=>packStage(r,r.isPacked)===stage).length
  const late=stage=>found.some(r=>packStage(r,r.isPacked)===stage&&deadlineInfo(r.deadline).tone==='late')
  // Un titre coupé par le changement de page compte et coche toutes ses ventes, pas seulement celles affichées.
  const groups=packGroups(rows,sort,arrivals),first=tab==='pack'&&!picked.length?nextParcel(displayed,arrivals):null
  const day={today,yesterday}[focus],working=picked.some(r=>busy.has(r.id))
  const carriers=tab==='packed'?Object.entries(rows.reduce((n,r)=>({...n,[r.carrier||'Transporteur inconnu']:(n[r.carrier||'Transporteur inconnu']||0)+1}),{})).sort((a,b)=>b[1]-a[1]):[]
  const actions=<>
    {tab==='pack'&&<button className="shop-button" disabled={working} onClick={()=>mark(picked,true)}>{working?'Enregistrement…':'Marquer emballée'+(picked.length>1?'s':'')}</button>}
    {tab==='packed'&&<button className="shop-button" disabled={!returnable.length||working} onClick={()=>mark(returnable,false)}>{working?'Enregistrement…':'Remettre à emballer'}</button>}
    {tab!=='waiting'&&<button className="shop-button main" disabled={!printable.length||working} onClick={()=>setLabels(printable)}>{tab==='packed'?'Réimprimer':'Imprimer'} {printable.length>1?'les '+printable.length+' bordereaux':'le bordereau'}</button>}
  </>
  return <div className="pack-work">
    <div className="pack-tabs" role="group" aria-label="Étape du colis">{Object.entries(packStages).map(([stage,label])=>
      <button type="button" key={stage} aria-pressed={tab===stage} onClick={()=>go(stage)}>{label}<span className={late(stage)?'late':''}>{count(stage)}</span></button>)}</div>
    <ShopFilters search={search} setSearch={change(setSearch)} hint="Titre, SKU, compte ou n° de commande" account={account} setAccount={change(setAccount)} accounts={account&&!accounts.includes(account)?[...accounts,account].sort():accounts}
      sort={sort} setSort={change(setSort)} options={[['due','Échéance la plus proche'],['place','Rayon'],['recent','Ventes récentes'],['amount','Montant décroissant']]}/>
    <div className="pack-focus" role="group" aria-label="Filtrer les ventes">{focuses.map(([value,label,test])=>{
      const n=staged.filter(test).length
      return (!value||n>0||focus===value)&&<button type="button" key={value} className={['late','soon'].includes(value)&&n?'hot':''} aria-pressed={focus===value} onClick={()=>change(setFocus)(value)}>{label} · {n}</button>})}
      <a className="shop-link" href={'#ventes/panier'+(day?'?jour='+day+'&seul=1':'')}>Robes à commander chez SHEIN</a></div>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {notice&&<p className="pack-notice" role="status">{notice.packed?plural(notice.rows.length,'vente marquée emballée','ventes marquées emballées'):plural(notice.rows.length,'vente remise à emballer','ventes remises à emballer')}.
      {notice.packed&&!labels&&<button className="shop-link" onClick={()=>mark(notice.rows,false)}>Annuler</button>}<button className="shop-link" onClick={()=>setNotice(null)}>Masquer</button></p>}
    {robotAlert&&<p className={robotAlert.tone==='bad'?'shop-alert':'pack-carriers'} role="status">{robotAlert.text} <a className="shop-link" href="#ventes/panier">Voir le panier</a></p>}
    {noArrivals&&<p className="pack-carriers">Les arrivées SHEIN n’ont pas pu être lues : l’état de chaque robe peut manquer.</p>}
    {strange.length>0&&<details className="pack-strange"><summary>{plural(strange.length,'vente au statut inconnu : vérifie si elle est à envoyer','ventes au statut inconnu : vérifie si elles sont à envoyer')}</summary>
      {strange.map(r=><a key={key(r)} href={'#ventes?'+new URLSearchParams({id:r.id,account:r.accountId||r.account})}>{r.account} · {shown(r)[0].title||r.title||r.id} · {r.label||r.status||r.state||'sans statut'}</a>)}</details>}
    {carriers.length>0&&<p className="pack-carriers">À déposer · {carriers.map(([name,n])=>name+' : '+n).join(' · ')}</p>}
    {rows.length>0&&<SelectionBar count={0} label="Tout cocher" totalVisible={rows.length} noun={rows.length>1?'ventes':'vente'} selection={selection} pageKeys={rows.map(key)}/>}
    {rows.length?<div className={'pack-list'+(racks?' racks':'')}>{groups.map(group=>{
        const visible=group.rows.filter(r=>displayed.includes(r)),keys=group.rows.map(key),all=keys.every(k=>selection.keys.has(k))
        return visible.length>0&&<section key={group.title}>{group.title&&<h2 className={'pack-group '+group.tone}>{group.title}<span>{group.rows.length}</span>
            <button type="button" className="shop-link" aria-label={(all?'Décocher : ':'Cocher : ')+group.title} onClick={()=>selection.togglePage(keys)}>{all?'Décocher':'Cocher'}</button></h2>}
          <ul>{visible.map(r=><PackingRow key={key(r)} row={r} lines={shown(r)} arrivals={arrivals} racks={racks} main={r===first} checked={selection.keys.has(key(r))} busy={busy.has(r.id)}
            onToggle={()=>selection.toggle(key(r))} onPhoto={setPhoto} onPrint={()=>setLabels([r])} onMark={packed=>mark([r],packed)} cart={cart} cartBusy={cartBusy} onCart={cartDo}/>)}</ul></section>})}</div>
      :<p className="shop-empty">{staged.length||search||account?'Aucune vente ne correspond à ces filtres.':{pack:'Rien à emballer : tous les bordereaux disponibles sont traités.',packed:'Aucun colis en attente de dépôt.',waiting:'Toutes les ventes ont leur bordereau.'}[tab]}</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
    {picked.length>0&&!labels&&<div className="pack-bar" role="region" aria-label="Ventes cochées"><b aria-live="polite">{plural(picked.length,'vente cochée','ventes cochées')+(hidden?' (dont '+hidden+' hors de la liste affichée)':'')}</b>
      <button className="pack-quiet" onClick={selection.clear}>Tout décocher</button><button className="pack-quiet" onClick={printSheets}>Fiches articles</button>{actions}</div>}
    {labels&&<PackingLabels rows={labels} arrivals={arrivals} mark={mark} onClose={()=>setLabels(null)}/>}
    {sheets&&<PrintArticles rows={sheets} onClose={()=>setSheets(null)}/>}
    {photo&&<ResourceDialog title={photo.title||'Article'} onClose={()=>setPhoto(null)}><img className="pack-zoom" src={photo.photo} alt={photo.title||'Article'}/></ResourceDialog>}
  </div>
}
export default function SalesDesk({params}){
  const {board,busy,error,refresh,reread}=useShopBoard(true)
  const cart=params.section==='panier',temu=params.section==='temu'
  const update=force=>{if(force)arrivalsAt=0;return refresh(force)}
  return <main className="shop-work"><ShopHeader title="Ventes" busy={busy} refresh={update}><p>{salesPeriodLabel} · <a href="#dressing/sku">Meilleures ventes par SKU</a>
      {busy?' · Actualisation…':board?.salesCheckedAt&&<> · Vérifié sur Scalency le {new Date(board.salesCheckedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</>}</p>
    <nav className="shop-views" aria-label="Ventes"><a href="#ventes" aria-current={!cart&&!temu?'page':undefined}>Colis à préparer</a><a href="#ventes/panier" aria-current={cart?'page':undefined}>Panier du jour SHEIN</a><a href="#ventes/temu" aria-current={temu?'page':undefined}>Commandes Temu</a></nav></ShopHeader>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <ScalencyLinkNotice/>
    {temu&&<Suspense fallback={<p role="status" className="shop-empty">Chargement des commandes Temu…</p>}><TemuOrders/></Suspense>}
    {!temu&&!board&&!error&&<p role="status" className="shop-empty">Chargement des ventes…</p>}
    {!temu&&board&&(cart?<ScalencyPurchaseCart sales={board.sales} params={params} checkedAt={board.salesCheckedAt} refresh={refresh} busy={busy}/>:<SalesGrid board={board} params={params} reread={reread}/>)}
  </main>
}
