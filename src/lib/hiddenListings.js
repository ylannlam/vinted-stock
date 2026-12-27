// Annonces masquées par Vinted (cas suivis par Scalency), croisées avec les vues et favoris déjà lus par le Dressing.
// Un favori compte comme trois vues, comme pour la répartition des robes.
import {listingDate,rankSort} from './shopView.js'
export const FAVOURITE_WEIGHT=3
const states={to_validate:'open',failed:'failed',new:'queued',queued:'queued',running:'queued',waiting_agent:'queued',done:'done'}
export const hiddenLabels={open:'À décider',queued:'En file',done:'Faites',failed:'Échecs',other:'Classées'}
export const hiddenScore=row=>(Number(row.views)||0)+FAVOURITE_WEIGHT*(Number(row.favourites)||0)
const time=value=>Number.isFinite(Date.parse(value))?Date.parse(value):0

// « Bonnes stats » : au niveau du quart le plus regardé des annonces en ligne, et jamais moins de 15 (cinq favoris).
export function goodLine(listings){
  const scores=listings.filter(l=>l.status==='en ligne').map(hiddenScore).sort((a,b)=>a-b)
  return Math.max(15,scores.length?scores[Math.floor((scores.length-1)*.75)]:0)
}
export function hiddenRows(cases,board){
  const known=new Map()
  for(const group of board?.groups||[])for(const l of group.listings)known.set(String(l.id),{...l,sku:group.sku})
  const line=goodLine([...known.values()])
  return (cases||[]).map(c=>{
    const l=known.get(String(c.item))||{},state=states[c.status]||'other'
    // Vendue ou supprimée entre-temps : plus rien à démasquer.
    const gone=l.status==='vendue'?'Vendue entre-temps':l.status==='supprimée'?'Supprimée de Vinted':''
    const row={case:c.id,state,account:l.account||c.account,id:String(c.item),title:l.title||c.title,photo:l.photo,thumbnail:l.thumbnail,price:l.price,
      sku:l.sku||'',size:l.size,views:l.views??null,favourites:l.favourites??null,reason:c.reason,note:c.note,hiddenAt:c.created,updated:c.updated,gone,published:listingDate(l).date}
    row.score=hiddenScore(row)
    row.canUnmask=['open','failed'].includes(state)&&!gone
    row.good=row.canUnmask&&row.score>=line
    return row
  })
}
// Un critère, ou plusieurs cochés ensemble (voir rankSort) : par exemple « publiées récemment » + « favoris » + « vues »
// pour démasquer d'abord les annonces récentes qui marchaient.
const hiddenValues={best:r=>r.score,likes:r=>Number(r.favourites??-1),views:r=>Number(r.views??-1),published:r=>time(r.published),recent:r=>time(r.hiddenAt)}
export const sortHidden=(rows,sort)=>rankSort(rows,sort,hiddenValues,
  (a,b)=>b.score-a.score||time(b.hiddenAt)-time(a.hiddenAt)||String(a.id).localeCompare(String(b.id)),'best')
// Beaucoup d'annonces masquées sur un même compte : c'est le compte qui est probablement restreint, pas les annonces.
export function crowdedAccounts(rows,from=10){
  const counts=new Map()
  for(const r of rows)if(r.state==='open'&&r.account)counts.set(r.account,(counts.get(r.account)||0)+1)
  return [...counts].filter(([,n])=>n>=from).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([account,count])=>({account,count}))
}
