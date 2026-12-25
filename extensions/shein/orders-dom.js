// Isolated-world DOM only. No page scripts, cookies, addresses or payment data.
// Keep self-contained: chrome.scripting serializes this function.
export function readSheinOrders(action='read') {
  const text=n=>(n?.textContent||'').replace(/\s+/g,' ').trim()
  const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  const visible=n=>n&&!n.closest('[hidden],[aria-hidden="true"]')&&(!n.getClientRects||n.getClientRects().length>0)
  const url=new URL(location.href)
  if(url.protocol!=='https:'||!['fr.shein.com','www.shein.com'].includes(url.hostname))return {error:'page_unavailable'}
  if(/\/(?:risk\/challenge|captcha|challenge|robot)(?:[/_.-]|$)/i.test(url.pathname)||[...document.querySelectorAll('iframe')].some(n=>visible(n)&&/captcha|challenge/i.test(n.src||'')))return {error:'human_check'}
  if(/auth|login|signin/.test(url.pathname))return {error:'login_required'}
  const date=value=>{
    const validated=(year,month,day)=>{
      const result=new Date(Date.UTC(Number(year),Number(month)-1,Number(day)))
      return result.getUTCFullYear()===Number(year)&&result.getUTCMonth()+1===Number(month)&&result.getUTCDate()===Number(day)?result.toISOString().slice(0,10):null
    }
    const iso=value.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/)
    if(iso)return validated(iso[1],iso[2],iso[3])
    const numeric=value.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/)
    if(numeric)return validated(numeric[3],numeric[2],numeric[1])
    const months=['jan','fev','mar','avr','mai','juin','juil','aout','sep','oct','nov','dec']
    const m=norm(value).match(/(\d{1,2})\s+([a-z]+)\.?\s+(20\d{2})/)
    const month=m?months.findIndex(x=>m[2].startsWith(x)):-1
    return month<0?null:validated(m[3],month+1,m[1])
  }
  // Only explicit return information on this article row is evidence.
  const returnTerms=row=>{
    const copy=row.cloneNode(true)
    copy.querySelectorAll('[hidden],[aria-hidden="true"],script,style').forEach(n=>n.remove())
    const value=norm(text(copy))
    const deadlineMatch=value.match(/(?:retour(?:nable|s)?(?: possible| accepte)? jusqu['’]au|date limite (?:de|du) retour)\s*:?\s*(\d{1,4}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2}\s+[a-z]+\.?\s+20\d{2})/)
    const deadline=deadlineMatch?date(deadlineMatch[1]):null
    const no=/\b(?:non retournable|non eligible au retour|ne peut pas etre retourne)/.test(value)
    const yes=/\b(?:article retournable|eligible au retour)\b/.test(value)
    return no||yes||deadline?{eligible:!no,deadline}:null
  }
  const price=value=>{const m=value.replace(/\s/g,'').match(/(\d+(?:[,.]\d{2})?)€/);return m?Number(m[1].replace(',','.')):null}
  // « Vert / 40/42(L) » : la taille L de SHEIN contient elle-même un « / ». On coupe d'abord sur « / » entouré d'espaces.
  const splitVariant=value=>{
    const spaced=value.split(/\s+\/\s+/)
    if(spaced.length===2)return spaced
    const m=value.match(/^(.+?)\s*\/\s*((?:\d+\s*\/\s*)?[^/]+)$/)
    return m?[m[1].trim(),m[2].trim()]:['','']
  }
  const safeProduct=value=>{try{const u=new URL(value,url);return u.protocol==='https:'&&['fr.shein.com','www.shein.com'].includes(u.hostname)&&/-p-\d+\.html$/.test(u.pathname)?u.origin+u.pathname:null}catch{return null}}
  const observed_at=new Date().toISOString()
  // Données que la page Shein embarque elle-même (var gbRawData / var gbOrdersTrackSsrData) : bien plus fiables que l'affichage.
  const embedded=name=>{
    const marker=new RegExp('\\b(?:var|let|const)\\s+'+name+'\\s*=\\s*(?=\\{)')
    for(const script of Array.from(document.scripts||document.querySelectorAll('script')||[])){
      const t=script.textContent||'',match=marker.exec(t)
      if(!match)continue
      const start=match.index+match[0].length
      if(t[start]!=='{')continue
      let depth=0,inString=false,escaped=false
      for(let k=start;k<t.length;k++){
        const c=t[k]
        if(inString){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')inString=false;continue}
        if(c==='"')inString=true
        else if(c==='{')depth++
        else if(c==='}'&&--depth===0){try{return JSON.parse(t.slice(start,k+1))}catch{break}}
      }
    }
    return null
  }
  const parisDate=seconds=>{const n=Number(seconds);if(!Number.isFinite(n)||n<=0)return null;return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(n*1000))}
  const shortDay=seconds=>{const n=Number(seconds);if(!Number.isFinite(n)||n<=0)return '';return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'short'}).format(new Date(n*1000))}
  const etaRange=value=>{const [a,b]=String(value||'').split('-').map(Number);if(!a||!b)return '';const x=shortDay(a),y=shortDay(b),[d1,...m1]=x.split(' '),[d2,...m2]=y.split(' ');return m1.join(' ')===m2.join(' ')?`${d1}-${d2} ${m2.join(' ')}`:`${x} - ${y}`}
  const money=value=>{const n=Number(value?.amount);return Number.isFinite(n)&&n>=0&&n<=100000?Math.round(n*100)/100:null}
  // Shein écrit souvent l'adresse sans protocole (« //img.ltwebstatic.com/… ») : on la complète en https.
  const httpsImage=value=>{try{const u=new URL(String(value||'').trim().replace(/^\/\//,'https://').replace(/^http:/,'https:'));return u.protocol==='https:'&&/(^|\.)ltwebstatic\.com$/.test(u.hostname)?u.href:null}catch{return null}}
  // Texte seul : DOMParser n'exécute rien et ne charge aucune image.
  const plain=value=>text(new DOMParser().parseFromString(String(value||''),'text/html').body).slice(0,300)
  // Codes d'article Shein observés sur les pages commande et suivi.
  const PROCESSING=new Set(['1','11','13','191','23','45','49','52']),SHIPPED=new Set(['16','18'])
  // Libellés que le site Shein associe lui-même à ces codes. « Retour en cours (…) » garde l'étape lisible.
  const CLOSED={'5':'Retour en cours (remboursement attendu)','7':'Remboursé','126':'Retour en cours','127':'Retour en cours (reçu par Shein)','220':'Annulé'}
  // Délai affiché sous chaque colis (« dans les 30 jours suivant la livraison », « avant … », « expiré »)
  // et étiquette propre à l'article (« remboursable dans un délai de 14 jours », « exclu du retour »).
  const cleanLine=value=>plain(value).replace(/[\u200b\ufeff]/g,'').trim()
  const packageTerms=effect=>{
    if(!effect||typeof effect!=='object')return null
    const fill=String(effect.descFillTime??'').trim(),stamp=/^\d{10,13}$/.test(fill)?parisDate(fill.length===13?Number(fill)/1000:fill):null
    const line=cleanLine(effect.desc).replace('{0}',stamp||fill),value=norm(line)
    if(!line)return null
    if(/expire|depasse|ne pouvez plus/.test(value))return {eligible:false,deadline:null,expired:true,text:line}
    const days=Number(value.match(/(\d{1,3})\s*jours/)?.[1])
    if(days>0&&days<=120)return {eligible:true,deadline:null,days,basis:/achat|commande/.test(value)?'order':'delivery',text:line}
    const deadline=stamp||date(line)
    return deadline?{eligible:true,deadline,text:line}:null
  }
  const articleTerms=(tag,pack)=>{
    const line=cleanLine(tag?.bubble_text||tag?.text),value=norm(line)
    if(!line)return pack
    if(/exclu|non retournable|non remboursable|ne peut (?:pas )?etre retourne/.test(value))return {eligible:false,deadline:null,text:line}
    const days=Number(value.match(/(\d{1,3})\s*jours/)?.[1])
    // Un délai propre à l'article est plus court que celui du colis : il passe avant, même si le colis reste ouvert.
    if(days>0&&days<=120)return {eligible:true,deadline:null,days,basis:'delivery',text:line}
    return pack?{...pack,text:line}:null
  }
  if(url.pathname==='/user/orders/list'&&url.searchParams.get('status_type')==='4') {
    // Chaque retour avec ce que SHEIN en affiche (dépôt, transport, remboursement) : si le texte change, la commande est relue.
    const orders=[]
    for(const row of document.querySelectorAll('li.list-item')){
      const words=[...row.querySelectorAll('*')].filter(n=>!n.children.length&&!n.closest('button,[class*="btn"]')).map(text).filter(Boolean)
      const ref=words.join(' ').match(/Num[ée]ro de commande\s*:?\s*(G[A-Z0-9]{7,39})(?![A-Z0-9])/i)?.[1]
      if(ref&&!orders.some(o=>o.ref===ref))orders.push({ref,mark:words.join(' | ').slice(0,400)})
    }
    return orders.length?{kind:'returns',orders,observed_at}:{error:document.querySelector('input[type="password"]')?'login_required':'page_unavailable'}
  }
  if(url.pathname==='/user/orders/list') {
    const candidates=[...document.querySelectorAll('li.list-item')]
    const rows=candidates.filter(n=>n.querySelector('[class*="order-number__"]'))
    if(!rows.length){
      if(document.querySelector('input[type="password"]'))return {error:'login_required'}
      const empty=[...document.querySelectorAll('[class*="empty"]')].some(n=>visible(n)&&/aucune commande|pas encore de commande|no orders/i.test(text(n)))
      return empty?{kind:'list',orders:[],empty:true,has_next:false,observed_at}:{error:'page_unavailable'}
    }
    const orders=rows.map(n=>({ref:text(n.querySelector('[class*="order-number__"]')),order_date:date(text(n.querySelector('.time'))),status_text:text(n.querySelector('.status-text')),total:price(text(n.querySelector('.default-price')))}))
    const pagination=[...document.querySelectorAll('nav,[role="navigation"]')].find(n=>visible(n)&&/pag(?:e|ination)/i.test(n.getAttribute('aria-label')||''))
    const next=pagination&&[...pagination.querySelectorAll('a,button,[role="button"]')].find(n=>visible(n)&&(/^(next( page)?|(?:page )?suivante?)$/i.test((n.getAttribute('aria-label')||text(n)).trim())||n.getAttribute('rel')==='next'))
    if(action==='next') {if(!next||next.disabled||next.getAttribute('aria-disabled')==='true')return {error:'no_next_page'};next.click();return {clicked:true}}
    return {kind:'list',orders,incomplete:candidates.length!==rows.length,has_next:!!next&&!next.disabled&&next.getAttribute('aria-disabled')!=='true',observed_at}
  }
  if(url.pathname==='/orders/track'||url.pathname==='/user/orders/track') {
    const billno=url.searchParams.get('billno')||''
    if(!/^G[A-Z0-9]{7,39}$/.test(billno))return {error:'page_unavailable'}
    const data=embedded('gbOrdersTrackSsrData')
    if(!data)return {error:'page_unavailable'}
    if(data.billno&&data.billno!==billno)return {error:'reference_mismatch'}
    // La page n'embarque que le colis affiché. Le robot ouvre les autres onglets « Colis 2, 3… » et rend leurs données ici.
    const others=action&&typeof action==='object'&&Array.isArray(action.packages)?action.packages.filter(p=>p?.billno===billno):[]
    const sources=[...Object.values(data.packageMap||{}),data.trackInfo,...others].filter(p=>p&&typeof p==='object'&&p.track_num)
    const packages=[]
    for(const p of sources){
      const tracking=String(p.track_num||'').replace(/\s/g,'').toUpperCase()
      if(!/^[A-Z0-9-]{6,40}$/.test(tracking)||!/\d/.test(tracking)||packages.some(x=>x.tracking_number===tracking))continue
      const list=(Array.isArray(p.logistics_tracks_list)?p.logistics_tracks_list:[]).filter(e=>Number(e?.timestamp)>0&&Number(e.timestamp)<4102444800)
      const events=list.map(e=>({at:new Date(Number(e.timestamp)*1000).toISOString(),place:String(e.place||'').trim().slice(0,80),text:plain(e.details),code:String(e.mall_status_code??'')})).filter(e=>e.text).sort((a,b)=>b.at.localeCompare(a.at)).slice(0,40)
      const nodes=list.find(e=>Array.isArray(e.transit_nodes)&&e.transit_nodes.length)?.transit_nodes||[]
      const lit=nodes.filter(n=>n.lit_node),last=lit.at(-1)
      const finalNode=nodes.at(-1)
      const confirmed=text=>/^(?:cher client, )?(?:(?:le|votre) )?(?:colis |commande )?(?:(?:a ete|est) )?(?:marquee? (?:comme )?)?(?:livree?|distribuee?|livraison (?:effectuee|reussie|terminee)|delivered|delivery successful)(?:$|[ .,!:;-])/.test(norm(text))&&!/relais|retrait|pickup|attempt|tentative|echec|non livre|sera livre|pas livre/.test(norm(text))
      const delivered=(finalNode?.lit_node===true&&confirmed(String(finalNode.node_name||'')))||events.some(e=>confirmed(e.text))
      let track_url=null
      try{const u=new URL(String(p.track_url||'').replace('[shippingNo]',encodeURIComponent(tracking)));if(u.protocol==='https:'&&!u.username&&!u.password)track_url=u.href.slice(0,300)}catch{}
      packages.push({tracking_number:tracking,package_no:String(p.package_no||'').slice(0,40),carrier:String(p.carrier_name||'').trim().slice(0,60),track_url,
        status_text:delivered?'Livré':events[0]?.code==='4'?'En cours de livraison':String(last?.node_name||(events.length?'En transit':'')).slice(0,80),steps:nodes.slice(0,8).map(n=>({name:String(n.node_name||'').slice(0,60),done:n.lit_node===true})),delivered,events})
    }
    return {kind:'track',ref:billno,packages,expected:Math.max(packages.length,Array.isArray(data.packageInfo)?data.packageInfo.length:0),observed_at}
  }
  const ref=url.pathname.match(/^\/user\/orders\/detail\/([A-Z0-9]{8,40})\/?$/)?.[1]
  const raw=ref?embedded('gbRawData'):null,info=raw?.orderInfo
  if(ref&&info&&info.billno===ref&&Array.isArray(info.orderGoodsList)&&info.orderGoodsList.length){
    const links=new Map([...document.querySelectorAll('a[href*="-p-"]')].map(a=>{const href=safeProduct(a.getAttribute('href'));return [href?.match(/-p-(\d+)\.html$/)?.[1],href]}).filter(([id,href])=>id&&href))
    const domStatus=new Map(),termsByVariant=new Map()
    for(const table of document.querySelectorAll('table.new-order-table')){
      const rows=[...table.querySelectorAll('tbody > tr')].map(row=>{const cells=[...row.children].filter(n=>n.tagName==='TD');return {row,cells,skuCell:cells.find(n=>/^SKU/i.test(n.getAttribute('aria-label')||''))}}).filter(r=>r.skuCell&&visible(r.row))
      // SHEIN merges the status cell of a parcel (rowspan): the next rows have one cell less and inherit its status,
      // as the reading without JSON does. Their own fifth cell is another column.
      const full=Math.max(0,...rows.map(r=>r.cells.length))
      let inherited=''
      for(const {row,cells,skuCell} of rows){
        const key=norm(text(skuCell).replace(/^SKU\s*:?\s*/i,'')+'|'+text(row.querySelector('.size-info'))).replace(/\s/g,'')
        const terms=returnTerms(row),known=termsByVariant.get(key)
        termsByVariant.set(key,known===undefined||JSON.stringify(known)===JSON.stringify(terms)?terms:null)
        if(cells.length===full&&cells[4])inherited=text(cells[4])
        if(!cells[4]&&!inherited)continue
        const prior=domStatus.get(key)
        domStatus.set(key,prior===undefined||prior===inherited?inherited:'')
      }
    }
    const packages=new Map((info.order_package_info_list||[]).map(p=>[p.packageNo,p]))
    const jsonTerms=new Map()
    for(const pack of Array.isArray(info.subOrderStatus)?info.subOrderStatus:[]){
      const terms=packageTerms(pack?.returnEffect)
      for(const g of Array.isArray(pack?.goodsList)?pack.goodsList:[]){const own=articleTerms(g?.non_returnable_tag,terms);if(g?.id&&own)jsonTerms.set(String(g.id),own)}
    }
    const items=[],parcels=new Map()
    for(const g of info.orderGoodsList){
      const product=g.product||{},sku=String(product.goods_sn||'').trim(),quantity=Number(g.quantity),goodsId=String(g.goods_id||product.goods_id||'')
      const slug=String(product.goods_url_name||product.goods_name||'article').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,120)||'article'
      const product_url=links.get(goodsId)||(/^\d{1,20}$/.test(goodsId)?`https://${url.hostname}/${slug}-p-${goodsId}.html`:null)
      if(!/^[a-z0-9_-]{1,200}$/i.test(sku)||!Number.isInteger(quantity)||quantity<1||quantity>100||!product_url)return {error:'order_unreadable'}
      const variant=String(g.goods_attr||g.sku_attrs_contact_str||'').trim(),parts=splitVariant(variant)
      const code=String(g.status??'')
      const variantKey=norm(sku+'|'+variant).replace(/\s/g,'')
      const fallback=domStatus.get(variantKey)||''
      const status_text=SHIPPED.has(code)?'Expédiés':PROCESSING.has(code)?'En cours de traitement':code==='0'?'En attente de paiement':CLOSED[code]||fallback||(g.refund_record_status_list?.length?'Remboursé':`Statut Shein ${code||'inconnu'}`)
      const pack=packages.get(g.reference_number),eta=etaRange(pack?.transport_info?.sub_transport_time)
      const unit=money(g.avgPrice),total=money(g.totalPrice)
      // Le prix moyen par unité est fiable s'il correspond au total de la ligne : chaque exemplaire porte alors son prix.
      const exact=unit!=null&&(total==null||Math.abs(unit*quantity-total)<0.011)
      const row={sku,product_url,title:String(product.goods_name||'').trim().slice(0,500),color:parts[0],size:parts[1],variant_text:variant,status_text,photo:httpsImage(product.goods_img)||httpsImage(g.goodsImgWithBlindBox)||httpsImage(product.original_img),eta,status_code:code}
      const terms=jsonTerms.get(String(g.id??''))||termsByVariant.get(variantKey)
      if(terms)row.return_terms=terms
      if(exact)for(let k=0;k<quantity;k++)items.push({...row,quantity:1,unit_price:unit})
      else items.push({...row,quantity,unit_price:quantity===1?unit:null})
      const relations=Array.isArray(g.goods_pkg_rel_list)?g.goods_pkg_rel_list:[]
      const labels=[{shipping_no:g.shipping_no,package_no:g.reference_number},...relations]
      for(const label of labels){
        const shipping=String(label?.shipping_no||'').replace(/\s/g,'').toUpperCase()
        if(!/^[A-Z0-9-]{6,40}$/.test(shipping)||!/\d/.test(shipping))continue
        const parcel=parcels.get(shipping)||{tracking_number:shipping,package_no:String(label.package_no||label.reference_number||(labels.length===1?g.reference_number:'')||'').slice(0,40),carrier:text(document.querySelector('.order-detail-track-card__name')),skus:[],status_text:'',eta,delivered:false,events:[]}
        if(!parcel.skus.includes(sku))parcel.skus.push(sku)
        parcels.set(shipping,parcel)
      }
    }
    if(!items.length||items.length>200)return {error:'order_unreadable'}
    const total=money(info.totalPrice),shipping=money(info.shippingPrice)
    const currency=String(info.currency_code||info.orderCurrency?.code||'').toUpperCase()
    const paid=String(info.isPaid??'1')!=='0'&&info.paymentTime
    const payment=total!=null&&currency==='EUR'&&paid?{paid_total:total,shipping,currency:'EUR',source:'order_summary'}:null
    return {kind:'detail',source:'json',ref,order_date:parisDate(info.addTime)||date(text(document.querySelector('.order-info li:last-child .order-info-title'))),items,parcels:[...parcels.values()],payment,sections:[],section:null,observed_at}
  }
  if(!ref)return {error:'page_unavailable'}
  const shownRef=text(document.querySelector('.order-info-billno .order-info-title'))
  if(shownRef!==ref)return {error:'page_unavailable'}
  const sectionTabs=[...document.querySelectorAll('[role="tablist"] [role="tab"]')].filter(n=>visible(n)&&/^(en cours de traitement|colis\s*\d+)$/i.test(text(n)))
  const sections=sectionTabs.map(n=>text(n))
  const selected=sectionTabs.filter(n=>n.getAttribute('aria-selected')==='true'||/(?:^|[-_\s])active(?:$|[-_\s])/.test(n.className||''))
  const section=selected.length===1?text(selected[0]):null
  if(action&&typeof action==='object'&&typeof action.section==='string'){
    const matches=sectionTabs.filter(n=>text(n)===action.section)
    if(matches.length!==1)return {error:'order_unreadable'}
    matches[0].click();return {clicked:true}
  }
  if(action==='tracking') {
    const root=document.querySelector('main')||document.querySelector('[role="main"]')
    const target=[...(root||document).querySelectorAll('button,a[role="button"]')].find(n=>visible(n)&&text(n)==='Suivre')
    if(!target)return {error:'tracking_unavailable'}
    target.click();return {clicked:true}
  }
  const items=[]
  for(const table of document.querySelectorAll('table.new-order-table')) {
    if(!visible(table))continue
    // Shein uses rowspan for status: subsequent identical rows are real quantities.
    let inheritedStatus=''
    for(const row of table.querySelectorAll('tbody > tr')) {
      const cells=[...row.children].filter(n=>n.tagName==='TD')
      const skuCell=cells.find(n=>/^SKU/i.test(n.getAttribute('aria-label')||''))
      if(!skuCell)continue
      const sku=text(skuCell).replace(/^SKU\s*:?\s*/i,'')
      const quantity=Number(text(cells.find(n=>/^Quantité/i.test(n.getAttribute('aria-label')||''))))
      const product_url=safeProduct(row.querySelector('a.ga-order-goods')?.getAttribute('href'))
      const sizeText=text(row.querySelector('.size-info')),parts=splitVariant(sizeText)
      const statusCell=cells[4]
      if(statusCell&&cells.length>=6){
        const dedicated=statusCell.querySelector('.status-text,[class*="goods-status"],[class*="order-status"]')
        const clone=statusCell.cloneNode(true);clone.querySelectorAll('button,a,[role="button"]').forEach(n=>{if(/^(suivre|deja recu|confirmer|voir|contacter|retourner|acheter)/.test(norm(text(n))))n.remove()})
        inheritedStatus=text(dedicated)||text(clone)
      }
      const img=row.querySelector('.img-box img'),src=img?.currentSrc||img?.src||img?.getAttribute('src')||''
      const photo=/^https:\/\/[^/]*ltwebstatic\.com\//.test(src)?src:null
      if(!/^[a-z0-9_-]{1,200}$/i.test(sku)||!Number.isInteger(quantity)||quantity<1||quantity>100||!product_url)return {error:'order_unreadable'}
      items.push({sku,quantity,product_url,...(returnTerms(row)&&{return_terms:returnTerms(row)}),title:text(row.querySelector('a.ga-order-goods')),color:parts[0],size:parts[1],variant_text:sizeText,unit_price:price(text(cells[3])),status_text:inheritedStatus,photo,eta:text(table.querySelector('.delivery-time-item__message'))})
    }
  }
  if(!items.length||items.length>200)return {error:'order_unreadable'}
  const order_date=date(text(document.querySelector('.order-info li:last-child .order-info-title')))
  // Only labelled shipment facts from a bounded parcel block. Never retain its full text.
  const parcels=[]
  for(const block of document.querySelectorAll('[class*="package"],[class*="parcel"],[class*="logistics"],[class*="tracking"]')) {
    if(!visible(block))continue
    const value=text(block)
    const tracking=value.match(/(?:Num[eé]ro de suivi|N[°º] de suivi|Tracking (?:number|no\.?))\s*[:：]?\s*([A-Z0-9][A-Z0-9 -]{5,39})(?=\s(?:Transporteur|Livraison|Suivre|Carrier)|$)/i)?.[1]?.trim().replace(/\s/g,'')
    if(!tracking||!/[0-9]/.test(tracking)||parcels.some(p=>p.tracking_number===tracking))continue
    const carrier=value.match(/(?:Transporteur|Carrier)\s*[:：]\s*([^:：]{2,50}?)(?=\s(?:Num[eé]ro|N[°º]|Tracking|Livraison|Suivre)|$)/i)?.[1]?.trim()||''
    const skus=[...block.querySelectorAll('[aria-label^="SKU"]')].map(n=>text(n).replace(/^SKU\s*:?\s*/i,''))
    parcels.push({tracking_number:tracking,carrier,skus:[...new Set(skus)],status_text:text(block.querySelector('.status-text')),eta:text(block.querySelector('.delivery-time-item__message'))})
  }
  // Read only an exact labelled summary row, never recommendation prices or payment details.
  const summaryAmount=label=>{
    const values=[...document.querySelectorAll('li')].filter(n=>visible(n)&&label.test(text(n))).map(n=>price(text(n)))
    return values.length===1?values[0]:null
  }
  const total=summaryAmount(/^Total\s*:?[\s\d,.€]+$/i)
  const shipping=summaryAmount(/^Frais de livraison\s*:[\s\d,.€]+$/i)
  const payment=total==null?null:{paid_total:total,shipping,currency:'EUR',source:'order_summary'}
  return {kind:'detail',ref,order_date,items,parcels,payment,sections,section,observed_at}
}
