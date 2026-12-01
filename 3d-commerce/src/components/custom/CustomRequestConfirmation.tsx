"use client";

import { useState } from "react";
import Link from "next/link";
import { IconCheck, IconMapPin, IconMessageCircle, IconPhoto, IconCube } from "@tabler/icons-react";

import { CustomSuccessState } from "./CustomSuccessState";
import { getCustomRequestDraft, removeCustomRequestDraft, type CustomRequestDraft } from "./customRequestDraft";
import { buildCustomRequestPayload } from "@/lib/custom-request-validation.mjs";

type Submission = { requestId: string; draft: CustomRequestDraft };

function errorMessage(data: unknown, fallback: string) {
  if (!data || typeof data !== "object") return fallback;
  const detail = data as { error?: string; message?: string | string[] };
  return Array.isArray(detail.message) ? detail.message[0] : detail.message ?? detail.error ?? fallback;
}

async function saveContact(draft: CustomRequestDraft): Promise<string> {
  const contact = draft.contact;
  const profileResponse = await fetch("/api/account/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: contact.fullName, phone: contact.phone }),
  });
  if (!profileResponse.ok) throw new Error(errorMessage(await profileResponse.json().catch(() => null), "Unable to save your mobile number."));

  const payload = {
    fullName: contact.fullName,
    phone: contact.phone,
    line1: contact.line1,
    line2: contact.line2 || undefined,
    city: contact.city,
    state: contact.state,
    postalCode: contact.postalCode,
    country: "IN",
    isDefault: true,
  };
  const response = await fetch(draft.addressId ? `/api/account/addresses/${encodeURIComponent(draft.addressId)}` : "/api/account/addresses", {
    method: draft.addressId ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const saved = await response.json().catch(() => null) as { id?: string; error?: string; message?: string | string[] } | null;
  if (!response.ok || !saved?.id) throw new Error(errorMessage(saved, "Unable to save your delivery address."));
  return saved.id;
}

export function CustomRequestConfirmation({ draftId }: { draftId: string | null }) {
  const [draft] = useState<CustomRequestDraft | null>(() => getCustomRequestDraft(draftId));
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [createdRequestId, setCreatedRequestId] = useState<string | null>(null);
  const [createdPrice, setCreatedPrice] = useState<number | null>(null);

  async function submit() {
    if (!draft || !draftId || submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const shippingAddressId = await saveContact(draft);
      let requestId = createdRequestId;
      let confirmedPrice = createdPrice ?? draft.price;
      if (!requestId) {
        const response = await fetch("/api/custom-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildCustomRequestPayload(draft, shippingAddressId, draftId)),
          cache: "no-store",
        });
        const request = await response.json().catch(() => null) as { id?: string; priceMinor?: number; error?: string; message?: string | string[] } | null;
        if (!response.ok || !request?.id) throw new Error(errorMessage(request, "Unable to submit custom request."));
        requestId = request.id;
        confirmedPrice = request.priceMinor != null ? request.priceMinor / 100 : draft.price;
        setCreatedRequestId(requestId);
        setCreatedPrice(confirmedPrice);
      }

      const uploadFiles = [...draft.files, ...(draft.modelFile ? [draft.modelFile] : [])];
      for (const [index, file] of uploadFiles.entries()) {
        const formData = new FormData();
        formData.append("file", file);
        const upload = await fetch(`/api/custom-requests/${encodeURIComponent(requestId)}/files`, {
          method: "POST",
          headers: { "X-Upload-Key": `${draftId}:${index}` },
          body: formData,
        });
        if (!upload.ok) throw new Error(errorMessage(await upload.json().catch(() => null), `Unable to upload ${file.name}.`));
      }
      removeCustomRequestDraft(draftId);
      setSubmission({ requestId, draft: { ...draft, price: confirmedPrice } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit your request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submission) {
    return <CustomSuccessState requestId={submission.requestId} price={submission.draft.price} categoryLabel={submission.draft.categoryLabel} bodyLabel={submission.draft.bodyLabel} sizeLabel={submission.draft.sizeLabel} frameLabel={submission.draft.frameLabel} />;
  }

  if (!draft) {
    return <section className="mx-auto flex min-h-[calc(100svh-5rem)] max-w-xl items-center px-4 py-16"><div className="w-full rounded-3xl border border-border bg-surface p-6 text-center shadow-[var(--shadow-card)] sm:p-7"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Request review</p><h1 className="mt-3 break-words font-serif text-3xl tracking-[-0.04em]">Your draft is no longer open.</h1><p className="mt-3 text-base leading-7 text-muted">For privacy, files are kept only while this tab stays open. Please return to the studio and review your request again.</p><Link href="/custom" className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-semibold text-white">Return to custom studio</Link></div></section>;
  }

  return (
    <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
      <Link href={`/custom?draft=${encodeURIComponent(draftId ?? "")}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-muted hover:text-primary">Edit request</Link>
      <div className="surface mt-5 overflow-hidden rounded-[28px] bg-surface">
        <header className="border-b border-border bg-[radial-gradient(circle_at_100%_0%,rgb(from_var(--primary)_r_g_b_/_0.13),transparent_45%)] p-5 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Final review</p>
          <h1 className="mt-2 break-words font-serif text-3xl tracking-[-0.045em] sm:text-5xl">Confirm your custom request.</h1>
          <p className="mt-3 max-w-2xl text-base leading-7 text-muted">Check your build and contact details. We only send the request after you confirm below.</p>
        </header>
        <div className="grid gap-5 p-5 sm:p-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.72fr)]">
          <div className="space-y-5">
            <ReviewCard title="Build estimate"><ReviewRow label="Category" value={draft.categoryLabel} /><ReviewRow label="Size" value={draft.sizeLabel} /><ReviewRow label="Estimated price" value={`₹${draft.price.toLocaleString("en-IN")}`} strong />{draft.bodyLabel !== "Not applicable" ? <ReviewRow label="Style" value={`${draft.bodyLabel} · ${draft.frameLabel}`} /> : null}</ReviewCard>
            <ReviewCard title="Reference files"><div className="flex flex-wrap gap-2 text-sm text-muted"><span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2"><IconPhoto size={16} /> {draft.files.length} photo{draft.files.length === 1 ? "" : "s"}</span>{draft.modelFile ? <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2"><IconCube size={16} /> 3D file attached</span> : <span className="rounded-full border border-border bg-background px-3 py-2">No 3D file — that&apos;s okay</span>}</div></ReviewCard>
            {draft.details ? <ReviewCard title="Your notes"><p className="whitespace-pre-wrap text-base leading-7 text-muted">{draft.details}</p></ReviewCard> : null}
          </div>
          <div className="space-y-5">
            <ReviewCard title="WhatsApp & delivery"><div className="flex gap-3"><IconMapPin size={18} className="mt-0.5 shrink-0 text-primary" /><div className="min-w-0 break-words text-base leading-7 text-muted"><p className="font-medium text-foreground">{draft.contact.fullName} · {draft.contact.phone}</p><p>{draft.contact.line1}{draft.contact.line2 ? `, ${draft.contact.line2}` : ""}</p><p>{draft.contact.city}, {draft.contact.state} — {draft.contact.postalCode}</p></div></div></ReviewCard>
            <div className="rounded-2xl border border-primary/20 bg-primary/[0.055] p-5"><div className="flex items-center gap-2 text-primary"><IconMessageCircle size={18} /><p className="text-sm font-semibold">What happens after confirmation</p></div><p className="mt-3 text-sm leading-6 text-muted">We review the request, then contact you on WhatsApp with the final feasibility, price and delivery details. The estimate above may change. Payment is collected only after you agree to the final order and shipping plan.</p></div>
            {error ? <p role="alert" className="rounded-xl border border-error/25 bg-error/10 px-4 py-3 text-sm text-error">{createdRequestId ? `${error} Your request is saved; retry to finish the remaining uploads.` : error}</p> : null}
            <button type="button" onClick={() => void submit()} disabled={submitting} aria-busy={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white transition hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"><IconCheck size={16} />{submitting ? "Submitting request…" : createdRequestId ? "Retry uploads & finish" : "Confirm & submit request"}</button>
          </div>
        </div>
      </div>
    </section>
  );
}

function ReviewCard({ title, children }: { title: string; children: React.ReactNode }) { return <section className="surface-inset rounded-2xl bg-background/35 p-5"><p className="text-sm font-semibold uppercase tracking-[0.12em] text-primary">{title}</p><div className="mt-4 space-y-3">{children}</div></section>; }
function ReviewRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) { return <div className="flex min-w-0 flex-col gap-1 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4"><span className="shrink-0 text-muted">{label}</span><span className={`min-w-0 break-words sm:text-right ${strong ? "font-semibold text-foreground" : "font-medium text-foreground"}`}>{value}</span></div>; }
