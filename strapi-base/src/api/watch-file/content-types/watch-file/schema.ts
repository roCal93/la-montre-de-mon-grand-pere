export default {
  "kind": "collectionType",
  "collectionName": "watch_files",
  "info": {
    "singularName": "watch-file",
    "pluralName": "watch-files",
    "displayName": "Dossier Montre",
    "description": "Dossier de restauration d'une montre client"
  },
  "options": {
    "draftAndPublish": false
  },
  "pluginOptions": {},
  "attributes": {
    "reference": {
      "type": "string",
      "displayName": "Référence dossier",
      "required": true
    },
    "dateReception": {
      "type": "date",
      "displayName": "Date de réception"
    },
    "dateMiseEnVente": {
      "type": "date",
      "displayName": "Date de mise en vente"
    },
    "marque": {
      "type": "string",
      "displayName": "Marque"
    },
    "referencePiece": {
      "type": "string",
      "displayName": "Référence pièce"
    },
    "modele": {
      "type": "string",
      "displayName": "Modèle"
    },
    "complications": {
      "type": "string",
      "displayName": "Complications"
    },
    "mouvement": {
      "type": "string",
      "displayName": "Mouvement"
    },
    "calibre": {
      "type": "string",
      "displayName": "Calibre"
    },
    "anneeEstimee": {
      "type": "string",
      "displayName": "Année estimée"
    },
    "matiereBoitier": {
      "type": "string",
      "displayName": "Matière du boîtier"
    },
    "diametreBoitier": {
      "type": "string",
      "displayName": "Diamètre boîtier"
    },
    "epaisseur": {
      "type": "string",
      "displayName": "Épaisseur"
    },
    "matiereBracelet": {
      "type": "string",
      "displayName": "Bracelet / matière"
    },
    "boucle": {
      "type": "string",
      "displayName": "Boucle"
    },
    "verre": {
      "type": "string",
      "displayName": "Verre"
    },
    "etancheiteAnnoncee": {
      "type": "string",
      "displayName": "Étanchéité"
    },
    "marketingShortDescription": {
      "type": "text",
      "displayName": "Résumé public"
    },
    "marketingDescription": {
      "type": "richtext",
      "displayName": "Histoire publique"
    },
    "publicBadges": {
      "type": "component",
      "repeatable": true,
      "component": "watch-file.public-badge",
      "displayName": "Badges publics"
    },
    "etatGeneral": {
      "type": "component",
      "repeatable": false,
      "component": "watch-file.etat-general",
      "displayName": "2. État à la réception"
    },
    "operationsReparation": {
      "type": "component",
      "repeatable": false,
      "component": "watch-file.operations-reparation",
      "displayName": "3. Opérations de réparation"
    },
    "controleQualiteMesures": {
      "type": "component",
      "repeatable": false,
      "component": "watch-file.controle-qualite-mesures",
      "displayName": "4. Contrôle qualité & mesures"
    },
    "notesIdentification": {
      "type": "text",
      "displayName": "Notes d'identification"
    },
    "dossierBlocks": {
      "type": "dynamiczone",
      "displayName": "Blocs du dossier",
      "components": [
        "watch-file.rich-text-block",
        "watch-file.historical-context-block",
        "watch-file.image-block",
        "watch-file.text-image-block",
        "watch-file.before-after-block",
        "watch-file.video-block",
        "watch-file.audio-block"
      ]
    },
    "validationAtelier": {
      "type": "component",
      "repeatable": false,
      "component": "watch-file.validation-atelier",
      "displayName": "5. Validation atelier"
    },
    "publicBeforeImage": {
      "type": "media",
      "multiple": true,
      "required": false,
      "allowedTypes": ["images"],
      "displayName": "Avant réparation public"
    },
    "publicAfterImage": {
      "type": "media",
      "multiple": true,
      "required": false,
      "allowedTypes": ["images"],
      "displayName": "Après réparation public"
    },
    "customer": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "plugin::users-permissions.user"
    },
    "sharedCustomers": {
      "type": "relation",
      "relation": "manyToMany",
      "target": "plugin::users-permissions.user"
    },
    "order": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "api::order.order",
      "pluginOptions": {
        "i18n": {
          "localized": false
        }
      }
    },
    "product": {
      "type": "relation",
      "relation": "oneToOne",
      "target": "api::product.product",
      "displayName": "Montre associée",
      "inversedBy": "watchFile",
      "required": true
    }
  }
};
