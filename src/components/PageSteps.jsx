import {Children,useEffect,useRef} from 'react'

// Onglets d'une page. Sur téléphone, celui qui est ouvert est amené au milieu : on voit toujours où on est.
export default function PageSteps({label,className='',children}){
  const nav=useRef(null),open=Children.toArray(children).findIndex(c=>c.props?.['aria-current'])
  useEffect(()=>{
    const bar=nav.current,tab=bar?.querySelector('[aria-current]')
    if(tab&&bar.scrollWidth>bar.clientWidth)bar.scrollLeft=tab.offsetLeft-bar.offsetLeft-(bar.clientWidth-tab.offsetWidth)/2
  },[open])
  return <nav ref={nav} aria-label={label} className={'page-steps '+className}>{children}</nav>
}
