import {Fragment,useEffect,useMemo,useRef,useState} from 'react'
import {purchaseDay,shiftPurchaseDay} from '../lib/dailyPurchases'
import {scalencyPurchaseCart,cartStock,cartDaySales,cartDaySummary} from '../lib/scalencyPurchaseCart'
import {uncoveredSales,returnInfo} from '../lib/parcelLogistics'
import {logisticsRequest} from '../lib/logisticsRequest'
import {copyText} from '../lib/copyText'
import {cartLineKey,cartLineState,cartProblems,sheinCartUrl} from '../lib/sheinCart'
import CopySkuButton from './CopySkuButton'
import {ShopCover} from './ShopControls'

const dayLabel=value=>value?value.split('-').reverse().join('/'):''
// Le lien de vente emporte le jour et l’article du panier : « Fermer » ou l’enregistrement du SKU y ramènent.
function saleLink(sale,line,back){
  return '#ventes?'+new URLSearchParams({account:sale.accountId||sale.account,id:sale.id,...(line!=null&&{ligne:line}),depuis:'panier',...back})
}
const pieceLink=p=>'#colis-retours?'+new URLSearchParams({view:'stock',piece:p.stock_id})
const plural=(n,one,many)=>n+' '+(n>1?many:one)
// Une vente du jour absente du panier a toujours une raison : elle est écrite ici.
function daySentence(s){
  return [s.order&&plural(s.order,'à commander','à commander'),s.covered&&plural(s.covered,'déjà couverte','déjà couvertes')+' par le stock ou un achat SHEIN en route',
    s.ready&&plural(s.ready,'prête','prêtes')+' chez Scalency, rien à acheter',s.packed&&plural(s.packed,'emballée','emballées'),s.sent&&plural(s.sent,'expédiée','expédiées'),
    s.closed&&plural(s.closed,'annulée ou en incident','annulées ou en incident'),s.other&&plural(s.other,'à vérifier dans Ventes','à vérifier dans Ventes')].filter(Boolean).join(' · ')
}
// Ce qu’une vente du jour est devenue, en clair, et la couleur de son étiquette.
const fateLabels={order:['À commander','dispatch'],covered:['Couverte : stock ou achat SHEIN en route','complete'],ready:['Prête chez Scalency, rien à acheter','complete'],packed:['Emballée','complete'],
  sent:['Expédiée','transit'],closed:['Annulée ou en incident','closed'],other:['À vérifier dans Ventes','dispatch']}
