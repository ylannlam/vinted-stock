import {authenticatedFetch} from './api'
import {noteParcel} from './viewCache'
export async function logisticsRequest(params={},body,signal){
  const query=new URLSearchParams({scope:'logistique',...params})
  let response
  // Même sans réponse, la pièce a pu être enregistrée. Le panier SHEIN, lui, garde son propre état à l'écran.
  try{response=await authenticatedFetch('/api/sales?'+query,{method:body?'POST':'GET',signal,...(body&&{body:JSON.stringify(body)})})}
  finally{if(body&&!/^cart_/.test(body.op))noteParcel()}
  const data=await response.json()
  if(!response.ok)throw new Error(data.error||'Le suivi des colis est indisponible.')
  return data
}
