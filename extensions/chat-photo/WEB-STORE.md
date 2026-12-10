# Publier l'extension sur le Chrome Web Store (non répertoriée)

But : l'extension se met à jour toute seule chez Alicia. Il n'y a plus de ZIP à extraire.

## Ce que tu fais (une seule fois)

1. Ouvre https://chrome.google.com/webstore/devconsole avec le compte Google qui gérera l'extension.
   Google demande des frais d'inscription uniques de 5 $.
2. Clique sur « Nouvel élément ». Envoie `dist/downloads/extension-photos-chatgpt.zip`.
   Ce fichier est produit par `npm run build`, et on le télécharge aussi depuis Stock Vinted.
3. Remplis la fiche avec les textes ci-dessous.
4. Dans « Distribution », choisis **Non répertoriée** : seules les personnes qui ont le lien peuvent l'installer.
5. Envoie la fiche en examen. Google répond en général en quelques jours.
6. Une fois l'extension acceptée, envoie-moi son lien. Je mettrai Stock Vinted à jour pour qu'il propose ce lien au lieu du ZIP.
7. Chez Alicia : retire l'extension chargée à la main et installe celle du Store depuis le lien.
   Les générations en cours se terminent avant ; en effet, chaque version garde ses propres données.

À chaque nouvelle version, je change le numéro dans `manifest.json`. Tu envoies alors le nouveau ZIP dans « Package » > « Importer un nouveau package ».

Risque : Google peut refuser une extension qui pilote ChatGPT. Dans ce cas, rien ne change : l'installation par ZIP continue de marcher.

## Textes de la fiche

**Nom** : Stock Vinted – Photos dans ChatGPT

**Résumé (132 caractères max)** : Enchaîne les générations de photos dans ChatGPT pour Stock Vinted et dépose les images sur la fiche de chaque robe.

**Description** :
Outil interne de l'équipe Stock Vinted.
Depuis la page « Articles à préparer », l'extension ouvre un chat ChatGPT par article. Elle y joint le fond du compte et les photos de l'article, puis écrit le prompt du compte et envoie la demande.
Quand les images sont prêtes, elle les dépose sur la fiche de l'article dans Stock Vinted et ferme le chat.
Plusieurs chats travaillent en parallèle : les articles suivants attendent leur tour.
Nécessite un compte Stock Vinted et un compte ChatGPT.

**Catégorie** : Productivité (Outils)

**Objectif unique** : Préparer dans ChatGPT les photos des articles de Stock Vinted, puis les déposer sur leur fiche.

**Justification des autorisations**
- `storage` : garder l'état des générations en cours pour reprendre un dépôt interrompu.
- `scripting` : réattacher le suivi à un chat ChatGPT déjà ouvert après une mise à jour ou une reprise.
- Accès à `https://chatgpt.com/*` : écrire le prompt, joindre les photos et lire les images générées.
- Accès à `https://*.oaiusercontent.com/*` : télécharger les images générées en pleine résolution.
- Script sur `https://vinted-stock.vercel.app/*` : recevoir les demandes de Stock Vinted et lui renvoyer les images.

**Code distant** : Non, tout le code est dans le paquet.

**Données (onglet Confidentialité)** :
- Cocher « Contenu du site Web » : prompts, photos et images générées.
- Déclarer que les données ne sont ni vendues, ni utilisées pour autre chose que l'objectif unique, ni utilisées pour évaluer un crédit.

**Règles de confidentialité (URL)** : https://vinted-stock.vercel.app/confidentialite-extension-photos.html

**Icône** : `icons/icon-128.png`
**Capture d'écran** : il en faut au moins une (1280×800). Prends la page « Articles à préparer » pendant une génération.
