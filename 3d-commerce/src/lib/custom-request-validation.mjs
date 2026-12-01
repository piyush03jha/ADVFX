export function normalizeIndianMobile(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function validateCustomContact(contact) {
  const errors = {};
  if (!contact.fullName?.trim()) errors.fullName = "Enter your full name.";
  if (!normalizeIndianMobile(contact.phone)) errors.phone = "Enter a valid 10-digit Indian WhatsApp number.";
  if (!contact.line1?.trim()) errors.line1 = "Enter your delivery address.";
  if (!contact.city?.trim()) errors.city = "Enter your city.";
  if (!contact.state?.trim()) errors.state = "Enter your state.";
  if (!/^\d{6}$/.test(contact.postalCode?.trim() ?? "")) errors.postalCode = "Enter a valid 6-digit PIN code.";
  return errors;
}

export function buildCustomRequestPayload(draft, shippingAddressId, submissionKey) {
  const requirements = [
    `Category: ${draft.categoryLabel}`,
    `Body type: ${draft.bodyLabel}`,
    `Person in frame: ${draft.frameLabel}`,
    `Requested size: ${draft.sizeLabel}`,
    draft.details ? `Additional requirements:\n${draft.details}` : "",
  ].filter(Boolean).join("\n");

  return {
    submissionKey,
    shippingAddressId,
    title: `Custom ${draft.categoryLabel}`,
    requirements,
    dimensions: draft.sizeLabel,
    notes: draft.details || undefined,
    category: draft.category,
    bodyType: draft.bodyType,
    subjectType: draft.frameType,
    personCount: draft.frameType === "couple" ? 2 : draft.frameType === "group" ? 3 : 1,
    petCount: draft.frameType === "pet" ? 1 : 0,
    sizeCm: draft.sizeCm,
  };
}
