import { ExpectedError } from "@/lib/expected-error";

/**
 * Structured Greek postal addresses: street, number, postal code (ΤΚ) and
 * city, stored as separate columns. Families keep one household address
 * (families.address_* - `families.address` is a generated, formatted copy
 * the receipts read); each receipt stores the formatted text it printed.
 *
 * ΠΟΛ.1002/2014 (receipts without a cash register) requires the customer's
 * full name AND address on every receipt, so a receipt needs a complete
 * address: street, ΤΚ and city. The number is optional - some village
 * addresses have none.
 */

export interface StructuredAddress {
  street: string;
  /** "12", "12Α", "12-14"; null when the address has no number. */
  number: string | null;
  /** Five digits, no space ("10563"). */
  postalCode: string;
  city: string;
}

/** What a form sends: any part may be missing or blank. */
export interface AddressInput {
  street?: string | null;
  number?: string | null;
  postalCode?: string | null;
  city?: string | null;
}

/** Column limits; they match the families_address_* check constraints. */
export const ADDRESS_LIMITS = {
  street: 120,
  number: 15,
  city: 60,
} as const;

const POSTAL_CODE_PATTERN = /^\d{5}$/;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

/** "105 63" / "10563" / "ΤΚ 10563" -> "10563"; other input is returned trimmed. */
export function cleanPostalCode(value: string | null | undefined): string {
  const trimmed = clean(value).replace(/^(?:Τ\.?\s?Κ\.?|T\.?\s?K\.?)\s*:?\s*/i, "");
  const digits = trimmed.replace(/\s/g, "");
  return /^\d+$/.test(digits) ? digits : trimmed;
}

/** "10563" -> "105 63", the way Greek addresses write it. */
export function formatPostalCode(postalCode: string): string {
  return POSTAL_CODE_PATTERN.test(postalCode)
    ? `${postalCode.slice(0, 3)} ${postalCode.slice(3)}`
    : postalCode;
}

/**
 * "Ερμού 12, 105 63 Αθήνα". Keep in step with the generated
 * families.address column (migration structured-addresses).
 */
export function formatAddress(address: StructuredAddress): string {
  const street = address.number ? `${address.street} ${address.number}` : address.street;
  return `${street}, ${formatPostalCode(address.postalCode)} ${address.city}`;
}

/** True when nothing at all was entered. */
export function isBlankAddress(input: AddressInput | null | undefined): boolean {
  if (!input) return true;
  return !clean(input.street) && !clean(input.number) && !clean(input.postalCode) && !clean(input.city);
}

/**
 * Validates an optional address: all blank becomes null; otherwise street,
 * ΤΚ and city are required (the number is optional). Messages are Greek
 * because parents see them too.
 */
export function normalizeAddress(input: AddressInput | null | undefined): StructuredAddress | null {
  if (isBlankAddress(input)) return null;

  const street = clean(input?.street);
  const number = clean(input?.number);
  const postalCode = cleanPostalCode(input?.postalCode);
  const city = clean(input?.city);

  if (!street) throw new ExpectedError("Συμπληρώστε την οδό της διεύθυνσης");
  if (!postalCode) throw new ExpectedError("Συμπληρώστε τον ταχυδρομικό κώδικα (ΤΚ)");
  if (!POSTAL_CODE_PATTERN.test(postalCode)) {
    throw new ExpectedError("Ο ταχυδρομικός κώδικας (ΤΚ) έχει 5 ψηφία");
  }
  if (!city) throw new ExpectedError("Συμπληρώστε την πόλη/περιοχή της διεύθυνσης");
  if (street.length > ADDRESS_LIMITS.street) {
    throw new ExpectedError(`Η οδός είναι πολύ μεγάλη (έως ${ADDRESS_LIMITS.street} χαρακτήρες)`);
  }
  if (number.length > ADDRESS_LIMITS.number) {
    throw new ExpectedError(`Ο αριθμός είναι πολύ μεγάλος (έως ${ADDRESS_LIMITS.number} χαρακτήρες)`);
  }
  if (city.length > ADDRESS_LIMITS.city) {
    throw new ExpectedError(`Η πόλη είναι πολύ μεγάλη (έως ${ADDRESS_LIMITS.city} χαρακτήρες)`);
  }

  return { street, number: number || null, postalCode, city };
}

/** Like normalizeAddress, but a receipt can't be issued without one. */
export function requireAddress(input: AddressInput | null | undefined): StructuredAddress {
  const address = normalizeAddress(input);
  if (!address) {
    throw new ExpectedError(
      "Η διεύθυνση του πελάτη είναι υποχρεωτική στην απόδειξη (ΠΟΛ.1002/2014)",
    );
  }
  return address;
}

/** The families columns for an address (null clears it). Always drops the legacy text. */
export function familyAddressColumns(address: StructuredAddress | null) {
  return {
    address_street: address?.street ?? null,
    address_number: address?.number ?? null,
    address_postal_code: address?.postalCode ?? null,
    address_city: address?.city ?? null,
    address_legacy: null,
  };
}

/** A families row's structured columns, or null when it has none. */
export function addressFromFamilyRow(row: {
  address_street?: string | null;
  address_number?: string | null;
  address_postal_code?: string | null;
  address_city?: string | null;
} | null | undefined): StructuredAddress | null {
  if (!row?.address_street || !row.address_postal_code || !row.address_city) return null;
  return {
    street: row.address_street,
    number: row.address_number ?? null,
    postalCode: row.address_postal_code,
    city: row.address_city,
  };
}

// ---------------------------------------------------------------------------
// Splitting an old free-text address
// ---------------------------------------------------------------------------

