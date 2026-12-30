import cronTasks from './cron-tasks'

export default ({ env }) => {
  const nodeEnv = env('NODE_ENV', 'development')
  const isProd = nodeEnv === 'production'
  const remoteTransferEnabled = env.bool('STRAPI_REMOTE_TRANSFER_ENABLED', isProd)

  const previewSecret = env('PREVIEW_SECRET') || (isProd ? undefined : 'dev-preview-secret')
  if (!previewSecret) {
    throw new Error('Missing PREVIEW_SECRET (required in production for preview integration)')
  }

  return {
    host: env('HOST', '0.0.0.0'),
    port: env.int('PORT', 1337),
    url: env('STRAPI_URL', 'http://localhost:1337'),
    cron: {
      enabled: env('RAILWAY_ENVIRONMENT_NAME') === 'staging' && env.bool('ATELIER_REQUESTS_ENABLED', false),
      tasks: cronTasks,
    },
    transfer: {
      remote: {
        enabled: remoteTransferEnabled,
      },
    },
    app: {
      keys: env.array('APP_KEYS'),
    },
    preview: {
      enabled: true,
      config: {
        secret: previewSecret,
      },
    },
  }
};
