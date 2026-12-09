"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ADDRESS_LIMITS,
  addressFromGoogleComponents,
  type AddressFormValue,
  type GoogleAddressComponent,
} from "@/lib/address";

/**
 * Street, number, ΤΚ and city inputs. Manual entry always works; when
 * NEXT_PUBLIC_GOOGLE_PLACES_API_KEY is set, typing in the street field also
 * offers Google Places suggestions, and picking one fills all four fields
 * (still editable). The key is a browser key: restrict it in Google Cloud
 * to this site's domains (HTTP referrers) and to Places API (New) only,
 * with a daily quota.
 */

const LABELS = {
  en: {
    street: "Street",
    number: "No.",
    postalCode: "Postal code (ΤΚ)",
    city: "City / area",
    fromLegacy: "Split from the old address - check it before saving:",
    confirm: "Looks right",
    suggestions: "Address suggestions",
  },
  el: {
    street: "Οδός",
    number: "Αριθμός",
    postalCode: "ΤΚ",
    city: "Πόλη / περιοχή",
    fromLegacy: "Από την παλιά διεύθυνση - ελέγξτε την πριν την αποθήκευση:",
    confirm: "Είναι σωστή",
    suggestions: "Προτάσεις διευθύνσεων",
  },
} as const;

export interface AddressFieldsProps {
  value: AddressFormValue;
  onChange: (value: AddressFormValue) => void;
  /** UI language: the teacher console is English, parents see Greek. */
  lang?: "en" | "el";
  /** Prefix for the inputs' ids (labels, tests). */
  idPrefix?: string;
  /** The old free text these fields were split from, shown for checking. */
  legacyText?: string | null;
  /** Called by the "Looks right" button under the legacy text. */
  onConfirmLegacy?: () => void;
  disabled?: boolean;
}

