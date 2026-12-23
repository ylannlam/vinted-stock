import {useEffect,useRef,useState} from 'react'
import {act} from '../lib/scalency'
import {uploadListingPhoto} from '../lib/api'
import {MAX_LISTING_PHOTOS} from '../lib/listingStudio'
import {listingColors} from '../lib/scalencyQuick'
import {parcelSizes,realConditions} from '../lib/realArticles'
import {phonePhoto} from '../lib/phonePhoto'
import {movePhoto} from '../lib/photoOrder'
import PhotoOrderControls from './PhotoOrderControls'
import '../scalency.css'
import './RealArticles.css'

const blank={what:'',brand:'',condition:'',size:'',price:'',colors:[],notes:'',parcel:'Petit',location:''}
const sizes=['XS','S','M','L','XL','XXL'],store='real-ajout'
// Le téléphone ferme parfois la page pendant que l'appareil photo est ouvert : la saisie est retrouvée au retour.
function saved(){
  try{const s=JSON.parse(sessionStorage.getItem(store));if(s?.id&&Array.isArray(s.photos))return {id:s.id,form:{...blank,...s.form},photos:s.photos}}catch{/* saisie neuve */}
  return {id:crypto.randomUUID(),form:blank,photos:[]}
}
function useHomeIcon(){
  useEffect(()=>{
    const tags=[['link',{rel:'manifest',href:'/ajout.webmanifest'}],['link',{rel:'apple-touch-icon',href:'/ajout-192.png'}],['meta',{name:'apple-mobile-web-app-title',content:'Ajout article'}]]
      .map(([name,attributes])=>{const tag=document.createElement(name);Object.entries(attributes).forEach(([k,v])=>tag.setAttribute(k,v));document.head.append(tag);return tag})
    const old=document.querySelector('link[rel="apple-touch-icon"][href="/favicon.svg"]');old?.remove()
    return ()=>{tags.forEach(tag=>tag.remove());if(old)document.head.append(old)}
  },[])
}
function Pick({label,values,value,onPick,multiple}){
  const on=v=>multiple?value.includes(v.id):value===v.id
  return <fieldset className="ra-pick"><legend>{label}</legend><div>{values.map(v=><button key={v.id} type="button" aria-pressed={on(v)} onClick={()=>onPick(v.id)}>{v.title}</button>)}</div></fieldset>
}
const named=list=>list.map(v=>({id:v,title:v}))

