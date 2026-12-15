export default {
  "kind": "collectionType",
  "collectionName": "invoices",
  "info": {
    "singularName": "invoice",
    "pluralName": "invoices",
    "displayName": "Facture",
    "description": "Facture personnalisée (prestation hors boutique : réparation, expertise, vente en direct)"
  },
  "options": {
    "draftAndPublish": false
  },
  "pluginOptions": {},
  "attributes": {
    "invoiceNumber": {
      "type": "string",
      "unique": true,
      "displayName": "Numéro de facture"
    },
    "invoiceDate": {
      "type": "date",
      "displayName": "Date d'émission"
    },
    "invoice_status": {
      "type": "enumeration",
      "enum": ["brouillon", "emise", "payee", "annulee"],
      "default": "brouillon",
      "required": true,
      "displayName": "Statut"
    },
    "customerName": {
      "type": "string",
      "required": true,
      "displayName": "Nom du client"
    },
    "customerEmail": {
      "type": "email",
      "displayName": "E-mail du client"
    },
    "customerPhone": {
      "type": "string",
      "displayName": "Téléphone du client"
    },
    "customerAddress": {
      "type": "text",
      "displayName": "Adresse du client"
    },
    "customer": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "plugin::users-permissions.user",
      "displayName": "Compte client"
    },
    "watchFile": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "api::watch-file.watch-file",
      "displayName": "Dossier montre concerné"
    },
    "lineItems": {
      "type": "component",
      "component": "invoice.line-item",
      "repeatable": true,
      "required": true,
      "min": 1,
      "displayName": "Lignes"
    },
    "discountType": {
      "type": "enumeration",
      "enum": ["montant", "pourcentage"],
      "default": "montant",
      "displayName": "Type de remise"
    },
    "discountValue": {
      "type": "decimal",
      "min": 0,
      "default": 0,
      "displayName": "Remise (€ ou %)"
    },
    "discountLabel": {
      "type": "string",
      "displayName": "Libellé de la remise"
    },
    "subtotal": {
      "type": "decimal",
      "min": 0,
      "displayName": "Sous-total (calculé)"
    },
    "discountAmount": {
      "type": "decimal",
      "min": 0,
      "displayName": "Montant de la remise (calculé)"
    },
    "total": {
      "type": "decimal",
      "min": 0,
      "displayName": "Total (calculé)"
    },
    "currency": {
      "type": "string",
      "default": "eur",
      "required": true
    },
    "paymentMethod": {
      "type": "string",
      "displayName": "Mode de paiement"
    },
    "paidAt": {
      "type": "datetime",
      "displayName": "Date de règlement"
    },
    "notes": {
      "type": "text",
      "displayName": "Notes (imprimées sur la facture)"
    },
    "sendEmail": {
      "type": "boolean",
      "default": true,
      "displayName": "Envoyer par e-mail au client à l'émission"
    },
    "sentAt": {
      "type": "datetime",
      "displayName": "E-mail envoyé le"
    },
    "pdf": {
      "type": "media",
      "multiple": false,
      "required": false,
      "allowedTypes": ["files"],
      "displayName": "PDF généré"
    }
  }
};
