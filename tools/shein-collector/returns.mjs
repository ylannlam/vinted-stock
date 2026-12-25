import {closeTab} from './diagnostics.mjs'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'

const home='https://fr.shein.com',pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const returnForm=ref=>home+'/orders/return/'+encodeURIComponent(ref)
export const returnHistory=ref=>home+'/user/order_return/return_refund_list/'+encodeURIComponent(ref)
export const returnLabel=(ref,id)=>home+'/orders/returnLabelNew/'+encodeURIComponent(ref)+'?return_order_id='+encodeURIComponent(id)
// Arrêt volontaire : la page ne correspond pas à ce qui est attendu. Rien n'a été envoyé.
class Stop extends Error{constructor(message,code='review',fee=null){super(message);this.code=code;this.fee=fee}}
const euros=n=>n.toFixed(2).replace('.',',')+' €'

// ——— Fonctions exécutées dans la page : elles ne dépendent de rien d'extérieur. ———
function pageState(){
  if(/captcha|challenge/.test(location.pathname)||[...document.querySelectorAll('iframe')].some(n=>/captcha|challenge/.test(n.src||'')&&n.getClientRects().length))return 'human_check'
  if(/auth|login|signin/.test(location.pathname)||document.querySelector('input[type="password"]')?.getClientRects().length)return 'login_required'
  return 'ok'
}
export function readReturnRows(refs){
  const text=n=>(n?.textContent||'').replace(/\s+/g,' ').trim()
  return [...document.querySelectorAll('tbody[class*="j-return-info__item-"]')].map(body=>{
    const input=body.querySelector('.return-checkbox input[type="checkbox"]'),group=text(body.closest('li'))
    const counter=[...body.querySelectorAll('[class*="return-quantity"]')].map(n=>n.querySelector('input')?.value||text(n)).find(v=>/^\d{1,3}$/.test(v))
    return {goods:body.className.match(/j-return-info__item-([A-Za-z0-9]+)/)?.[1]||'',ref:refs.find(r=>group.includes(r))||null,sku:text(body.querySelector('.order-sku-info')).replace(/^SKU\s*:?\s*/i,''),
      variant:text(body.querySelector('.size-item')),checked:input?.checked===true,disabled:!input||input.disabled||/disabled/.test(body.querySelector('.return-checkbox')?.className||''),
      // « 1 · Maximum 2 » : le compteur part à 1 même quand la ligne contient plusieurs exemplaires.
      quantity:counter?Number(counter):null,max:Number(text(body.querySelector('.return-quantity')?.closest('td')).match(/maximum\s*:?\s*(\d{1,3})/i)?.[1])||null}
  }).filter(r=>r.goods)
}
function readDialogs(){
  const text=n=>(n?.textContent||'').replace(/\s+/g,' ').trim(),visible=n=>n.getClientRects().length>0
  document.querySelectorAll('[data-robot-button]').forEach(n=>n.removeAttribute('data-robot-button'))
  let k=0
  return [...document.querySelectorAll('[role="dialog"]')].filter(n=>visible(n)&&text(n)).map(n=>({text:text(n).slice(0,3000),
    buttons:[...n.querySelectorAll('button,[role="button"],a')].filter(visible).map(b=>{b.setAttribute('data-robot-button',String(++k));return {id:k,text:text(b),close:/close/i.test((b.getAttribute('aria-label')||'')+' '+b.className)}})}))
}
// Le bloc d'une option est le plus grand élément qui ne contient aucun autre choix : son prix est donc bien le sien.
export function markOption({want,others,key}){
  const text=n=>(n?.textContent||'').replace(/\s+/g,' ').trim()
  const norm=v=>v.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[’‘`]/g,"'").toLowerCase()
  const visible=n=>n.getClientRects().length>0,wanted=new RegExp(want),other=others.map(o=>new RegExp(o))
  const found=[...document.querySelectorAll('body *')].filter(n=>!['SCRIPT','STYLE'].includes(n.tagName)&&visible(n)&&wanted.test(norm(text(n))))
  const leaves=found.filter(n=>![...n.children].some(c=>found.includes(c)))
  const blocks=[...new Set(leaves.map(leaf=>{let n=leaf;while(n.parentElement&&n.parentElement!==document.body&&!other.some(o=>o.test(norm(text(n.parentElement)))))n=n.parentElement;return n}))]
  if(blocks.length!==1)return {count:blocks.length}
  const block=blocks[0],leaf=leaves.find(l=>block.contains(l)),value=text(block)
  document.querySelectorAll('[data-robot-'+key+']').forEach(n=>n.removeAttribute('data-robot-'+key));leaf.setAttribute('data-robot-'+key,'')
  const radios=[...block.querySelectorAll('input[type="radio"],[role="radio"]')],on=n=>n.checked===true||n.getAttribute('aria-checked')==='true'
  const marked=[block,...block.querySelectorAll('*')].some(n=>{const c=String(n.className?.baseVal??n.className??'');return /(?:^|[\s_-])(?:active|selected|checked)(?:$|[\s_-])/i.test(c)&&!/(?:un|not|no|de)[_-]?(?:active|selected|checked)/i.test(c)})
  // Un ancien prix barré n'est pas demandé : « 4,50 € » rayé puis « 0,00 € » reste gratuit.
  const struck=[...block.querySelectorAll('*')].filter(n=>/line-through/.test(getComputedStyle(n).textDecorationLine||'')),shown=struck.reduce((v,n)=>{const old=text(n);return old?v.replace(old,' '):v},value)
  return {count:1,text:value.slice(0,600),prices:[...shown.matchAll(/(\d+(?:[.,]\d{1,2})?)\s*€/g)].map(m=>Number(m[1].replace(',','.'))),free:/gratuit/.test(norm(value)),
    selected:radios.length?radios.some(on):marked,radios:radios.length}
}
function readSummary(){
  const text=(document.body?.innerText||'').replace(/\s+/g,' ')
  return {count:Number(text.match(/Articles? à retourner\s*\(\s*(\d+)/i)?.[1]||0),fees:[...text.matchAll(/frais[^€.]{0,40}?(\d+[.,]\d{2})\s*€/gi)].map(m=>Number(m[1].replace(',','.'))),
    success:/demande de retour (?:a été )?(?:réussie|envoyée|soumise|acceptée)/i.test(text)}
}
// Retours connus de SHEIN pour une commande : identifiant, articles, suivi. Aucune adresse n'est lue.
export function readReturnList(){
  const roots=[globalThis.GB_OrderReturnRefundList,globalThis.GB_OrderReturnLabel].filter(Boolean)
  if(!roots.length)return null
  const found=new Map(),seen=new Set()
  const walk=(o,depth)=>{
    if(!o||typeof o!=='object'||depth>8||seen.has(o))return
    seen.add(o)
    if(!Array.isArray(o)&&o.return_order_id){
      const goods=[],dig=(v,d)=>{if(!v||typeof v!=='object'||d>5)return;if(!Array.isArray(v)&&(v.order_goods_id||v.goods_sn))goods.push({id:String(v.order_goods_id||''),sku:String(v.goods_sn||'')});for(const x of Object.values(v))dig(x,d+1)}
      for(const [k,v] of Object.entries(o))if(/goods|order_list/.test(k))dig(v,0)
      const id=String(o.return_order_id),old=found.get(id)
      if(!old||goods.length>old.goods.length)found.set(id,{return_order_id:id,tracking:String(o.tracking_no||''),method:String(o.return_method_title||''),goods})
    }
    for(const [k,v] of Object.entries(o))if(!/^(?:language|abtInfo|apolloInfo)$/.test(k))walk(v,depth+1)
  }
  roots.forEach(r=>walk(r,0))
  return [...found.values()]
}
// Numéro que SHEIN attend dans l'adresse de l'étiquette (« return_order_no »), différent de l'identifiant du retour.
export function readLabelNo(id){
  const list=globalThis.GB_OrderReturnRefundList?.return_refund_history?.return_order_list
  if(!Array.isArray(list))return null
  const no=String(list.find(o=>String(o.return_order_id)===String(id))?.return_order_no||'')
  return {no:/^[A-Za-z0-9_-]{4,60}$/.test(no)?no:''}
}
// Suivi et remboursement de chaque retour d'une commande. Nom, adresse, e-mail et moyen de paiement ne sont jamais lus.
export function readReturnTrack(){
  const root=globalThis.GB_OrderReturnRefundList,h=root?.return_refund_history
  if(!Array.isArray(h?.return_order_list))return null
  const day=v=>{const n=Number(v);return n>1e12?Math.round(n):n>1e9?n*1000:null}
  const money=v=>{const n=Number(String(v??'').replace(',','.').replace(/[^\d.]/g,''));return Number.isFinite(n)&&String(v??'')!==''?n:null}
  const refunds=Array.isArray(h.refund_order_list)?h.refund_order_list:[],tracks=Array.isArray(root.returnTrackList)?root.returnTrackList:[]
  return h.return_order_list.map(o=>{
    const parcel=String(o.union_no||o.return_order_no||o.return_order_id),track=tracks.find(t=>String(t.return_no)===parcel)||(h.return_order_list.length===1?tracks[0]:null)||{}
    const paid=refunds.filter(r=>r.refund_bill_id&&String(r.refund_bill_id)===String(o.refund_bill_id)),code=String(track.package_status_code||'').slice(0,40)
    const amounts=(paid.length?paid:h.return_order_list.length===1?refunds:[]).map(r=>money(r.amount)).filter(n=>n!=null)
    return {id:String(o.return_order_id),parcel,tracking:String(o.tracking_no||track.tracking_no||''),code,shipping:Number(o.shipping_status)||0,
      asked:day(o.order_date_time),seen:day(track.timestamp)||day(o.tracking_time_stamp),arrived:day(o.arrive_time),refunded:day(o.refund_time),
      amount:amounts.length?Math.round(amounts.reduce((a,n)=>a+n,0)*100)/100:null,fee:money(o.refund_shipping_fee)||0,
      goods:(o.return_order_goods_list||[]).map(g=>{
        const attrs=Array.isArray(g.sku_sale_attr)?g.sku_sale_attr:[],named=re=>String(attrs.find(a=>re.test(String(a.attr_name_en||a.attr_name||'')))?.attr_value_name||'')
        return {sku:String(g.goods_sn||''),quantity:Number(g.quantity)||1,size:named(/size|taille/i)||String(g.size||''),color:named(/colou?r|couleur/i)}
      })}
  })
}
// Ce que SHEIN propose à l'étape « Méthode de retour » : seulement les lignes de choix, jamais une adresse.
function readChoices(){
  return [...new Set((document.body?.innerText||'').split('\n').map(s=>s.replace(/\s+/g,' ').trim())
    .filter(s=>s.length<90&&/inpost|relay|chronopost|colissimo|imprim|portefeuille|compte initial|\d\s*€/i.test(s)&&!/\d{5}/.test(s)))].slice(0,8).join(' / ')
}
function readEmbeddedLabel(){
  const frame=[...document.querySelectorAll('iframe,embed,object')].map(n=>n.src||n.data||'').find(v=>/^blob:|\.pdf(?:$|\?)/i.test(v))
  // Depuis le 25/12/2026 SHEIN montre l'étiquette en image (data:image/jpeg) dans une fenêtre « Étiquette de retour ».
  const image=[...document.querySelectorAll('[role="dialog"] img,.sui-dialog img,img.label-img')].filter(n=>n.naturalWidth>=400&&n.naturalHeight>=400)[0]?.src
  return frame||image||null
}
async function fetchInPage(url){
  const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());let out=''
  for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(out)
}
// Plan de la page pour comprendre un arrêt : noms et libellés, chiffres longs masqués. Reste sur ce PC.
function pageOutline(){
  const walk=(n,d)=>{if(d>40||['SCRIPT','STYLE','SVG','svg','NOSCRIPT'].includes(n.tagName)||!n.getClientRects().length)return '';
    const own=[...n.childNodes].filter(c=>c.nodeType===3).map(c=>c.textContent.trim()).join(' ').trim().slice(0,80).replace(/\S+@\S+/g,'@').replace(/(?:\d[ .-]?){9,}/g,'#').replace(/\d{5,}/g,'#')
    return ' '.repeat(d)+n.tagName.toLowerCase()+'.'+String(n.className?.baseVal??n.className??'').trim().replace(/\s+/g,'.').slice(0,90)+(n.getAttribute('role')?'['+n.getAttribute('role')+']':'')+(own?' « '+own+' »':'')+'\n'+[...n.children].map(c=>walk(c,d+1)).join('')}
  return walk(document.body,0).slice(0,200000)
}

const plain=v=>String(v||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[’‘`]/g,"'").toLowerCase().replace(/\s+/g,' ').trim()
// « 38(M) » s'affiche « M » sur la page de retour, « 40/42(L) » s'affiche « L ».
const oneSize=/^(?:one-?size|tailleunique|unique|tu|os)$/
export function sameSize(a,b){
  const forms=v=>{const t=plain(v).replace(/\s/g,''),m=t.match(/^(.*?)\(([^)]+)\)$/);return new Set([t,...(m?[m[1],m[2]]:[])].filter(Boolean).map(f=>oneSize.test(f)?'unique':f))}
  const x=forms(a),y=forms(b);return [...x].some(v=>y.has(v))
}
// Avec « aside », un article introuvable est mis de côté au lieu d'arrêter tout le lot : les autres robes partent quand même.
export function pickRows(rows,items,aside=null){
  // The form of one order is open: a robe of another order is not on it, which is not « non retournable ».
  const taken=new Set(),picks=[],onPage=new Set(rows.map(r=>r.ref))
  const refuse=(item,message)=>{if(!aside)throw new Stop(message);aside.push({id:item.id,message});for(const p of picks.filter(p=>p.id===item.id))taken.delete(p.goods);picks.splice(0,picks.length,...picks.filter(p=>p.id!==item.id))}
  for(const item of items){
    let left=item.units,tooMany=false
    for(const row of rows){
      if(left<=0)break
      const cut=row.variant.lastIndexOf(' / ')>=0?row.variant.lastIndexOf(' / '):row.variant.search(/\s*\//),color=cut<0?'':row.variant.slice(0,cut),size=cut<0?'':row.variant.slice(cut).replace(/^\s*\/\s*/,'')
      if(taken.has(row.goods)||row.ref!==item.ref||plain(row.sku)!==plain(item.sku)||row.disabled)continue
      // Taille unique : sans taille des deux côtés, la robe correspond. Une taille d'un seul côté ne suffit jamais.
      if((item.size||size)&&(!item.size||!size||!sameSize(item.size,size))||item.color&&color&&plain(item.color)!==plain(color))continue
      // Sans maximum affiché, une ligne de plusieurs exemplaires n'est prise que si elle est rendue en entier.
      if(!row.max&&(row.quantity||1)>left){tooMany=true;continue}
      const count=row.max?Math.min(left,row.max):row.quantity||1
      taken.add(row.goods);left-=count;picks.push({...item,goods:row.goods,taken:count,...(row.max&&{adjust:true})})
    }
    if(left>0&&tooMany){refuse(item,'SHEIN regroupe plusieurs exemplaires sur une seule ligne : fais ce retour partiel à la main ('+(item.title||item.sku).slice(0,80)+').');continue}
    if(left>0)refuse(item,onPage.has(item.ref)?'Article introuvable ou non retournable sur la page SHEIN : '+(item.title||item.sku).slice(0,80)+' ('+[item.color,item.size].filter(Boolean).join(' · ')+', commande '+item.ref+').'
      :'Robe d’une autre commande que cette page de retour SHEIN : refais un retour à part pour elle ('+(item.title||item.sku).slice(0,80)+', commande '+item.ref+').')
  }
  return picks
}
const partial=/rembours[^.]{0,60}partiel|partiel[^.]{0,60}rembours|(?:garde[rz]|conserve[rz])[^.]{0,60}(?:article|produit)[^.]{0,120}rembours|rembours[^.]{0,80}sans (?:le |les |avoir a )?(?:retour|renvoy)/
// « Retour pour remboursement intégral » : libellé vu sur SHEIN le 25/12/2026, à côté de « Accepter un remboursement partiel ».
const refuse=/^(?:non(?:,? merci)?|refuser.*|decliner.*|ignorer|pas maintenant|retour(?:ner)?(?: (?:des|les|mes) articles)? (?:pour|contre|avec) (?:un |le )?remboursement (?:integral|complet|total).*)$/
// « Continuer » tout seul est ambigu : il pourrait accepter l'offre. Seule une suite explicite du retour compte.
const decline=/^(?:non,? )?(?:(?:continuer|poursuivre|maintenir)(?: .*)?(?:retour|demande).*|(?:je (?:veux|souhaite) )?retourner (?:quand meme|l'article|les articles).*)$/
const accept=/accept|obtenir|profiter|recevoir|garder|conserver|rembours/
const hosts=/(^|\.)(?:shein\.com|ltwebstatic\.com)$/

export function createReturnsRobot({context,allowed,api,dir,log=console.log,now=()=>Date.now(),wait=pause,every=300000,patience=20000,labelPatience=25000,limit=8*60000,
  // Téléchargement avec la session du navigateur, quand le fichier ne se lit pas directement.
  readFile=async url=>Buffer.from(await (await context().request.get(url,{timeout:20000})).body())}){
  let nextClaim=0,nextRead=0,page=null,waiting=false,why=null
  const open=()=>page&&!page.isClosed()
  const close=async()=>{waiting=false;const tab=page;page=null;await closeTab(tab)}
  // Connexion ou vérification demandée : l'onglet reste ouvert pour toi, et le robot n'y touche plus tant que ce n'est pas fait.
  const freed=async()=>{
    if(!waiting||!open())return true
    if(await page.evaluate(pageState).catch(()=>'ok')!=='ok')return false
    waiting=false;return true
  }
  async function state(){
    const s=await page.evaluate(pageState).catch(()=>'ok')
    if(s!=='ok')why=s
    if(s!=='ok')throw new Stop(s==='login_required'?'Connecte-toi à SHEIN dans la fenêtre du robot. Le retour reprendra tout seul.':'SHEIN demande une vérification dans la fenêtre du robot. Le retour reprendra après.','waiting')
  }
  async function go(url){
    if(!allowed(url))throw new Stop('Adresse de retour refusée.')
    if(!open()){page=await context().newPage();await page.addInitScript(()=>{window.print=()=>{}})}
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000})
    await state()
  }
  async function until(read,ms=patience){
    for(const end=now()+ms;;){
      const value=await read().catch(error=>{if(error instanceof Stop)throw error;return null})
      if(value)return value
      if(now()>=end)return null
      await state();await wait(300)
    }
  }
  async function keep(lot,step){
    if(!dir||!open())return
    const folder=path.join(dir,'retours');await mkdir(folder,{recursive:true})
    const name=path.join(folder,lot.id.slice(0,8)+'-'+step)
    await page.screenshot({path:name+'.png',fullPage:true,timeout:15000}).catch(()=>{})
    await writeFile(name+'.txt',await page.evaluate(pageOutline).catch(()=>'')).catch(()=>{})
  }
  // Remboursement partiel proposé : toujours refusé. Sans bouton de refus reconnu, le robot s'arrête.
  async function refusePartial(){
    for(let turn=0;turn<3;turn++){
      const offer=(await page.evaluate(readDialogs)).find(d=>partial.test(plain(d.text))&&!d.buttons.some(b=>/^confirmer le retrait/.test(plain(b.text))))
      if(!offer)return
      // La croix n'est pas un refus : sur SHEIN elle ferme la fenêtre et ramène à la sélection des articles, le retour n'avance plus.
      const button=offer.buttons.find(b=>refuse.test(plain(b.text)))||offer.buttons.find(b=>decline.test(plain(b.text))&&!accept.test(plain(b.text)))
      if(!button)throw new Stop('SHEIN propose un remboursement partiel et le bouton de refus n’est pas reconnu. Boutons affichés : '+(offer.buttons.map(b=>b.text.replace(/\d{5,}/g,'#').slice(0,50)).filter(Boolean).join(' | ')||'aucun')+'.')
      log('Retour SHEIN : remboursement partiel refusé (« '+button.text.slice(0,50)+' »).')
      await page.locator('[data-robot-button="'+button.id+'"]').click();await wait(800)
    }
    throw new Stop('SHEIN propose encore un remboursement partiel après plusieurs refus.')
  }
  const row=goods=>page.locator('tbody.j-return-info__item-'+goods)
  async function choose(pick){
    const body=row(pick.goods)
    if(await body.count()!==1)throw new Stop('L’article a bougé sur la page SHEIN.')
    await body.locator('label.return-checkbox').click()
    if(!await until(()=>body.locator('.return-checkbox input').isChecked(),5000))throw new Stop('SHEIN n’a pas coché l’article '+pick.sku+'.')
    if(pick.adjust){
      const count=async()=>Number(await body.locator('.return-quantity-number input').inputValue({timeout:3000}).catch(()=>body.locator('.return-quantity-number,.return-quantity-num').innerText()))
      for(let k=0;k<100;k++){
        const shown=await count()
        if(shown===pick.taken)break
        const step=body.locator('.return-quantity-opt').nth(shown<pick.taken?1:0)
        if(!shown||/disabled/.test(await step.getAttribute('class')||''))throw new Stop('SHEIN ne permet pas de retourner '+pick.taken+' exemplaire(s) de '+pick.sku+'.')
        await step.click()
        if(!await until(async()=>await count()!==shown,5000))throw new Stop('SHEIN n’a pas changé la quantité de '+pick.sku+'.')
      }
      if(await count()!==pick.taken)throw new Stop('La quantité de '+pick.sku+' n’est pas la bonne sur SHEIN.')
    }
    const field=body.locator('.first-return-reason input').first()
    await body.locator('.first-return-reason .sui-select__trigger').click()
    const options=body.locator('.first-return-reason [role="option"]'),names=(await options.allTextContents()).map(plain),at=names.indexOf(plain(pick.reason))
    if(at<0)throw new Stop('Motif absent chez SHEIN : '+pick.reason+'.')
    await options.nth(at).click()
    if(!await until(async()=>plain(await field.inputValue())===plain(pick.reason),5000))throw new Stop('Le motif n’a pas été retenu par SHEIN.')
    if(pick.detail){
      const details=body.locator('.second-return-item'),ready=await until(async()=>(await details.count())>0,6000)
      const k=ready?(await details.allTextContents()).map(plain).indexOf(plain(pick.detail)):-1
      if(k<0)throw new Stop('Précision absente chez SHEIN : '+pick.detail+'.')
      const box=details.nth(k)
      if(!await box.locator('input').isChecked())await box.click()
      if(!await until(()=>box.locator('input').isChecked(),5000))throw new Stop('La précision « '+pick.detail+' » n’a pas été retenue.')
    }
    if(pick.comment){
      // Le champ peut s'afficher après le motif : il est attendu, et son absence est dite au lieu d'être passée sous silence.
      const area=body.locator('textarea').first()
      if(await until(async()=>(await area.count())>0,5000)){await area.fill(pick.comment);if(await area.inputValue()!==pick.comment)throw new Stop('Le commentaire n’a pas été retenu.')}
      else log('Retour SHEIN : champ commentaire absent, « '+pick.comment+' » n’a pas été saisi.')
    }
    await refusePartial()
  }
  async function option(name,want,others,key,free,allowed=0){
    const first=await until(async()=>{await refusePartial();const o=await page.evaluate(markOption,{want,others,key});return o.count===1?o:null})
    if(!first){
      // Encore à la première étape : les lignes lues seraient des prix d'articles, pas des choix. Autant le dire.
      if(await page.getByRole('button',{name:/^\s*étape suivante\s*$/i}).isVisible().catch(()=>false))throw new Stop('SHEIN est resté à la sélection des articles : l’étape « Méthode de retour » ne s’est pas ouverte.')
      const seen=await page.evaluate(readChoices).catch(()=>'');throw new Stop('Choix « '+name+' » introuvable sur SHEIN.'+(seen?' SHEIN propose : '+seen:''))
    }
    if(free&&!first.prices.length&&!first.free)throw new Stop('« '+name+' » : prix illisible sur SHEIN.')
    const fee=Math.max(0,...first.prices)
    if(free&&fee>allowed)throw new Stop('SHEIN demande '+euros(fee)+' pour « '+name+' ». Rien n’a été envoyé.','fee',fee)
    if(!first.selected)await page.locator('[data-robot-'+key+']').click()
    if(!await until(async()=>(await page.evaluate(markOption,{want,others,key})).selected,6000))throw new Stop('Impossible de vérifier que « '+name+' » est bien sélectionné.')
  }
  const refsOf=lot=>[...new Set(lot.items.map(i=>i.ref))]
  async function known(lot){
    const all=[]
    for(const ref of refsOf(lot)){
      await go(returnHistory(ref))
      const list=await until(()=>page.evaluate(readReturnList))
      if(!list)throw Error('Historique des retours illisible.')
      all.push(...list.map(r=>({...r,ref})))
    }
    return all
  }
  async function fill(lot,tell){
    const baseline=(await known(lot)).map(r=>r.return_order_id),refs=refsOf(lot)
    await go(returnForm(refs[0]))
    const rows=await until(async()=>{const r=await page.evaluate(readReturnRows,refs);return r.length?r:null})
    if(!rows)throw Error('Page de retour illisible.')
    if(rows.some(r=>r.checked))throw new Stop('Des articles sont déjà cochés sur la page SHEIN.')
    const left=[],found=pickRows(rows,lot.items,left)
    if(!found.length)throw new Stop(left[0]?.message||'Aucun article à retourner.')
    if(left.length){
      await api({action:'returns_report',id:lot.id,lease:lot.lease,event:'left',items:left})
      lot.items=lot.items.filter(i=>!left.some(l=>l.id===i.id))
      log('Retour SHEIN : '+left.length+' article(s) laissé(s) de côté, les autres continuent.')
    }
    const picks=found,goods=picks.map(p=>p.goods).sort(),units=picks.reduce((n,p)=>n+p.taken,0)
    for(const pick of picks){await tell('Sélection des articles sur SHEIN ('+(picks.indexOf(pick)+1)+' / '+picks.length+')…');await choose(pick)}
    const checked=(await page.evaluate(readReturnRows,refs)).filter(r=>r.checked).map(r=>r.goods).sort()
    if(checked.join()!==goods.join())throw new Stop('Les articles cochés ne sont pas exactement ceux du lot.')
    await page.getByRole('button',{name:/^\s*étape suivante\s*$/i}).click()
    const fits=n=>n===units||n===picks.length
    const confirm=await until(async()=>{await refusePartial();return (await page.evaluate(readDialogs)).flatMap(d=>d.buttons).find(b=>/^confirmer le retrait/.test(plain(b.text)))})
    if(!confirm)throw new Stop('La fenêtre de confirmation SHEIN ne s’est pas ouverte.')
    if(!fits(Number(confirm.text.match(/\(\s*(\d+)/)?.[1])))throw new Stop('SHEIN n’affiche pas le bon nombre d’articles : '+confirm.text+'.')
    await page.locator('[data-robot-button="'+confirm.id+'"]').click()
    await tell('Choix de Mondial Relay et du remboursement…')
    const limits=['methodes? de retour','methodes? de remboursement','soumettre']
    await option('InPost - Imprimer l’étiquette (Mondial Relay)',"inpost\\s*-\\s*imprimer l'etiquette",['aucune imprimante','chronopost','colissimo',...limits],'method',true,lot.max_fee||0)
    await option('Compte initial de paiement','compte initial de paiement',['portefeuille',...limits],'refund',false)
    await refusePartial()
    // Le second choix ne doit pas avoir changé le premier.
    await option('InPost - Imprimer l’étiquette (Mondial Relay)',"inpost\\s*-\\s*imprimer l'etiquette",['aucune imprimante','chronopost','colissimo',...limits],'method',true,lot.max_fee||0)
    const recap=await page.evaluate(readSummary)
    if(!fits(recap.count))throw new Stop('Le récapitulatif SHEIN n’affiche pas le bon nombre d’articles.')
    const fees=Math.max(0,...recap.fees)
    if(fees>(lot.max_fee||0))throw new Stop('SHEIN affiche des frais de '+euros(fees)+' pour ce retour. Rien n’a été envoyé.','fee',fees)
    const send=page.getByRole('button',{name:/^\s*soumettre\s*$/i})
    if(await send.count()!==1||!await send.isEnabled())throw new Stop('Le bouton « Soumettre » n’est pas disponible.')
    await keep(lot,'avant-envoi')
    if(lot.mode!=='submit')return {checked:true}
    return {baseline,send}
  }
  // SHEIN fait foi : le retour n'est accepté que s'il apparaît dans l'historique, avec un identifiant absent avant l'envoi.
  async function confirmed(lot,baseline){
    const old=new Set(baseline),skus=new Set(lot.items.map(i=>plain(i.sku)))
    return (await known(lot)).filter(r=>!old.has(r.return_order_id)&&r.goods.some(g=>skus.has(plain(g.sku)))).map(({ref,return_order_id,tracking,method})=>({ref,return_order_id,tracking,method}))
  }
  async function verify(lot,baseline,report){
    const returns=await confirmed(lot,baseline)
    if(!returns.length)throw Error('Le retour n’apparaît pas encore dans l’historique SHEIN.')
    await report('submitted',{returns,message:'Retour accepté par SHEIN. Récupération du bon d’envoi…'})
    log('Retour SHEIN accepté : '+lot.items.length+' article(s).')
    return returns
  }
  async function captureLabel(){
    let done;const got=new Promise(resolve=>{done=resolve}),browser=context(),spies=[]
    const good=b=>b&&(b.subarray(0,5).toString()==='%PDF-'||b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'||b.subarray(0,3).toString('hex')==='ffd8ff')
    const offer=async read=>{const b=await read().catch(()=>null);if(good(b))done(b)}
    const on=(target,event,handler)=>{target.on(event,handler);spies.push(()=>target.off(event,handler))}
    const fromUrl=url=>offer(async()=>{const u=new URL(url);if(u.protocol!=='https:'||!hosts.test(u.hostname))return null;return readFile(url)})
    const download=d=>offer(async()=>{const chunks=[];for await(const c of await d.createReadStream())chunks.push(c);return Buffer.concat(chunks)}).then(()=>fromUrl(d.url()))
    const soft=p=>Promise.race([p.catch(()=>null),wait(3000).then(()=>null)])
    const opened=[]
    on(browser,'response',r=>{if(/application\/pdf/i.test(r.headers()['content-type']||'')&&hosts.test(new URL(r.url()).hostname))offer(async()=>Buffer.from(await r.body())).then(()=>fromUrl(r.url()))})
    on(page,'download',download)
    on(browser,'page',p=>{opened.push(p);p.on('download',download);p.waitForLoadState('domcontentloaded').then(()=>/\.pdf(?:$|\?)/i.test(p.url())&&fromUrl(p.url())).catch(()=>{})})
    try{
      const press=async name=>{const b=page.getByText(name).filter({visible:true});if(await b.count()){await b.last().click({timeout:5000}).catch(()=>{});return true}return false}
      // Ancienne page : un bouton « Imprimer l’étiquette ». Nouvelle page (25/12/2026) : une vignette « Étiquette de retour » qui ouvre l'image.
      // La vignette est cliquée par son emplacement (« .label-ctn »), sinon par son texte. Si elle manque, le bouton
      // « Enregistrer l’étiquette » suffit à continuer : la boucle ci-dessous le presse et lit le fichier téléchargé.
      const save=/^\s*(?:enregistrer|télécharger) l[’']étiquette\s*$/i
      const thumb=async()=>{const t=page.locator('.label-ctn').filter({visible:true});if(await t.count()){await t.first().click({timeout:5000}).catch(()=>{});return true}return press(/^\s*étiquette de retour\s*$/i)}
      if(!await until(async()=>await press(/^\s*imprime[rz] l[’']étiquette\s*$/i)||await thumb()||await page.getByText(save).filter({visible:true}).count()>0,patience))return null
      for(const end=now()+labelPatience;now()<end;){
        const bytes=await Promise.race([got,wait(1000).then(()=>null)])
        if(bytes)return bytes
        const inside=await soft(page.evaluate(readEmbeddedLabel))
        if(inside?.startsWith('blob:'))await offer(async()=>Buffer.from(await page.evaluate(fetchInPage,inside),'base64'))
        else if(inside?.startsWith('data:'))await offer(async()=>{const m=inside.match(/^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/);return m?Buffer.from(m[1],'base64'):null})
        else if(inside)await fromUrl(inside)
        // L'image lue suffit : pas de clic « Enregistrer », qui déposerait un fichier sur le PC du robot.
        if(await Promise.race([got,wait(50).then(()=>null)]))continue
        await soft(press(save))
      }
      return null
    }finally{spies.forEach(off=>off());
      // Edge ouvre sa propre page « téléchargements » (edge://) : la fermer ne répond jamais.
      for(const p of opened)if(p!==page&&/^(?:https?|blob|about):/.test(p.url()))await soft(p.close())}
  }
  async function label(lot,returns,report){
    for(const r of returns){
      // L'adresse de l'étiquette attend le numéro du retour : avec son identifiant, SHEIN renvoie à la liste des commandes
      // (vu le 25/12/2026). Le numéro est lu dans l'historique de la commande ; sans lui, l'ancienne adresse est essayée.
      await go(returnHistory(r.ref))
      const found=await until(()=>page.evaluate(readLabelNo,r.return_order_id))
      await go(returnLabel(r.ref,found?.no||r.return_order_id))
      const bytes=await captureLabel()
      if(bytes){
        await api({action:'returns_label',id:lot.id,lease:lot.lease,file:bytes.toString('base64')})
        log('Retour SHEIN : bon d’envoi récupéré, à imprimer depuis le site.')
        return
      }
    }
    await keep(lot,'bon-envoi')
    await report('label_wait',{message:'Le bon d’envoi n’est pas encore disponible. Le robot réessaiera. Tu peux aussi l’ouvrir sur SHEIN.'})
  }
  async function work(lot){
    const report=(event,more={})=>api({action:'returns_report',id:lot.id,lease:lot.lease,event,...more})
    const tell=message=>report('step',{message})
    let sent=lot.phase!=='fill',returns=lot.returns
    try{
      if(lot.phase==='fill'){
        log('Retour SHEIN : préparation d’un lot de '+lot.items.length+' article(s)'+(lot.mode==='check'?' (essai sans envoi)':'')+'.')
        const ready=await fill(lot,tell)
        if(ready.checked){await report('checked',{message:'Le robot est allé jusqu’au bouton « Soumettre » sans cliquer dessus.'});log('Retour SHEIN : essai réussi, rien n’a été envoyé.');return}
        // Le site enregistre l'intention AVANT le clic : après une coupure, le robot vérifie au lieu de renvoyer.
        await report('submitting',{baseline:ready.baseline,message:'Demande envoyée à SHEIN, vérification…'});sent=true
        await ready.send.click()
        await until(async()=>{await refusePartial();return /\/orders\/returnLabel/i.test(page.url())||(await page.evaluate(readSummary)).success},45000)
        await keep(lot,'apres-envoi')
        returns=await verify(lot,ready.baseline,report)
      }else if(lot.phase==='verify')returns=await verify(lot,lot.baseline,report)
      lot.phase='label'
      await label(lot,returns,report)
    }catch(error){
      await keep(lot,'arret').catch(()=>{})
      if(error.status===401||error.status===403)throw error
      log('Retour SHEIN : '+error.message)
      if(lot.phase==='label'&&error.code==='waiting')waiting=true
      if(lot.phase==='label')await report('label_wait',{message:error instanceof Stop?error.message:'Bon d’envoi à reprendre : '+error.message})
      else if(error.code==='waiting'){waiting=true;await report('retry',{waiting:true,message:error.message})}
      else if(error instanceof Stop&&!sent)await report('review',{message:error.message,...(error.fee>0&&{fee:error.fee})})
      else{
        // Après « Soumettre », une fenêtre que le robot ne connaît pas (il n'y clique jamais) : son texte est joint au lot,
        // pour finir à la main sans avoir à chercher ce que SHEIN demandait.
        const seen=sent&&open()?await page.evaluate(readDialogs).then(list=>list.map(d=>d.text.replace(/\d{5,}/g,'#').slice(0,110)+(d.buttons.length?' ['+d.buttons.map(b=>b.text).filter(Boolean).slice(0,4).join(' | ')+']':'')).join(' / '),()=>''):''
        await report('retry',{message:(error.message+(seen?' Fenêtre ouverte sur SHEIN : '+seen:'')).slice(0,290)})
      }
    }
  }
  // Suivi des retours déjà demandés, faits par le robot ou à la main : dépôt, réception, remboursement. Lecture seule.
  async function track(refs){
    for(const ref of refs.slice(0,4)){
      try{
        await go(returnHistory(ref))
        const returns=await until(()=>page.evaluate(readReturnTrack))
        if(!returns)throw Error('Historique des retours illisible.')
        await api({action:'returns_track',ref,returns})
      }catch(error){
        if(error.status===401||error.status===403)throw error
        log('Suivi des retours SHEIN : '+error.message)
        // Connexion ou vérification demandée : tout attend. Sinon seule cette commande est illisible : elle est signalée
        // (elle passera en fin de file) et les suivantes sont lues, au lieu de bloquer tout le suivi derrière elle.
        if(error.code==='waiting'){waiting=true;nextRead=now()+30*60000;return}
        await api({action:'returns_track',ref,failed:true}).catch(e=>{if(e.status===401||e.status===403)throw e})
      }
    }
  }
  // Un lot au plus par passage : les fiches ne restent jamais bloquées longtemps.
  async function turn(){
    if(now()<nextClaim||!await freed())return false
    nextClaim=now()+every
    const {lot,read}=await api({action:'returns_claim'})
    if(!lot){
      if(!read?.length||now()<nextRead)return false
      const guard=setTimeout(()=>{log('Suivi des retours SHEIN : page trop longue, reprise plus tard.');close()},limit)
      try{await track(read)}finally{clearTimeout(guard);if(!waiting)await close()}
      return false
    }
    nextClaim=0
    // Page figée : la fermer fait échouer l'étape en cours. Le lot est repris plus tard et les fiches continuent.
    const watchdog=setTimeout(()=>{log('Retour SHEIN : page trop longue, reprise plus tard.');close()},limit)
    try{await work(lot)}finally{clearTimeout(watchdog);if(!waiting)await close()}
    return true
  }
  // Le vrai motif de l'attente : « connecte-toi » et « termine la vérification » ne demandent pas le même geste.
  return {turn,close,needs:()=>waiting&&open()?(why==='human_check'?'human_check':'login_required'):null,soon:()=>{nextClaim=0}}
}
