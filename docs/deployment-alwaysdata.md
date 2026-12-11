# Déploiement spécifique Alwaysdata

Cette documentation est propre à l'installation historique et n'est pas la procédure générique distribuée. Les hôtes, comptes, chemins et jetons restent dans les fichiers locaux non versionnés et dans les consignes d'exploitation de cette installation.

Utiliser le script `update` uniquement depuis le serveur cible ou son wrapper local autorisé. Avant toute migration : contrôler l'arbre distant, réaliser une sauvegarde récupérable, exécuter la mise à jour complète, puis vérifier la révision, `/api/health` et les pages modifiées. Ne jamais lancer de reset ou de seed.

## Démarrage sans lanceurs npm permanents

Dans la configuration du site Node.js, utiliser la commande **`node dist/index.js`** et le **répertoire de travail `server/` de l'installation**. Le chemin du répertoire doit être renseigné selon les conventions Alwaysdata, relativement au répertoire du compte ou en chemin absolu.

Sur l'installation historique, la commande appliquée le 5 novembre 2026 est **`node --max-old-space-size=192 --max-semi-space-size=4 dist/index.js`**. Ces limites concernent le serveur en fonctionnement, pas les compilateurs. Elles déclenchent le nettoyage mémoire avant la limite de l'hébergement : le plafond de 512 Mio ne prévenait pas les arrêts du processus pendant un recalcul complet des rapports. Revalider cette capacité si le volume ou les traitements évoluent.

Le précédent réglage de 128 Mio, validé le 31 octobre avec 6 384 opérations, est devenu insuffisant avec l'application complète et 7 787 opérations : le passage d'un rapport de nuitées à « prêt » atteint la limite du heap et interrompt le processus, produisant une erreur HTTP 502. Le réglage de 192 Mio a été vérifié sur les données réelles avec trois cycles successifs de lecture, passage à « prêt », sérialisation de la réponse et lecture du registre ; les écritures des simulations ont été annulées par rollback. Le maximum de mémoire résidente observé est de 557 Mio. Pour mesurer cette capacité, charger aussi `server/dist/app.js` : importer uniquement le service de rapports sous-estime la mémoire occupée par l'application.

Ce démarrage conserve le répertoire utilisé par `npm run start -w server`, ainsi que la résolution des fichiers d'environnement, des données, des modèles PDF et du client compilé. La version de Node.js et l'environnement du site restent ceux configurés sur l'hébergement. Les commandes npm du dépôt restent disponibles pour le développement et les opérations ponctuelles.

Éviter `npm run start` comme commande permanente de l'hébergeur : le script racine lance un second npm dans le workspace serveur et conserve deux processus npm, en plus du serveur et de leurs shells. Le démarrage direct supprime ces intermédiaires ; il ne modifie pas les tâches planifiées Smart Life et iCal ni les automatismes internes.

Avant de changer la configuration, vérifier le fichier compilé avec `node --check server/dist/index.js` depuis la racine de l'installation et relever les processus du site. Après le redémarrage Alwaysdata, vérifier `/api/health`, une page authentifiée, le prochain appel automatique et la présence d'un seul processus Node pour ce site, sans lanceur npm. Comparer la mémoire après stabilisation ; la somme des RSS peut compter plusieurs fois les pages partagées.

Le délai d'inactivité du site ne suffit pas à économiser la mémoire tant qu'une tâche appelle son API plus fréquemment que ce délai. Ne pas désactiver ces appels pour provoquer une mise en veille sans préserver les fonctions qu'ils assurent.

## Mémoire pendant la compilation

Le script `./update` construit successivement le workspace partagé, le client et le serveur. Il fixe le plafond du tas JavaScript à **640 Mio** pour le client et à **912 Mio** pour la compilation TypeScript complète du serveur. Le script lance directement le compilateur serveur, avec une jeune génération limitée à 1 Mio, pour limiter la mémoire résidente. Les modes complet et léger utilisent la même procédure de compilation et vérifient les types.

Ces valeurs sont versionnées dans le script, indépendamment du `NODE_OPTIONS` global utilisé par les commandes auxiliaires. Elles peuvent être ajustées dans la configuration privée avec `CLIENT_BUILD_HEAP_MB` et `SERVER_BUILD_HEAP_MB` (entiers positifs), après vérification des ressources de l’hébergement. Ne pas augmenter globalement `NODE_OPTIONS` pour résoudre une erreur du seul serveur : cela peut faire dépasser à Vite la limite mémoire du processus.

Valeurs vérifiées sur Alwaysdata le 24 octobre 2026 : Vite réussit à 768 Mio ; la compilation complète du serveur réussit à 832 Mio, avec un maximum de mémoire résidente observé de 998 460 Kio. Un heap serveur de 768 Mio échoue ; un plafond global de 1152 Mio provoque l’arrêt de Vite par l’hébergement. Une croissance future du projet peut nécessiter une nouvelle mesure ou une compilation sur une machine plus dotée.

Le 2 novembre 2026, après l’ajout du registre des séjours, la compilation serveur atteint la limite du heap à 832 Mio ; à 960 Mio, l’hébergeur arrête le processus. Le lancement direct à 896 Mio avec `--max-semi-space-size=1` réussit sur les mêmes sources, avec vérification complète des types et génération des fichiers. Aucune étape de compilation n’est supprimée.

Le 11 décembre 2026, la compilation serveur atteint le plafond de 896 Mio. Sur Alwaysdata avec Node.js 24 et le client Prisma PostgreSQL, la compilation complète réussit à 912 Mio, avec un pic de mémoire résidente de 1 069 616 Kio. Une ancienne valeur de `SERVER_BUILD_HEAP_MB` dans la configuration privée reste prioritaire sur le nouveau plafond par défaut.

Le 31 octobre 2026, la compilation Vite a été arrêtée par l'hébergement à 640 Mio ; un essai à 512 Mio a atteint la limite du heap JavaScript. La reprise du déploiement a utilisé le client compilé et vérifié localement depuis les mêmes sources, transféré dans `client/dist/`. Le serveur a été compilé sur l'hébergement à 832 Mio. Les tests complets avaient réussi sur le serveur avant l'échec de Vite. La reprise a ensuite créé et vérifié une sauvegarde chiffrée (intégrité de l'archive et lecture du dump déchiffré avec `pg_restore --list`), appliqué les migrations et redémarré le site. Les empreintes de l'index et des fichiers client publiés ont été comparées à la compilation locale. Un échec de compilation ne dispense jamais de terminer ces étapes et de vérifier les pages authentifiées.
