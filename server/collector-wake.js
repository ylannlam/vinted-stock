import {createHmac} from 'node:crypto'

// The channel only carries an empty wake signal. The authenticated claim still owns each job.
export function wakeSettings(env=process.env) {
  const {VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:publicKey,SUPABASE_SERVICE_ROLE_KEY:secret}=env
  if(!url||!publicKey||!secret||publicKey===secret)return null
  const endpoint=new URL('realtime/v1',url.replace(/\/?$/,'/'))
  if(endpoint.protocol!=='https:')return null
  endpoint.protocol='wss:'
  const topic='catalog-wake-'+createHmac('sha256',secret).update('catalog-work-available-v1').digest('hex')
  return {endpoint:endpoint.href,publicKey,topic}
}

export async function notifyCollector(db) {
  try {
    const settings=wakeSettings()
    if(settings)await db.channel(settings.topic).httpSend('work',{}, {timeout:1000})
  }catch{
    // The transaction has committed. An offline PC will pick up the queue on its next poll.
  }
}