/** "12", "12Α", "12-14", "12 Α". */
const NUMBER = String.raw`\d{1,4}(?:\s?[Α-Ωα-ωA-Za-z](?![Α-Ωα-ωA-Za-z]))?(?:\s?[-–/]\s?\d{1,4}[Α-Ωα-ωA-Za-z]?)?`;
const STREET_WITH_NUMBER = new RegExp(String.raw`^(.*\D)\s+(${NUMBER})$`, "u");
const STREET_NUMBER_CITY = new RegExp(String.raw`^(.*?\D)\s+(${NUMBER})\s+(\D+)$`, "u");
const POSTAL_CODE_IN_TEXT = /(?:(?:Τ\.?\s?Κ\.?|T\.?\s?K\.?)\s*:?\s*)?(?<!\d)(\d{3})\s?(\d{2})(?!\d)/iu;

export interface ParsedAddress {
  street: string;
  number: string;
  postalCode: string;
  city: string;
  /** Every part was found and nothing was left over. Still worth a look. */
  complete: boolean;
}

/**
 * Best-effort split of a free-text Greek address ("Ερμού 12, 10563 Αθήνα",
 * "Τ.Κ. 54622 Θεσσαλονίκη, Τσιμισκή 5") into form fields, for the teacher
 * to check. What can't be placed stays in the street field.
 */
export function parseGreekAddress(text: string | null | undefined): ParsedAddress {
  let rest = clean(text);
  const empty = { street: "", number: "", postalCode: "", city: "", complete: false };
  if (!rest) return empty;

  let postalCode = "";
  let segments: string[];
  const match = POSTAL_CODE_IN_TEXT.exec(rest);
  if (match) {
    postalCode = `${match[1]}${match[2]}`;
    const before = rest.slice(0, match.index);
    const after = rest.slice(match.index + match[0].length);
    segments = [...before.split(","), ...after.split(",")];
  } else {
    segments = rest.split(",");
  }
  segments = segments.map((s) => s.trim().replace(/^[,.\-–\s]+|[,\-–\s]+$/g, "")).filter(Boolean);
  rest = "";

  let street = "";
  let number = "";
  let city = "";

  const streetIndex = segments.findIndex((s) => STREET_WITH_NUMBER.test(s));
  if (streetIndex >= 0) {
    const [, s, n] = STREET_WITH_NUMBER.exec(segments[streetIndex])!;
    street = s.trim();
    number = n.replace(/\s/g, "");
    segments.splice(streetIndex, 1);
  } else if (segments.length > 0) {
    // "Ερμού 12 Αθήνα": street, number and city without a comma.
    const inline = STREET_NUMBER_CITY.exec(segments[0]);
    if (inline) {
      street = inline[1].trim();
      number = inline[2].replace(/\s/g, "");
      city = inline[3].trim();
      segments.splice(0, 1);
    } else {
      street = segments.shift()!;
    }
  }

  if (!city && segments.length > 0) city = segments.pop()!;
  const leftover = segments.length > 0;
  if (leftover) street = [street, ...segments].filter(Boolean).join(", ");

  return {
    street,
    number,
    postalCode,
    city,
    complete: Boolean(street && number && postalCode && city && !leftover),
  };
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

/** The four inputs of an address form; always strings. */
export interface AddressFormValue {
  street: string;
  number: string;
  postalCode: string;
  city: string;
}

export const EMPTY_ADDRESS_FORM: AddressFormValue = {
  street: "",
  number: "",
  postalCode: "",
  city: "",
};

/**
 * A form's starting value: the structured address, or - for a family that
 * only has the old free text - a best-effort split of it (`fromLegacy`, so
 * the form can ask the teacher to check it).
 */
export function addressFormFrom(
  structured: StructuredAddress | null | undefined,
  legacy?: string | null,
): { value: AddressFormValue; fromLegacy: boolean } {
  if (structured) {
    return {
      value: {
        street: structured.street,
        number: structured.number ?? "",
        postalCode: structured.postalCode,
        city: structured.city,
      },
      fromLegacy: false,
    };
  }
  if (legacy?.trim()) {
    const { street, number, postalCode, city } = parseGreekAddress(legacy);
    return { value: { street, number, postalCode, city }, fromLegacy: true };
  }
  return { value: { ...EMPTY_ADDRESS_FORM }, fromLegacy: false };
}

/** Client-side check matching normalizeAddress; null when fine. */
export function addressFormError(value: AddressFormValue, required: boolean): string | null {
  if (!required && isBlankAddress(value)) return null;
  try {
    requireAddress(value);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Μη έγκυρη διεύθυνση";
  }
}

// ---------------------------------------------------------------------------
// Google Places (optional autofill)
// ---------------------------------------------------------------------------

export interface GoogleAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

/**
 * A Place Details (New) addressComponents list -> form fields. Anything
 * Google doesn't know stays blank for the user to fill in.
 */
export function addressFromGoogleComponents(
  components: GoogleAddressComponent[] | null | undefined,
): AddressFormValue {
  const find = (...types: string[]) => {
    for (const type of types) {
      const match = components?.find((c) => c.types?.includes(type));
      if (match?.longText) return match.longText.trim();
    }
    return "";
  };
  return {
    street: find("route"),
    number: find("street_number"),
    postalCode: cleanPostalCode(find("postal_code")),
    city: find("locality", "postal_town", "administrative_area_level_5", "administrative_area_level_4", "administrative_area_level_3"),
  };
}

/** A receipt can't be issued without the customer's full name either. */
export function requireRecipientName(value: string | null | undefined): string {
  const name = clean(value);
  if (!name) {
    throw new ExpectedError(
      "Το ονοματεπώνυμο του πελάτη είναι υποχρεωτικό στην απόδειξη",
    );
  }
  return name;
}
