# Taxe de séjour au réel

La gestion dédiée s’active dans la fiche d’un gîte, rubrique Gestion → Fiscalité & banque. Sans configuration (`taxe_sejour_config = null`), les calculs historiques restent inchangés. La migration SQLite/PostgreSQL ajoute uniquement une colonne nullable, sans recalculer les réservations ou documents existants.

## Réglages du gîte

- Classement officiel : switch classé/non classé et nombre d’étoiles. Le classement active un tarif fixe ; un meublé non classé utilise le pourcentage et le plafond saisis.
- Inclusion : switch taxe comprise dans le prix annoncé/en supplément.
- Barème : tarif de base, taxes additionnelles (pourcentage du montant de base), TVA de l’hébergement pour reconstruire le prix HT proportionnel, collectivité et date d’application.
- Les tarifs sont saisis depuis le barème de la collectivité. Aucune grille locale ni classification officielle n’est déduite automatiquement. Un tarif fixe au réel n’est pas le régime fiscal de taxe au forfait, non pris en charge ici.
- La référence du portail de déclaration et la date de fin du classement se renseignent dans la fiche du gîte. La référence est reprise séparément dans les registres PDF et CSV et dans la synthèse CSV ; elle ne remplace pas le numéro d’enregistrement officiel. La date de classement est informative et ne modifie pas automatiquement le barème.

Le numéro d’enregistrement officiel et la référence facultative du récépissé de déclaration en mairie se renseignent aussi dans cette fiche. Les rapports reprennent ces informations automatiquement. La non-application de l’enregistrement exige une sélection explicite ; laisser le numéro vide conserve un état à compléter. Les anciennes valeurs propres à un rapport gardent leur priorité jusqu’au choix « Utiliser les informations de la fiche ». Les récépissés et références du portail ne renseignent jamais automatiquement le numéro officiel.

## Séjours et documents

Les réglages sont copiés dans `options.tourist_tax` et conservés avec le séjour. Les changements de barème n’altèrent pas les documents déjà enregistrés. Une reprise historique ou une actualisation de barème demande une action explicite dans le formulaire.

Dans **Paramètres → Hébergements → Canaux de réservation**, la fiche de chaque origine définit le collecteur prérempli (gestionnaire, plateforme ou à préciser) et la présentation du prix (taxe comprise, non comprise ou selon le gîte). Les barèmes, classements, tarifs, pourcentages, collectivités bénéficiaires et dates d’application se règlent dans chaque fiche de gîte, rubrique **Fiscalité & banque**.

Par défaut, le direct est collecté par le gestionnaire et reprend l’inclusion du gîte. Airbnb, Abritel, Booking.com et Gîtes de France sont préremplis avec collecte par la plateforme et prix hors taxe de séjour, pour éviter une seconde déduction sur les montants importés. Ces valeurs sont des conventions de saisie configurables, pas une preuve de collecte. Le catalogue des plateformes est commun avec les réglages de règlements ; une nouvelle plateforme apparaît avec un collecteur à préciser. Les règles sont propres à chaque organisation.

Les nouvelles réservations, imports CSV, Pump, iCal et What Today reprennent ces choix. Un changement d’origine actualise les champs automatiques ; un choix manuel reste prioritaire et une action permet de rétablir les règles de l’origine. Modifier les règles globales ne recalcule pas les séjours enregistrés. Les demandes publiques directes reprennent les mêmes règles et le barème du gîte ; les visiteurs ne peuvent pas soumettre de barème ou de collecteur alternatif.

La page globale propose une **reprise des réservations existantes**, par dates de première arrivée et éventuellement par gîte, avec aperçu du collecteur, de la taxe, de la part hébergement et du total avant/après. Elle utilise le barème actuel du gîte et exclut les séjours antérieurs à sa date d’application, les collecteurs non résolus, les réservations liées à un contrat ou une facture (y compris regroupée), et celles avec un lien de paiement actif ou un paiement en cours. Les exonérations sont conservées. Les choix manuels de collecte et de présentation du prix restent prioritaires, sauf remplacement explicitement demandé. Les séjours segmentés sont traités comme un ensemble, sans effacer leurs autres options. Une modification entre aperçu et application impose un nouvel aperçu. L’application est transactionnelle, journalisée et invalide les calculs de rapports ; elle exige les droits d’écriture des paramètres et des réservations. Les documents archivés restent inchangés.

Les mineurs sont exonérés. Les enfants de moins de deux ans sont comptés séparément et entrent dans le diviseur proportionnel, comme les autres occupants. Les autres exonérations d’adultes nécessitent un nombre et un motif. Les effectifs restent constants sur chaque réservation ; les variations d’occupation nécessitent des séjours distincts.

Le prix d’hébergement après remise constitue la base avant options et prestations. La taxe s’ajoute uniquement si le loueur la collecte et qu’elle est en supplément. Si le prix la comprend, elle en est isolée. Une taxe comprise dans un prix et collectée par une plateforme est retirée du montant à régler au loueur ; le switch du séjour permet d’adapter ce réglage si un tarif importé exclut déjà la taxe.

Le calcul arrondit le tarif de base au centime, puis la taxe additionnelle au centime, avant multiplication par les personnes taxables et les nuits. Pour un prix proportionnel taxe comprise, le moteur recherche une ventilation exacte. Les prix sans solution compatible avec ces arrondis restent à corriger avant émission ; aucune incohérence n’est cachée dans la TVA.

Le calcul est commun au navigateur et au serveur. Les factures regroupées reprennent les barèmes et collecteurs de chaque séjour. La taxe est séparée des lignes de prestations, de la base TVA et des revenus statistiques. Les centimes de revenu sont conservés entre les mois. Un contrat exige un traitement complet ; une facture peut être enregistrée en brouillon, mais ses vérifications bloquent l’émission si la taxe est incohérente ou le collecteur inconnu. Un avoir intégral reprend la taxe de la facture source.

## Limites de cette étape

- Les rapports de nuitées proposent la synthèse, les perceptions rattachées aux règlements, les compléments justifiés et les registres PDF/CSV figés à la confirmation. Le suivi des reversements reprend les propriétaires existants et permet de rapprocher les déclarations confirmées avec les paiements et justificatifs de la collectivité. L’application ne transmet pas la déclaration au portail et n’effectue pas son reversement ; voir [les rapports](reports.md).
- Les PDF locaux incluent la taxe. L’export EN16931/SuperPDP des factures avec taxe collectée par le loueur n’est pas implémenté : aucun instantané électronique candidat n’est produit pour ces factures et leur préparation distante reste bloquée. Les taxes collectées ailleurs n’augmentent pas le montant électronique des prestations.
- Les modifications futures doivent maintenir l’égalité entre le calcul archivé, la taxe séparée, le total à payer et les paiements, sans reclasser une taxe en ligne de prestation pour contourner l’export.

Références de cadrage : [Service Public](https://entreprendre.service-public.gouv.fr/vosdroits/F31635), [plateforme de Ploërmel Communauté](https://ploermelcommunaute.taxesejour.fr/), [BOFiP](https://bofip.impots.gouv.fr/bofip/392-PGP.html).
