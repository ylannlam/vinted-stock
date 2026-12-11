import {useEffect,useMemo,useRef,useState} from 'react'
import {purchaseDay} from '../lib/dailyPurchases'
import {scalencyPurchaseCart,cartStock} from '../lib/scalencyPurchaseCart'
import {uncoveredSales,returnInfo} from '../lib/parcelLogistics'
import {logisticsRequest} from '../lib/logisticsRequest'
import {copyText} from '../lib/copyText'
import CopySkuButton from './CopySkuButton'
import {ShopCover} from './ShopControls'

const dayLabel=value=>value?value.split('-').reverse().join('/'):''
// Le lien de vente emporte le jour et l’article du panier : « Fermer » ou l’enregistrement du SKU y ramènent.
function saleLink(sale,line,back){
  return '#ventes?'+new URLSearchParams({account:sale.accountId||sale.account,id:sale.id,...(line!=null&&{ligne:line}),depuis:'panier',...back})
}
const pieceLink=p=>'#colis-retours?'+new URLSearchParams({view:'stock',piece:p.stock_id})
export default function ScalencyPurchaseCart({sales,params={}}){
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
  useEffect(()=>{
    let live=true,latest=0
    const refresh=async()=>{const id=++latest;try{const r=await logisticsRequest({view:'stock'},null,new AbortController().signal);if(live&&id===latest){setStock(r.pieces);setTransit(r.transit);setStockError(false)}}
      catch{if(live&&id===latest)setStockError(true)}}
    refresh()
    window.addEventListener('focus',refresh);const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh()},60000)
    return ()=>{live=false;window.removeEventListener('focus',refresh);clearInterval(timer)}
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
  const cart=useMemo(()=>scalencyPurchaseCart(outstanding,day,{only}),[outstanding,day,only])
  const coming=useMemo(()=>outstanding===received?0:scalencyPurchaseCart(received,day,{only}).units-cart.units,[outstanding,received,cart,day,only])
  const plan=useMemo(()=>cartStock(cart.groups,available),[cart,available])
  const back=key=>({jour:day,...(only&&{seul:'1'}),...(key&&{article:key})})
  useEffect(()=>setFeedback(''),[cart])
  const focused=useRef(false)
  const focus=el=>{if(el&&!focused.current){focused.current=true;el.scrollIntoView({block:'center'})}}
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
      <div><label>Jour de vente · Paris<input type="date" value={day} max={today} onChange={e=>{const value=e.target.value;if(!value||value<=today)setChosen(value===today?'':value)}}/></label>
      <label><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/> Ce jour uniquement</label></div></div>
    {params.maj==='sku'&&<p className="shop-alert" role="status">SKU enregistré sur Scalency. Le panier se met à jour à la prochaine synchronisation des ventes.</p>}
    {stockError&&<p className="shop-alert" role="status">Stock physique indisponible. Vérifie les pièces disponibles avant de commander.</p>}
    {!stockError&&stock!==null&&transit===null&&<p className="shop-alert" role="status">Achats SHEIN en transit non vérifiés. Regarde tes commandes SHEIN avant de racheter un article.</p>}
    {coming>0&&<p className="shop-alert" role="status">{coming} article{coming>1?'s':''} déjà payé{coming>1?'s':''} sur SHEIN pour {coming>1?'ces ventes':'cette vente'} et encore en transit : non repris dans le panier.</p>}
    {cart.groups.length>0?<><div className="shop-selectbar"><strong>{cart.units} article{cart.units>1?'s':''} · {cart.orders} vente{cart.orders>1?'s':''}{cart.late?' dont '+cart.late+' en retard':''}</strong>
      <button className="shop-button" disabled={checking} onClick={copy}>{checking?'Vérification du stock…':'Copier la liste'}</button><span role="status">{feedback}</span></div>
      {cart.groups.map(g=>{const s=plan.get(g.key),mine=params.article===g.key,link=g.product||g.search
        return <article key={g.key} ref={mine?focus:undefined} className="shop-cart-row" style={mine?{outline:'2px solid #2563eb',outlineOffset:2}:undefined}><div className="shop-mini"><ShopCover src={g.photo} title={g.title} small/></div>
        <div><strong>{g.title}</strong>{g.late&&<span className="shop-badge"> En retard ({dayLabel(g.since)})</span>}<p>{[g.size?'Taille '+g.size:'Taille à vérifier',g.color,'Quantité '+g.quantity].filter(Boolean).join(' · ')}</p>
        {g.sku&&<small>SKU {g.sku} <CopySkuButton sku={g.sku}/></small>}
        {s.pieces.length>0&&<><p><strong>{s.pieces.length} pièce{s.pieces.length>1?'s':''} à vérifier · {s.buy} à acheter</strong>{s.unsure>0&&<small style={{display:'block'}}>Les pièces « à confirmer » ne sont pas déduites : si l’une convient, achète une pièce de moins.</small>}</p>
          {s.pieces.map(({piece,sure,missing})=><a key={piece.stock_id} className="shop-link" href={pieceLink(piece)}>Pièce en stock · {piece.physical.emplacement?'emplacement '+piece.physical.emplacement:'sans emplacement'}{sure?'':' · à confirmer ('+missing.join(' et ')+' non renseignée'+(missing.length>1?'s':'')+')'}</a>)}</>}
        <details><summary>Vente{g.sales.length>1?'s':''} concernée{g.sales.length>1?'s':''} ({g.sales.length})</summary>{g.entries.map(({sale:v,line,day:sold},n)=><a key={n} href={saleLink(v,line,back(g.key))}>{v.account} · {v.id} · {dayLabel(sold)}{v.estimated?' · Date estimée':''}</a>)}</details></div>
        {s.buy>0&&link?<a className="shop-button" target="_blank" rel="noopener noreferrer" href={link}>{g.product?'Ouvrir la fiche SHEIN':'Rechercher le SKU sur SHEIN'}{s.pieces.length?' ('+s.buy+')':''}</a>:
          s.buy>0?<a className="shop-link" href={saleLink(g.entries[0].sale,g.entries[0].line,back(g.key))}>Vérifier la référence</a>:
          link&&<a className="shop-link" target="_blank" rel="noopener noreferrer" href={link}>Fiche SHEIN si la pièce ne convient pas</a>}</article>})}</>:
      !cart.incomplete.length&&<p className="shop-empty">{only?'Aucun article à commander pour cette journée.':'Aucun article restant à commander jusqu’à cette journée.'}</p>}
    {cart.incomplete.map(s=><p key={[s.accountId,s.id].join('/')} className="shop-alert">Articles ou quantité à vérifier · <a href={saleLink(s,null,back())}>{s.title||s.id} · {s.account}</a></p>)}
  </section>
}
