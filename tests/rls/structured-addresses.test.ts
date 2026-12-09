import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

/**
 * families.address is generated from the structured address_* columns (or
 * the old free text until a family is updated), and an address is
 * all-or-nothing: receipts print it, so it must never be half there.
 */
describe("DB: structured family addresses", () => {
  let fixtures: Fixtures;
  let teacherA: Awaited<ReturnType<typeof signInAs>>;
  let parentA1: Awaited<ReturnType<typeof signInAs>>;

  const ermou = {
    address_street: "Ερμού",
    address_number: "12",
    address_postal_code: "10563",
    address_city: "Αθήνα",
    address_legacy: null,
  };

  beforeAll(async () => {
    fixtures = await createFixtures();
    teacherA = await signInAs(fixtures.teacherA.email, fixtures.password);
    parentA1 = await signInAs(fixtures.parentA1.email, fixtures.password);
  }, 30000);

  afterAll(async () => {
    await cleanupFixtures(fixtures);
  }, 30000);

  it("formats the generated address from the fields", async () => {
    const { data, error } = await teacherA
      .from("families")
      .update(ermou)
      .eq("id", fixtures.familyA.id)
      .select("address")
      .single();
    expect(error).toBeNull();
    expect(data?.address).toBe("Ερμού 12, 105 63 Αθήνα");
  });

  it("leaves out a missing number", async () => {
    const { data, error } = await teacherA
      .from("families")
      .update({ ...ermou, address_number: null })
      .eq("id", fixtures.familyA.id)
      .select("address")
      .single();
    expect(error).toBeNull();
    expect(data?.address).toBe("Ερμού, 105 63 Αθήνα");
  });

  it("falls back to the old free text until the fields are set", async () => {
    const admin = serviceClient();
    const { error: clearError } = await admin
      .from("families")
      .update({
        address_street: null,
        address_number: null,
        address_postal_code: null,
        address_city: null,
        address_legacy: "Ερμού 12, 10563 Αθήνα",
      })
      .eq("id", fixtures.familyA.id);
    expect(clearError).toBeNull();

    const { data } = await admin
      .from("families")
      .select("address")
      .eq("id", fixtures.familyA.id)
      .single();
    expect(data?.address).toBe("Ερμού 12, 10563 Αθήνα");
  });

  it("refuses a structured address next to the old free text", async () => {
    const { error } = await serviceClient()
      .from("families")
      .update({ ...ermou, address_legacy: "Ερμού 12" })
      .eq("id", fixtures.familyA.id);
    expect(error?.message).toMatch(/families_address_one_form/);
  });

  it("refuses a half address and a malformed ΤΚ", async () => {
    const admin = serviceClient();
    const half = await admin
      .from("families")
      .update({ ...ermou, address_city: null })
      .eq("id", fixtures.familyA.id);
    expect(half.error?.message).toMatch(/families_address_complete/);

    const badCode = await admin
      .from("families")
      .update({ ...ermou, address_postal_code: "1056" })
      .eq("id", fixtures.familyA.id);
    expect(badCode.error?.message).toMatch(/families_address_postal_code_format/);
  });

  it("can't be written directly", async () => {
    const { error } = await serviceClient()
      .from("families")
      .update({ address: "Αλλού 1" })
      .eq("id", fixtures.familyA.id);
    expect(error).not.toBeNull();
  });

  it("can't be changed by a parent", async () => {
    await serviceClient().from("families").update(ermou).eq("id", fixtures.familyA.id);
    await parentA1
      .from("families")
      .update({ ...ermou, address_street: "Αλλού" })
      .eq("id", fixtures.familyA.id);

    const { data } = await serviceClient()
      .from("families")
      .select("address_street")
      .eq("id", fixtures.familyA.id)
      .single();
    expect(data?.address_street).toBe("Ερμού");
  });
});
