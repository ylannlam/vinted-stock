import {useState,useEffect} from 'react'
import * as T from '../constants'
const routes={'colis-retours':T.TAB_PARCELS,alicia:T.TAB_ALICIA,comptes:T.TAB_COMPTES_VINTED,messages:T.TAB_AGENT,dressing:T.TAB_ADSPOWER,ylavint:T.TAB_COMPTES_VINTED,agent:T.TAB_COMPTES_VINTED,adspower:T.TAB_COMPTES_VINTED,annonces:T.TAB_LISTINGS,publication:T.TAB_PUBLICATION,accueil:T.TAB_HOME,ventes:T.TAB_SALES,catalogue:T.TAB_CATALOG,suggestions:T.TAB_SUGGESTIONS,concurrents:T.TAB_RIVALS,atelier:T.TAB_RESOURCES,budget:T.TAB_BUDGET,stock:T.TAB_TOUT,reception:T.TAB_A_RECEVOIR,expedition:T.TAB_A_ENVOYER,lots:T.TAB_A_ENVOYER_LOT,envoyes:T.TAB_ENVOYES,historique:T.TAB_HISTORY,outils:T.TAB_TOOLS,travail:T.TAB_WORKSPACE}
// « #ylavint/messagerie » : le segment après « / » est la rubrique de l'onglet.
// Un seul espace : un lien inconnu ou l'ancien « #espaces » ouvre l'accueil. Les anciennes rubriques de Préparation
// (« #alicia/annonces », « #alicia/suivi »…) répétaient d'autres pages : leurs liens ouvrent maintenant ces pages.
const moved={annonces:T.TAB_LISTINGS,planning:T.TAB_PUBLICATION,suivi:T.TAB_PUBLICATION,fonds:T.TAB_COMPTES_VINTED,colis:T.TAB_PARCELS}
function readRoute(){
 const [path,query='']=window.location.hash.slice(1).split('?')
 const [name,section]=path.split('/')
 const filters=Object.fromEntries(new URLSearchParams(query)),other=name==='alicia'&&moved[section]
 if(other)return {tab:other,filters:{...filters,...(section==='fonds'?{section}:section==='suivi'&&!filters.lot?{tab:'lots'}:{})}}
 return {tab:routes[name]||T.TAB_HOME,filters:{...filters,...(section?{section}:{})}}
}
export function useNavigation(capture){
 const [route,setRoute]=useState(()=>{
   const imported=capture(),requested=readRoute()
   return imported&&!window.location.hash?{tab:T.TAB_CATALOG,filters:{}}:requested
 })
 useEffect(()=>{const update=()=>setRoute(readRoute());window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update)},[])
 function navigate(value,filters={}){
   const tab=typeof value==='function'?value(route.tab):value
   const name=Object.keys(routes).find(k=>routes[k]===tab)||'accueil'
   const query=new URLSearchParams(filters).toString(),hash=`#${name}${query?'?'+query:''}`
   setRoute({tab,filters})
   if(window.location.hash!==hash)window.location.hash=hash
 }
 return [route.tab,navigate,route.filters]
}
