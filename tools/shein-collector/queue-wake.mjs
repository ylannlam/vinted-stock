// onCommand : le site a une demande pour ce robot (« Relancer », onglet Outils). Le signal ne dit pas laquelle : le robot la
// demande lui-même, avec son jeton.
export function queueWake(onWork,onCommand) {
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
  // Un signal du site : du travail, et parfois une demande à aller chercher.
  function receive(message){
    if(message?.payload?.command===true)onCommand?.()
    notify()
  }
  async function connect(settings){
    if(!settings||client)return
    const [{RealtimeClient},{default:WebSocket}]=await Promise.all([import('@supabase/realtime-js'),import('ws')])
    client=new RealtimeClient(settings.endpoint,{transport:WebSocket,params:{apikey:settings.publicKey}})
    client.channel(settings.topic).on('broadcast',{event:'work'},receive).subscribe(status=>{
      online=status==='SUBSCRIBED'
      if(online)notify()
    })
  }
  function close(){
    notify()
    if(client)client.disconnect()
  }
  return {connect,wait,close,notify,receive}
}
