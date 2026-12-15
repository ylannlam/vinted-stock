import {createOrderEngine,orderState} from './orders-engine.js'
import {readSheinOrders} from './orders-dom.js'

export const ordersInterval=2.5*60*60*1000
const retryLater=30*60*1000,stateFile='commandes.json',human=new Set(['login_required','human_check'])
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
// Return facts shown by SHEIN on an order, kept on this PC only: no address, payment, name or cookie.
function returnFacts(){
  const info=globalThis.gbRawData?.orderInfo
  if(!info)return null
  const goods=(info.orderGoodsList||[]).filter(g=>['5','7','126','127'].includes(String(g.status))||g.refund_record_status_list?.length)
  if(!goods.length)return null
  return {ref:info.billno,history:info.newReturnRefundHistoryLink||null,
    goods:goods.map(g=>({id:g.id,status:g.status,return_flag:g.return_flag,records:g.refund_record_status_list,scene:g.refund_scene,type:g.refund_type,reason:g.refund_reason})),
    packages:(info.subOrderStatus||[]).map(p=>({state:p.packageState,title:p.package_title,effect:p.returnEffect,history:p.return_history_link,refund:p.refund_record_url_link}))}
}
// The orders are read in a tab of their own, in short turns between two product sheets. Read only: it opens the
// order list, the order pages and their tracking pages, and never clicks on a purchase, cancellation or return.
export function createOrdersReader({context,allowed,api,load,save,log=console.log,now=()=>Date.now(),wait=pause,interval=ordersInterval,step=1200}){
  let page=null,started=false
  const open=()=>page&&!page.isClosed()
  const read=async action=>{
    if(!open())return {error:'page_unavailable'}
    // A page still changing address has nothing to read yet: the engine asks again.
    return page.evaluate(readSheinOrders,action).catch(()=>({error:'page_unavailable'}))
  }
  const state=async()=>({...orderState(),enabled:true,...await load(stateFile)})
  const store=s=>save(stateFile,s)
  const go=async url=>{
    if(!allowed(url))throw Error('Adresse de commande refusée.')
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000}).catch(error=>{if(!open())throw error})
  }
  const samples=async()=>{
    const facts=await page.evaluate(returnFacts).catch(()=>null)
    if(!facts)return
    const known=await load('retours-lus.json')||{}
    known[facts.ref]={...facts,at:new Date(now()).toISOString()}
    await save('retours-lus.json',Object.fromEntries(Object.entries(known).slice(-60)))
  }
  const engine=createOrderEngine({interval,now,load:state,save:store,api,
    tab:async()=>open()?{status:await page.evaluate(()=>document.readyState).catch(()=>'loading')==='loading'?'loading':'complete'}:null,
    createTab:async()=>{page=await context().newPage();return 1},
    navigate:async(_id,url)=>go(url),
    read:async(_id,action='read')=>{const result=await read(action);if(action==='read'&&result?.kind==='detail')await samples().catch(()=>{});return result}})
  const close=async()=>{if(open())await page.close().catch(()=>{});page=null}
  const finished=s=>['done','partial'].includes(s.phase)&&s.nextAt>now()
  // SHEIN asks for a sign-in or a verification: the tab stays open for the user and nothing is clicked meanwhile.
  async function unblock(s){
    if(!human.has(s.blockedCode)||!open()){
      if(started&&now()-(s.blockedAt||0)<retryLater)return false
      await store({...s,phase:'idle',runId:null,outbox:null,pendingDetail:null,blockedAt:null,blockedCode:null,retryAt:0})
      return true
    }
    if(human.has((await read()).error))return false
    await go(s.target)
    await engine.command('resume')
    return true
  }
  async function turn(budget=45000){
    const end=now()+budget
    let s=await state()
    if(!s.enabled){
      if(started&&now()-(s.pausedAt||0)<retryLater)return 'off'
      await store({...s,enabled:true,needsConnection:false,pausedAt:null,phase:'idle',runId:null})
    }
    const resumable=s.phase!=='blocked'||await unblock(s)
    started=true
    if(!resumable)return 'blocked'
    for(;;){
      s=await state()
      if(finished(s)){await close();return 'idle'}
      const before=s.phase
      await engine.tick()
      s=await state()
      if(!s.enabled){await store({...s,pausedAt:now()});await close();return 'off'}
      if(s.phase==='blocked'){
        await store({...s,blockedAt:now()})
        log(s.blockedCode==='login_required'?'Commandes SHEIN : connecte-toi à ton compte SHEIN dans l’onglet ouvert par le robot. La lecture reprendra toute seule.':
          s.blockedCode==='human_check'?'Commandes SHEIN : termine la vérification dans l’onglet ouvert par le robot. La lecture reprendra toute seule.':'Commandes SHEIN : '+s.message)
        return 'blocked'
      }
      if(finished(s)){
        log('Commandes SHEIN : '+s.message)
        await close()
        return 'idle'
      }
      if(s.retryAt>now()){if(before!==s.phase||s.failures===1)log('Commandes SHEIN : '+s.message);return 'retry'}
      if(now()>=end)return 'busy'
      await wait(step)
    }
  }
  return {turn,close}
}
