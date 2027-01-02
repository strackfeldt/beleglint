import { llms, loader } from 'fumadocs-core/source';
import { i18n } from './i18n';
import { docsRoute } from './shared';
import { defineDocs } from 'fumadocs-mdx/macro';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema.extend({
      /** What the page is about, for search results and link previews, if its title says that only beside the other guides. */
      metaTitle: pageSchema.shape.title,
    }),
  },
  meta: {
    schema: metaSchema,
  },
});

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader(docs.toFumadocsSource(), {
  baseUrl: docsRoute,
  i18n,
});

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${(await page.data.getText('processed')).replace('<ApiReference />', '').trim()}`,
});
