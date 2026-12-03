import { ExpectedError } from "@/lib/expected-error";

/**
 * Customer addresses on receipts. Modus issues receipts without a cash
 * register under the ΠΟΛ.1002/2014 exemption, whose condition is that every
 * receipt shows the customer's full name AND address. Families keep one
 * household address (families.address); each receipt stores its own copy.
 */

/** Matches the families_address_length check constraint. */
export const ADDRESS_MAX_LENGTH = 200;
/** Anything shorter can't be a real street address. */
export const ADDRESS_MIN_LENGTH = 5;

/**
 * Trims an optional address: blank becomes null, and an over-long one is
 * rejected (the database would reject it anyway, less readably).
 */
export function normalizeAddress(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  if (trimmed.length > ADDRESS_MAX_LENGTH) {
    throw new ExpectedError(
      `Η διεύθυνση είναι πολύ μεγάλη (έως ${ADDRESS_MAX_LENGTH} χαρακτήρες)`,
    );
  }
  return trimmed;
}

/** Like normalizeAddress, but a receipt can't be issued without one. */
export function requireAddress(value: string | null | undefined): string {
  const address = normalizeAddress(value);
  if (!address || address.length < ADDRESS_MIN_LENGTH) {
    throw new ExpectedError(
      "Η διεύθυνση του πελάτη είναι υποχρεωτική στην απόδειξη (ΠΟΛ.1002/2014)",
    );
  }
  return address;
}

/** A receipt can't be issued without the customer's full name either. */
export function requireRecipientName(value: string | null | undefined): string {
  const name = (value ?? "").trim().replace(/\s+/g, " ");
  if (!name) {
    throw new ExpectedError(
      "Το ονοματεπώνυμο του πελάτη είναι υποχρεωτικό στην απόδειξη",
    );
  }
  return name;
}
