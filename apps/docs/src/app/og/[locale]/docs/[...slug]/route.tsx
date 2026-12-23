import { source } from '@/lib/source';
import { notFound } from 'next/navigation';
import { generateOGImage } from 'fumadocs-ui/og';
import { i18n, type Locale } from '@/lib/i18n';
import { appName, getPageImageUrl } from '@/lib/shared';

export const revalidate = false;
export const dynamicParams = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/[locale]/docs/[...slug]'>) {
  const { locale, slug } = await params;
  const page = source.getPage(slug.slice(0, -1), locale as Locale);
  if (!page) notFound();

  return generateOGImage({
    title: page.data.title,
    description: page.data.description,
    site: appName,
  });
}

export function generateStaticParams() {
  return i18n.languages.flatMap((locale) =>
    source.getPages(locale).map((page) => ({ locale, slug: getPageImageUrl(locale, page).segments })),
  );
}
