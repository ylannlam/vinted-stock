export function queueWake(onWork) {
  let pending=false,listener=null,client=null,online=false
  function notify(){
    pending=true
    onWork?.()
    listener?.()
  }
  async function wait(){
    if(!pending)await new Promise(resolve=>{
      // Realtime announces new work at once: the fallback reading stays rare (each one goes through the daily-limited relay).
      const timer=setTimeout(done,online?60000:20000)
      function done(){clearTimeout(timer);listener=null;resolve()}
      listener=done
    })
    pending=false
  }
  async function connect(settings){
    if(!settings||client)return
    const [{RealtimeClient},{default:WebSocket}]=await Promise.all([import('@supabase/realtime-js'),import('ws')])
    client=new RealtimeClient(settings.endpoint,{transport:WebSocket,params:{apikey:settings.publicKey}})
    client.channel(settings.topic).on('broadcast',{event:'work'},notify).subscribe(status=>{
      online=status==='SUBSCRIBED'
      if(online)notify()
    })
  }
  function close(){
    notify()
    if(client)client.disconnect()
  }
  return {connect,wait,close,notify}
}
