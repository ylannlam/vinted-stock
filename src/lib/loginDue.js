// Le journal des connexions garde une entrée par personne et par appareil toutes les 12 h.
const every = 12 * 3600000
export function loginDue(userId, now = Date.now(), store = globalThis.localStorage) {
  const key = 'login-log:' + userId
  try {
    if (now - Number(store.getItem(key)) < every) return false
    store.setItem(key, String(now))
  } catch { /* mémoire du navigateur fermée : la connexion est notée */ }
  return true
}
