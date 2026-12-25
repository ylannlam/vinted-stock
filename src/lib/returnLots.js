// Motifs et précisions relevés sur la page de retour SHEIN, avec leur texte exact.
export const returnReasons={
  'L’article est trop petit':['Poitrine','Hanches','Épaule','Taille','Taille recommandée par le système trop petite','Taille plus petite que la taille habituelle','Taille globale trop petite','Longueur trop courte'],
  'L’article est trop grand':['Taille globale trop grande','Taille','Hanches','Poitrine','Taille recommandée par le système trop grande','Taille plus grande que la taille habituelle','Longueur trop longue','Épaule'],
  'Plus besoin':[],
  'Le produit ne correspond pas à la description sur la page':['Le matériau ne correspond pas à la description','Différence de taille','Différence de couleur/style'],
}
export const defaultReason={reason:'L’article est trop petit',detail:'Poitrine',comment:'trop petit'}
export const lotStates={
  queued:{label:'En attente du robot',tone:'soon'},running:{label:'Le robot remplit la demande',tone:'soon'},
  checked:{label:'Essai réussi : rien n’a été envoyé',tone:'fine'},submitting:{label:'Envoi à SHEIN en cours de vérification',tone:'soon'},
  submitted:{label:'Retour accepté · bon d’envoi en attente',tone:'soon'},ready:{label:'Bon d’envoi prêt',tone:'fine'},
  deposited:{label:'Colis déposé',tone:'neutral'},review:{label:'Arrêté avant l’envoi',tone:'late'},
  uncertain:{label:'À vérifier sur SHEIN',tone:'late'},cancelled:{label:'Retour annulé',tone:'neutral'},
}
export const lotUnits=lot=>lot.items.reduce((n,i)=>n+i.units,0)
// Toujours l'historique des retours de la commande : l'ancienne adresse directe de l'étiquette (avec l'identifiant du retour)
// renvoie maintenant à la liste des commandes (vu le 25/12/2026). Sur cette page, « Détails » ouvre l'étiquette.
export const returnPage=ref=>'https://fr.shein.com/user/order_return/return_refund_list/'+encodeURIComponent(ref)
