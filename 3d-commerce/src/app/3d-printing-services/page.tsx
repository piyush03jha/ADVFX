import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/layout/SiteNavbar";
export const metadata: Metadata = { title: "Custom 3D Printing Services in India | New Delhi", description: "Request physical custom 3D printed figures, collectibles and display models online from Voxel3D in New Delhi. Discuss design, size and bulk orders.", alternates: { canonical: "/3d-printing-services" } };
export default function PrintingServicesPage() {
  return <><Navbar /><main id="main-content" className="mx-auto min-h-screen max-w-4xl px-5 pb-16 pt-28 sm:pt-32">
    <h1 className="font-serif text-4xl sm:text-5xl">Custom 3D printing services in India</h1>
    <p className="mt-5 text-lg leading-8 text-muted">Voxel3D is an online 3D printing shop based in New Delhi, offering physical collectibles and custom display models. Share reference photos, dimensions or an existing 3D file for review.</p>
    <div className="mt-7 flex flex-wrap gap-3"><Link className="rounded-full border border-primary px-5 py-3 text-primary" href="/custom">Request a custom model</Link><Link className="rounded-full border border-border px-5 py-3" href="/shop">Shop ready-made designs</Link></div>
    <section className="mt-10 space-y-5">
      <h2 className="text-2xl font-semibold">What can you request?</h2><p className="leading-7 text-muted">Ask about custom action figures and static character models, personalized gifts, miniatures, cosplay helmets and masks, or bulk 3D printed display pieces. Materials, articulation and wearable fit are subject to feasibility review. Costume props are not safety equipment.</p>
      <h2 className="text-2xl font-semibold">How online 3D printing orders work</h2><ol className="list-decimal space-y-3 pl-5 leading-7 text-muted"><li>Choose a category and desired dimensions in the custom studio.</li><li>Share clear reference photographs or an existing model file and describe the intended use.</li><li>Confirm feasibility, final price and delivery arrangements with our team before payment.</li></ol>
      <h2 className="text-2xl font-semibold">3D printing in Delhi and across India</h2><p className="leading-7 text-muted">Looking for a 3D printing company near you? Our team is based in New Delhi and takes requests online. Check delivery to your location and discuss special requirements; this page does not advertise walk-in collection or industrial printing services.</p>
      <h2 className="text-2xl font-semibold">Pricing and bulk orders</h2><p className="leading-7 text-muted">Price depends on size, geometry, material, finish and quantity. Send specifications, quantity and deadline using our <Link className="text-primary underline" href="/contact?subject=Bulk%20Order">bulk order enquiry</Link>. Read our <Link className="text-primary underline" href="/blog/3d-printing-price-per-gram">price per gram guide</Link> to understand cost factors.</p><Link className="text-primary underline" href="/blog">Explore more 3D printing guides</Link>
    </section></main></>;
}
