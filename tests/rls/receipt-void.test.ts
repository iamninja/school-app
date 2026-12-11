import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

/**
 * Receipts are voided, never deleted (20261211175125_receipt-void.sql). The
 * properties worth proving against real Postgres:
 * - a teacher can't DELETE a receipt or its lines directly;
 * - undo_latest_receipt() gives back only the newest, never-sent number;
 * - voiding takes the credit (and a multi-month receipt's future months and
 *   discount) back out of the ledger;
 * - a voided receipt is final;
 * - parents can read the void fields but never write them.
 *
 * Each test uses its own series so the number counters don't interfere with
 * other files. Covered months are in 2027-28 so they are always in the
 * future.
 */
describe("RLS: voiding receipts", () => {
  let fixtures: Fixtures;
  let teacherA: Awaited<ReturnType<typeof signInAs>>;
  let parentA1: Awaited<ReturnType<typeof signInAs>>;
  const admin = serviceClient();
  const createdReceiptIds: string[] = [];
  const series: string[] = [];

  beforeAll(async () => {
    fixtures = await createFixtures();
    teacherA = await signInAs(fixtures.teacherA.email, fixtures.password);
    parentA1 = await signInAs(fixtures.parentA1.email, fixtures.password);
    await admin
      .from("students")
      .update({ tuition_amount: 100 })
      .eq("id", fixtures.studentA.id);
  }, 30000);

  afterAll(async () => {
    if (createdReceiptIds.length > 0) {
      await admin.from("receipts").delete().in("id", createdReceiptIds);
    }
    if (series.length > 0) {
      await admin.from("receipt_number_counters").delete().in("series", series);
    }
    await admin
      .from("family_balance_transactions")
      .delete()
      .eq("family_id", fixtures.familyA.id);
    await cleanupFixtures(fixtures);
  }, 30000);

  async function issue(seriesName: string, values: Record<string, unknown> = {}) {
    if (!series.includes(seriesName)) series.push(seriesName);
    const { data: number, error: numberError } = await teacherA.rpc(
      "next_receipt_number",
      { p_series: seriesName },
    );
    expect(numberError).toBeNull();
    const { data, error } = await teacherA
      .from("receipts")
      .insert({
        series: seriesName,
        receipt_number: number,
        recipient_name: "RLS void",
        family_id: fixtures.familyA.id,
        total_amount: 100,
        ...values,
      })
      .select("id, receipt_number")
      .single();
    expect(error).toBeNull();
    createdReceiptIds.push(data!.id);
    return data!;
  }

  async function familyBalance(): Promise<number> {
    const { data } = await admin
      .from("families")
      .select("balance")
      .eq("id", fixtures.familyA.id)
      .single();
    return Number(data?.balance ?? NaN);
  }

  async function exists(id: string) {
    const { data } = await admin.from("receipts").select("id").eq("id", id);
    return (data ?? []).length === 1;
  }

  async function nextNumber(seriesName: string) {
    const { data } = await admin
      .from("receipt_number_counters")
      .select("next_number")
      .eq("series", seriesName)
      .single();
    return data?.next_number as number;
  }

  it("never lets a teacher delete a receipt or its lines directly", async () => {
    const receipt = await issue("ΔΑ");
    await admin.from("receipt_line_items").insert({
      receipt_id: receipt.id,
      description: "Δίδακτρα",
      amount: 100,
    });

    await teacherA.from("receipts").delete().eq("id", receipt.id);
    await teacherA.from("receipt_line_items").delete().eq("receipt_id", receipt.id);

    expect(await exists(receipt.id)).toBe(true);
    const { data: lines } = await admin
      .from("receipt_line_items")
      .select("id")
      .eq("receipt_id", receipt.id);
    expect(lines).toHaveLength(1);
  });

  it("undoes the latest never-sent receipt and reuses its number", async () => {
    const before = await familyBalance();
    const receipt = await issue("ΔΒ");
    expect(await familyBalance()).toBe(before - 100);

    const { error } = await teacherA.rpc("undo_latest_receipt", {
      p_receipt_id: receipt.id,
    });

    expect(error).toBeNull();
    expect(await exists(receipt.id)).toBe(false);
    expect(await familyBalance()).toBe(before);
    expect(await nextNumber("ΔΒ")).toBe(receipt.receipt_number);

    const again = await issue("ΔΒ");
    expect(again.receipt_number).toBe(receipt.receipt_number);
  });

  it("refuses to undo a receipt that isn't the latest of its series", async () => {
    const older = await issue("ΔΓ");
    await issue("ΔΓ");

    const { error } = await teacherA.rpc("undo_latest_receipt", {
      p_receipt_id: older.id,
    });

    expect(error?.message).toMatch(/only the latest receipt/i);
    expect(await exists(older.id)).toBe(true);
  });

  it("refuses to undo a receipt that went to myDATA or was emailed", async () => {
    const sent = await issue("ΔΔ");
    await admin
      .from("receipts")
      .update({ mydata_status: "failed", mydata_error: "timeout" })
      .eq("id", sent.id);
    const { error: sentError } = await teacherA.rpc("undo_latest_receipt", {
      p_receipt_id: sent.id,
    });
    expect(sentError?.message).toMatch(/myDATA/);
    expect(await exists(sent.id)).toBe(true);

    const emailed = await issue("ΔΕ");
    await admin
      .from("receipts")
      .update({ emailed_at: new Date().toISOString() })
      .eq("id", emailed.id);
    const { error: emailedError } = await teacherA.rpc("undo_latest_receipt", {
      p_receipt_id: emailed.id,
    });
    expect(emailedError?.message).toMatch(/emailed/);
    expect(await exists(emailed.id)).toBe(true);
  });

  it("refuses undo to a parent and to a signed-out client", async () => {
    const receipt = await issue("ΔΖ");

    const { error: parentError } = await parentA1.rpc("undo_latest_receipt", {
      p_receipt_id: receipt.id,
    });
    expect(parentError).not.toBeNull();

    const anon = createClient(
      process.env.LOCAL_SUPABASE_URL!,
      process.env.LOCAL_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    const { error: anonError } = await anon.rpc("undo_latest_receipt", {
      p_receipt_id: receipt.id,
    });
    expect(anonError).not.toBeNull();

    expect(await exists(receipt.id)).toBe(true);
  });

  it("voiding takes the credit back out of the balance and keeps the receipt", async () => {
    const before = await familyBalance();
    const receipt = await issue("ΔΗ");
    expect(await familyBalance()).toBe(before - 100);

    const { error } = await teacherA
      .from("receipts")
      .update({ voided_at: new Date().toISOString(), void_reason: "Λάθος ποσό" })
      .eq("id", receipt.id);

    expect(error).toBeNull();
    expect(await exists(receipt.id)).toBe(true);
    expect(await familyBalance()).toBe(before);
    const { data: credit } = await admin
      .from("family_balance_transactions")
      .select("id")
      .eq("receipt_id", receipt.id);
    expect(credit).toHaveLength(0);
  });

  it("voiding a multi-month receipt takes back its future months and discount", async () => {
    const before = await familyBalance();
    const receipt = await issue("ΔΘ", {
      total_amount: 250,
      covers_period_start: "2027-10-01",
      covers_period_end: "2027-12-01",
      covers_agreed_amount: 250,
    });
    const { data: covering } = await admin
      .from("family_balance_transactions")
      .select("id, type")
      .eq("covering_receipt_id", receipt.id);
    // Three monthly charges plus the discount.
    expect(covering!.length).toBe(4);

    const { error } = await teacherA
      .from("receipts")
      .update({ voided_at: new Date().toISOString(), void_reason: "Λάθος μήνες" })
      .eq("id", receipt.id);

    expect(error).toBeNull();
    const { data: after } = await admin
      .from("family_balance_transactions")
      .select("id")
      .or(`covering_receipt_id.eq.${receipt.id},receipt_id.eq.${receipt.id}`);
    expect(after).toHaveLength(0);
    expect(await familyBalance()).toBe(before);
  });

  it("keeps a voided receipt final", async () => {
    const receipt = await issue("ΔΙ");
    await teacherA
      .from("receipts")
      .update({ voided_at: new Date().toISOString(), void_reason: "Λάθος" })
      .eq("id", receipt.id);
    const balance = await familyBalance();

    for (const change of [
      { voided_at: null, void_reason: null },
      { void_reason: "Άλλος λόγος" },
      { total_amount: 50 },
      { counts_toward_balance: false },
      { mydata_status: "submitted", mydata_mark: "400000001" },
    ]) {
      const { error } = await teacherA
        .from("receipts")
        .update(change)
        .eq("id", receipt.id);
      expect(error?.message, JSON.stringify(change)).toMatch(
        /voided receipt cannot be changed|violates check constraint/,
      );
    }
    expect(await familyBalance()).toBe(balance);
  });

  it("needs a reason to void, and a cancellation MARK only on a voided receipt", async () => {
    const receipt = await issue("ΔΚ");

    const { error: noReason } = await teacherA
      .from("receipts")
      .update({ voided_at: new Date().toISOString() })
      .eq("id", receipt.id);
    expect(noReason?.message).toMatch(/receipts_void_reason/);

    const { error: markOnly } = await teacherA
      .from("receipts")
      .update({ mydata_cancellation_mark: "900000001" })
      .eq("id", receipt.id);
    expect(markOnly?.message).toMatch(/receipts_cancellation_mark_needs_void/);
  });

  it("lets a parent read the void fields but not write them", async () => {
    const receipt = await issue("ΔΛ");
    const voidedAt = new Date().toISOString();
    await teacherA
      .from("receipts")
      .update({ voided_at: voidedAt, void_reason: "Λάθος" })
      .eq("id", receipt.id);

    const { data, error } = await parentA1
      .from("receipts")
      .select("id, voided_at, void_reason, mydata_cancellation_mark")
      .eq("id", receipt.id)
      .single();
    expect(error).toBeNull();
    expect(data?.void_reason).toBe("Λάθος");

    const { data: updated } = await parentA1
      .from("receipts")
      .update({ void_reason: "Άλλο" })
      .eq("id", receipt.id)
      .select("id");
    expect(updated ?? []).toHaveLength(0);

    const live = await issue("ΔΜ");
    const { data: parentVoid } = await parentA1
      .from("receipts")
      .update({ voided_at: voidedAt, void_reason: "Από γονέα" })
      .eq("id", live.id)
      .select("id");
    expect(parentVoid ?? []).toHaveLength(0);
    const { data: still } = await admin
      .from("receipts")
      .select("voided_at")
      .eq("id", live.id)
      .single();
    expect(still?.voided_at).toBeNull();
  });
});
