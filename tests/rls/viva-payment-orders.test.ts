import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

/**
 * Viva online payments: who can see payment orders and links, that only
 * service_role can settle, and that settling is idempotent and issues
 * exactly one receipt whose triggers do the ledger work (balance credit,
 * and posting the covered months for a prepayment).
 *
 * Periods are in 2027-28 so they are always in the future.
 */
describe("RLS: Viva payment orders", () => {
  let fixtures: Fixtures;
  let teacherA: Awaited<ReturnType<typeof signInAs>>;
  let teacherB: Awaited<ReturnType<typeof signInAs>>;
  let parentA: Awaited<ReturnType<typeof signInAs>>;
  let parentB: Awaited<ReturnType<typeof signInAs>>;
  const admin = serviceClient();

  beforeAll(async () => {
    fixtures = await createFixtures();
    teacherA = await signInAs(fixtures.teacherA.email, fixtures.password);
    teacherB = await signInAs(fixtures.teacherB.email, fixtures.password);
    parentA = await signInAs(fixtures.parentA1.email, fixtures.password);
    parentB = await signInAs(fixtures.parentB1.email, fixtures.password);
    await admin
      .from("students")
      .update({ tuition_amount: 120 })
      .eq("id", fixtures.studentA.id);
  }, 30000);

  afterAll(async () => {
    const families = [fixtures.familyA.id, fixtures.familyB.id];
    const { data: orders } = await admin
      .from("viva_payment_orders")
      .select("receipt_id")
      .in("family_id", families);
    await admin.from("viva_payment_orders").delete().in("family_id", families);
    const receiptIds = (orders ?? [])
      .map((o) => o.receipt_id as string | null)
      .filter((id): id is string => !!id);
    if (receiptIds.length > 0) {
      await admin.from("receipts").delete().in("id", receiptIds);
    }
    await admin.from("family_payment_links").delete().in("family_id", families);
    await admin
      .from("family_balance_transactions")
      .delete()
      .in("family_id", families);
    await cleanupFixtures(fixtures);
  }, 30000);

  async function createOrder(values: Record<string, unknown> = {}) {
    const amount = (values.amount as number | undefined) ?? 50;
    const { data, error } = await admin
      .from("viva_payment_orders")
      .insert({
        family_id: fixtures.familyA.id,
        order_code: String(7000000000000000n + BigInt(Math.floor(Math.random() * 1e9))),
        amount,
        kind: "balance",
        via: "portal",
        environment: "demo",
        recipient_name: "RLS Viva",
        line_items: [
          { student_id: fixtures.studentA.id, description: "Δίδακτρα", amount },
        ],
        ...values,
      })
      .select("id, order_code, amount")
      .single();
    if (error || !data) throw new Error(`createOrder: ${error?.message}`);
    return data as { id: string; order_code: string; amount: number };
  }

  async function familyBalance(): Promise<number> {
    const { data } = await admin
      .from("families")
      .select("balance")
      .eq("id", fixtures.familyA.id)
      .single();
    return Number(data?.balance ?? NaN);
  }

  describe("visibility", () => {
    let orderId: string;

    beforeAll(async () => {
      orderId = (await createOrder()).id;
    });

    it("lets a parent read their own family's orders only", async () => {
      const own = await parentA.from("viva_payment_orders").select("id");
      expect(own.data?.map((o) => o.id)).toContain(orderId);

      const other = await parentB.from("viva_payment_orders").select("id");
      expect(other.data?.map((o) => o.id) ?? []).not.toContain(orderId);
    });

    it("lets the owning teacher read the order, not another teacher", async () => {
      const own = await teacherA
        .from("viva_payment_orders")
        .select("id")
        .eq("id", orderId);
      expect(own.data).toHaveLength(1);

      const other = await teacherB
        .from("viva_payment_orders")
        .select("id")
        .eq("id", orderId);
      expect(other.data ?? []).toHaveLength(0);
    });

    it("refuses inserts and updates from parents and teachers", async () => {
      const insert = await parentA.from("viva_payment_orders").insert({
        family_id: fixtures.familyA.id,
        amount: 1,
        kind: "custom",
        via: "portal",
        environment: "demo",
        recipient_name: "x",
        line_items: [],
      });
      expect(insert.error).not.toBeNull();

      await teacherA
        .from("viva_payment_orders")
        .update({ status: "paid" })
        .eq("id", orderId);
      const { data } = await admin
        .from("viva_payment_orders")
        .select("status")
        .eq("id", orderId)
        .single();
      expect(data?.status).toBe("pending");
    });

    it("keeps payment links teacher-only and tenant-scoped", async () => {
      const token = randomBytes(32).toString("base64url");
      const own = await teacherA
        .from("family_payment_links")
        .upsert({ family_id: fixtures.familyA.id, token });
      expect(own.error).toBeNull();

      const other = await teacherB
        .from("family_payment_links")
        .upsert({
          family_id: fixtures.familyA.id,
          token: randomBytes(32).toString("base64url"),
        });
      expect(other.error).not.toBeNull();

      const parent = await parentA.from("family_payment_links").select("token");
      expect(parent.data ?? []).toHaveLength(0);
    });

    it("does not let authenticated users call the settle or cap functions", async () => {
      const settle = await parentA.rpc("settle_viva_order", {
        p_order_code: "1",
        p_transaction_id: randomUUID(),
        p_amount: 1,
      });
      expect(settle.error).not.toBeNull();

      const cap = await teacherA.rpc("remaining_billable_months", {
        p_family_id: fixtures.familyA.id,
      });
      expect(cap.error).not.toBeNull();
    });
  });

  describe("remaining_billable_months", () => {
    async function postCharge(period: string) {
      const { error } = await admin.from("family_balance_transactions").insert({
        family_id: fixtures.familyA.id,
        type: "monthly_charge",
        amount: 120,
        period,
        description: `Charge ${period}`,
        source: "manual",
      });
      if (error) throw new Error(`postCharge: ${error.message}`);
    }

    afterAll(async () => {
      await admin
        .from("family_balance_transactions")
        .delete()
        .eq("family_id", fixtures.familyA.id)
        .eq("type", "monthly_charge");
    });

    it("counts the billable months left in the school year", async () => {
      await postCharge("2027-09-01");
      const { data, error } = await admin.rpc("remaining_billable_months", {
        p_family_id: fixtures.familyA.id,
      });
      expect(error).toBeNull();
      // Default school year Sep-May: October through May.
      expect(data).toBe(8);
    });

    it("is 0 once the last month of the school year is charged", async () => {
      await postCharge("2028-05-01");
      const { data } = await admin.rpc("remaining_billable_months", {
        p_family_id: fixtures.familyA.id,
      });
      expect(data).toBe(0);
    });
  });

  describe("settle_viva_order", () => {
    it("issues one receipt, credits the balance, and is idempotent", async () => {
      const order = await createOrder({ amount: 50 });
      const before = await familyBalance();
      const txn = randomUUID();

      const first = await admin.rpc("settle_viva_order", {
        p_order_code: order.order_code,
        p_transaction_id: txn,
        p_amount: 50,
      });
      expect(first.error).toBeNull();
      const firstRow = first.data?.[0];
      expect(firstRow?.status).toBe("paid");
      expect(firstRow?.receipt_id).toBeTruthy();

      const second = await admin.rpc("settle_viva_order", {
        p_order_code: order.order_code,
        p_transaction_id: txn,
        p_amount: 50,
      });
      expect(second.data?.[0]?.receipt_id).toBe(firstRow?.receipt_id);

      const { data: receipts } = await admin
        .from("receipts")
        .select("id, payment_method, total_amount")
        .eq("id", firstRow!.receipt_id);
      expect(receipts).toHaveLength(1);
      expect(receipts?.[0]?.payment_method).toBe(7);
      expect(Number(receipts?.[0]?.total_amount)).toBe(50);

      const { data: items } = await admin
        .from("receipt_line_items")
        .select("student_id, amount")
        .eq("receipt_id", firstRow!.receipt_id);
      expect(items).toEqual([
        { student_id: fixtures.studentA.id, amount: 50 },
      ]);

      expect(await familyBalance()).toBeCloseTo(before - 50, 2);
    });

    it("parks an amount mismatch as needs_review without a receipt", async () => {
      const order = await createOrder({ amount: 80 });
      const { data } = await admin.rpc("settle_viva_order", {
        p_order_code: order.order_code,
        p_transaction_id: randomUUID(),
        p_amount: 79.99,
      });
      expect(data?.[0]?.status).toBe("needs_review");
      expect(data?.[0]?.receipt_id).toBeNull();

      const { data: row } = await admin
        .from("viva_payment_orders")
        .select("status, receipt_id, last_error")
        .eq("id", order.id)
        .single();
      expect(row?.status).toBe("needs_review");
      expect(row?.receipt_id).toBeNull();
      expect(row?.last_error).toMatch(/79\.99/);
    });

    it("refuses an unknown order code", async () => {
      const { error } = await admin.rpc("settle_viva_order", {
        p_order_code: "0000000000000001",
        p_transaction_id: randomUUID(),
        p_amount: 1,
      });
      expect(error?.message).toMatch(/Unknown Viva order/);
    });

    it("posts the covered months for a prepayment and nets them to zero", async () => {
      const order = await createOrder({
        amount: 240,
        kind: "prepay",
        covers_period_start: "2027-10-01",
        covers_period_end: "2027-11-01",
      });
      const before = await familyBalance();

      const { data, error } = await admin.rpc("settle_viva_order", {
        p_order_code: order.order_code,
        p_transaction_id: randomUUID(),
        p_amount: 240,
      });
      expect(error).toBeNull();
      const receiptId = data?.[0]?.receipt_id as string;

      const { data: charges } = await admin
        .from("family_balance_transactions")
        .select("period, amount")
        .eq("covering_receipt_id", receiptId)
        .eq("type", "monthly_charge")
        .order("period");
      expect(charges?.map((c) => c.period)).toEqual(["2027-10-01", "2027-11-01"]);

      // +240 of charges, -240 receipt credit.
      expect(await familyBalance()).toBeCloseTo(before, 2);
    });
  });
});
