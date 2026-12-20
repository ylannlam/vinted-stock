import {catalogRequest} from './api'
import {requestPhotoExtension} from './chatPhotoExtension'

// Stopping the photo generation. The extension keeps its queue even when the page shows another account or another tab:
// the robes it accepted are remembered here, outside the screen, until it says they have left or failed.
const accepted=new Set(),launches=new Set()
export const noteAccepted=id=>{accepted.delete(id);accepted.add(id)}
export const acceptedIds=()=>[...accepted]
// states: a status answer of the extension. Once a robe is no longer waiting, there is nothing left to stop for it.
export function forgetFinished(states){for(const id of accepted)if(states[id]&&states[id].state!=='running')accepted.delete(id)}
export function trackLaunch(promise){launches.add(promise);promise.catch(()=>{}).finally(()=>launches.delete(promise));return promise}

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
// Takes back every robe whose message has not left. « reset » on a robe already sent would lose its chat and allow a
// second generation: its state is read again just before, and the extension itself refuses while a message is leaving.
// That robe is looked at again: if its message finally did not leave, it must not start over by itself.
async function takeBack(ids,wait){
  const left=new Set([...accepted,...ids]),stopped=[]
  for(let turn=0;turn<20&&left.size;turn++){
    if(turn)await wait(3000)
    const list=[...left]
    for(let i=0;i<list.length;i+=100){
      const part=list.slice(i,i+100),states=await requestPhotoExtension({action:'status',ids:part})
      for(const id of part)if(states[id]?.state!=='running')left.delete(id)
    }
    // Last robes first: freeing the one being prepared would open a tab for the next one.
    for(const id of [...left].reverse()){
      const now=(await requestPhotoExtension({action:'status',ids:[id]}))[id]
      if(now?.state!=='running'){left.delete(id);continue}
      try{await requestPhotoExtension({action:'reset',id})}catch{continue}
      left.delete(id);accepted.delete(id);stopped.push(id)
    }
  }
  return stopped
}
let current=null
export function stopQueue(ids=[],{wait=pause}={}){
  current||=(async()=>{
    const stopped=await takeBack(ids,wait)
    // A robe handed over at the very moment of the stop reaches the extension just after the first pass.
    if(launches.size){await Promise.allSettled([...launches]);stopped.push(...await takeBack(ids,wait))}
    return [...new Set(stopped)]
  })().finally(()=>{current=null})
  return current
}

// Stop asked from a phone or another computer. No clock is compared: the request seen at the first reading is the
// baseline, only a later one counts.
let seen
export const knownStop=at=>{seen=at||null}
export function newStop(at){
  if(seen===undefined){seen=at||null;return false}
  if(!at||at===seen)return false
  seen=at
  return true
}
export const readOrders=()=>Promise.resolve().then(()=>catalogRequest('GET',undefined,'?view=photo-chain&light=1'))
export const confirmStop=at=>Promise.resolve().then(()=>catalogRequest('POST',{action:'photo-chain-stop',ack:at})).catch(()=>{})

// The screen reads the requests itself. When it is closed while the queue goes on, this watch takes over.
let screens=0,timer=null
export function screenFollows(){screens++;return ()=>{screens--}}
export function watchStop(every=20000){
  if(timer)return
  timer=setInterval(async()=>{
    if(screens)return
    try{
      if(accepted.size){
        const ids=acceptedIds().slice(0,100)
        forgetFinished(await requestPhotoExtension({action:'status',ids}))
      }
      if(!accepted.size&&!launches.size){clearInterval(timer);timer=null;return}
      const {stop_at:at}=await readOrders()
      if(newStop(at)){await stopQueue();await confirmStop(at)}
    }catch{/* Read again at the next turn. */}
  },every)
  timer.unref?.()
}
