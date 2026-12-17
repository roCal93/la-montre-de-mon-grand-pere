import type { Core } from '@strapi/strapi';
import stripeSync from './extensions/stripeSync';
import { registerInvoiceLineItemLifecycles } from './api/invoice/utils/line-item-lifecycles';

const WATCH_FILE_LAYOUT_KEY =
  'plugin_content_manager_configuration_content_types::api::watch-file.watch-file';
const PRODUCT_LAYOUT_KEY =
  'plugin_content_manager_configuration_content_types::api::product.product';
const ORDER_LAYOUT_KEY =
  'plugin_content_manager_configuration_content_types::api::order.order';
const ORDER_TRACKING_FIELDS = [
  {
    name: 'trackingNumber',
    label: 'Numéro de suivi',
    description: 'Numéro de suivi affiché au client dans le détail de commande.',
  },
  {
    name: 'trackingUrl',
    label: 'URL de suivi',
    description:
      'Lien HTTP(S) vers le suivi transporteur, ouvert lorsque le client clique sur le numéro.',
  },
];

type ContentManagerLayoutItem = {
  name?: string;
  size?: number;
};

type ContentManagerConfiguration = {
  metadatas?: Record<
    string,
    {
      edit?: {
        label?: string;
        description?: string;
        placeholder?: string;
        visible?: boolean;
        editable?: boolean;
        mainField?: string;
      };
      list?: {
        label?: string;
        searchable?: boolean;
        sortable?: boolean;
      };
    }
  >;
  layouts?: {
    edit?: ContentManagerLayoutItem[][];
  };
};

const DEFAULT_LOCALE = 'fr';

const hasMissingLocale = (value: unknown) =>
  value == null || value === '' || value === 'null';

