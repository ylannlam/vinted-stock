import {useEffect,useRef} from 'react'
import '../clean.css'

// Menu « ⋯ » : les actions secondaires d'une ligne ou d'une page (refonte épurée : un seul bouton visible par ligne).
// Il se referme après un choix, sur un clic ailleurs ou avec Échap.
export default function MoreMenu({label='Autres actions',align='',children}){
  const box=useRef(null)
  useEffect(()=>{
    const close=e=>{const el=box.current;if(el?.open&&(e.type==='keydown'?e.key==='Escape':!el.contains(e.target)))el.open=false}
    document.addEventListener('pointerdown',close);document.addEventListener('keydown',close)
    return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close)}
  },[])
  return <details className={'cl-more'+(align?' '+align:'')} ref={box}><summary aria-label={label} title={label}><span aria-hidden="true">⋯</span></summary>
    <div className="cl-more-list" onClick={e=>{if(e.target.closest('button,a')&&box.current)box.current.open=false}}>{children}</div></details>
}
