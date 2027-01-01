import {useEffect,useRef,useState} from 'react'

// Toutes les fenêtres du Stock : un titre, le contenu, un seul gros bouton. « accept » = un fichier peut être glissé n'importe où dedans.
export default function StockWindow({title,note,photo,wide,busy,keep,accept,dropText,onFile,onSubmit,onClose,action,children}){
  const box=useRef(null),[drag,setDrag]=useState(false),Body=onSubmit?'form':'div'
  useEffect(()=>{const el=box.current;el.showModal?.();return()=>el.close?.()},[])
  const leave=()=>{if(!busy)onClose()}
  const drop=onFile&&!busy?{
    onDragEnter:e=>{e.preventDefault();if([...e.dataTransfer.items].some(i=>i.type.startsWith(accept)))setDrag(true)},
    onDragOver:e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'},
    onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget))setDrag(false)},
    onDrop:e=>{e.preventDefault();setDrag(false);onFile(e.dataTransfer.files[0])}}:{}
  // « keep » : une saisie est commencée, un clic à côté ne la perd pas.
  return <dialog ref={box} className={'st-win'+(wide?' wide':'')} aria-label={title} onCancel={e=>{e.preventDefault();leave()}} onClick={e=>{if(e.target===e.currentTarget&&!keep)leave()}} {...drop}>
    <header>{photo&&<img src={photo} alt=""/>}<div><h2>{title}</h2>{note&&<p>{note}</p>}</div><button type="button" aria-label="Fermer" disabled={busy} onClick={leave}>✕</button></header>
    <Body className="st-win-body" onSubmit={onSubmit}><div className="st-win-in">{children}</div>{action&&<footer>{action}</footer>}</Body>
    {drag&&<div className="st-win-drop" aria-hidden="true">{dropText}</div>}
  </dialog>
}

export const SIZES=['XS','S','M','L','XL','XXL']
export const noSizes=()=>Object.fromEntries(SIZES.map(s=>[s,0]))
// Une taille = une grande case : chaque clic en ajoute un, « − » en retire un.
export function SizeCounts({value,onChange}){
  const step=(size,by)=>onChange({...value,[size]:Math.max(0,value[size]+by)})
  return <div className="st-counts">{SIZES.map(size=><div key={size} className={value[size]?'on':''}>
    <button type="button" aria-label={'Un '+size+' de plus'} onClick={()=>step(size,1)}>{size}{value[size]>0&&<b>× {value[size]}</b>}</button>
    {value[size]>0&&<button type="button" className="less" aria-label={'Un '+size+' de moins'} onClick={()=>step(size,-1)}>−</button>}</div>)}</div>
}
export function SizePick({value,onChange}){
  return <div className="st-pills">{SIZES.map(s=><button key={s} type="button" aria-pressed={value===s} onClick={()=>onChange(s)}>{s}</button>)}</div>
}
export function PhotoPick({file,src,onFile}){
  const input=useRef(null),[view,setView]=useState(src||'')
  useEffect(()=>{if(!file){setView(src||'');return}const url=URL.createObjectURL(file);setView(url);return()=>URL.revokeObjectURL(url)},[file,src])
  return <><button type="button" className={'st-photo-pick'+(view?' full':'')} onClick={()=>input.current?.click()}>{view&&<img src={view} alt=""/>}<span>{view?'Changer la photo':'Choisir la photo'}</span></button>
    <input ref={input} type="file" accept="image/*" hidden onChange={e=>{onFile(e.target.files[0]);e.target.value=''}}/></>
}
// Choisir le PDF suffit : rien d'autre à confirmer.
export function LabelPick({busy,busyText,file,onFile}){
  const input=useRef(null)
  return <>{file&&!busy&&<button type="button" className="st-main" onClick={()=>onFile(file)}>Réessayer</button>}
    <button type="button" className={file&&!busy?'st-soft':'st-main'} disabled={busy} onClick={()=>input.current?.click()}>{busy?busyText:file?'Choisir un autre PDF':'Choisir le bordereau (PDF)'}</button>
    <input ref={input} type="file" accept="application/pdf" hidden onChange={e=>{onFile(e.target.files[0]);e.target.value=''}}/></>
}
