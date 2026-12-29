// La base confie chaque annonce d'un lot à l'ancienne adresse du site, avec un ticket à usage unique. Quand le site tourne
// sur le PC, il prend lui-même les tickets restés sans réponse : une annonce programmée part même si l'ancien site est coupé.
// Le ticket ne sert qu'une fois : les deux sites peuvent tourner ensemble sans publier en double.
const LEASE=150000,PATIENCE=10000
export async function takeTickets(db,consume,now=Date.now()){
  const {data,error}=await db.from('scalency_lot_entries').select('id,token').eq('status','dispatched').is('job_id',null)
    .gt('lease_until',new Date(now).toISOString()).lt('lease_until',new Date(now+LEASE-PATIENCE).toISOString()).limit(5)
  if(error)throw error
  let taken=0
  for(const row of data||[])if(row.token&&await consume({id:row.id,ticket:row.token}))taken++
  return taken
}
export function startTickets(turn,{every=10000}={}){
  let busy=false
  const timer=setInterval(async()=>{
    if(busy)return
    busy=true
    try{await turn()}catch(error){console.error('tickets_publication',{code:error.code||error.name})}finally{busy=false}
  },every)
  return {stop:()=>clearInterval(timer)}
}
