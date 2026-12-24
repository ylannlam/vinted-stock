import {act} from '../lib/scalency'
import {uploadListingPhoto} from '../lib/api'
import {phonePhoto} from '../lib/phonePhoto'
import {movePhoto} from '../lib/photoOrder'
import PhotoOrderControls from './PhotoOrderControls'

// Photos d'un article réel : prises au téléphone, réduites, envoyées une par une, refusées si elles ont déjà servi.
export async function sendShot(file,draft,mark){
  try{
    const ready=await phonePhoto(file);mark({thumb:ready.thumb})
    const sent=await uploadListingPhoto(ready.file),{used}=await act('real-photo',{path:sent.path,draft})
    mark({...sent,wait:false,error:used?'Déjà utilisée dans « '+used+' »':''})
  }catch(e){mark({wait:false,error:e.message})}
}
export function ShotButtons({onFiles}){
  const files=e=>{onFiles([...e.target.files]);e.target.value=''}
  return <div className="ra-shoot"><label className="ra-camera"><input type="file" accept="image/*" capture="environment" onChange={files}/>Prendre une photo</label>
    <label className="ra-gallery"><input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={files}/>Choisir dans la galerie</label></div>
}
export function Shots({photos,onChange}){
  return photos.length>0&&<div className="sc-photos">{photos.map((p,i)=><div key={p.key} className={'sc-photo'+(p.error?' ra-refused':'')}><span className="sc-photo-frame">{p.thumb?<img src={p.thumb} alt={'Photo '+(i+1)}/>:<span className="ra-wait"/>}{i===0&&<small className="sc-photo-cover">Couverture</small>}</span>
    {p.wait&&<small role="status">Envoi…</small>}{p.error&&<small className="ra-why" role="alert">{p.error}</small>}
    <PhotoOrderControls className="sc-photo-actions" index={i} count={photos.length} onMove={to=>onChange(list=>movePhoto(list,i,to))} onRemove={()=>onChange(list=>list.filter(x=>x.key!==p.key))}/></div>)}</div>
}
