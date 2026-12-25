// Une page qui s'installe sous son propre nom et sa propre icône (l'ajout rapide) met de côté la fiche d'installation
// et l'icône de l'appli principale (index.html) tant qu'elle est ouverte : le téléphone prend la première qu'il trouve.
// Rend la fonction qui remet tout en place.
export function ownHomeIcon(doc,tags){
  const main=[...doc.querySelectorAll('link[rel="manifest"],link[rel="apple-touch-icon"]')]
  main.forEach(tag=>tag.remove())
  const own=tags.map(([name,attributes])=>{const tag=doc.createElement(name);Object.entries(attributes).forEach(([k,v])=>tag.setAttribute(k,v));doc.head.append(tag);return tag})
  return ()=>{own.forEach(tag=>tag.remove());doc.head.append(...main)}
}