const timeLabel=at=>new Date(at).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'})
// Les ventes du jour choisi, une ligne par vente : c’est ce que « Jour de vente » promet. Le panier à commander vient après.
function DaySales({list,day,back}){
  return <details className="shop-cart-sales" open><summary>Ventes du {dayLabel(day)} ({list.length})</summary>
    {list.map(({sale,fate})=>{
      const lines=sale.lines?.length?sale.lines:[{title:sale.title}],first=lines[0],[label,tone]=fateLabels[fate]
      return <article key={[sale.accountId,sale.id].join('/')} className="shop-cart-sale"><div className="shop-mini"><ShopCover src={first.photo} title={first.title||sale.title||'Article vendu'} small/></div>
        <div><strong>{first.title||sale.title||'Article vendu'}{lines.length>1?' + '+(lines.length-1)+' autre'+(lines.length>2?'s':'')+' article'+(lines.length>2?'s':''):''}</strong>
          <p>{[first.size&&'Taille '+first.size,sale.account,'vendue à '+timeLabel(sale.date)+(sale.estimated?' (heure estimée)':'')].filter(Boolean).join(' · ')}</p>
          <span className={'shop-badge '+tone}>{label}</span></div>
        <a className="shop-link" href={saleLink(sale,null,back)}>Voir la vente</a></article>})}
  </details>
}
const hourLabel=at=>new Date(at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
// Le robot ajoute au panier SHEIN ; l'utilisateur garde le paiement.
function RobotBar({robot,busy,onAuto}){
  const late=!robot.paused&&(!robot.seen_at||Date.now()-Date.parse(robot.seen_at)>45*60000)
  return <div className="shop-robot" data-tone={robot.paused?'off':robot.problem||late?'wait':'on'}>
    <div><strong>{robot.paused?'Ajout automatique en pause':'Ajout automatique au panier SHEIN'}</strong>
      <p role="status">{robot.paused?'Le robot ne touche plus à ton panier SHEIN.':robot.problem?cartProblems[robot.problem.code]||'Le panier SHEIN est à vérifier.':
        late?robot.seen_at?'Robot éteint ? Dernier passage le '+hourLabel(robot.seen_at)+'.':'Le robot n’est pas encore passé. Il démarre après sa mise à jour, PC allumé.':
        'Chaque vente est ajoutée avec son SKU et sa taille. Le paiement reste à faire par toi.'+(robot.checked_at?' Panier lu le '+hourLabel(robot.checked_at)+'.':'')}</p></div>
    <div className="shop-robot-actions"><a className="shop-button" target="_blank" rel="noopener noreferrer" href={sheinCartUrl}>Ouvrir le panier SHEIN</a>
      <button type="button" className="shop-button" disabled={busy} onClick={()=>onAuto(robot.paused)}>{robot.paused?'Réactiver':'Mettre en pause'}</button></div>
    {robot.extra?.map((x,n)=><p key={n} className="shop-alert">À retirer du panier SHEIN, plus aucune vente ne l’attend : {x.title||x.sku} · taille {x.size}</p>)}
  </div>
}
function RobotLines({group,robot,busy,onLine,packed}){
  const seen=new Map()
  for(const e of group.entries){
    const id=cartLineKey(e.sale,e.line),memo=robot.lines?.[id]||(!group.sku?{status:'hold',code:'sku_missing'}:!group.size?{status:'hold',code:'size_missing'}:packed?{status:'hold',code:'packed'}:null),state=cartLineState(memo)
    seen.set(state.text,{...state,ids:[...(seen.get(state.text)?.ids||[]),id],accounts:[...(seen.get(state.text)?.accounts||[]),e.sale.account]})
  }
  return [...seen.values()].map(s=><p key={s.text} className="shop-robot-line" data-tone={s.tone} title={s.hint}><span>{s.text}{seen.size>1?' ('+s.accounts.join(', ')+')':''}</span>
    {s.action&&<button type="button" className="shop-link" disabled={busy} onClick={()=>onLine(s.ids,s.action)}>{s.label}</button>}</p>)
}
export default function ScalencyPurchaseCart({sales,params={},checkedAt,refresh,busy}){
  const [today,setToday]=useState(()=>purchaseDay())
  const [chosen,setChosen]=useState(()=>/^\d{4}-\d{2}-\d{2}$/.test(params.jour||'')&&params.jour<purchaseDay()?params.jour:'')
  const [only,setOnly]=useState(params.seul==='1'),[feedback,setFeedback]=useState('')
  useEffect(()=>{
    const update=()=>setToday(purchaseDay())
    const timer=setInterval(update,30000)
    document.addEventListener('visibilitychange',update)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update)}
  },[])
  // transit : achats SHEIN payés et liés à une vente, pas encore réceptionnés (null = lecture impossible côté serveur).
  const [stock,setStock]=useState(null),[transit,setTransit]=useState([]),[stockError,setStockError]=useState(false)
  const [robot,setRobot]=useState(null),[robotBusy,setRobotBusy]=useState(false)
  const readStock=useRef(null)
  useEffect(()=>{
    let live=true,latest=0,last=0
    const refresh=async()=>{const id=++latest;last=Date.now();try{const r=await logisticsRequest({view:'stock'},null,new AbortController().signal);if(live&&id===latest){setStock(r.pieces);setTransit(r.transit);setRobot(r.robot||null);setStockError(false)}}
      catch{if(live&&id===latest)setStockError(true)}}
    readStock.current=refresh
    refresh()
    // Retour sur la fenêtre : une lecture au plus toutes les 20 secondes. En fond : toutes les 2 minutes, onglet visible seulement.
    // Retour sur la page : le stock est relu (une pièce a pu être affectée dans un autre onglet) ; 2 s couvrent les doubles signaux.
    let later
    const focus=()=>{const wait=2000-(Date.now()-last);clearTimeout(later);if(wait<=0)refresh();else later=setTimeout(refresh,wait)}
    window.addEventListener('focus',focus);const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh()},120000)
    return ()=>{live=false;clearTimeout(later);window.removeEventListener('focus',focus);clearInterval(timer)}
  },[])
  // After a failed read, the old stock is not deducted: a piece may have been used elsewhere meanwhile.
  const available=useMemo(()=>stockError?[]:stock?.filter(p=>!p.sale&&p.physical.status==='en_stock'&&!p.return_stage&&!returnInfo(p,today).due)||[],[stock,stockError,today])
  // Same after a failed read: an old assignment must not hide a sale that may need buying again.
  const received=useMemo(()=>uncoveredSales(sales,stockError?[]:stock||[]),[sales,stock,stockError])
  // Une robe déjà payée chez SHEIN pour cette vente et encore en transit ne se rachète pas.
  const outstanding=useMemo(()=>stockError||!transit?.length?received:uncoveredSales(sales,stock||[],transit),[sales,stock,transit,stockError,received])
  // Avant la première lecture du stock, les quantités à acheter sont encore fausses : pas de copie.
  const checking=stock===null&&!stockError
  const day=chosen||today
  const cart=useMemo(()=>scalencyPurchaseCart(outstanding,day,{only,today}),[outstanding,day,only,today])
  const summary=useMemo(()=>cartDaySummary(sales,outstanding,day),[sales,outstanding,day])
  const daySales=useMemo(()=>cartDaySales(sales,outstanding,day),[sales,outstanding,day])
  const yesterday=shiftPurchaseDay(today,-1),pick=value=>setChosen(value===today?'':value)
  const coming=useMemo(()=>outstanding===received?0:scalencyPurchaseCart(received,day,{only,today}).units-cart.units,[outstanding,received,cart,day,only,today])
  // Colis marqués emballés sans achat retrouvé : à part, pour ne pas laisser une robe jamais commandée passer inaperçue.
  const closed=useMemo(()=>scalencyPurchaseCart(outstanding,today,{packed:true}).groups.map(g=>({...g,key:'packed '+g.key})),[outstanding,today])
  const plan=useMemo(()=>cartStock([...cart.groups,...closed],available),[cart,closed,available]),doubtful=checking?[]:closed.filter(g=>plan.get(g.key).buy>0)
  const back=key=>({jour:day,...(only&&{seul:'1'}),...(key&&{article:key})})
  useEffect(()=>{
    const hash=window.location?.hash||''
    if(!hash.startsWith('#ventes/panier')||typeof window.history?.replaceState!=='function')return
    // Les autres paramètres (article ouvert, retour d’une saisie de SKU) restent dans l’adresse.
    const fields=new URLSearchParams(hash.split('?')[1]||'')
    if(chosen)fields.set('jour',chosen);else fields.delete('jour')
    if(only)fields.set('seul','1');else fields.delete('seul')
    const query=fields.toString(),next='#ventes/panier'+(query?'?'+query:'')
    if(hash!==next)window.history.replaceState(window.history.state,'',next)
  },[chosen,only])
  useEffect(()=>setFeedback(''),[cart])
  const focused=useRef(false)
  const focus=el=>{if(el&&!focused.current){focused.current=true;el.scrollIntoView({block:'center'})}}
  async function command(bodies){
    setRobotBusy(true);setFeedback('')
    try{for(const body of bodies)setRobot((await logisticsRequest({},body)).robot)}
    catch(error){setFeedback(error.message)}
    finally{setRobotBusy(false)}
  }
  async function copy(){
    const rows=cart.groups.map(g=>{const s=plan.get(g.key)
      return [g.quantity+' × '+g.title,g.size?'Taille '+g.size:'Taille à vérifier',g.color,g.sku,g.late&&'En retard (vente du '+dayLabel(g.since)+')',
        s.pieces.length&&s.pieces.length+' pièce'+(s.pieces.length>1?'s':'')+' en stock à vérifier ('+s.pieces.map(x=>(x.piece.physical.emplacement||'sans emplacement')+(x.sure?'':', à confirmer')).join(' ; ')+')',
        s.pieces.length&&s.buy+' à acheter'+(s.unsure?' (moins les pièces à confirmer si elles conviennent)':''),s.buy>0&&(g.product||g.search||'Référence à vérifier')].filter(Boolean).join(' · ')})
    try{await copyText(['Panier SHEIN '+(only?'du ':'jusqu’au ')+dayLabel(day),...rows].join('\n'));setFeedback('Liste copiée.')}
    catch{setFeedback('La copie a échoué. Tu peux copier les SKU individuellement.')}
  }
  return <section className="shop-cart" aria-label="Panier SHEIN du jour">
    <div className="shop-cart-head"><div><h2>Panier du jour</h2>
      <p>{only?'Articles à commander d’après les ventes Scalency de cette journée uniquement':'Articles restant à commander d’après les ventes Scalency jusqu’à cette journée incluse'}, tous comptes confondus.</p></div>
      <div className="shop-cart-day"><label>Jour de vente · Paris<input type="date" value={day} max={today} onChange={e=>{const value=e.target.value;if(!value||value<=today)pick(value)}}/></label>
      <div className="shop-cart-quick"><button type="button" className="shop-button" aria-pressed={day===today} onClick={()=>pick(today)}>Aujourd’hui</button>
        <button type="button" className="shop-button" aria-pressed={day===yesterday} onClick={()=>pick(yesterday)}>Hier</button></div>
      <label className="shop-cart-only"><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/> Ce jour uniquement</label></div></div>
    <p className="shop-cart-summary" role="status">{summary.sold?<><strong>{plural(summary.sold,'vente','ventes')} le {dayLabel(day)}</strong> : {daySentence(summary)}.</>:
      <><strong>Aucune vente connue le {dayLabel(day)}.</strong>{checkedAt?' Dernière lecture de Scalency : '+new Date(checkedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+'.':''}</>}
      {refresh&&<> <button type="button" className="shop-link" disabled={busy} onClick={()=>{refresh(true);readStock.current?.()}}>{busy?'Lecture des ventes…':'Relire les ventes sur Scalency'}</button></>}</p>
    {daySales.length>0&&<DaySales list={daySales} day={day} back={back()}/>}
    {robot&&<RobotBar robot={robot} busy={robotBusy} onAuto={on=>command([{op:'cart_auto',on}])}/>}
    {params.maj==='sku'&&<p className="shop-alert" role="status">SKU enregistré sur Scalency. Le panier se met à jour à la prochaine synchronisation des ventes.</p>}
    {stockError&&<p className="shop-alert" role="status">Stock physique indisponible. Vérifie les pièces disponibles avant de commander.</p>}
    {!stockError&&stock!==null&&transit===null&&<p className="shop-alert" role="status">Achats SHEIN en transit non vérifiés. Regarde tes commandes SHEIN avant de racheter un article.</p>}
    {coming>0&&<p className="shop-alert" role="status">{coming} article{coming>1?'s':''} déjà payé{coming>1?'s':''} sur SHEIN pour {coming>1?'ces ventes':'cette vente'} et encore en transit : non repris dans le panier.</p>}
    {cart.groups.length>0?<><div className="shop-selectbar"><strong>{cart.units} article{cart.units>1?'s':''} · {cart.orders} vente{cart.orders>1?'s':''}{cart.late?' dont '+cart.late+' en retard':''}</strong>
      <button className="shop-button" disabled={checking} onClick={copy}>{checking?'Vérification du stock…':'Copier la liste'}</button><span role="status">{feedback}</span></div>
      {cart.groups.map((g,n)=>{const s=plan.get(g.key),mine=params.article===g.key,link=g.product||g.search
        const head=!only&&(n===0||g.fresh!==cart.groups[n-1].fresh)&&cart.groups.some(x=>!x.fresh)&&(g.fresh?'Ventes du '+dayLabel(day):'En retard · ventes plus anciennes pas encore commandées')
        return <Fragment key={g.key}>{head&&<h3 className="shop-cart-part">{head}</h3>}<article ref={mine?focus:undefined} className="shop-cart-row" style={mine?{outline:'2px solid #2563eb',outlineOffset:2}:undefined}><div className="shop-mini"><ShopCover src={g.photo} title={g.title} small/></div>
        <div><strong>{g.title}</strong>{g.late&&<span className="shop-badge"> En retard ({dayLabel(g.since)})</span>}{g.unknown&&<span className="shop-badge dispatch"> Article non reconnu par Scalency</span>}<p>{[g.size?'Taille '+g.size:'Taille à vérifier',g.color,'Quantité '+g.quantity].filter(Boolean).join(' · ')}</p>
        {g.sku&&<small>SKU {g.sku} <CopySkuButton sku={g.sku}/></small>}
        {robot&&!robot.paused&&<RobotLines group={g} robot={robot} busy={robotBusy} onLine={(ids,action)=>command(ids.map(id=>({op:'cart_line',id,do:action})))}/>}
        {s.pieces.length>0&&<><p><strong>{s.pieces.length} pièce{s.pieces.length>1?'s':''} à vérifier · {s.buy} à acheter</strong>{s.unsure>0&&<small style={{display:'block'}}>Les pièces « à confirmer » ne sont pas déduites : si l’une convient, achète une pièce de moins.</small>}</p>
          {s.pieces.map(({piece,sure,missing})=><a key={piece.stock_id} className="shop-link" href={pieceLink(piece)}>Pièce en stock · {piece.physical.emplacement?'emplacement '+piece.physical.emplacement:'sans emplacement'}{sure?'':' · à confirmer ('+missing.join(' et ')+' non renseignée'+(missing.length>1?'s':'')+')'}</a>)}</>}
        <details><summary>Vente{g.sales.length>1?'s':''} concernée{g.sales.length>1?'s':''} ({g.sales.length})</summary>{g.entries.map(({sale:v,line,day:sold},n)=><a key={n} href={saleLink(v,line,back(g.key))}>{v.account} · {v.id} · {dayLabel(sold)}{v.estimated?' · Date estimée':''}</a>)}</details></div>
        {s.buy>0&&link?<a className="shop-button" target="_blank" rel="noopener noreferrer" href={link}>{g.product?'Ouvrir la fiche SHEIN':'Rechercher le SKU sur SHEIN'}{s.pieces.length?' ('+s.buy+')':''}</a>:
          s.buy>0?<a className="shop-link" href={saleLink(g.entries[0].sale,g.entries[0].line,back(g.key))}>Vérifier la référence</a>:
          link&&<a className="shop-link" target="_blank" rel="noopener noreferrer" href={link}>Fiche SHEIN si la pièce ne convient pas</a>}</article></Fragment>})}</>:
      !cart.incomplete.length&&<p className="shop-empty">{only?'Aucun article à commander pour cette journée.':'Aucun article restant à commander jusqu’à cette journée.'}</p>}
    {doubtful.length>0&&<section className="shop-cart-closed"><h3 className="shop-cart-part">Marquées emballées, sans achat SHEIN retrouvé ({doubtful.length})</h3>
      <p>Si la robe est bien dans le colis, il n’y a rien à faire. Sinon, demande au robot de l’acheter.</p>
      {doubtful.map(g=><article key={g.key} className="shop-cart-row"><div className="shop-mini"><ShopCover src={g.photo} title={g.title} small/></div>
        <div><strong>{g.title}</strong><p>{[g.size?'Taille '+g.size:'Taille à vérifier',g.sales.map(v=>v.account).join(', ')].join(' · ')}</p>
          {g.sku&&<small>SKU {g.sku} <CopySkuButton sku={g.sku}/></small>}
          {robot&&!robot.paused&&g.sku&&g.size&&<RobotLines group={g} robot={robot} busy={robotBusy} packed onLine={(ids,action)=>command(ids.map(id=>({op:'cart_line',id,do:action})))}/>}</div>
        <a className="shop-link" href={saleLink(g.entries[0].sale,g.entries[0].line,back())}>Voir la vente</a></article>)}</section>}
    {cart.incomplete.map(s=><p key={[s.accountId,s.id].join('/')} className="shop-alert">Articles ou quantité à vérifier · <a href={saleLink(s,null,back())}>{s.title||s.id} · {s.account}</a></p>)}
    {cart.stalled.map(s=><p key={'attente/'+[s.accountId,s.id].join('/')} className="shop-alert">Pas au panier : payée depuis plus d’une semaine, toujours sans bordereau ni date limite. À vérifier sur Vinted · <a href={saleLink(s,null,back())}>{s.lines?.[0]?.title||s.title||s.id} · {s.account}</a></p>)}
  </section>
}
