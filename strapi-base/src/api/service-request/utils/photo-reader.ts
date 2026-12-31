// Keep these storage limits aligned with the validator and photo-storage.ts.
const MAX_PHOTOS = 8
const MAX_STORED_PHOTO_BYTES = 384 * 1024

const CUSTOMERS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const PROFESSIONAL = 'atelier-pro@example.invalid'
type Dependencies = {
  findUser: (id: number) => Promise<any>
  findRequest: (query: any) => Promise<any>
  findPhoto: (query: any) => Promise<any>
}
export function photoPreviewEnabled(env: Record<string, string | undefined>) {
  return env.ATELIER_REQUESTS_ENABLED === 'true' && env.RAILWAY_ENVIRONMENT_NAME === 'staging'
}
export function isPhotoCustomer(user: any, id: number) {
  return user?.id === id && user.confirmed === true && user.blocked === false &&
    CUSTOMERS.includes(user.email) && user.role?.name?.trim().toLowerCase() === 'authenticated'
}

export function createPhotoReader(deps: Dependencies) {
  return {
    async readPhoto(ctx: any) {
      ctx.set('Cache-Control', 'private, no-store, max-age=0')
      ctx.set('X-Content-Type-Options', 'nosniff')
      if (!photoPreviewEnabled(process.env)) return ctx.notFound()
      const userId = ctx.state.user?.id
      if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !Number.isSafeInteger(userId) || userId <= 0) return ctx.unauthorized()
      const user = await deps.findUser(userId)
      const customer = isPhotoCustomer(user, userId)
      const professional = user?.id === userId && user.email === PROFESSIONAL &&
        user.confirmed === true && user.blocked === false && user.role?.name?.trim().toLowerCase() === 'atelier'
      if (!customer && !professional) return ctx.notFound()
      const id = ctx.params?.id
      const rawPosition = ctx.params?.position
      if (typeof id !== 'string' || !/^[a-zA-Z0-9]{24}$/.test(id) ||
          typeof rawPosition !== 'string' || !/^[0-7]$/.test(rawPosition)) return ctx.notFound()
      const position = Number(rawPosition)
      const row = await deps.findRequest({
        filters: { documentId: { $eq: id }, customer: { email: { $in: CUSTOMERS }, ...(customer ? { id: { $eq: userId } } : {}) } },
        fields: ['atelier_photo_count'],
        populate: {
          customer: { fields: ['id', 'email'] },
          customer_watch: { fields: ['reference'], populate: { customer: { fields: ['id'] } } },
          watch_file: { fields: ['reference'], populate: { customer: { fields: ['id'] }, sharedCustomers: { fields: ['id'] } } },
        },
      })
      const owner = row?.customer
      const legacy = row?.watch_file
      const ownsWatch = row?.customer_watch
        ? row.customer_watch.customer?.id === owner?.id
        : legacy && (legacy.customer?.id === owner?.id || legacy.sharedCustomers?.some((person: any) => person.id === owner?.id))
      if (row?.documentId !== id || !Number.isSafeInteger(owner?.id) || owner.id <= 0 ||
          !CUSTOMERS.includes(owner.email) || (customer && owner.id !== userId) || !ownsWatch ||
          !Number.isSafeInteger(row.atelier_photo_count) || row.atelier_photo_count < 2 ||
          row.atelier_photo_count > MAX_PHOTOS || position >= row.atelier_photo_count) return ctx.notFound()
      const photo = await deps.findPhoto({
        filters: { photo_key: { $eq: `${id}:${position}` }, request: { documentId: { $eq: id } }, customer: { id: { $eq: owner.id } } },
        fields: ['content', 'position'],
        populate: { request: { fields: ['id'] }, customer: { fields: ['id'] } },
      })
      if (photo?.request?.documentId !== id || photo.customer?.id !== owner.id ||
          photo.position !== position || typeof photo.content !== 'string' ||
          photo.content.length > Math.ceil(MAX_STORED_PHOTO_BYTES / 3) * 4) return ctx.notFound()
      const body = Buffer.from(photo.content, 'base64')
      if (body.length < 4 || body.length > MAX_STORED_PHOTO_BYTES || body[0] !== 0xff || body[1] !== 0xd8) return ctx.notFound()
      ctx.set('Content-Type', 'image/jpeg')
      ctx.set('Content-Disposition', `inline; filename="montre-${position + 1}.jpg"`)
      ctx.body = body
      ctx.status = 200
    },
  }
}
