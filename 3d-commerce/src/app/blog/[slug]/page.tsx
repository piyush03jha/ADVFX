import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Navbar } from "@/components/layout/SiteNavbar";
import { JsonLd } from "@/components/seo/JsonLd";
import { guides } from "@/lib/guides";
import { absoluteUrl, NO_INDEX, SITE_NAME } from "@/lib/site";

type Props = { params: Promise<{ slug: string }> };
export function generateStaticParams() { return guides.map(({ slug }) => ({ slug })); }
export const dynamicParams = false;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const guide = guides.find((item) => item.slug === slug);
  if (!guide) return { title: "Guide not found", robots: NO_INDEX };
  const path = `/blog/${slug}`;
  return { title: guide.title, description: guide.description, alternates: { canonical: path }, openGraph: { type: "article", title: guide.title, description: guide.description, url: absoluteUrl(path) } };
}

export default async function GuidePage({ params }: Props) {
  const { slug } = await params;
  const guide = guides.find((item) => item.slug === slug);
  if (!guide) notFound();
  const url = absoluteUrl(`/blog/${slug}`);
  return (
    <>
      <Navbar />
      <JsonLd data={{ "@context": "https://schema.org", "@type": "Article", headline: guide.title, description: guide.description, mainEntityOfPage: url, author: { "@type": "Organization", name: SITE_NAME, url: absoluteUrl("/") }, publisher: { "@id": absoluteUrl("/#organization") }, inLanguage: "en-IN" }} />
      <main id="main-content" className="mx-auto min-h-screen max-w-3xl px-5 pb-16 pt-28 sm:pt-32">
        <nav aria-label="Breadcrumb" className="mb-6 text-sm text-muted"><Link href="/">Home</Link> / <Link href="/blog">Guides</Link></nav>
        <article>
          <h1 className="font-serif text-4xl leading-tight sm:text-5xl">{guide.title}</h1>
          <p className="mt-4 text-lg leading-7 text-muted">{guide.description}</p>
          {guide.sections.map((section) => (
            <section key={section.heading} className="mt-8">
              <h2 className="text-xl font-semibold">{section.heading}</h2>
              <p className="mt-3 leading-7 text-muted">{section.text}</p>
            </section>
          ))}
          <Link href={guide.action.href} className="mt-8 inline-block rounded-full border border-primary px-5 py-3 font-medium text-primary">{guide.action.label}</Link>
        </article>
        <section className="mt-12 border-t border-border pt-6">
          <h2 className="text-xl font-semibold">Related guides</h2>
          <ul className="mt-4 space-y-3">{guides.filter((item) => item.slug !== slug).map((item) => <li key={item.slug}><Link className="text-primary hover:underline" href={`/blog/${item.slug}`}>{item.title}</Link></li>)}</ul>
          <p className="mt-5 text-sm text-muted"><Link className="underline" href="/shipping">Shipping and returns</Link> · <Link className="underline" href="/care">Model care guide</Link></p>
        </section>
      </main>
    </>
  );
}
