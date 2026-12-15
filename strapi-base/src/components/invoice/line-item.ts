export default {
  "collectionName": "components_invoice_line_items",
  "info": {
    "displayName": "Ligne de facture",
    "description": "Prestation ou article facturé librement (hors boutique)"
  },
  "options": {},
  "attributes": {
    "label": {
      "type": "string",
      "required": true
    },
    "description": {
      "type": "text"
    },
    "quantity": {
      "type": "integer",
      "required": true,
      "min": 1,
      "default": 1
    },
    "unitPrice": {
      "type": "decimal",
      "required": true,
      "min": 0
    },
    "total": {
      "type": "decimal",
      "min": 0
    }
  }
};
