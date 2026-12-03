function pause(ms,signal) {
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},ms)
    function stop(){clearTimeout(timer);reject(signal.reason)}
    signal.addEventListener('abort',stop,{once:true})
  })
}
export async function awaitPriceCheck(id,request,read,signal,progress){
  progress('Demande de vérification du prix sur SHEIN…')
  const {reference}=await request(id)
  if(!reference)throw Error('La demande de vérification est sans référence. Actualise la page.')
  const started=Date.now()
  while(true){
    signal.throwIfAborted()
    const {job}=await read(reference)
    signal.throwIfAborted()
    if(job?.status==='completed')break
    if(!['queued','running'].includes(job?.status))throw Error(job?.message||'Le robot SHEIN n’a pas pu vérifier cette fiche. Consulte sa file de récupération.')
    progress(job.status==='running'?'Le robot SHEIN vérifie la fiche…':'En file de vérification SHEIN · laisse le robot SHEIN ouvert.')
    await pause(Date.now()-started<30000?3000:15000,signal)
  }
}
