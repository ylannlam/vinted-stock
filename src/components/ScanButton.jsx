import {useEffect,useRef,useState} from 'react'
import ResourceDialog from './ResourceDialog'

// Numéro de suivi lu avec l'appareil photo du téléphone. Les navigateurs sans lecteur de codes-barres gardent la saisie.
const wanted=['code_128','code_39','codabar','itf','qr_code','data_matrix','pdf417']
export const trackingFrom=raw=>{const code=String(raw||'').trim().toUpperCase();return /^[A-Z0-9-]{6,40}$/.test(code)&&/\d/.test(code)?code:''}
function Scanner({onCode,onClose}){
  const video=useRef(null),[error,setError]=useState('')
  useEffect(()=>{
    let live=true,stream,timer
    const stop=()=>{live=false;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop())}
    ;(async()=>{
      try{
        const known=await window.BarcodeDetector.getSupportedFormats(),reader=new window.BarcodeDetector({formats:wanted.filter(f=>known.includes(f))})
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})
        if(!live)return stop()
        video.current.srcObject=stream;await video.current.play()
        const look=async()=>{
          if(!live)return
          const found=(await reader.detect(video.current).catch(()=>[])).map(c=>trackingFrom(c.rawValue)).find(Boolean)
          if(found&&live){stop();onCode(found);return}
          timer=setTimeout(look,250)
        }
        look()
      }catch(e){if(live)setError(e.name==='NotAllowedError'?'Autorise l’appareil photo pour ce site, puis réessaie.':'L’appareil photo n’a pas pu s’ouvrir. Tape le numéro à la main.')}
    })()
    return stop
  },[])
  return <ResourceDialog title="Scanner le colis" onClose={onClose}>{error?<p role="alert">{error}</p>:<><video ref={video} className="log-scan" muted playsInline/><p>Vise le code-barres du suivi, sur l’étiquette du carton.</p></>}</ResourceDialog>
}
export default function ScanButton({onCode}){
  const [open,setOpen]=useState(false)
  if(typeof window==='undefined'||!('BarcodeDetector' in window)||!navigator.mediaDevices?.getUserMedia||!window.matchMedia?.('(pointer:coarse)').matches)return null
  return <><button type="button" onClick={()=>setOpen(true)}>Scanner avec l’appareil photo</button>
    {open&&<Scanner onClose={()=>setOpen(false)} onCode={code=>{setOpen(false);onCode(code)}}/>}</>
}
