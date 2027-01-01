import {useEffect,useState} from 'react'
import {query} from './scalency'
import {readViewCache,viewCacheEpoch,writeViewCache} from './viewCache'

// Lectures seules : la page s'affiche sans les attendre, et une panne ne la bloque pas.
const readBoard=async()=>{const known=readViewCache(query,'shop-board');if(known)return known;const epoch=viewCacheEpoch(),value=await query('shop-board');writeViewCache(query,'shop-board',value,epoch);return value}
const readFacts=part=>part==='board'?readBoard():part==='health'?query('account-health',{quick:'1'}):query('cadence',{quick:'1'})
export function useAccountFacts(read=readFacts){
  const [found,setFound]=useState({})
  useEffect(()=>{
    let live=true
    for(const part of ['health','cadence','board'])Promise.resolve().then(()=>read(part)).then(value=>{if(live&&value)setFound(old=>({...old,[part]:value}))}).catch(()=>{})
    return()=>{live=false}
  },[])
  return found
}
