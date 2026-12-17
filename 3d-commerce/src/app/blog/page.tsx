import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/layout/SiteNavbar";
import { guides } from "@/lib/guides";

export const metadata: Metadata = { title: "3D Printing Guides & Collectible Buying Tips", description: "Learn about voxels, 3D printing costs in India, custom figurines and choosing collectible models.", alternates: { canonical: "/blog" } };

export default function BlogPage() {
  return (
    <>
      <Navbar />
      <main id="main-content" className="mx-auto min-h-screen max-w-6xl px-5 pb-16 pt-28 sm:pt-32">
        <h1 className="font-serif text-4xl sm:text-5xl">3D printing &amp; collectible guides</h1>
        <p className="mt-4 max-w-2xl leading-7 text-muted">Practical advice on choosing physical models, preparing custom orders and understanding 3D printing.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {guides.map((guide) => (
            <Link key={guide.slug} href={`/blog/${guide.slug}`} className="rounded-2xl border border-border bg-surface p-6 transition-colors hover:border-primary">
              <h2 className="text-xl font-semibold">{guide.title}</h2>
              <p className="mt-3 text-sm leading-6 text-muted">{guide.description}</p>
              <span className="mt-4 inline-block text-sm text-primary">Read guide</span>
            </Link>
          ))}
        </div>
      </main>
    </>
  );
}
