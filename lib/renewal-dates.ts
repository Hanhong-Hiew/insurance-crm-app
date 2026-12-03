function policyDate(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

export function renewalDates(effectiveDate: string | null, expiryDate: string | null) {
  const expiry = policyDate(expiryDate);
  if (!expiry) throw new Error("Set a valid expiry date on this policy before renewing it.");
  const effective = policyDate(effectiveDate);
  if (effectiveDate && (!effective || effective > expiry)) {
    throw new Error("Check this policy's effective and expiry dates before renewing it.");
  }

  // The actual expiry includes any extension; do not repeat the old extended duration.
  expiry.setUTCDate(expiry.getUTCDate() + 1);
  const nextEffective = expiry.toISOString().slice(0, 10);
  expiry.setUTCFullYear(expiry.getUTCFullYear() + 1);
  expiry.setUTCDate(expiry.getUTCDate() - 1);
  return { effectiveDate: nextEffective, expiryDate: expiry.toISOString().slice(0, 10) };
}
