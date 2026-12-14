"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  setMarineBillingPaymentStatus,
  setMarineCommissionStatus,
  type MarineActionState,
} from "@/app/protected/marine/actions";
import { ActionMessage } from "@/components/action-message";
import { PolicyDateInput } from "@/components/policy-date-input";

export function MarineBillingStatusForm({ billingId, kind, savedStatus, savedDate }: {
  billingId: string;
  kind: "payment" | "commission";
  savedStatus: string | null;
  savedDate: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(savedStatus ?? "unpaid");
  const [state, action, pending] = useActionState<MarineActionState, FormData>(
    kind === "payment" ? setMarineBillingPaymentStatus : setMarineCommissionStatus,
    {},
  );
  useEffect(() => { setStatus(savedStatus ?? "unpaid"); }, [savedStatus]);
  useEffect(() => {
    if (state.success) router.refresh();
  }, [state.resultId, state.success, router]);
  const colour = status === "paid" ? "border-emerald-300 bg-emerald-100 text-emerald-900"
    : status === "partial" ? "border-amber-300 bg-amber-100 text-amber-900"
    : "border-red-300 bg-red-100 text-red-900";

  return <form method="post" className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }}>
    <fieldset disabled={pending} className="grid min-w-0 gap-2">
      <input name="billing_id" type="hidden" value={billingId} />
      <select aria-label={kind === "payment" ? "Premium payment status" : "Commission payment status"}
        className={`h-9 rounded-full border px-2 text-xs font-semibold outline-none ${colour}`}
        name={kind === "payment" ? "payment_status" : "commission_status"}
        value={status} onChange={event => setStatus(event.target.value)}>
        <option value="unpaid">Unpaid</option>
        {kind === "payment" && <option value="partial">Partial</option>}
        <option value="paid">Paid</option>
      </select>
      <PolicyDateInput key={savedDate ?? "empty"} defaultValue={savedDate}
        name={kind === "payment" ? "paid_date" : "commission_paid_date"} required={status === "paid"} />
      <button disabled={pending} className="h-8 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white disabled:opacity-60" type="submit">
        {pending ? "Saving..." : "Save"}
      </button>
    </fieldset>
    <div aria-live="polite">
      <ActionMessage message={state.error} messageKey={state.resultId} tone="error" />
      <ActionMessage message={state.success} messageKey={state.resultId} tone="success" />
    </div>
  </form>;
}
