import {QueueClient} from '@vercel/queue'
import {createHmac,timingSafeEqual} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'
import {transmitPublicationLot} from './scalency-lots.js'
import {prepareScalencyPublication,saveRecords} from './scalency-workspace.js'

const queue=new QueueClient()
const topic='scalency-publications'
function sign(owner,lot,created){
  return createHmac('sha256',process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(JSON.stringify([topic,owner,lot,created])).digest('hex')
}

export async function scheduleLotTransfer(owner,lot){
  const created=Date.now()
  await queue.send(topic,{owner,lot,created,signature:sign(owner,lot,created)},{retentionSeconds:604800})
}

export const receiveLotTransfer=queue.handleNodeCallback(async({owner,lot,created,signature})=>{
  if(typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature)||
     !timingSafeEqual(Buffer.from(signature),Buffer.from(sign(owner,lot,created))))throw new Error('Invalid transfer signature')
  const db=createClient(process.env.VITE_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
  let progress
  try{
    progress=await transmitPublicationLot(db,{id:owner},lot,prepareScalencyPublication,saveRecords)
  }catch(error){
    // A delivery can race the acceptance transaction, or the selection can be rejected.
    if(error.status===404&&Date.now()-created>600000)return
    throw error
  }
  if(progress.retryAfterSeconds)throw Object.assign(new Error('Transfer pending'),{afterSeconds:progress.retryAfterSeconds})
},{retry:error=>({afterSeconds:error.afterSeconds||20})})
