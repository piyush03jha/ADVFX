"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { IconCheck, IconChevronDown, IconCreditCard, IconTruck } from "@tabler/icons-react";

import { COURIER_OPTIONS, knownCourier, shipmentTrackingUrl } from "@/lib/shipment-tracking";

type FulfillmentOrder = {
  id: string;
  orderNumber: string;
  status: string;
  totalMinor?: number;
  payment?: { status: string; provider: string; methodDetail?: string | null } | null;
  shipment?: { status: string; carrier?: string | null; trackingNumber?: string | null; trackingUrl?: string | null } | null;
};

export function CustomRequestFulfillment({
  requestId,
  estimateMinor,
  order,
  onUpdated,
}: {
  requestId: string;
  estimateMinor: number | null | undefined;
  order?: FulfillmentOrder | null;
  onUpdated: () => Promise<void>;
}) {
  const paid = order?.payment?.status === "CAPTURED";
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [amount, setAmount] = useState(String(((order?.totalMinor ?? estimateMinor ?? 0) / 100).toFixed(0)));
  const [reference, setReference] = useState("");
  const [shipment, setShipment] = useState({ status: "SHIPPED", carrier: "", trackingNumber: "", trackingUrl: "" });
  const [busy, setBusy] = useState<"payment" | "shipment" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setAmount(String(((order?.totalMinor ?? estimateMinor ?? 0) / 100).toFixed(0)));
    setShipment({
      status: order?.shipment?.status && order.shipment.status !== "PENDING" ? order.shipment.status : "SHIPPED",
      carrier: knownCourier(order?.shipment?.carrier)?.name ?? order?.shipment?.carrier ?? "",
      trackingNumber: order?.shipment?.trackingNumber ?? "",
      trackingUrl: order?.shipment?.trackingUrl ?? "",
    });
  }, [estimateMinor, order]);

  async function recordPayment() {
    const amountMinor = Math.round(Number(amount) * 100);
    if (!paymentConfirmed) {
      setError("Confirm that the agreed payment has been received.");
      return;
    }
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      setError("Enter the final amount received in rupees.");
      return;
    }
    setBusy("payment");
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/admin/custom-requests/${encodeURIComponent(requestId)}/payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountMinor, paymentReference: reference.trim() || undefined }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(Array.isArray(data?.message) ? data.message[0] : data?.message ?? data?.error ?? "Unable to record payment.");
      setMessage("Payment recorded. Shipment tracking can now be added.");
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to record payment.");
    } finally {
      setBusy(null);
    }
  }

  async function saveShipment() {
    if (!order) return;
    const carrier = shipment.carrier.trim();
    const trackingNumber = shipment.trackingNumber.trim();
    const trackingUrl = shipmentTrackingUrl(carrier, shipment.trackingUrl);
    if (!carrier || !trackingNumber) {
      setError("Select the delivery partner and enter the shipment tracking ID.");
      return;
    }
    if (!trackingUrl) {
      setError("Enter the delivery partner's official HTTPS tracking URL.");
      return;
    }
    setBusy("shipment");
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/admin/shipments/order/${encodeURIComponent(order.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: shipment.status,
          carrier,
          trackingNumber,
          trackingUrl,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message ?? data?.error ?? "Unable to save shipment tracking.");
      setMessage("Shipment tracking saved and visible in the customer account.");
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save shipment tracking.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="surface-inset min-w-0 rounded-2xl p-3 sm:p-4">
      <div className="flex items-center gap-2 text-primary">
        {paid ? <IconTruck size={18} /> : <IconCreditCard size={18} />}
        <h3 className="text-sm font-semibold">Payment & shipment</h3>
      </div>

      {!paid ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm leading-6 text-muted">After agreeing on the final price with the customer on WhatsApp, record the received payment here. This action creates the paid order and cannot be undone automatically.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Final amount received (₹)" value={amount} onChange={setAmount} inputMode="decimal" />
            <Field label="Payment reference (optional)" value={reference} onChange={setReference} />
          </div>
          <label className="flex items-start gap-3 text-sm leading-6 text-foreground">
            <input type="checkbox" checked={paymentConfirmed} onChange={(event) => setPaymentConfirmed(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
            I confirm the customer&apos;s payment has been received for the final amount above.
          </label>
          <button type="button" onClick={() => void recordPayment()} disabled={busy !== null || !paymentConfirmed} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"><IconCheck size={16} />{busy === "payment" ? "Recording payment…" : "Record payment received"}</button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="rounded-xl border border-success/25 bg-success/10 p-3 text-sm text-success">
            Payment received · ₹{((order?.totalMinor ?? 0) / 100).toLocaleString("en-IN")}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 text-sm font-medium text-foreground">Delivery partner
              <input list={`couriers-${requestId}`} value={shipment.carrier} onChange={(event) => {
                const carrier = event.target.value;
                setShipment((current) => ({ ...current, carrier, trackingUrl: knownCourier(carrier)?.url ?? "" }));
              }} className="field mt-1.5 h-11 w-full rounded-xl bg-background px-3 text-base" placeholder="Choose or type a courier" />
              <datalist id={`couriers-${requestId}`}>{COURIER_OPTIONS.map((courier) => <option key={courier.name} value={courier.name} />)}</datalist>
            </label>
            <Field label="Shipment / tracking ID" value={shipment.trackingNumber} onChange={(value) => setShipment((current) => ({ ...current, trackingNumber: value }))} />
            {!knownCourier(shipment.carrier) && shipment.carrier ? <Field label="Official tracking URL" value={shipment.trackingUrl} onChange={(value) => setShipment((current) => ({ ...current, trackingUrl: value }))} wide /> : null}
            <label className="min-w-0 text-sm font-medium text-foreground sm:col-span-2">Shipment status
              <span className="relative mt-1.5 block">
                <select value={shipment.status} onChange={(event) => setShipment((current) => ({ ...current, status: event.target.value }))} className="field h-11 w-full appearance-none rounded-xl bg-background px-3 pr-10 text-base">
                  {['LABEL_CREATED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'EXCEPTION'].map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ').toLowerCase().replace(/(^|\s)\S/g, (value) => value.toUpperCase())}</option>)}
                </select>
                <IconChevronDown aria-hidden="true" size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
              </span>
            </label>
          </div>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <button type="button" onClick={() => void saveShipment()} disabled={busy !== null} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"><IconCheck size={16} />{busy === "shipment" ? "Saving tracking…" : "Save shipment tracking"}</button>
            {order ? <Link href={`/admin/orders/${order.id}`} className="inline-flex min-h-11 items-center justify-center text-center text-sm font-semibold text-primary hover:text-primary-hover">Open full fulfilment details</Link> : null}
          </div>
        </div>
      )}

      {message ? <p role="status" className="mt-4 rounded-xl border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">{message}</p> : null}
      {error ? <p role="alert" className="mt-4 rounded-xl border border-error/25 bg-error/10 px-3 py-2 text-sm text-error">{error}</p> : null}
    </section>
  );
}

function Field({ label, value, onChange, inputMode, wide }: { label: string; value: string; onChange: (value: string) => void; inputMode?: "decimal"; wide?: boolean }) {
  return <label className={`min-w-0 text-sm font-medium text-foreground ${wide ? "sm:col-span-2" : ""}`}>{label}<input value={value} onChange={(event) => onChange(event.target.value)} inputMode={inputMode} className="field mt-1.5 h-11 w-full min-w-0 rounded-xl bg-background px-3 text-base" /></label>;
}
