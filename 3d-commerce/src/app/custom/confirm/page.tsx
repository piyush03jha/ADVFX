"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { Navbar } from "@/components/layout/SiteNavbar";
import { CustomRequestConfirmation } from "@/components/custom/CustomRequestConfirmation";

function CustomConfirmationContent() {
  const searchParams = useSearchParams();
  return <CustomRequestConfirmation draftId={searchParams.get("draft")} />;
}

export default function CustomConfirmationPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <Navbar />
      <main id="main-content" className="pt-20 sm:pt-24">
        <Suspense fallback={<div className="mx-auto max-w-5xl px-4 py-16 text-sm text-muted">Loading request review…</div>}>
          <CustomConfirmationContent />
        </Suspense>
      </main>
    </div>
  );
}
