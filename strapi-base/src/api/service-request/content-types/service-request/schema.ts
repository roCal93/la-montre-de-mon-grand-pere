export default {
  "kind": "collectionType",
  "collectionName": "service_requests",
  "info": {
    "singularName": "service-request",
    "pluralName": "service-requests",
    "displayName": "Demande de service",
    "description": "Demandes de réparation, nettoyage et restauration envoyées par les clients"
  },
  "options": {
    "draftAndPublish": false
  },
  "pluginOptions": {},
  "attributes": {
    "type": {
      "type": "enumeration",
      "enum": [
        "retour_garantie",
        "reparation",
        "nettoyage",
        "autre"
      ],
      "required": true
    },
    "watch_description": {
      "type": "string"
    },
    "description": {
      "type": "text",
      "required": true
    },
    "photos": {
      "type": "media",
      "multiple": true,
      "required": false,
      "allowedTypes": [
        "images"
      ]
    },
    "status": {
      "type": "enumeration",
      "enum": [
        "pending",
        "in_progress",
        "quote_sent",
        "accepted",
        "completed",
        "cancelled"
      ],
      "default": "pending",
      "required": true
    },
    "admin_response": {
      "type": "text",
      "private": false
    },
    "customer": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "plugin::users-permissions.user"
    },
    "watch_file": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "api::watch-file.watch-file"
    },
    "customer_watch": {
      "type": "relation",
      "relation": "manyToOne",
      "target": "api::customer-watch.customer-watch",
      "private": true
    },
    "submission_key": {
      "type": "string",
      "unique": true,
      "private": true,
      "maxLength": 80
    },
    "submission_hash": {
      "type": "string",
      "private": true,
      "maxLength": 64
    },
    "review_status": {
      "type": "enumeration",
      "enum": [
        "submitted",
        "needs_info",
        "accepted",
        "refused",
        "cancelled"
      ],
      "private": true
    },
    "review_version": {
      "type": "integer",
      "min": 0,
      "private": true
    },
    "review_response": {
      "type": "text",
      "private": true
    },
    "atelier_photo_count": {
      "type": "integer",
      "private": true,
      "min": 2,
      "max": 8
    }
  }
}
