import {Suspense,lazy,useEffect,useMemo,useState} from 'react'
import useShopBoard from './useShopBoard'
import {PageBar,PrintArticles,SelectionBar,ShopHeader,useShopSelection} from './ShopControls'
import MoreMenu from './MoreMenu'
import ResourceDialog from './ResourceDialog'
import PackingLabels from './PackingLabels'
import PackingRow from './PackingRow'
import ScalencyLinkNotice from './ScalencyLinkNotice'
import ScalencyPurchaseCart from './ScalencyPurchaseCart'
import {saleBucket,sortSales,textMatch} from '../lib/shopView'
import {purchaseDay,shiftPurchaseDay} from '../lib/dailyPurchases'
import {nextParcel,arrivalInfo,arrivalMap,withTemuArrivals,deadlineInfo,markPacked,packFailure,packGroups,packStage,packStages,parcelLines,rackOf,sortByRack,toBuy} from '../lib/packing'
import {logisticsRequest} from '../lib/logisticsRequest'
import {arrivalsFresh} from '../lib/viewCache'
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
// `on` : la lecture attend le tableau des ventes, pour ne pas partir deux fois à l'ouverture de la page.
function useArrivals(checkedAt,on=true){
  const [state,setState]=useState({map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false})
  useEffect(()=>{
    let live=true
    if(!on)return
    if(arrivalsKept&&arrivalsFresh(arrivalsAt)){setState(before=>before.map===arrivalsKept&&before.cart===cartKept?before:{map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false});return}
    const asked=Date.now()
    logisticsRequest({view:'arrivals'}).then(r=>{arrivalsKept=arrivalMap(r.rows);cartKept=r.cart||null;temuKept=r.temu||null;arrivalsAt=asked;if(live)setState({map:arrivalsKept,cart:cartKept,temu:temuKept,failed:false})})
      .catch(()=>{if(live)setState(before=>({...before,failed:true}))})
    return ()=>{live=false}
  },[checkedAt,on])
  return {...state,setCart:cart=>{cartKept=cart;setState(before=>({...before,cart}))}}
}
// Lien de l'accueil (« ventes?etape=retard ») : la bonne étape et le bon filtre, sur une liste neuve.
export function openingView(step,sales){
  const late=stage=>sales.some(r=>saleBucket(r)==='dispatch'&&packStage(r)===stage&&deadlineInfo(r.deadline).tone==='late')
  return {retard:{tab:late('pack')||!late('waiting')?'pack':'waiting',focus:'late'},emballer:{tab:'pack',focus:'arrived'},'a-emballer':{tab:'pack'},urgent:{tab:'pack',focus:'soon'},deposer:{tab:'packed'},bordereau:{tab:'waiting'}}[step]||null
}
// Refonte épurée (31/12/2026) : quatre cases en haut de page, qui servent aussi d'onglets.
// « À commander » ouvre le panier SHEIN et les commandes Temu ; les trois autres sont les étapes du colis.
const tiles=[['buy','À commander','#ventes/panier'],['pack',packStages.pack,'#ventes?etape=a-emballer'],['packed',packStages.packed,'#ventes?etape=deposer'],['waiting',packStages.waiting,'#ventes?etape=bordereau']]
function SalesTiles({counts,current,onPick}){
  return <nav className="cl-tiles pack-tabs" aria-label="Étapes des ventes">{tiles.map(([key,label,href])=>
    <a key={key} href={href} aria-current={current===key?'page':undefined} onClick={onPick&&key!=='buy'?e=>{e.preventDefault();onPick(key)}:undefined}><b>{counts[key]??'–'}</b><span>{label}</span></a>)}</nav>
}
const sorts=[['recent','Plus récentes en premier'],['due','Date limite la plus proche'],['place','Par rayon'],['amount','Montant le plus élevé']]
function SalesGrid({board,params,reread,arrive}){
  const [back]=useState(()=>openingView(params.etape,board.sales)||(params.login||params.account||Date.now()-kept.at>900000?{}:{...kept}))
  const accounts=useMemo(()=>[...new Set(board.sales.filter(r=>saleBucket(r)==='dispatch').map(r=>r.account).filter(Boolean))].sort(),[board])
  const [account,setAccount]=useState(params.login||board.sales.find(r=>r.accountId===params.account)?.account||params.account||back.account||''),[search,setSearch]=useState(back.search||'')
  const [tab,setTab]=useState(back.tab||'pack'),[focus,setFocus]=useState(back.focus||''),[sort,setSort]=useState(back.sort||'recent'),[page,setPage]=useState(back.page||0)
  const [labels,setLabels]=useState(null),[sheets,setSheets]=useState(null),[photo,setPhoto]=useState(null)
  // Emballage enregistré à l'instant : affiché tout de suite, puis confirmé par la lecture suivante du tableau.
  const [marks,setMarks]=useState(()=>new Map()),[busy,setBusy]=useState(()=>new Set()),[notice,setNotice]=useState(null),[error,setError]=useState('')
  const selection=useShopSelection(back.keys),{map:shein,temu:temuOrders,cart,setCart,failed:noArrivals}=arrive
  // Les cases à cocher ne s'affichent que sur demande (menu « ⋯ » de la page), ou si des ventes sont déjà cochées.
  const [choosing,setChoosing]=useState(()=>!!back.keys?.size)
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
  const focuses=[['','Toutes',()=>true],['late','Date limite dépassée',r=>deadlineInfo(r.deadline).tone==='late'],['soon','À envoyer d’ici demain',r=>deadlineInfo(r.deadline).soon],['arrived','Robe livrée',r=>arrivalInfo(r,arrivals)?.state==='arrived'],
    ['today','Vendues aujourd’hui',r=>soldOn(r)===today],['yesterday','Vendues hier',r=>soldOn(r)===yesterday]]
  const inOrder=list=>sort==='place'?sortByRack(sortSales(list,'due'),arrivals):sortSales(list,sort)
  const rows=inOrder(staged.filter((focuses.find(f=>f[0]===focus)||focuses[0])[2])),racks=rows.some(r=>rackOf(r,arrivals))
  const size=32,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1)),displayed=rows.slice(here*size,(here+1)*size)
  // Une recherche ne décoche rien : on peut chercher chaque robe l'une après l'autre, la cocher, puis tout imprimer.
  const picked=inOrder(sales.filter(r=>packStage(r,r.isPacked)===tab&&selection.keys.has(key(r)))),hidden=picked.filter(r=>!rows.includes(r)).length
  const printable=picked.filter(r=>r.hasLabel),returnable=picked.filter(r=>!r.packed)
  const go=next=>{setTab(next);setFocus('');setPage(0);selection.clear()}
  const stopChoosing=()=>{selection.clear();setChoosing(false)}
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
  // Un titre coupé par le changement de page compte et coche toutes ses ventes, pas seulement celles affichées.
  // Le bouton du haut imprime d'un coup les bordereaux dont l'article est là : c'est la seule action verte de la page.
  const ready=tab==='pack'&&!picked.length?rows.filter(r=>r.hasLabel&&arrivalInfo(r,arrivals)?.state==='arrived'):[]
  const groups=packGroups(rows,sort,arrivals),first=tab==='pack'&&!picked.length&&!ready.length?nextParcel(displayed,arrivals):null
  const day={today,yesterday}[focus],working=picked.some(r=>busy.has(r.id))
  const carriers=tab==='packed'?Object.entries(rows.reduce((n,r)=>({...n,[r.carrier||'Transporteur inconnu']:(n[r.carrier||'Transporteur inconnu']||0)+1}),{})).sort((a,b)=>b[1]-a[1]):[]
  const actions=<>
    {tab==='pack'&&<button className="shop-button" disabled={working} onClick={()=>mark(picked,true)}>{working?'Enregistrement…':'Marquer emballée'+(picked.length>1?'s':'')}</button>}
    {tab==='packed'&&<button className="shop-button" disabled={!returnable.length||working} onClick={()=>mark(returnable,false)}>{working?'Enregistrement…':'Remettre à emballer'}</button>}
    {tab!=='waiting'&&<button className="shop-button main" disabled={!printable.length||working} onClick={()=>setLabels(printable)}>{tab==='packed'?'Réimprimer':'Imprimer'} {printable.length>1?'les '+printable.length+' bordereaux':'le bordereau'}</button>}
  </>
  const names=account&&!accounts.includes(account)?[...accounts,account].sort():accounts
  return <div className="pack-work">
    <SalesTiles counts={{buy:arrivals?found.filter(r=>toBuy(r,arrivals)).length:null,pack:count('pack'),packed:count('packed'),waiting:count('waiting')}} current={tab} onPick={go}/>
    <div className="shop-filterbar pack-tools">
      <label className="shop-search"><span className="sr-only">Rechercher</span><input type="search" value={search} onChange={e=>change(setSearch)(e.target.value)} placeholder="Rechercher : titre, SKU, compte ou n° de commande"/></label>
      <label><span className="sr-only">Compte</span><select value={account} onChange={e=>change(setAccount)(e.target.value)}><option value="">Tous les comptes</option>{names.map(a=><option key={a}>{a}</option>)}</select></label>
      {ready.length>0&&<button type="button" className="shop-primary" onClick={()=>setLabels(ready)}>Imprimer {ready.length>1?'les '+ready.length+' bordereaux prêts':'le bordereau prêt'}</button>}
      <MoreMenu label="Autres actions de la page">
        <button type="button" aria-pressed={choosing} onClick={()=>choosing?stopChoosing():setChoosing(true)}>Choisir plusieurs ventes</button>
        <hr/><p>Ordre de la liste</p>
        {sorts.map(([value,label])=><button type="button" key={value} aria-pressed={sort===value} onClick={()=>change(setSort)(value)}>{label}</button>)}
        <hr/><a href="#ventes/temu">Commandes Temu</a><a href="#dressing/sku">Meilleures ventes par SKU</a>
      </MoreMenu>
    </div>
    <div className="pack-focus" role="group" aria-label="Filtrer les ventes">{focuses.map(([value,label,test])=>{
      const n=staged.filter(test).length
      // « Date limite dépassée » n'est proposé que si on vient de l'accueil avec ce filtre : la date de chaque ligne suffit.
      return (!value||focus===value||n>0&&value!=='late')&&<button type="button" key={value} aria-pressed={focus===value} onClick={()=>change(setFocus)(value)}>{label} · {n}</button>})}
      {day&&<a className="shop-link" href={'#ventes/panier?jour='+day+'&seul=1'}>Robes de ce jour à commander</a>}</div>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {notice&&<p className="pack-notice" role="status">{notice.packed?plural(notice.rows.length,'vente marquée emballée','ventes marquées emballées'):plural(notice.rows.length,'vente remise à emballer','ventes remises à emballer')}.
      {notice.packed&&!labels&&<button className="shop-link" onClick={()=>mark(notice.rows,false)}>Annuler</button>}<button className="shop-link" onClick={()=>setNotice(null)}>Masquer</button></p>}
    {robotAlert&&<p className={robotAlert.tone==='bad'?'shop-alert':'pack-carriers'} role="status">{robotAlert.text} <a className="shop-link" href="#ventes/panier">Voir le panier</a></p>}
    {noArrivals&&<p className="pack-carriers">Les arrivées SHEIN n’ont pas pu être lues : l’état de chaque robe peut manquer.</p>}
    {strange.length>0&&<details className="pack-strange"><summary>{plural(strange.length,'vente au statut inconnu : vérifie si elle est à envoyer','ventes au statut inconnu : vérifie si elles sont à envoyer')}</summary>
      {strange.map(r=><a key={key(r)} href={'#ventes?'+new URLSearchParams({id:r.id,account:r.accountId||r.account})}>{r.account} · {shown(r)[0].title||r.title||r.id} · {r.label||r.status||r.state||'sans statut'}</a>)}</details>}
    {carriers.length>0&&<p className="pack-carriers">À déposer · {carriers.map(([name,n])=>name+' : '+n).join(' · ')}</p>}
    {choosing&&rows.length>0&&<SelectionBar count={0} label="Tout cocher" totalVisible={rows.length} noun={rows.length>1?'ventes':'vente'} selection={selection} pageKeys={rows.map(key)}/>}
    {rows.length?<div className={'pack-list'+(racks?' racks':'')}>{groups.map(group=>{
        const visible=group.rows.filter(r=>displayed.includes(r)),keys=group.rows.map(key),all=keys.every(k=>selection.keys.has(k))
        // Le tri par date limite garde ses titres ; « En retard » y est dit « Date limite dépassée », sans couleur d'alarme.
        const title=group.tone==='late'?'Date limite dépassée':group.title
        return visible.length>0&&<section key={group.title}>{title&&<h2 className="pack-group">{title}<span>{group.rows.length}</span>
            {choosing&&<button type="button" className="shop-link" aria-label={(all?'Décocher : ':'Cocher : ')+title} onClick={()=>selection.togglePage(keys)}>{all?'Décocher':'Cocher'}</button>}</h2>}
          <ul>{visible.map(r=><PackingRow key={key(r)} row={r} lines={shown(r)} arrivals={arrivals} racks={racks} main={r===first} choosing={choosing} checked={selection.keys.has(key(r))} busy={busy.has(r.id)}
            onToggle={()=>selection.toggle(key(r))} onPhoto={setPhoto} onPrint={()=>setLabels([r])} onMark={packed=>mark([r],packed)} cart={cart} cartBusy={cartBusy} onCart={cartDo}/>)}</ul></section>})}</div>
      :<p className="shop-empty">{staged.length||search||account?'Aucune vente ne correspond à ces filtres.':{pack:'Rien à emballer : tous les bordereaux disponibles sont traités.',packed:'Aucun colis en attente de dépôt.',waiting:'Toutes les ventes ont leur bordereau.'}[tab]}</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
    {picked.length>0&&!labels&&<div className="pack-bar" role="region" aria-label="Ventes cochées"><b aria-live="polite">{plural(picked.length,'vente cochée','ventes cochées')+(hidden?' (dont '+hidden+' hors de la liste affichée)':'')}</b>
      <button className="pack-quiet" onClick={stopChoosing}>Tout décocher</button><button className="pack-quiet" onClick={printSheets}>Fiches articles</button>{actions}</div>}
    {labels&&<PackingLabels rows={labels} arrivals={arrivals} mark={mark} onClose={()=>setLabels(null)}/>}
    {sheets&&<PrintArticles rows={sheets} onClose={()=>setSheets(null)}/>}
    {photo&&<ResourceDialog title={photo.title||'Article'} onClose={()=>setPhoto(null)}><img className="pack-zoom" src={photo.photo} alt={photo.title||'Article'}/></ResourceDialog>}
  </div>
}
export default function SalesDesk({params}){
  const {board,busy,error,refresh,reread}=useShopBoard(true)
  const cart=params.section==='panier',temu=params.section==='temu'
  const arrive=useArrivals(board?.salesCheckedAt,!!board)
  const update=force=>{if(force)arrivalsAt=0;return refresh(force)}
  // Hors de la liste des colis, les cases comptent toutes les ventes à envoyer (sans recherche ni compte choisi).
  const counts=useMemo(()=>{
    if(!board)return {}
    const rows=board.sales.filter(r=>saleBucket(r)==='dispatch'),arrivals=withTemuArrivals(arrive.map,board.sales,arrive.temu),n=stage=>rows.filter(r=>packStage(r)===stage).length
    return {buy:arrivals?rows.filter(r=>toBuy(r,arrivals)).length:null,pack:n('pack'),packed:n('packed'),waiting:n('waiting')}
  },[board,arrive.map,arrive.temu])
  return <main className="shop-work cl-wide"><ShopHeader title="Ventes" busy={busy} refresh={update}><p>{salesPeriodLabel}
      {busy?' · Actualisation…':board?.salesCheckedAt&&<> · Vérifié sur Scalency le {new Date(board.salesCheckedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</>}</p></ShopHeader>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <ScalencyLinkNotice/>
    {(cart||temu)&&<><SalesTiles counts={counts} current="buy"/>
      <nav className="shop-views pack-shops" aria-label="Où commander"><a href="#ventes/panier" aria-current={cart?'page':undefined}>Panier SHEIN</a><a href="#ventes/temu" aria-current={temu?'page':undefined}>Commandes Temu</a></nav></>}
    {temu&&<Suspense fallback={<p role="status" className="shop-empty">Chargement des commandes Temu…</p>}><TemuOrders/></Suspense>}
    {!temu&&!board&&!error&&<p role="status" className="shop-empty">Chargement des ventes…</p>}
    {!temu&&board&&(cart?<ScalencyPurchaseCart sales={board.sales} params={params} checkedAt={board.salesCheckedAt} refresh={refresh} busy={busy}/>:<SalesGrid board={board} params={params} reread={reread} arrive={arrive}/>)}
  </main>
}
