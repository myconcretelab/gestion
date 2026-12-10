# Site de présentation Naho dans WordPress

Ce dossier contient le thème à blocs natifs `naho-blocks`, les quatre pages Gutenberg et un importeur WP-CLI. Aucun constructeur de pages tiers n'est nécessaire.

## Pages

- **Accueil** : import des calendriers iCal et suivi des réservations.
- **Le logiciel** : synchronisation, options, documents, paiements et interventions.
- **Tarifs** : prix, modules et quotas issus du catalogue de l’application.
- **Démo** : présentation de la démo et lien vers `https://app.naho-app.fr/demo`, qui reste interactive dans l'application existante.

## Installation locale

Créer dans Local un site WordPress vierge nommé « Naho Presentation ». Copier ou lier `naho-blocks` dans `wp-content/themes/`, puis activer le thème. Exécuter `wp eval-file /chemin/absolu/vers/wordpress/install-content.php` dans le contexte du site. L'importeur crée les pages, définit l'accueil, importe le logo et configure les permaliens. Les textes, colonnes, boutons et mises en page sont ensuite modifiables dans l'éditeur Gutenberg. Une seconde exécution ne remplace pas une page modifiée dans l'éditeur.

## Catalogue des forfaits

Le bloc Gutenberg **Forfaits Naho** lit `https://app.naho-app.fr/api/public/plans` côté serveur, sans identifiant. Le catalogue affiche les forfaits actifs ayant au moins un prix renseigné sur une périodicité active. Les forfaits historiques et pilotes provisoires sont exclus. Les prix, les modules et les quotas se modifient dans **Admin → Forfaits et quotas** de l’application. WordPress garde la réponse une minute en cache.

Pour tester avec une instance locale de l’application, définir `NAHO_PLANS_API_URL` dans le `wp-config.php` local, par exemple `define( 'NAHO_PLANS_API_URL', 'http://127.0.0.1:4000/api/public/plans' );`. Si WordPress utilise un cache de pages, exclure `/tarifs/` ou limiter sa durée pour que les modifications restent visibles rapidement.

## Publication

Préparer une installation WordPress de production **séparée** de l'application Node.js. Le domaine `naho-app.fr` et `www.naho-app.fr` devront pointer vers ce WordPress une fois les quatre pages et leurs liens testés sur l'URL de préproduction. `app.naho-app.fr` doit continuer à pointer vers l'application Node.js pour la connexion et la démo interactive. Avant de modifier le routage public, vérifier également les anciens liens `/demo` et `/decouvrir`, les certificats HTTPS et la possibilité de revenir à l'ancien site.

Les identifiants WordPress et les fichiers de configuration propres à une installation ne doivent pas être versionnés dans ce dépôt.

## Édition courante

Dans WordPress, ouvrir **Pages** pour modifier les textes, colonnes et boutons de chaque page. **Apparence → Éditeur** permet de modifier l'en-tête, le pied de page, la navigation, les couleurs et la typographie. Les modifications de contenu sont publiées par WordPress sans rebuild de l'application Node.js. Le logo et les polices sont hébergés avec le thème ; les éléments interactifs de la démo restent dans React.
