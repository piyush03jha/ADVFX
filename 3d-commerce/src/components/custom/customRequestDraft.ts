"use client";

/**
 * A custom request can include File objects, which cannot be serialized into a
 * URL or sessionStorage. Keep the short-lived review draft in the current tab
 * until the customer confirms it. Nothing is sent to the server at this stage.
 */
export type CustomRequestDraft = {
  category: string;
  categoryLabel: string;
  bodyType?: string;
  bodyLabel: string;
  frameType?: string;
  frameLabel: string;
  sizeCm: number;
  sizeLabel: string;
  price: number;
  details: string;
  files: File[];
  modelFile: File | null;
  contact: {
    fullName: string;
    phone: string;
    line1: string;
    line2: string;
    city: string;
    state: string;
    postalCode: string;
  };
  addressId?: string;
};

const drafts = new Map<string, CustomRequestDraft>();

export function saveCustomRequestDraft(draft: CustomRequestDraft) {
  const id = crypto.randomUUID();
  drafts.set(id, draft);
  return id;
}

export function getCustomRequestDraft(id: string | null) {
  return id ? drafts.get(id) ?? null : null;
}

export function removeCustomRequestDraft(id: string) {
  drafts.delete(id);
}
