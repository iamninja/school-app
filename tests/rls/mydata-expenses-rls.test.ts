import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

/**
 * Recurring expenses sent to myDATA (rent, κοινόχρηστα, e-ΕΦΚΑ): the
 * business's own books, so the teacher's only. Also the submission log's
 * new rule that a row is about exactly one receipt or one expense document.
 */
describe("RLS: myDATA recurring expenses", () => {
  let fixtures: Fixtures;
  let teacherA: Awaited<ReturnType<typeof signInAs>>;
  let parentA1: Awaited<ReturnType<typeof signInAs>>;
  let anon: Awaited<ReturnType<typeof signInAs>>;
  let rentId: string;
  let documentId: string;
  const PERIOD = "2099-01-01";

  beforeAll(async () => {
    fixtures = await createFixtures();
    teacherA = await signInAs(fixtures.teacherA.email, fixtures.password);
    parentA1 = await signInAs(fixtures.parentA1.email, fixtures.password);
    anon = createClient(process.env.LOCAL_SUPABASE_URL!, process.env.LOCAL_SUPABASE_ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    }) as typeof teacherA;

    const admin = serviceClient();
    const rent = await admin.from("recurring_expenses").select("id").eq("kind", "rent").single();
    if (rent.error) throw rent.error;
    rentId = rent.data.id;
    const doc = await admin
      .from("mydata_expense_documents")
      .insert({ recurring_expense_id: rentId, period: PERIOD, amount: 400, status: "draft" })
      .select("id")
      .single();
    if (doc.error) throw doc.error;
    documentId = doc.data.id;
  }, 60000);

  afterAll(async () => {
    const admin = serviceClient();
    await admin.from("mydata_expense_documents").delete().gte("period", PERIOD);
    await cleanupFixtures(fixtures);
  }, 60000);

  it("the three expenses are seeded with their myDATA codes", async () => {
    const { data } = await serviceClient()
      .from("recurring_expenses")
      .select("kind, invoice_type, expense_category, e3_code")
      .order("kind");
    expect(data).toEqual([
      { kind: "common_charges", invoice_type: "13.3", expense_category: "category2_5", e3_code: "E3_585_016" },
      { kind: "efka", invoice_type: "14.5", expense_category: "category2_5", e3_code: "E3_585_007" },
      { kind: "rent", invoice_type: "16.1", expense_category: "category2_5", e3_code: "E3_585_014" },
    ]);
  });

  it("are hidden from parents and guests", async () => {
    for (const client of [parentA1, anon]) {
      expect((await client.from("recurring_expenses").select("id")).data ?? []).toHaveLength(0);
      expect((await client.from("mydata_expense_documents").select("id")).data ?? []).toHaveLength(0);
    }
  });

  it("can't be changed by parents or guests", async () => {
    for (const client of [parentA1, anon]) {
      await client.from("recurring_expenses").update({ counterpart_name: "Hacked" }).eq("id", rentId);
      await client.from("mydata_expense_documents").update({ amount: 1 }).eq("id", documentId);
      const insert = await client
        .from("mydata_expense_documents")
        .insert({ recurring_expense_id: rentId, period: "2099-02-01", status: "skipped" });
      expect(insert.error).not.toBeNull();
    }
    const admin = serviceClient();
    const rent = await admin.from("recurring_expenses").select("counterpart_name").eq("id", rentId).single();
    expect(rent.data!.counterpart_name).not.toBe("Hacked");
    const doc = await admin.from("mydata_expense_documents").select("amount").eq("id", documentId).single();
    expect(Number(doc.data!.amount)).toBe(400);
  });

  it("are managed by the teacher", async () => {
    const { data } = await teacherA.from("mydata_expense_documents").select("id").eq("id", documentId);
    expect(data).toHaveLength(1);
    const skip = await teacherA
      .from("mydata_expense_documents")
      .insert({ recurring_expense_id: rentId, period: "2099-03-01", status: "skipped" });
    expect(skip.error).toBeNull();
  });

  it("refuse a sent document without a MARK, a non-https proof link, or a duplicate MARK", async () => {
    const admin = serviceClient();
    const noMark = await admin.from("mydata_expense_documents").update({ status: "sent" }).eq("id", documentId);
    expect(noMark.error).not.toBeNull();

    const badLink = await admin
      .from("mydata_expense_documents")
      .update({ proof_url: "javascript:alert(1)" })
      .eq("id", documentId);
    expect(badLink.error).not.toBeNull();

    const first = await admin
      .from("mydata_expense_documents")
      .insert({ recurring_expense_id: rentId, period: "2099-04-01", status: "sent", mark: "400009999999001", imported: true });
    expect(first.error).toBeNull();
    const duplicate = await admin
      .from("mydata_expense_documents")
      .insert({ recurring_expense_id: rentId, period: "2099-05-01", status: "sent", mark: "400009999999001", imported: true });
    expect(duplicate.error).not.toBeNull();
  });

  it("log rows are about exactly one receipt or expense document", async () => {
    const admin = serviceClient();
    const neither = await admin
      .from("mydata_submission_log")
      .insert({ environment: "sandbox", success: false, kind: "submit" });
    expect(neither.error).not.toBeNull();

    const expenseLog = await admin
      .from("mydata_submission_log")
      .insert({ expense_document_id: documentId, environment: "sandbox", success: true, kind: "cancel" })
      .select("id")
      .single();
    expect(expenseLog.error).toBeNull();
    // Cascades with the document (cleaned up in afterAll).
  });
});