export default function RealQuickAdd(){
  const [entry,setEntry]=useState(saved),[busy,setBusy]=useState(''),[error,setError]=useState(''),[added,setAdded]=useState(null),[count,setCount]=useState(0)
  const {id,form,photos}=entry,top=useRef(null),chain=useRef(Promise.resolve()),current=useRef(id),gate=useRef(false)
  current.current=id
  useHomeIcon()
  useEffect(()=>{try{sessionStorage.setItem(store,JSON.stringify({id,form,photos:photos.filter(p=>p.path&&!p.error)}))}catch{/* mémoire pleine : la saisie reste à l'écran */}},[id,form,photos])
  const set=(key,value)=>setEntry(e=>({...e,form:{...e.form,[key]:value}}))
  const setPhotos=change=>setEntry(e=>({...e,photos:change(e.photos)}))
  const mark=(owner,key,patch)=>setEntry(e=>e.id===owner?{...e,photos:e.photos.map(p=>p.key===key?{...p,...patch}:p)}:e)
  function add(files){
    setError('');setAdded(null)
    const room=MAX_LISTING_PHOTOS-photos.length
    if(files.length>room)setError('Maximum '+MAX_LISTING_PHOTOS+' photos par article.')
    for(const file of files.slice(0,room)){
      const key=crypto.randomUUID(),owner=id
      setPhotos(list=>[...list,{key,wait:true}])
      // Une par une : plusieurs photos ouvertes ensemble saturent un téléphone.
      chain.current=chain.current.then(async()=>{
        if(current.current!==owner)return
        try{
          const ready=await phonePhoto(file);mark(owner,key,{thumb:ready.thumb})
          const sent=await uploadListingPhoto(ready.file),{used}=await act('real-photo',{path:sent.path,draft:owner})
          mark(owner,key,{...sent,wait:false,error:used?'Déjà utilisée dans « '+used+' »':''})
        }catch(e){mark(owner,key,{wait:false,error:e.message})}
      })
    }
  }
  const waiting=photos.some(p=>p.wait),wrong=photos.filter(p=>p.error).length
  async function submit(event){
    event.preventDefault()
    if(gate.current||waiting||wrong||!photos.length)return
    if(!form.condition){setError('Choisis l’état réel de l’article.');return}
    gate.current=true;setBusy('Écriture de l’annonce…');setError('')
    try{
      const row=await act('real-create',{id,...form,color_ids:form.colors,photos:photos.map(({path,type,size})=>({path,type,size}))})
      setAdded(row);setCount(n=>n+1);setEntry({id:crypto.randomUUID(),form:{...blank,parcel:form.parcel},photos:[]})
      top.current?.scrollIntoView({block:'start'})
    }catch(e){setError(e.message)}finally{gate.current=false;setBusy('')}
  }
  const pickColor=c=>set('colors',form.colors.includes(c)?form.colors.filter(x=>x!==c):[...form.colors,c].slice(-2))
  const files=e=>{add([...e.target.files]);e.target.value=''}
  return <main className="sc-work ra ra-quick" ref={top}><header><h1>Nouvel article</h1><p>Il part dans ta réserve. Tu choisis le compte plus tard.</p></header>
    {added&&<p className="sc-success" role="status"><b>{added.fields.title}</b> est dans ta réserve{count>1?' ('+count+' ajoutés)':''}. {added.ready?'Il est prêt à partir.':<>Il manque : {(added.missing||[]).join(', ')}. <a href={'#comptes/articles?article='+added.id}>Compléter</a></>}</p>}
    <form className="sc-panel" onSubmit={submit}><fieldset disabled={!!busy}>
      <div className="ra-shoot"><label className="ra-camera"><input type="file" accept="image/*" capture="environment" onChange={files}/>Prendre une photo</label>
        <label className="ra-gallery"><input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={files}/>Choisir dans la galerie</label></div>
      {photos.length>0&&<><div className="sc-photos">{photos.map((p,i)=><div key={p.key} className={'sc-photo'+(p.error?' ra-refused':'')}><span className="sc-photo-frame">{p.thumb?<img src={p.thumb} alt={'Photo '+(i+1)}/>:<span className="ra-wait"/>}{i===0&&<small className="sc-photo-cover">Couverture</small>}</span>
        {p.wait&&<small role="status">Envoi…</small>}{p.error&&<small className="ra-why" role="alert">{p.error}</small>}
        <PhotoOrderControls className="sc-photo-actions" index={i} count={photos.length} onMove={to=>setPhotos(list=>movePhoto(list,i,to))} onRemove={()=>setPhotos(list=>list.filter(x=>x.key!==p.key))}/></div>)}</div></>}
      <label className="sc-field"><span>C’est quoi ?</span><input required minLength={3} maxLength={80} value={form.what} onChange={e=>set('what',e.target.value)} placeholder="Robe longue fleurie" enterKeyHint="next"/></label>
      <label className="sc-field"><span>Prix (€)</span><input required type="number" min=".5" max="99999" step=".01" inputMode="decimal" value={form.price} onChange={e=>set('price',e.target.value)}/></label>
      <Pick label="État réel" values={named(realConditions)} value={form.condition} onPick={v=>set('condition',v)}/>
      <Pick label="Taille" values={named(sizes)} value={form.size} onPick={v=>set('size',form.size===v?'':v)}/>
      <label className="sc-field"><span>Autre taille (vide si l’article n’en a pas)</span><input maxLength={80} value={form.size} onChange={e=>set('size',e.target.value)}/></label>
      <Pick label="Couleur (2 au maximum)" multiple values={listingColors} value={form.colors} onPick={pickColor}/>
      <label className="sc-field"><span>Marque écrite sur l’étiquette</span><input maxLength={50} value={form.brand} onChange={e=>set('brand',e.target.value)} placeholder="Vide = sans marque"/></label>
      <Pick label="Taille du colis" values={named(parcelSizes)} value={form.parcel} onPick={v=>set('parcel',v)}/>
      <label className="sc-field"><span>Détails à dire à l’acheteur (défaut, mesures…)</span><textarea rows={3} maxLength={600} value={form.notes} onChange={e=>set('notes',e.target.value)} placeholder="Portée deux fois, petite trace à l’intérieur"/></label>
      <label className="sc-field"><span>Où est-il rangé chez toi ? (facultatif)</span><input maxLength={120} value={form.location} onChange={e=>set('location',e.target.value)} placeholder="B12"/></label>
      {error&&<p className="sc-error" role="alert">{error}</p>}
      {wrong>0&&<p className="sc-error" role="status">Retire {wrong>1?'les '+wrong+' photos refusées':'la photo refusée'} pour continuer.</p>}
      <button className="sc-primary ra-next" disabled={!photos.length||waiting||wrong>0}>{busy||(waiting?'Envoi des photos…':'Ajouter et passer au suivant')}</button>
      {!photos.length&&<p className="ra-note">Commence par au moins une photo.</p>}
    </fieldset></form>
    <p className="ra-note"><a href="#comptes/articles">Voir ma réserve</a></p>
    <details className="ra-note"><summary>Mettre cette page sur l’écran d’accueil</summary><p>iPhone : bouton Partager de Safari, puis « Sur l’écran d’accueil ».</p><p>Android : menu ⋮ de Chrome, puis « Ajouter à l’écran d’accueil ».</p></details>
  </main>
}
