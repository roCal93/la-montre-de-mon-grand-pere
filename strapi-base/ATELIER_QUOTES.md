# Devis Atelier — parcours de test

Les routes privées GET et POST /api/atelier/requests/:id/quotes sont réservées au staging et aux trois comptes de test existants. Dans Settings > Users & Permissions > Roles, sous Service-request, activer readQuotes et commandQuote pour Authenticated et Atelier uniquement. Ne pas les activer pour Public. Aucun CRUD générique des versions ou événements n'est exposé.

1. Dans l'espace professionnel, accepter une demande privée possédant une fiche montre et ouvrir son intervention.
2. Simuler la réception et un forfait initial de 40 €. Il ne s'agit pas d'un paiement.
3. Enregistrer un diagnostic de test, puis créer le devis : diagnostic 20 €, transport aller-retour 20 €, révision 150 €. Vérifier total 190 €, forfait déduit 40 €, solde théorique 150 €.
4. Publier. Vérifier la notification de test existante et le devis côté compte propriétaire. Une autre version peut être publiée avant une décision, sans altérer le contenu de la précédente.
5. Le client accepte ou refuse explicitement la version en cours. Un accord produit in_progress et un refus return_pending. Vérifier les dates, le statut, l'historique et la notification côté pro. Tester également une autre demande pour la décision opposée.
6. Vérifier avec l'autre compte client que l'accès à la demande et au devis est refusé. Un ancien devis, un devis expiré ou une mutation fondée sur une version obsolète ne peut pas être accepté.

Aucun paiement, expédition ni travaux réels. Les brouillons de devis sont locaux au formulaire, sans persistance; PDF, forfait payé via Stripe, réception physique, remboursement éventuel et restitution restent à raccorder. Les versions envoyées sont conservées et les actions auditées. Le flux réel devra utiliser les preuves de paiement et de réception, jamais le forfait simulé.
