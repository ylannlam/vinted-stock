import {authenticatedFetch} from './api'
export async function logisticsRequest(params={},body,signal){
  const query=new URLSearchParams({scope:'logistique',...params})
  const response=await authenticatedFetch('/api/sales?'+query,{method:body?'POST':'GET',signal,...(body&&{body:JSON.stringify(body)})})
  const data=await response.json()
  if(!response.ok)throw new Error(data.error||'Le suivi des colis est indisponible.')
  return data
}
