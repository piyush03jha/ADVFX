/** Same unit-level GST calculation used by backend checkout. Prices are major units. */
export function priceIncludingGst(price: number, gstRateBps?: number | null): number {
  const minor = Math.round(price * 100);
  const tax = Math.round(minor * Math.max(0, gstRateBps ?? 1800) / 10000);
  return (minor + tax) / 100;
}
