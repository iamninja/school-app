import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

describe("RLS: parent/family isolation", () => {
  let fixtures: Fixtures;
  let parentA1: Awaited<ReturnType<typeof signInAs>>;
  let parentB1: Awaited<ReturnType<typeof signInAs>>;
  let teacherA: Awaited<ReturnType<typeof signInAs>>;

  beforeAll(async () => {
    fixtures = await createFixtures();
    parentA1 = await signInAs(fixtures.parentA1.email, fixtures.password);
    parentB1 = await signInAs(fixtures.parentB1.email, fixtures.password);
    teacherA = await signInAs(fixtures.teacherA.email, fixtures.password);
  }, 30000);

  afterAll(async () => {
    await cleanupFixtures(fixtures);
  }, 30000);

  it("lets a parent see their own child", async () => {
    const { data } = await parentA1
      .from("students")
      .select("id")
      .eq("id", fixtures.studentA.id);
    expect(data).toHaveLength(1);
  });

  it("does not let a parent see another family's child", async () => {
    const { data } = await parentA1
      .from("students")
      .select("id")
      .eq("id", fixtures.studentB.id);
    expect(data).toHaveLength(0);
  });

  it("lets a parent see the other parent in their own family", async () => {
    const { data } = await parentA1
      .from("family_parents")
      .select("id")
      .eq("family_id", fixtures.familyA.id);
    expect(data).toHaveLength(2);
  });

  it("keeps family_parents.name as a generated first + last name that can't be written", async () => {
    const { data } = await parentA1
      .from("family_parents")
      .select("first_name, last_name, name")
      .eq("user_id", fixtures.parentA1.id)
      .single();
    expect(data).toEqual({ first_name: "Parent", last_name: "A1", name: "Parent A1" });

    const { error } = await teacherA
      .from("family_parents")
      .update({ name: "Someone Else" })
      .eq("user_id", fixtures.parentA1.id);
    expect(error).not.toBeNull();

    // A missing part leaves no stray space; both missing gives null.
    const admin = serviceClient();
    const { data: lone } = await admin
      .from("family_parents")
      .insert({ family_id: fixtures.familyB.id, last_name: "Μόνο" })
      .select("id, name")
      .single();
    expect(lone?.name).toBe("Μόνο");
    const { data: blank } = await admin
      .from("family_parents")
      .update({ last_name: null })
      .eq("id", lone!.id)
      .select("name")
      .single();
    expect(blank?.name).toBeNull();
    await admin.from("family_parents").delete().eq("id", lone!.id);
  });

  it("lets a parent see quiz questions once their child has handed the quiz in, but not an unrelated family's", async () => {
    const admin = serviceClient();
    const before = await parentA1
      .from("quiz_questions")
      .select("id")
      .eq("id", fixtures.questionA.id);
    // Closed until the child has handed it in (20261115213340_quiz-timer-server-side.sql).
    expect(before.data).toHaveLength(0);
    const { data: attempt } = await admin
      .from("quiz_attempts")
      .insert({ quiz_id: fixtures.quizA.id, student_id: fixtures.studentA.id, score: 0, quiz_title: "RLS Test Quiz A", max_score: 1 })
      .select("id")
      .single();

    const ownFamily = await parentA1
      .from("quiz_questions")
      .select("id")
      .eq("id", fixtures.questionA.id);
    expect(ownFamily.data).toHaveLength(1);

    const otherFamily = await parentB1
      .from("quiz_questions")
      .select("id")
      .eq("id", fixtures.questionA.id);
    expect(otherFamily.data).toHaveLength(0);
    await admin.from("quiz_attempts").delete().eq("id", attempt!.id);
  });

  it("does not let a teacher see another teacher's student", async () => {
    const ownStudent = await teacherA
      .from("students")
      .select("id")
      .eq("id", fixtures.studentA.id);
    expect(ownStudent.data).toHaveLength(1);

    const otherStudent = await teacherA
      .from("students")
      .select("id")
      .eq("id", fixtures.studentB.id);
    expect(otherStudent.data).toHaveLength(0);
  });
});
