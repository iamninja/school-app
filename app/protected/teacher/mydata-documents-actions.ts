"use server";

import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import {
  requestDocs,
  requestE3ExpenseMarks,
  requestExpenseClassifications,
} from "@/lib/mydata/client";
import {
  classifySupplierDocuments,
  markBefore,
  type SupplierDocument,
} from "@/lib/mydata/expense-classification";
import { lookUpBusinessNames, type BusinessName } from "@/lib/vies";

async function requireTeacherSession() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** yyyy-MM-dd (an <input type="date"> value) -> AADE's required dd/MM/yyyy. */
function toAadeDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * Documents suppliers/customers have transmitted to myDATA that reference
 * this business, each with whether it still needs a χαρακτηρισμός εξόδου
 * (lib/mydata/expense-classification.ts). Read-only: nothing is submitted
 * to AADE and nothing is imported into `expenses`.
 *
 * Every read must succeed. Without the characterizations, documents that
 * are already done would show as still to do.
 *
 * Deliberately always queries the "production" environment, unlike
 * sendInvoiceXml which resolves integration_settings.active_environment:
 * this is a read that never files anything, and real supplier documents
 * only ever exist in AADE's actual production system regardless of which
 * environment this app is currently issuing ITS OWN receipts to. Also
 * deliberately does not check integration_settings.enabled - that flag
 * gates real filing, not this lookup.
 */
export async function listMyDataDocumentsAction(params: {
  dateFrom: string; // yyyy-MM-dd
  dateTo: string; // yyyy-MM-dd
}): Promise<SupplierDocument[]> {
  await requireTeacherSession();

  if (!isDate(params.dateFrom) || !isDate(params.dateTo)) {
    throw new ExpectedError("Pick both dates");
  }
  if (params.dateFrom > params.dateTo) {
    throw new ExpectedError("The first date must be before the last one");
  }
  const dateFrom = toAadeDate(params.dateFrom);
  const dateTo = toAadeDate(params.dateTo);
  const environment = "production";

  const received = await requestDocs({
    mark: "0",
    dateFrom,
    dateTo,
    environment,
  });
  if (!received.ok) {
    // Missing/unconfigured production credentials is a normal state for a
    // teacher who hasn't set them up yet, not a bug.
    throw new ExpectedError(received.error);
  }
  if (received.invoices.length === 0) return [];

  const [submitted, e3] = await Promise.all([
    requestExpenseClassifications({
      mark: markBefore(received.invoices),
      environment,
    }),
    requestE3ExpenseMarks({ dateFrom, dateTo, environment }),
  ]);
  if (!submitted.ok) throw new ExpectedError(submitted.error);
  if (!e3.ok) throw new ExpectedError(e3.error);

  return classifySupplierDocuments(
    received.invoices,
    [...received.classifications, ...submitted.classifications],
    e3.marks,
  );
}

/** Far more suppliers than one check returns; bounds a direct call. */
const MAX_NAME_LOOKUPS = 50;

/**
 * Supplier names by ΑΦΜ from VIES (lib/vies.ts). Separate from the list
 * above, so a slow or unavailable VIES never holds it up.
 */
export async function lookUpSupplierNamesAction(
  afms: string[],
): Promise<Record<string, BusinessName>> {
  await requireTeacherSession();

  const valid = [...new Set(afms)].filter((afm) => /^\d{9}$/.test(afm));
  return lookUpBusinessNames(valid.slice(0, MAX_NAME_LOOKUPS));
}
