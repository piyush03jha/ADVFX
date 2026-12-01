export type CustomContact = {
  fullName: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
};

export function normalizeIndianMobile(value: string): string | null;
export function validateCustomContact(contact: CustomContact): Partial<Record<keyof CustomContact, string>>;
export function buildCustomRequestPayload(
  draft: {
    category: string;
    categoryLabel: string;
    bodyType?: string;
    bodyLabel: string;
    frameType?: string;
    frameLabel: string;
    sizeCm: number;
    sizeLabel: string;
    details: string;
  },
  shippingAddressId: string,
  submissionKey: string,
): Record<string, unknown>;