const SENDER_PLAIN_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const SENDER_NAMED_EMAIL_RE = /^.+<\s*[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\s*>$/;

function normalizeSenderFrom(value: string): string {
  const compact = value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const unquoted = compact.replace(/^['\"]+|['\"]+$/g, '').trim();

  if (SENDER_PLAIN_EMAIL_RE.test(unquoted) || SENDER_NAMED_EMAIL_RE.test(unquoted)) {
    return unquoted;
  }

  const emailMatch = unquoted.match(/([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)/);
  if (!emailMatch) {
    return unquoted;
  }

  const email = emailMatch[1];
  const name = unquoted.replace(email, '').trim();
  return name ? `${name} <${email}>` : email;
}

function warnOrderEmailConfiguration(strapi: Core.Strapi) {
  const apiKey = process.env.RESEND_API_KEY;
  const rawFrom = process.env.ORDER_EMAIL_FROM;
  const testRecipient = process.env.ORDER_EMAIL_TEST_RECIPIENT;
  const from = rawFrom ? normalizeSenderFrom(rawFrom) : '';

  const missingEnv: string[] = [];
  if (!apiKey) missingEnv.push('RESEND_API_KEY');
  if (!rawFrom) missingEnv.push('ORDER_EMAIL_FROM');

  if (missingEnv.length > 0) {
    strapi.log.warn(
      `[bootstrap] Order emails disabled: missing environment variable(s): ${missingEnv.join(', ')}`
    );
    return;
  }

  if (!SENDER_PLAIN_EMAIL_RE.test(from) && !SENDER_NAMED_EMAIL_RE.test(from)) {
    strapi.log.warn(
      '[bootstrap] Order emails disabled: ORDER_EMAIL_FROM invalid format. Expected "email@example.com" or "Name <email@example.com>"'
    );
    return;
  }

  if (from.toLowerCase().includes('onboarding@resend.dev') && !testRecipient) {
    strapi.log.warn(
      '[bootstrap] Order emails disabled: ORDER_EMAIL_TEST_RECIPIENT is required when ORDER_EMAIL_FROM uses onboarding@resend.dev'
    );
  }
}

async function ensureUploadAutoOrientation(strapi: Core.Strapi) {
  try {
    const store = strapi.store({
      type: 'plugin',
      name: 'upload',
      key: 'settings',
    });

    const currentSettings =
      ((await store.get({})) as
        | {
            sizeOptimization?: boolean;
            responsiveDimensions?: boolean;
            autoOrientation?: boolean;
            aiMetadata?: boolean;
          }
        | null) ?? {};

    if (currentSettings.autoOrientation === true) {
      return;
    }

    await store.set({
      value: {
        ...currentSettings,
        autoOrientation: true,
      },
    });

    strapi.log.info('[bootstrap] Enabled upload auto-orientation for images');
  } catch (error) {
    strapi.log.error('[bootstrap] Failed to enable upload auto-orientation:', error);
  }
}

async function cleanupBrokenBlogCategoryLinks(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const table = 'blog_articles_categories_lnk';

    // Remove null foreign keys that break relation ordering updates at publish.
    const deletedNull = await db(table)
      .whereNull('blog_article_id')
      .orWhereNull('blog_category_id')
      .del();

    // Remove orphan links referencing missing rows.
    const deletedOrphans = await db(table)
      .whereNotExists(
        db('blog_articles')
          .select(1)
          .whereRaw('blog_articles.id = blog_articles_categories_lnk.blog_article_id')
      )
      .orWhereNotExists(
        db('blog_categories')
          .select(1)
          .whereRaw('blog_categories.id = blog_articles_categories_lnk.blog_category_id')
      )
      .del();

    if (deletedNull || deletedOrphans) {
      strapi.log.warn(
        `[bootstrap] Cleaned broken blog category links: null=${deletedNull}, orphans=${deletedOrphans}`
      );
    }
  } catch (error) {
    // Non-blocking: startup should continue even if cleanup cannot run.
    strapi.log.error('[bootstrap] Failed to cleanup blog relation links:', error);
  }
}

async function ensureWatchFileEditLayoutOrder(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const entry = await db('strapi_core_store_settings')
      .select('id', 'key', 'value')
      .where({ key: WATCH_FILE_LAYOUT_KEY })
      .first();

    if (!entry?.value) {
      return;
    }

    const configuration = JSON.parse(entry.value) as ContentManagerConfiguration;
    const editLayout = configuration.layouts?.edit;

    if (!editLayout?.length) {
      return;
    }

    let hasLayoutChanges = false;
    const nextEditLayout = [...editLayout];
    const sharedCustomersIndex = nextEditLayout.findIndex((row) =>
      row.some((field) => field.name === 'sharedCustomers')
    );
    const existingMetadata = configuration.metadatas?.sharedCustomers;

    if (sharedCustomersIndex === -1) {
      const customerIndex = nextEditLayout.findIndex((row) =>
        row.some((field) => field.name === 'customer')
      );
      nextEditLayout.splice(
        customerIndex === -1 ? nextEditLayout.length : customerIndex + 1,
        0,
        [{ name: 'sharedCustomers', size: 12 }]
      );
      hasLayoutChanges = true;
    }

    const validationIndex = nextEditLayout.findIndex((row) =>
      row.some((field) => field.name === 'validationAtelier')
    );
    const dossierBlocksIndex = nextEditLayout.findIndex((row) =>
      row.some((field) => field.name === 'dossierBlocks')
    );
    if (
      validationIndex !== -1 &&
      dossierBlocksIndex !== -1 &&
      dossierBlocksIndex > validationIndex
    ) {
      const [dossierBlocksRow] = nextEditLayout.splice(dossierBlocksIndex, 1);
      nextEditLayout.splice(validationIndex, 0, dossierBlocksRow);
      hasLayoutChanges = true;
    }

    const nextMetadata = {
      ...(configuration.metadatas ?? {}),
      sharedCustomers: {
        ...existingMetadata,
        edit: {
          ...existingMetadata?.edit,
          label: 'Comptes partagés via QR',
          description:
            "Comptes supplémentaires autorisés à consulter ce dossier après scan du QR code. L'acheteur reste dans Customer.",
          visible: true,
          editable: true,
          mainField: 'username',
        },
        list: {
          ...existingMetadata?.list,
          label: 'Comptes partagés via QR',
          searchable: true,
          sortable: false,
        },
      },
    };
    const hasMetadataChanges =
      existingMetadata?.edit?.label !== 'Comptes partagés via QR' ||
      existingMetadata?.edit?.description !==
        "Comptes supplémentaires autorisés à consulter ce dossier après scan du QR code. L'acheteur reste dans Customer." ||
      existingMetadata?.edit?.visible !== true ||
      existingMetadata?.edit?.editable !== true ||
      existingMetadata?.edit?.mainField !== 'username' ||
      existingMetadata?.list?.label !== 'Comptes partagés via QR' ||
      existingMetadata?.list?.searchable !== true ||
      existingMetadata?.list?.sortable !== false;

    if (!hasLayoutChanges && !hasMetadataChanges) {
      return;
    }

    configuration.layouts = {
      ...configuration.layouts,
      edit: nextEditLayout,
    };
    configuration.metadatas = nextMetadata;

    await db('strapi_core_store_settings')
      .where({ key: WATCH_FILE_LAYOUT_KEY })
      .update({ value: JSON.stringify(configuration) });

    strapi.log.info('[bootstrap] Updated watch-file edit layout metadata');
  } catch (error) {
    strapi.log.error('[bootstrap] Failed to normalize watch-file edit layout:', error);
  }
}

async function ensureProductEditLayoutHasRelatedArticles(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const entry = await db('strapi_core_store_settings')
      .select('id', 'key', 'value')
      .where({ key: PRODUCT_LAYOUT_KEY })
      .first();

    if (!entry?.value) {
      return;
    }

    const configuration = JSON.parse(entry.value) as ContentManagerConfiguration;
    const editLayout = configuration.layouts?.edit;

    if (!editLayout?.length) {
      return;
    }

    const alreadyPresent = editLayout.some((row) =>
      row.some((field) => field?.name === 'relatedArticles')
    );
    const hasMetadata = Boolean(configuration.metadatas?.relatedArticles?.edit);

    if (alreadyPresent && hasMetadata) {
      return;
    }

    const nextEditLayout = alreadyPresent
      ? editLayout
      : [...editLayout, [{ name: 'relatedArticles', size: 12 }]];
    const nextMetadatas = {
      ...(configuration.metadatas ?? {}),
      relatedArticles: {
        edit: {
          label: 'relatedArticles',
          description: '',
          placeholder: '',
          visible: true,
          editable: true,
          mainField: 'title',
        },
        list: {
          label: 'relatedArticles',
          searchable: false,
          sortable: false,
        },
      },
    };

    configuration.layouts = {
      ...configuration.layouts,
      edit: nextEditLayout,
    };
    configuration.metadatas = nextMetadatas;

    await db('strapi_core_store_settings')
      .where({ key: PRODUCT_LAYOUT_KEY })
      .update({ value: JSON.stringify(configuration) });

    strapi.log.info(
      '[bootstrap] Added relatedArticles to product edit layout and metadata'
    );
  } catch (error) {
    strapi.log.error(
      '[bootstrap] Failed to normalize product edit layout:',
      error
    );
  }
}

async function ensureOrderTrackingLayout(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const entry = await db('strapi_core_store_settings')
      .select('id', 'key', 'value')
      .where({ key: ORDER_LAYOUT_KEY })
      .first();

    if (!entry?.value) {
      return;
    }

    const configuration = JSON.parse(entry.value) as ContentManagerConfiguration;
    const editLayout = configuration.layouts?.edit;

    if (!editLayout?.length) {
      return;
    }

    const nextEditLayout = [...editLayout];
    const missingFields = ORDER_TRACKING_FIELDS.filter(
      ({ name }) => !nextEditLayout.some((row) =>
        row.some((field) => field.name === name)
      )
    );

    if (missingFields.length > 0) {
      const statusIndex = nextEditLayout.findIndex((row) =>
        row.some((field) => field.name === 'order_status')
      );
      nextEditLayout.splice(
        statusIndex === -1 ? nextEditLayout.length : statusIndex + 1,
        0,
        missingFields.map(({ name }) => ({ name, size: 6 }))
      );
    }

    const nextMetadatas = { ...(configuration.metadatas ?? {}) };
    let hasMetadataChanges = false;

    for (const { name, label, description } of ORDER_TRACKING_FIELDS) {
      const existingMetadata = configuration.metadatas?.[name];
      const hasMetadataChanged =
        existingMetadata?.edit?.label !== label ||
        existingMetadata?.edit?.description !== description ||
        existingMetadata?.edit?.visible !== true ||
        existingMetadata?.edit?.editable !== true ||
        existingMetadata?.list?.label !== label ||
        existingMetadata?.list?.searchable !== true ||
        existingMetadata?.list?.sortable !== false;

      if (!hasMetadataChanged) {
        continue;
      }

      hasMetadataChanges = true;
      nextMetadatas[name] = {
        ...existingMetadata,
        edit: {
          ...existingMetadata?.edit,
          label,
          description,
          visible: true,
          editable: true,
        },
        list: {
          ...existingMetadata?.list,
          label,
          searchable: true,
          sortable: false,
        },
      };
    }

    if (missingFields.length === 0 && !hasMetadataChanges) {
      return;
    }

    configuration.layouts = {
      ...configuration.layouts,
      edit: nextEditLayout,
    };
    configuration.metadatas = nextMetadatas;

    await db('strapi_core_store_settings')
      .where({ key: ORDER_LAYOUT_KEY })
      .update({ value: JSON.stringify(configuration) });

    strapi.log.info('[bootstrap] Updated order tracking fields layout');
  } catch (error) {
    strapi.log.error(
      '[bootstrap] Failed to update order tracking fields layout:',
      error
    );
  }
}

