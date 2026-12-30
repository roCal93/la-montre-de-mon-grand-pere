# Notifications Atelier — staging

Lot messagerie : un message neuf et son événement de notification sont enregistrés dans la même transaction. Les messages déjà existants et les décisions de pré-évaluation ne sont pas rétroactivement notifiés. Aucun accès Content API générique à `atelier-notification`.

## Recette sans envoi

Conditions : `RAILWAY_ENVIRONMENT_NAME=staging`, `ATELIER_REQUESTS_ENABLED=true`. Sans autre variable, les nouveaux événements sont en mode `simulate`. Le cron tourne toutes les 30 secondes, met les événements à `simulated` sans transport réseau. Dans le Content Manager Strapi, ouvrir **Notification Atelier**, contrôler `recipient_kind`, `subject`, `target_path`, `delivery_mode`, `delivery_status`, `attempts`. L'URL de destination utilise uniquement l'alias Preview Atelier ; celle-ci reste protégée par la connexion et les vérifications d'accès.

## Test réel (uniquement après accord)

Configurer exclusivement sur `strapi-staging` :
- `ATELIER_EMAIL_MODE=test`
- `ATELIER_RESEND_API_KEY` : clé Resend dédiée, limitée à l'envoi pour le domaine vérifié
- `ATELIER_EMAIL_FROM` : adresse d'expéditeur vérifiée (adresse simple)
- `ATELIER_EMAIL_TEST_RECIPIENT` : une seule adresse contrôlée par le testeur

Ne jamais réutiliser les secrets de production. L'envoi en mode test utilise exclusivement l'adresse de test, jamais la véritable adresse du client. Les événements créés en simulation ne sont jamais promus en e-mails réels. Pour désactiver les envois, retirer `ATELIER_EMAIL_MODE` ou le remettre à `simulate` ; un déploiement peut être nécessaire. Les événements test non terminés sont suspendus tant que le mode test est inactif, et échouent sans envoi si les paramètres capturés ont changé.

Le transport utilise une clé d'idempotence stable, une réservation atomique temporaire et au maximum cinq tentatives, avec une fenêtre de reprise inférieure à 24 h. `sent` signifie accepté par Resend, pas livraison dans la boîte. Les erreurs définitives restent visibles ; aucun renvoi manuel automatique n'est prévu. Pas de contenu du message dans le courriel, ni dans l'événement. Les notifications réelles de production, la politique de rétention, les webhooks de livraison et les notifications de statut restent à valider avant ouverture.
