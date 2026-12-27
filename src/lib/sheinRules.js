import {variantForSize,productCategory} from './library.js'
import {parisDay} from './publications.js'

export const supplierPriceIntervalHours=4
export const dressPurchaseLimit=25
export const ruleDefaults={allocationHours:supplierPriceIntervalHours,publicationHours:2,testAccounts:2,maxCost:null,minCoefficient:null,categories:{}}
export function priceWindows(rules){
  const allocationHours=Math.min(rules.allocationHours??ruleDefaults.allocationHours,supplierPriceIntervalHours)
  return {allocationHours,publicationHours:Math.min(rules.publicationHours??ruleDefaults.publicationHours,allocationHours)}
}
export const reasonLabels={stock_reading:'Fiche en cours de lecture par le robot SHEIN',stock_unread:'Fiche SHEIN illisible',stock_link:'Lien SHEIN manquant ou non reconnu dans le Stock',stock_size:'Taille de la pièce à noter dans le Stock',recent:'Déjà faite il y a moins de 36 h',already:'Déjà utilisé sur le compte',unverified:'Prix ou fiche à revérifier',size:'Taille indisponible',history:'Hausse supérieure à 5 €',spread:'Écart entre tailles supérieur à 5 €',excluded:'Exclusion manuelle',ceiling:'Plafond d’achat dépassé',margin:'Coefficient insuffisant',trials:'Limite de comptes test atteinte',daily:'Déjà assez répartie aujourd’hui'}
export const norm=v=>String(v??'').trim().normalize('NFKC').toLocaleLowerCase('fr')
const otherRange=/(?:^|[^a-z])(tall|curvy?|petite|maternity|plus size|curve)(?:$|[^a-z])/i
export const moneyCents=value=>{const n=Number(String(value??'').replace(',','.'));return Number.isFinite(n)&&n>0?Math.round(n*100):null}
const money=n=>(n/100).toLocaleString('fr-FR',{minimumFractionDigits:2})+' €'
export function quote(row){
  return row?.currency==='EUR'&&Number.isFinite(Date.parse(row.price_observed_at))?moneyCents(row.price):null
}
export function checkVariant(product,size,{rules=ruleDefaults,exclusions=[],salePrice,stage='allocation',now=Date.now()}={}){
  const block=(reason,detail=reasonLabels[reason])=>({reason,detail})
  const sku=norm(product.supplier_sku),color=norm(product.color),day=parisDay(new Date(now))
  const active=exclusions.filter(e=>norm(e.sku)===sku&&(!e.until||e.until>=day))
  if(active.some(e=>!e.color||norm(e.color)===color))return block('excluded')
  // An exclusion aimed at one colour cannot be checked without the colour of the listing.
  if(!color&&active.length)return block('unverified','Coloris de la fiche non identifié')
  const windows=priceWindows(rules)
  const ttl=(stage==='publication'?windows.publicationHours:windows.allocationHours)*3600000
  const fresh=t=>Number.isFinite(Date.parse(t))&&now-Date.parse(t)<=ttl&&Date.parse(t)<=now+60000
  if(product.collection_status==='failed'||product.collection_status==='blocked'){
    return block('unverified',product.collection_message||(product.collection_status==='blocked'?'Vérification manuelle demandée par SHEIN':'Dernière lecture SHEIN en échec'))
  }
  if(!['completed','running','queued'].includes(product.collection_status)||!product.last_checked_at)return block('unverified','Première lecture de la fiche en attente')
  if(!fresh(product.last_checked_at))return block('unverified','Date du relevé de la fiche à revérifier')
  if(!sku)return block('unverified','SKU de la fiche à confirmer')
  if(!product.sizes?.length)return block('unverified','Aucune taille lue sur la fiche')
  const row=variantForSize(product,size)
  if(!row||row.availability==='unavailable'||otherRange.test(row.size))return block('size')
  // The colour only matters when SHEIN prices each colour apart; a single product price does not depend on it.
  if(!color&&product.price_scope==='variant')return block('unverified','Coloris de la fiche non identifié')
  const matches=r=>(product.price_scope!=='variant'||!!r.quote_color)&&(!r.quote_color||norm(r.quote_color)===color)&&(!r.quote_sku||norm(r.quote_sku)===sku)
  const available=(product.sizes||[]).filter(s=>s.availability==='available'&&!otherRange.test(s.size))
  if(row.availability!=='available')return block('unverified','Disponibilité de '+size+' à confirmer')
  if(!matches(row))return block('unverified','SKU ou coloris du prix de '+size+' à confirmer')
  if(!quote(row))return block('unverified','Prix en euros de '+size+' non relevé')
  if(!fresh(row.price_observed_at))return block('unverified','Date du prix de '+size+' à revérifier')
  const current=quote(row),base=row.price_record?.first??current
  if(current-base>500)return block('history',money(base)+' → '+money(current))
  const valid=available.filter(s=>matches(s)&&quote(s)&&fresh(s.price_observed_at))
  const cheapest=valid.reduce((a,b)=>quote(a)<=quote(b)?a:b,row)
  if(current-quote(cheapest)>500)return block('spread',row.size+' à '+money(current)+' · '+cheapest.size+' à '+money(quote(cheapest)))
  const category=productCategory(product),byCategory=rules.categories?.[category]||{}
  const ceiling=category==='robe'
    ?Math.min(dressPurchaseLimit*100,moneyCents(rules.maxCost)??Infinity,moneyCents(byCategory.maxCost)??Infinity)
    :moneyCents(byCategory.maxCost??rules.maxCost)
  if(ceiling&&current>ceiling)return block('ceiling',money(current)+' pour un plafond de '+money(ceiling))
  if(available.length!==valid.length)return block('unverified','Prix d’une autre taille disponible à confirmer')
  const min=byCategory.minCoefficient??rules.minCoefficient
  // The configurable coefficient has at most two decimals. Compare scaled integers at the exact threshold.
  if(min&&!moneyCents(salePrice))return block('margin','Prix de vente manquant pour vérifier le coefficient de '+min)
  if(min&&moneyCents(salePrice)*100<current*Math.round(min*100))return block('margin','Prix de vente insuffisant pour un coefficient de '+min)
  return {price:current/100,stable:(row.price_record?.streak||1)>=3,variant:row}
}