async function normalizeWatchFileLocale(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const updated = await db('watch_files')
      .whereNotNull('locale')
      .update({ locale: null });

    if (updated) {
      strapi.log.warn(
        `[bootstrap] Normalized watch-file locale to null on ${updated} row(s)`
      );
    }
  } catch (error) {
    strapi.log.error('[bootstrap] Failed to normalize watch-file locale:', error);
  }
}

async function normalizeLocalizedLocale(
  strapi: Core.Strapi,
  tableName: string,
  label: string,
  locale: string
) {
  try {
    const db = strapi.db.connection;
    const updated = await db(tableName)
      .where((query) => {
        query.whereNull('locale').orWhereIn('locale', ['', 'null']);
      })
      .update({ locale });

    if (updated) {
      strapi.log.warn(
        `[bootstrap] Normalized ${label} locale to ${locale} on ${updated} row(s)`
      );
    }
  } catch (error) {
    strapi.log.error(`[bootstrap] Failed to normalize ${label} locale:`, error);
  }
}

async function migrateWatchFileTextImageBlockMedia(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;
    const legacyRows = await db('files_related_mph')
      .select('id', 'related_id')
      .where({
        related_type: 'watch-file.text-image-block',
        field: 'image',
      })
      .orderBy('id');

    if (!legacyRows.length) {
      return;
    }

    for (const row of legacyRows) {
      const maxOrderRow = await db('files_related_mph')
        .where({
          related_type: 'watch-file.text-image-block',
          related_id: row.related_id,
          field: 'images',
        })
        .max<{ maxOrder: number | null }>('order as maxOrder')
        .first();

      const nextOrder = Number(maxOrderRow?.maxOrder ?? 0) + 1;

      await db('files_related_mph')
        .where({ id: row.id })
        .update({ field: 'images', order: nextOrder });
    }

    strapi.log.warn(
      `[bootstrap] Migrated watch-file text-image media from image to images on ${legacyRows.length} row(s)`
    );
  } catch (error) {
    strapi.log.error('[bootstrap] Failed to migrate watch-file text-image media:', error);
  }
}

