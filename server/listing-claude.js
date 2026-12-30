// Textes des annonces reprises des concurrents, écrits par Claude avec les crédits API compris dans l'abonnement de l'utilisateur
// (100 $ par mois, non reportés). Clé ANTHROPIC_API_KEY dans site.env, jamais renvoyée ni journalisée. Sans clé, sans crédit ou en
// cas de panne, l'écriture revient à Gemini : rien n'est facturé en plus.
import {rewriteSoldListing,soldListingRequest} from './listing-gemini-free.js'
import {claudePrice} from './claude-cost.js'

export const claudeModel='claude-opus-5-6'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const refused=(reason,status=0)=>Object.assign(Error('claude_'+reason),{status,reason})

export async function claudeSoldListing(sold,{key=process.env.ANTHROPIC_API_KEY,fetcher=fetch,wait=pause,spent=()=>{}}={}){
  if(!key)return null
  const {instructions,facts,schema}=soldListingRequest(sold),deadline=AbortSignal.timeout(45000)
  const body=JSON.stringify({model:claudeModel,max_tokens:4000,system:instructions,messages:[{role:'user',content:JSON.stringify(facts)}],
    output_config:{effort:'low',format:{type:'json_schema',schema}}})
  for(let turn=0;;turn++){
    const response=await fetcher('https://api.anthropic.com/v1/messages',{method:'POST',signal:deadline,body,
      headers:{'x-api-key':key,'anthropic-version':'2026-10-21','Content-Type':'application/json'}})
    if(!response.ok){
      // Une panne passagère : un seul nouvel essai. Clé refusée, crédit épuisé ou limite atteinte : inutile d'insister.
      if(response.status>=500&&!turn){await wait(1500);continue}
      throw refused((await response.json().catch(()=>null))?.error?.type||'refus',response.status)
    }
    const reply=await response.json()
    console.info('rival_text_claude',{input:reply.usage?.input_tokens??null,output:reply.usage?.output_tokens??null})
    // Payé même si la réponse ne sert pas.
    spent(claudePrice(reply.usage))
    // Réponse refusée, coupée ou hors du format : elle ne sert pas.
    if(reply.stop_reason!=='end_turn')throw refused(String(reply.stop_reason||'vide'))
    const copy=JSON.parse((Array.isArray(reply.content)?reply.content:[]).filter(b=>b?.type==='text').at(-1)?.text||'null')
    return {title:typeof copy?.title==='string'?copy.title:'',description:typeof copy?.description==='string'?copy.description:''}
  }
}

// Claude d'abord, Gemini gratuit ensuite.
export async function writeSoldListing(sold,{claude=claudeSoldListing,gemini=rewriteSoldListing,spent}={}){
  try{const copy=await claude(sold,{spent});if(copy)return copy}
  catch(error){console.warn('rival_text_claude_failed',{status:error?.status||0,reason:error?.reason||error?.name||''})}
  return gemini(sold)
}
