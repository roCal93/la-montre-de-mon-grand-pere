import type { Core } from '@strapi/strapi'
import { runAtelierNotifications } from '../src/api/atelier-notification/utils/worker'

export default {
  atelierNotifications: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => { await runAtelierNotifications(strapi) },
    options: { rule: '*/30 * * * * *' },
  },
}
