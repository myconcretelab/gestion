# Stripe Connect pour les règlements des clients SaaS

Chaque organisation peut associer un compte Stripe existant ou en créer un via l’autorisation OAuth Stripe Connect. Seul le propriétaire authentifié peut lancer, remplacer ou retirer la connexion. L’application conserve l’identifiant `acct_…`, le mode et l’état d’activation ; elle ne conserve pas de clé secrète ni de jeton OAuth du client.

Les paiements de réservation utilisent des **direct charges** : Checkout, PaymentIntent et fonds sont sur le compte Stripe de l’organisation. Aucune commission de plateforme n’est ajoutée. La facturation de l’abonnement Gestion (`STRIPE_*`) reste indépendante des paiements de réservation (`BOOKING_STRIPE_*`).

## Configuration de la plateforme

1. Activer Stripe Connect et l’autorisation OAuth dans le Dashboard de la plateforme Stripe. Récupérer le `client_id` du bon mode (test ou réel).
2. Autoriser exactement l’URI de retour `${APP_PUBLIC_URL}/api/settings/stripe-connect/callback` dans les paramètres OAuth Stripe. `APP_PUBLIC_URL` doit être l’origine HTTPS publique de l’application en production.
3. Créer une destination **Connect webhook** vers `${APP_PUBLIC_URL}/api/booked/webhook/stripe`, pour les événements `account.updated`, `account.application.deauthorized`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` et `charge.refunded`. Copier son secret de signature.
4. Renseigner dans un fichier d’environnement non versionné de mode `600` :

   ```dotenv
   BOOKING_STRIPE_MODE=test
   BOOKING_STRIPE_RETURN_URL=https://votre-domaine/confirmation-reservation/
   BOOKING_STRIPE_CONNECT_SECRET_KEY=sk_test_...
   BOOKING_STRIPE_CONNECT_CLIENT_ID=ca_...
   BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET=whsec_...
   ```

   En production, utiliser `BOOKING_STRIPE_MODE=live`, la clé Connect `sk_live_…`, un `client_id` réel et le secret du webhook réel. La clé `BOOKING_STRIPE_CONNECT_SECRET_KEY` appartient à la plateforme Connect et **pas** aux comptes des clients. Les anciens champs `BOOKING_STRIPE_SECRET_KEY`, `BOOKING_STRIPE_ORGANIZATION_ID`, `BOOKING_STRIPE_ACCOUNT_ID` et `BOOKING_STRIPE_WEBHOOK_SECRET` restent réservés au marchand historique ; ils ne sont pas nécessaires pour les nouveaux clients Connect.

5. Appliquer la migration Prisma avant de démarrer la version correspondante. Ne pas lancer de seed ni de reset en production.

## Recette

En mode test, connecter deux organisations à deux comptes de test distincts. Vérifier que le statut « Paiements activés » apparaît après validation Stripe, qu’un lien de paiement de chaque organisation ouvre Checkout sur son compte, que le webhook signé confirme uniquement le bon paiement, puis qu’un remboursement est reflété dans le suivi. Un lien créé avant un changement de compte ne doit plus créer de Checkout. Vérifier aussi le refus d’un même compte Stripe dans deux organisations et le refus de déconnecter pendant un paiement en cours.

L’application attend le webhook `account.updated` pour actualiser l’état du compte après l’onboarding. Une désautorisation depuis Stripe retire la connexion. En cas de webhook manquant, les paiements déjà ouverts sont rapprochés par le worker tant que l’accès Stripe reste actif ; la destination Connect reste nécessaire pour les remboursements et l’activation rapide.

Stripe recommande actuellement Connect Onboarding pour les nouvelles plateformes Connect. L’autorisation OAuth est ici utilisée pour permettre à un client de choisir **un compte Stripe déjà existant** ; cette fonctionnalité doit être activée dans les réglages Stripe de la plateforme. Références : [OAuth des comptes Standard](https://docs.stripe.com/connect/oauth-standard-accounts), [direct charges](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted), [webhooks Connect](https://docs.stripe.com/connect/webhooks).
