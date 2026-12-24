import {closeTab} from './diagnostics.mjs'
import {createOrderEngine,orderState} from './orders-engine.js'
import {readSheinOrders} from './orders-dom.js'

export const ordersInterval=60*60*1000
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
// La page « Suivre » n'affiche qu'un colis : chaque onglet « Colis 2, 3… » charge le sien. Seuls ces onglets sont cliqués.
const trackData=/\/order\/track\/get_track/
export async function readOtherParcels(page,wait=pause,patience=12000){
  const tabs=page.getByRole('tab',{name:/^\s*colis\s*\d+\s*$/i}),found=[]
  await tabs.first().waitFor({state:'visible',timeout:patience}).catch(()=>{})
  const count=Math.min(await tabs.count(),12)
  for(let k=0;k<count;k++){
    const tab=tabs.nth(k)
    if(await tab.getAttribute('aria-selected')==='true')continue
    const answer=page.waitForResponse(r=>trackData.test(new URL(r.url()).pathname),{timeout:patience}).then(r=>r.json()).catch(()=>null)
    if(!await tab.click({timeout:4000}).then(()=>true,()=>false))continue
    const info=(await answer)?.info
    if(info?.track_num)found.push(info)
    await wait(700)
  }
  return found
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
    read:async(_id,action='read')=>{
      const result=await read(action)
      if(action==='read'&&result?.kind==='detail')await samples().catch(()=>{})
      if(result?.kind!=='track'||!(result.expected>result.packages.length))return result
      const packages=await readOtherParcels(page,wait).catch(()=>[])
      if(!packages.length)return result
      const full=await read({packages})
      return full?.kind==='track'?full:result
    }})
  const close=async()=>{const tab=page;page=null;await closeTab(tab)}
  let needs=null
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
    needs=null
    if(!s.enabled){
      if(started&&now()-(s.pausedAt||0)<retryLater)return 'off'
      await store({...s,enabled:true,needsConnection:false,pausedAt:null,phase:'idle',runId:null})
    }
    const resumable=s.phase!=='blocked'||await unblock(s)
    started=true
    if(!resumable){needs=open()&&human.has(s.blockedCode)?s.blockedCode:null;return 'blocked'}
    for(;;){
      s=await state()
      if(finished(s)){await close();return 'idle'}
      const before=s.phase
      await engine.tick()
      s=await state()
      if(!s.enabled){await store({...s,pausedAt:now()});await close();return 'off'}
      if(s.phase==='blocked'){
        await store({...s,blockedAt:now()})
        needs=human.has(s.blockedCode)?s.blockedCode:null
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
  // Lecture demandée tout de suite (panier vidé, nouvelle vente) : la prochaine échéance est avancée.
  const soon=async()=>{const s=await state();if(finished(s))await store({...s,nextAt:0})}
  // Seule une lecture sans aucune commande en erreur compte : la commande illisible est peut-être celle qui vient d'être payée.
  const lastRead=async()=>(await state()).lastCleanAt||0
  return {turn,close,soon,lastRead,needs:()=>needs}
}
