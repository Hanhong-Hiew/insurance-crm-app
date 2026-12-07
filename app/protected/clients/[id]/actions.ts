"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { normalizeClientName } from "@/lib/client-names";

export type UpdateClientState = {
  error?: string;
  success?: string;
};

function textValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(formData: FormData, key: string) {
  const value = textValue(formData, key);
  return value || null;
}

function allTextValues(formData: FormData, key: string) {
  return formData
    .getAll(key)
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
}

function readableError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const parts = [record.message, record.details, record.hint, record.code]
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    if (parts.length) return parts.join(" ");
  }
  return fallback;
}

export async function updateClient(
  _previousState: UpdateClientState,
  formData: FormData,
): Promise<UpdateClientState> {
  const clientId = textValue(formData, "client_id");
  const clientName = normalizeClientName(textValue(formData, "client_name"));
  const supabase = await createClient();
  const { data: userData, error: userError } = await supabase.auth.getClaims();

  if (userError || !userData?.claims) {
    return { error: "You must be logged in." };
  }

  if (!clientName) {
    return { error: "Client name is required." };
  }

  try {
    const { error } = await supabase
      .from("clients")
      .update({
        client_name: clientName,
        business_registration_no: optionalText(formData, "business_registration_no"),
        client_type: textValue(formData, "client_type") || "individual",
        referral: optionalText(formData, "referral"),
        phone: optionalText(formData, "phone"),
        email: optionalText(formData, "email"),
        address: optionalText(formData, "address"),
        notes: optionalText(formData, "notes"),
      })
      .eq("id", clientId);
    if (error) throw error;

    const defaultAddressId = textValue(formData, "default_address_id");
    const addressIds = allTextValues(formData, "address_id");
    const addressLabels = formData
      .getAll("address_label")
      .map((value) => (typeof value === "string" ? value.trim() : ""));
    const addressTexts = formData
      .getAll("address_text")
      .map((value) => (typeof value === "string" ? value.trim() : ""));

    for (const [index, addressId] of addressIds.entries()) {
      const { error: addressUpdateError } = await supabase
        .from("client_addresses")
        .update({
          address_label: addressLabels[index] || null,
          address: addressTexts[index] || null,
          is_default: defaultAddressId === addressId,
        })
        .eq("id", addressId)
        .eq("client_id", clientId);
      if (addressUpdateError) throw addressUpdateError;
    }

    const newAddressText = optionalText(formData, "new_address_text");
    let newAddressId: string | null = null;
    if (newAddressText) {
      const { data: createdAddress, error: addressCreateError } = await supabase
        .from("client_addresses")
        .insert({
          client_id: clientId,
          address_label: optionalText(formData, "new_address_label"),
          address: newAddressText,
          is_default: defaultAddressId === "__new" || addressIds.length === 0,
        })
        .select("id")
        .single();
      if (addressCreateError) throw addressCreateError;
      newAddressId = createdAddress.id as string;
    }

    const selectedDefaultAddressId = defaultAddressId === "__new" ? newAddressId : defaultAddressId;
    if (selectedDefaultAddressId) {
      const { error: clearDefaultError } = await supabase
        .from("client_addresses")
        .update({ is_default: false })
        .eq("client_id", clientId)
        .neq("id", selectedDefaultAddressId);
      if (clearDefaultError) throw clearDefaultError;

      const { error: setDefaultError } = await supabase
        .from("client_addresses")
        .update({ is_default: true })
        .eq("id", selectedDefaultAddressId)
        .eq("client_id", clientId);
      if (setDefaultError) throw setDefaultError;
    }

    if (!addressIds.length && !newAddressText && optionalText(formData, "address")) {
      const { error: seedAddressError } = await supabase.from("client_addresses").insert({
        client_id: clientId,
        address_label: "Main",
        address: optionalText(formData, "address"),
        is_default: true,
      });
      if (seedAddressError) throw seedAddressError;
    }

    await supabase.from("activity_logs").insert({
      record_type: "client",
      record_id: clientId,
      action: "update",
      message: `Updated client ${clientName}.`,
      created_by: userData.claims.sub,
    });

    revalidatePath("/protected");
    revalidatePath("/protected/clients");
    revalidatePath(`/protected/clients/${clientId}`);
    return { success: "Client saved." };
  } catch (error) {
    return {
      error: readableError(error, "Client could not be saved."),
    };
  }
}
