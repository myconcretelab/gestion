# Administration de plateforme

Les propriétaires d’organisation ne deviennent jamais administrateurs de plateforme automatiquement. La commande cible exclusivement l’identifiant technique d’un utilisateur global existant ; une adresse e-mail seule n’est pas acceptée.

Lister les administrateurs actifs :

```bash
npm run platform-admin -w server -- list
```

Accorder le rôle, après validation explicite :

```bash
npm run platform-admin -w server -- grant --apply --user=ID_UTILISATEUR --actor=IDENTIFIANT_OPERATEUR --reason="Validation du pilote staging"
```

Retirer le rôle :

```bash
npm run platform-admin -w server -- revoke --apply --user=ID_UTILISATEUR --actor=IDENTIFIANT_OPERATEUR --reason="Fin du besoin d’administration"
```

Les commandes sont idempotentes. Chaque changement effectif produit une entrée dans `platform_administrator_events`. Les motifs ne doivent contenir aucun secret. Le staging ne doit recevoir son premier administrateur qu’après validation de l’utilisateur ; la production suit une validation séparée.

## Gestion des clients dans `/admin`

Un administrateur de plateforme connecté peut créer un client dans **Clients → Nouveau client**. L’opération crée atomiquement l’organisation, ses réglages, un premier propriétaire avec mot de passe, son rattachement et un abonnement au forfait actif choisi. Les modules locaux sont initialisés selon les modules inclus dans ce forfait. Une période d’essai de 0 à 90 jours peut être définie ; `0` crée un abonnement actif sans essai. Aucun paiement Stripe ni e-mail n’est envoyé par cette création.

La fiche client permet de modifier le nom interne et le slug, de changer le forfait et le statut de l’abonnement, de consulter les quotas, puis de créer, désactiver ou réactiver des utilisateurs. Un membre créé depuis cette fiche est en lecture seule et ne voit pas les montants ; le propriétaire peut ensuite régler ses droits détaillés dans **Paramètres → Utilisateurs**. Le dernier propriétaire actif ne peut pas être désactivé. Les créations et modifications sont journalisées dans `audit_logs`.

Le rôle de plateforme reste distinct du rôle de propriétaire. Les comptes d’administration doivent d’abord exister comme utilisateurs globaux avec un profil connecté ; la commande `grant` accepte leur identifiant technique, jamais une adresse e-mail seule. L’interface `/admin` ne crée pas ni ne promeut de super administrateur.
