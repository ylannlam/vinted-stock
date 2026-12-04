// Onglet « Dépenses IA » de l'atelier : coût des rédactions d'annonces, calculé avec les tarifs enregistrés.
import {AppError} from './dotb.js'
import {readBoardRows} from './team-board.js'
import {readAiControls} from './listing-ai-store.js'
import {CLAUDE_LISTING_MODEL} from './listing-studio-core.js'
import {aiCost,summarizeAiUsage} from '../src/lib/aiUsage.js'
const check=r=>{if(r.error)throw r.error;return r.data}
const missing=e=>['42P01','PGRST205'].includes(e?.code)
export const AI_PERIODS=[7,30,90]

export async function readAiUsage(db,query){
 const days=Number(query?.days||30)
 if(!AI_PERIODS.includes(days))throw new AppError('Période invalide.')
 const since=new Date(Date.now()-days*86400000).toISOString()
 let rows,prices
 try{
  ;[rows,prices]=await Promise.all([
   readBoardRows(()=>db.from('ai_usage').select('created_at,model,input_tokens,output_tokens,account_id,listing_id',{count:'exact'}).eq('feature','listing_text').gte('created_at',since).order('id')),
   db.from('ai_prices').select('*').order('model').then(check)
  ])
 }catch(e){if(missing(e))return {ready:false,...summarizeAiUsage([],[],{days})};throw e}
 const ids=[...new Set(rows.map(r=>r.account_id).filter(Boolean))]
 const accounts=ids.length?check(await db.from('publication_accounts').select('id,login').in('id',ids)):[]
 const controls=await readAiControls(db)
 const priceMap=new Map(prices.map(p=>[p.model,p]))
 const grouped=new Map()
 for(const row of rows){
   if(!row.listing_id)continue
   const item=grouped.get(row.listing_id)||{id:row.listing_id,models:new Set(),input:0,output:0,cost:0,calls:0,unpriced:false}
   item.models.add(row.model);item.input+=row.input_tokens;item.output+=row.output_tokens;item.calls++
   const cost=aiCost(row,priceMap)
   if(cost==null)item.unpriced=true
   else item.cost+=cost
   if(!item.at||row.created_at>item.at)item.at=row.created_at
   grouped.set(item.id,item)
 }
 const pages=Math.max(1,Math.ceil(grouped.size/25))
 const page=Math.min(pages-1,Math.max(0,parseInt(query?.page,10)||0))
 const visible=[...grouped.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(page*25,(page+1)*25)
 const drafts=visible.length?check(await db.from('listing_drafts').select('id,fields').in('id',visible.map(r=>r.id))):[]
 const byId=new Map(drafts.map(d=>[d.id,d.fields]))
 const listings=visible.map(r=>({...r,models:[...r.models],title:byId.get(r.id)?.title||'',sku:byId.get(r.id)?.sku||'',account:byId.get(r.id)?.account_id||''}))
 return {ready:true,controls,available_models:[CLAUDE_LISTING_MODEL],listings,page,pages,...summarizeAiUsage(rows,prices,{days,logins:new Map(accounts.map(a=>[a.id,a.login]))})}
}

export async function saveAiPrice(db,body){
 const model=typeof body?.model==='string'?body.model.trim():''
 const value=v=>{const n=Number(String(v).replace(',','.'));return Number.isFinite(n)&&n>=0&&n<1000?n:null}
 const input=value(body?.input_per_million),output=value(body?.output_per_million)
 if(!model||model.length>100||input==null||output==null)throw new AppError('Indique un modèle et deux tarifs en dollars par million de jetons (entre 0 et 1000).')
 return check(await db.from('ai_prices').upsert({model,input_per_million:input,output_per_million:output,updated_at:new Date().toISOString()}).select().single())
}