async function normalizeLegacyOrderStatuses(strapi: Core.Strapi) {
  try {
    const db = strapi.db.connection;

    const STATUS_MIGRATIONS: Record<string, string> = {
      pending: 'commande_confirmee',
      paid: 'commande_confirmee',
      shipped: 'commande_expediee',
      cancelled: 'commande_terminee',
      refunded: 'commande_terminee',
    };

    let totalUpdated = 0;

    for (const [legacyStatus, nextStatus] of Object.entries(STATUS_MIGRATIONS)) {
      const updated = await db('orders')
        .where({ order_status: legacyStatus })
        .update({ order_status: nextStatus });

      totalUpdated += Number(updated ?? 0);
    }

    if (totalUpdated > 0) {
      strapi.log.warn(
        `[bootstrap] Normalized legacy order statuses on ${totalUpdated} row(s)`
      );
    }
  } catch (error) {
    strapi.log.error('[bootstrap] Failed to normalize legacy order statuses:', error);
  }
}

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register({ strapi }: { strapi: Core.Strapi }) {
    // Register Stripe sync webhook
    stripeSync(strapi);
  },

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    registerInvoiceLineItemLifecycles(strapi);
    warnOrderEmailConfiguration(strapi);
    await ensureUploadAutoOrientation(strapi);
    await cleanupBrokenBlogCategoryLinks(strapi);
    await ensureWatchFileEditLayoutOrder(strapi);
    await ensureProductEditLayoutHasRelatedArticles(strapi);
    await ensureOrderTrackingLayout(strapi);
    await normalizeWatchFileLocale(strapi);
    await normalizeLocalizedLocale(
      strapi,
      'blog_articles',
      'blog-article',
      DEFAULT_LOCALE
    );
    await normalizeLocalizedLocale(
      strapi,
      'products',
      'product',
      DEFAULT_LOCALE
    );
    await normalizeLocalizedLocale(strapi, 'sections', 'section', DEFAULT_LOCALE);
    await normalizeLegacyOrderStatuses(strapi);
    await migrateWatchFileTextImageBlockMedia(strapi);
  },
};
