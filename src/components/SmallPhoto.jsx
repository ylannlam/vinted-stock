import {useState} from 'react'
import {photoLoaded,photoPlaced,smallPhoto} from '../lib/smallPhoto'

// The light version first; the original if it is missing, then the caller's own handling.
export default function SmallPhoto({src,onError,onLoad,...props}){
  const [failed,setFailed]=useState('')
  const light=smallPhoto(src),shown=failed===light?src:light
  return <img loading="lazy" decoding="async" {...props} ref={photoPlaced} src={shown} onLoad={e=>{photoLoaded(e.currentTarget);onLoad?.(e)}} onError={e=>{if(shown!==src)setFailed(light);else onError?.(e)}}/>
}
