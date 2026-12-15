# Factures personnalisées (hors boutique)

Le collection type **Facture** (`api::invoice.invoice`) permet d'émettre une facture
pour une prestation qui ne passe pas par Stripe Checkout : réparation, expertise,
vente en direct, etc. Les factures de commandes en ligne restent générées à partir
du collection type **Order**.

## Créer une facture (admin Strapi)

1. Content Manager → **Facture** → *Create new entry*.
2. Renseigner au minimum :
   - **Nom du client** (obligatoire) ; e-mail, téléphone et adresse sont imprimés sur le PDF.
   - **Compte client** (optionnel) : relie la facture au compte `users-permissions`
     pour qu'elle apparaisse dans *Espace client → Mes factures*. L'e-mail du compte
     sert aussi de destinataire si **E-mail du client** est vide.
   - **Dossier montre concerné** (optionnel) : sa référence est imprimée sur la facture.
   - **Lignes** (au moins une) : libellé, description, quantité, prix unitaire.
   - **Remise** : type `montant` (dans la devise de la facture) ou `pourcentage`, valeur, libellé optionnel.
   - **currency** : code ISO à 3 lettres (`eur` par défaut, ex. `chf`, `usd`). Un code
     invalide retombe sur l'euro.
3. Laisser le statut en **brouillon** tant que la facture n'est pas finalisée.
4. Passer le statut en **émise** (ou **payée**) pour déclencher l'émission.

Les champs **Sous-total / Montant de la remise / Total** et le `total` de chaque ligne
sont recalculés automatiquement à chaque sauvegarde ; inutile de les saisir.

Le **Numéro de facture** est attribué à la création au format `FAC-AAAA-NNNN`
(séquentiel par année). Il reste modifiable ; s'il est vidé, un nouveau numéro est généré.

## Ce qui se passe à l'émission

Quand le statut est `emise` ou `payee` (à la création ou après modification) :

1. Strapi envoie les données de la facture à Next.js
   (`POST {ORDER_INVOICE_API_URL}/api/invoice/custom/:documentId`, authentifié par
   `ORDER_INVOICE_SERVICE_TOKEN`) et récupère le PDF.
2. Le PDF est stocké dans la médiathèque et rattaché au champ **PDF généré** de la
   facture (téléchargeable directement depuis l'admin). L'ancien PDF est supprimé.
3. Si **Envoyer par e-mail au client à l'émission** est coché et qu'un e-mail client
   est disponible, la facture est envoyée (Resend, mêmes variables que les commandes :
   `RESEND_API_KEY`, `ORDER_EMAIL_FROM`) et **E-mail envoyé le** est renseigné.
   L'e-mail n'est envoyé qu'une fois : vider **E-mail envoyé le** pour renvoyer.

Toute modification ultérieure du contenu d'une facture émise régénère le PDF
(sans renvoyer l'e-mail). Les factures en `brouillon` ou `annulee` ne génèrent rien.

## Côté client (Next.js)

- `GET /api/invoice/custom/:documentId` : téléchargement du PDF par le client connecté
  (ses factures uniquement, brouillons exclus) ou par un admin.
- Page **Espace client → Mes factures** : liste des factures émises/payées/annulées
  reliées au compte (par relation `customer` ou par e-mail).

## Variables d'environnement

| Projet  | Variable                         | Rôle                                                         |
| ------- | -------------------------------- | ------------------------------------------------------------ |
| Strapi  | `ORDER_INVOICE_API_URL`          | URL publique du front Next.js                                |
| Strapi  | `ORDER_INVOICE_SERVICE_TOKEN`    | Secret partagé (= `INVOICE_SERVICE_TOKEN` côté Next.js)      |
| Strapi  | `RESEND_API_KEY`, `ORDER_EMAIL_FROM` | Envoi de l'e-mail au client                              |
| Next.js | `INVOICE_SERVICE_TOKEN`          | Autorise les appels serveur-à-serveur de Strapi              |
| Next.js | `COMPANY_ADDRESS`, `COMPANY_SIRET` (+ `COMPANY_*`) | Mentions de l'émetteur sur le PDF          |

Le token d'API Strapi utilisé par Next.js (`STRAPI_API_TOKEN`) doit avoir accès en
lecture à `invoice.find` (automatique pour un token *Full access*).
