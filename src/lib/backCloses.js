import {useEffect,useRef} from 'react'

// Phone « back » closes an open panel (a listing being edited) instead of leaving the page: opening it adds one
// history entry, closing it by its own button removes that entry, and « back » closes it.
export function useBackCloses(open,onBack){
  const openRef=useRef(open),skip=useRef(false),handler=useRef(onBack),scroll=useRef(0)
  openRef.current=open;handler.current=onBack
  useEffect(()=>{
    const back=()=>{
      if(skip.current){skip.current=false;return}
      if(openRef.current&&!window.history.state?.panelOpen){handler.current();requestAnimationFrame(()=>window.scrollTo(0,scroll.current))}
    }
    window.addEventListener('popstate',back)
    return ()=>window.removeEventListener('popstate',back)
  },[])
  return {
    opened(){scroll.current=window.scrollY;if(!window.history.state?.panelOpen)window.history.pushState({...(window.history.state||{}),panelOpen:true},'',window.location.href)},
    closed(){
      if(window.history.state?.panelOpen){skip.current=true;window.history.back()}
      requestAnimationFrame(()=>window.scrollTo(0,scroll.current))
    }
  }
}
