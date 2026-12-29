// Le site lui-même n'a pas répondu (il redémarre, ou le PC est injoignable) : le relais rend une page d'erreur, sans message du site.
export const siteDown=(response,result)=>response.status>=500&&!result?.error
