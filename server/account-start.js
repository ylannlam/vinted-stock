import {remoteId,ScalencyError} from './scalency-api.js'

// Compte neuf : il ne reçoit que des articles réels, jamais une robe du catalogue fournisseur. L'état est rangé dans
// scalency_settings (account-start:<compte>). « account-start:known » garde la liste des comptes déjà là à l'installation :
// un compte absent de cette liste vient d'être créé, il démarre donc en « compte neuf » tout seul.
export const startPrefix='account-start:'
export const knownKey=startPrefix+'known'
export const defaultTarget=2
const checked=r=>{if(r.error)throw r.error;return r.data}
const targetOf=v=>[2,3].includes(v?.target)?v.target:defaultTarget

export function readStarts(rows,accounts){
  const byId=new Map((rows||[]).map(r=>[r.id,r.value])),known=byId.get(knownKey)?.accounts
  const starters=new Map(),created=[]
  for(const a of accounts){
    const own=byId.get(startPrefix+a.id)
    if(own){if(own.mode==='starter')starters.set(a.id,{target:targetOf(own),at:own.at||null});continue}
    if(!known||!a.linked||known.includes(a.id))continue
    starters.set(a.id,{target:defaultTarget,at:null});created.push(a.id)
  }
  return {starters,created,seed:!known}
}
// Deux écrans lisent en même temps : la première écriture gagne, la seconde ne change rien.
export async function rememberStarts(db,{created,seed},accounts){
  const at=new Date().toISOString(),rows=[]
  if(seed&&accounts.length)rows.push({id:knownKey,value:{accounts:accounts.map(a=>a.id),at}})
  for(const id of created)rows.push({id:startPrefix+id,value:{mode:'starter',target:defaultTarget,at,auto:true}})
  if(rows.length)checked(await db.from('scalency_settings').upsert(rows,{onConflict:'id',ignoreDuplicates:true}))
}
export async function saveStart(db,{account,mode,target}){
  const id=remoteId(account)
  if(startPrefix+id===knownKey||!['starter','normal'].includes(mode)||mode==='starter'&&![2,3].includes(target))throw new ScalencyError('Choisis un compte et un objectif de 2 ou 3 annonces.')
  const row=checked(await db.from('scalency_records').select('payload').eq('kind','accounts').eq('remote_id',id).maybeSingle())
  if(!row)throw new ScalencyError('Compte introuvable dans Scalency.',404)
  const old=checked(await db.from('scalency_settings').select('value').eq('id',startPrefix+id).maybeSingle())?.value,now=new Date().toISOString()
  const value=mode==='starter'?{mode,target,at:old?.mode==='starter'&&old.at||now}:{...(old||{}),mode,ended_at:now}
  checked(await db.from('scalency_settings').upsert({id:startPrefix+id,value},{onConflict:'id'}))
  return {account:id,mode,target:value.target??null}
}