export function AddressFields({
  value,
  onChange,
  lang = "en",
  idPrefix,
  legacyText,
  onConfirmLegacy,
  disabled,
}: AddressFieldsProps) {
  const generated = useId();
  const prefix = idPrefix ?? `address-${generated}`;
  const text = LABELS[lang];
  const set = (field: keyof AddressFormValue) => (next: string) =>
    onChange({ ...value, [field]: next });

  return (
    <div className="space-y-3">
      {legacyText ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          <p>
            {text.fromLegacy} <span className="font-medium">«{legacyText}»</span>
          </p>
          {onConfirmLegacy ? (
            <button
              type="button"
              className="mt-1 underline underline-offset-2"
              onClick={onConfirmLegacy}
              disabled={disabled}
            >
              {text.confirm}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="grid grid-cols-[1fr_6rem] gap-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-street`}>{text.street}</Label>
          <StreetInput
            id={`${prefix}-street`}
            value={value.street}
            onChange={set("street")}
            onPick={(picked) =>
              // Keep what Google doesn't know (e.g. no ΤΚ) as typed.
              onChange({
                street: picked.street || value.street,
                number: picked.number || value.number,
                postalCode: picked.postalCode || value.postalCode,
                city: picked.city || value.city,
              })
            }
            disabled={disabled}
            suggestionsLabel={text.suggestions}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-number`}>{text.number}</Label>
          <Input
            id={`${prefix}-number`}
            value={value.number}
            onChange={(event) => set("number")(event.target.value)}
            maxLength={ADDRESS_LIMITS.number}
            autoComplete="off"
            placeholder="12"
            disabled={disabled}
          />
        </div>
      </div>
      <div className="grid grid-cols-[7rem_1fr] gap-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-postal-code`}>{text.postalCode}</Label>
          <Input
            id={`${prefix}-postal-code`}
            value={value.postalCode}
            onChange={(event) => set("postalCode")(event.target.value)}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={7}
            placeholder="105 63"
            disabled={disabled}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-city`}>{text.city}</Label>
          <Input
            id={`${prefix}-city`}
            value={value.city}
            onChange={(event) => set("city")(event.target.value)}
            maxLength={ADDRESS_LIMITS.city}
            autoComplete="address-level2"
            placeholder="Αθήνα"
            disabled={disabled}
          />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Street input with optional Google Places (New) suggestions
// ---------------------------------------------------------------------------

const PLACES_KEY = process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY;
const PLACES_BASE = "https://places.googleapis.com/v1";

interface Suggestion {
  placeId: string;
  text: string;
}

function newSessionToken(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function StreetInput({
  id,
  value,
  onChange,
  onPick,
  disabled,
  suggestionsLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onPick: (value: AddressFormValue) => void;
  disabled?: boolean;
  suggestionsLabel: string;
}) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  // One session per pick: autocomplete calls + the details call that ends it.
  const session = useRef<string | null>(null);

  useEffect(() => {
    // Only for what the user types, never for a value set from outside.
    if (!PLACES_KEY || !typed || value.trim().length < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      session.current ??= newSessionToken();
      try {
        const response = await fetch(`${PLACES_BASE}/places:autocomplete`, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": PLACES_KEY,
            "X-Goog-FieldMask":
              "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",
          },
          body: JSON.stringify({
            input: value,
            sessionToken: session.current,
            languageCode: "el",
            includedRegionCodes: ["gr"],
          }),
        });
        if (!response.ok) return;
        const data = (await response.json()) as {
          suggestions?: Array<{ placePrediction?: { placeId?: string; text?: { text?: string } } }>;
        };
        const next = (data.suggestions ?? [])
          .map((s) => ({ placeId: s.placePrediction?.placeId ?? "", text: s.placePrediction?.text?.text ?? "" }))
          .filter((s) => s.placeId && s.text)
          .slice(0, 5);
        setSuggestions(next);
        setOpen(next.length > 0);
      } catch {
        // Autofill is a convenience: on any failure, typing still works.
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, typed]);

  const pick = async (suggestion: Suggestion) => {
    setOpen(false);
    setSuggestions([]);
    setTyped(false);
    const token = session.current;
    session.current = null;
    if (!PLACES_KEY) return;
    try {
      const params = new URLSearchParams({ languageCode: "el" });
      if (token) params.set("sessionToken", token);
      const response = await fetch(
        `${PLACES_BASE}/places/${encodeURIComponent(suggestion.placeId)}?${params}`,
        {
          headers: {
            "X-Goog-Api-Key": PLACES_KEY,
            "X-Goog-FieldMask": "addressComponents",
          },
        },
      );
      if (!response.ok) return;
      const data = (await response.json()) as { addressComponents?: GoogleAddressComponent[] };
      onPick(addressFromGoogleComponents(data.addressComponents));
    } catch {
      // Keep what was typed.
    }
  };

  const listId = `${id}-suggestions`;
  const showList = Boolean(PLACES_KEY) && open && suggestions.length > 0;

  return (
    <div className="relative">
      <Input
        id={id}
        value={value}
        onChange={(event) => {
          setTyped(true);
          if (event.target.value.trim().length < 3) {
            setSuggestions([]);
            setOpen(false);
          }
          onChange(event.target.value);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
        maxLength={ADDRESS_LIMITS.street}
        autoComplete={PLACES_KEY ? "off" : "address-line1"}
        placeholder="Ερμού"
        disabled={disabled}
        role={PLACES_KEY ? "combobox" : undefined}
        aria-expanded={PLACES_KEY ? showList : undefined}
        aria-controls={PLACES_KEY ? listId : undefined}
        aria-autocomplete={PLACES_KEY ? "list" : undefined}
      />
      {showList ? (
        <div className="absolute z-50 mt-1 w-full min-w-64 rounded-md border bg-popover p-1 text-sm shadow-md">
          <ul id={listId} role="listbox" aria-label={suggestionsLabel}>
            {suggestions.map((suggestion) => (
              <li key={suggestion.placeId} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="w-full rounded-sm px-2 py-1.5 text-left hover:bg-accent"
                  // mousedown, so the input's blur doesn't close the list first.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    void pick(suggestion);
                  }}
                >
                  {suggestion.text}
                </button>
              </li>
            ))}
          </ul>
          <p className="px-2 pt-1 text-right text-[10px] text-muted-foreground">powered by Google</p>
        </div>
      ) : null}
    </div>
  );
}
