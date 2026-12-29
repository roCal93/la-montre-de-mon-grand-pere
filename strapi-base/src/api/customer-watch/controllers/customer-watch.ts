import { factories } from '@strapi/strapi'
import { createReader } from '../utils/reader'

export default factories.createCoreController(
  'api::customer-watch.customer-watch' as any,
  ({ strapi }) => createReader(uid => strapi.documents(uid as any) as any),
)
