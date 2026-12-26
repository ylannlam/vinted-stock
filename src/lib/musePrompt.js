// Muse Image fait une image par demande. La consigne du compte, écrite pour livrer la face et le dos ensemble,
// est donc précédée de la vue voulue. Texte validé à l'essai du 26/12/2026 (10 images). Un rappel est ajouté
// à la fin pour les selfies au miroir : placé en tête, il était ignoré (dos rendu de profil, joue visible).
export const MUSE_VIEWS=['front','back']
export const MUSE_SIZE='1024x1536'
const names={front:'la vue de FACE (image 1)',back:'la vue de DOS (image 2)'}

export const museAccountText=(resources={})=>[resources.front,resources.back].map(t=>String(t||'').trim()).filter(Boolean).join('\n\n')
// Une personne porte le vêtement (selfie au miroir) ou il est posé à plat : le rappel sur la mannequin
// n'est jamais envoyé à un compte « à plat », pour ne pas y faire apparaître quelqu'un.
export const museWorn=text=>!/à plat/i.test(text)&&/selfie|miroir|téléphone/i.test(text)
const reminders={
  front:['Le téléphone cache tout le visage : ni œil, ni joue, ni oreille visibles.'],
  back:['Cadrage de dos : la mannequin tourne le dos à l’objectif. On voit ses deux épaules, ses deux omoplates et toute la largeur du dos du vêtement, du col jusqu’à l’ourlet. On ne voit ni sa poitrine ni son ventre. Une vue de profil est une erreur.',
    'Ses cheveux sont ramenés devant une épaule : le dos du vêtement est entièrement dégagé.',
    'Elle tient le téléphone au niveau de sa tête, tournée par-dessus l’épaule : le téléphone cache tout le visage, joue et oreille comprises.'],
}

// Robe sans photo de dos sur SHEIN (cas fréquent) : comme avec ChatGPT, le dos est déduit de la face, sans rien inventer de voyant.
const guessedBack='Aucune photo de dos n’existe pour ce vêtement : montre au dos exactement le même vêtement que sur la photo de face (même tissu, même couleur, même longueur, mêmes manches ou bretelles), avec le dos le plus simple et le plus probable pour ce modèle. N’invente ni motif, ni découpe, ni nœud, ni laçage, ni fermeture voyante.'
export function musePrompt(resources,view,{checked=true,back=true}={}){
  const text=museAccountText(resources)
  if(!text||!names[view])return ''
  const final=[...(museWorn(text)?reminders[view]:[]),...(!back&&view==='back'?[guessedBack]:[])]
  return [
    'IMPORTANT : dans cette demande, livre UNE SEULE image : '+names[view]+'. L’autre vue est demandée séparément.',
    'Images jointes, dans l’ordre : 1 = référence du décor (et de la mannequin s’il y en a une) ; 2 = vêtement de face'+(!back?'. Aucune photo de dos n’est disponible.':' ; 3 = '+
      (checked?'vêtement de dos.':'autre photo du même vêtement, dont la vue n’a pas été vérifiée : sers-t’en pour le dos seulement si elle montre vraiment le dos.')),
    '',
    text,
    ...(final.length?['','RAPPEL FINAL POUR CETTE IMAGE — il remplace toute consigne contraire plus haut :',...final.map(line=>'- '+line)]:[]),
  ].join('\n')
}
