import {createHmac} from 'node:crypto'

// The channel only carries a wake signal. The authenticated claim still owns each job. payload : {command:true} tells the
// robot that the site has a request for it (onglet Outils, « Relancer ») ; the robot then asks which one with its own token.
export function wakeSettings(env=process.env) {
  const {VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:publicKey,SUPABASE_SERVICE_ROLE_KEY:secret}=env
  if(!url||!publicKey||!secret||publicKey===secret)return null
  const endpoint=new URL('realtime/v1',url.replace(/\/?$/,'/'))
  if(endpoint.protocol!=='https:')return null
  endpoint.protocol='wss:'
  const topic='catalog-wake-'+createHmac('sha256',secret).update('catalog-work-available-v1').digest('hex')
  return {endpoint:endpoint.href,publicKey,topic}
}

export async function notifyCollector(db,payload={}) {
  try {
    const settings=wakeSettings()
    if(!settings)return
    const channel=db.channel(settings.topic,{config:{broadcast:{ack:true}}})
    try{
      await channel.httpSend('work',payload, {timeout:800})
    }catch{
      // Older self-hosted Realtime versions can broadcast through the socket only.
      const subscribed=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),1500)
        channel.subscribe(status=>{
          if(status==='SUBSCRIBED'||status==='CHANNEL_ERROR'||status==='TIMED_OUT'){
            clearTimeout(timer);resolve(status==='SUBSCRIBED')
          }
        })
      })
      if(subscribed)await channel.send({type:'broadcast',event:'work',payload},{timeout:800})
    }finally{
      await db.removeChannel(channel)
    }
  }catch{
    // The transaction has committed. An offline PC will pick up the queue on its next poll.
  }
}
