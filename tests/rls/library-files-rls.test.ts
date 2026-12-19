import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { athensToday } from "@/lib/push/athens-time";
import { signInAs, serviceClient } from "./helpers";
import { cleanupFixtures, createFixtures, type Fixtures } from "./fixtures";

/**
 * The library (*_library-files.sql, *_parent-library-access.sql): a student
 * sees a file only once it is released and only for the grade of a class
 * they are in now; their parents see the same; other parents and guests see
 * nothing; the teacher sees all and may change only the release date, or
 * delete.
 */
const PREFIX = "rls-library";
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

describe("RLS: library files", () => {
  let fixtures: Fixtures;
  let teacher: Awaited<ReturnType<typeof signInAs>>;
  let parent: Awaited<ReturnType<typeof signInAs>>;
  let otherParent: Awaited<ReturnType<typeof signInAs>>;
  let student: Awaited<ReturnType<typeof signInAs>>;
  let anon: typeof student;
  let studentUserId: string;
  const admin = serviceClient();
  const today = athensToday();

  const row = (name: string, values: Record<string, unknown> = {}) => ({
    class_key: "g12",
    subject_key: "math",
    name: `${PREFIX}-${name}`,
    variant: "main",
    type_key: "test",
    subject_label: "Μαθηματικά",
    type_label: "Τεστ",
    title: "Τεστ",
    doc_date: "2026-12-01",
    pages: 2,
    object_key: `${PREFIX}/${name}/${values.variant ?? "main"}.pdf`,
    sha256: "a".repeat(64),
    size_bytes: 1000,
    release_on: null,
    ...values,
  });

  /** The test files a client can see, as "name" or "name:solutions". */
  const seenBy = async (client: typeof student) => {
    const { data } = await client
      .from("library_files")
      .select("name, variant")
      .like("name", `${PREFIX}-%`);
    return (data ?? [])
      .map((f) => f.name.slice(PREFIX.length + 1) + (f.variant === "main" ? "" : `:${f.variant}`))
      .sort();
  };
  const setClass = async (values: Record<string, unknown>) => {
    const { error } = await admin.from("classes").update(values).eq("id", fixtures.classA.id);
    if (error) throw error;
  };

  beforeAll(async () => {
    fixtures = await createFixtures();
    const email = "rls-library-student@example.test";
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: fixtures.password,
      email_confirm: true,
    });
    if (error) throw error;
    studentUserId = data.user!.id;
    await admin.from("students").update({ user_id: studentUserId }).eq("id", fixtures.studentA.id);
    await setClass({ grade: "lyk_c" });

    await admin.from("library_files").delete().like("name", `${PREFIX}-%`);
    const { error: insertError } = await admin.from("library_files").insert([
      row("released", { release_on: addDays(today, -1) }),
      row("released", { variant: "solutions" }),
      row("today", { release_on: today }),
      row("scheduled", { release_on: addDays(today, 2) }),
      row("hidden"),
      row("other-grade", { class_key: "g10", subject_key: "algebra", release_on: today }),
    ]);
    if (insertError) throw insertError;

    teacher = await signInAs(fixtures.teacherA.email, fixtures.password);
    parent = await signInAs(fixtures.parentA1.email, fixtures.password);
    otherParent = await signInAs(fixtures.parentB1.email, fixtures.password);
    student = await signInAs(email, fixtures.password);
    anon = createClient(process.env.LOCAL_SUPABASE_URL!, process.env.LOCAL_SUPABASE_ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    }) as typeof student;
  }, 60000);

  afterAll(async () => {
    await admin.from("library_files").delete().like("name", `${PREFIX}-%`);
    if (fixtures) await cleanupFixtures(fixtures);
    if (studentUserId) await admin.auth.admin.deleteUser(studentUserId);
  }, 60000);

  it("shows a student only the released files of their grade, not hidden solutions", async () => {
    expect(await seenBy(student)).toEqual(["released", "today"]);
  });

  it("shows nothing from an archived class, a class with no grade, or after withdrawal", async () => {
    await setClass({ archived_at: new Date().toISOString() });
    expect(await seenBy(student)).toEqual([]);
    expect(await seenBy(parent)).toEqual([]);
    await setClass({ archived_at: null, grade: null });
    expect(await seenBy(student)).toEqual([]);
    expect(await seenBy(parent)).toEqual([]);
    await setClass({ grade: "lyk_c" });
    await admin
      .from("students")
      .update({ withdrawn_at: new Date().toISOString() })
      .eq("id", fixtures.studentA.id);
    expect(await seenBy(student)).toEqual([]);
    expect(await seenBy(parent)).toEqual([]);
    await admin.from("students").update({ withdrawn_at: null }).eq("id", fixtures.studentA.id);
    expect(await seenBy(student)).toEqual(["released", "today"]);
    expect(await seenBy(parent)).toEqual(["released", "today"]);
  });

  it("shows a parent what their child sees, and another family's parent nothing", async () => {
    expect(await seenBy(parent)).toEqual(["released", "today"]);
    expect(await seenBy(otherParent)).toEqual([]);
  });

  it("keeps parents from releasing or deleting", async () => {
    await parent
      .from("library_files")
      .update({ release_on: addDays(today, 30) })
      .eq("name", `${PREFIX}-released`);
    await parent.from("library_files").delete().eq("name", `${PREFIX}-released`);
    expect(await seenBy(teacher)).toContain("released");
    const { data } = await admin
      .from("library_files")
      .select("release_on")
      .eq("name", `${PREFIX}-released`)
      .eq("variant", "main")
      .single();
    expect(data?.release_on).toBe(addDays(today, -1));
  });

  it("shows the teacher everything, and guests nothing", async () => {
    expect(await seenBy(teacher)).toHaveLength(6);
    expect(await seenBy(anon)).toEqual([]);
  });

  it("keeps students from releasing, adding or deleting", async () => {
    await student
      .from("library_files")
      .update({ release_on: addDays(today, 30) })
      .eq("name", `${PREFIX}-released`);
    await student.from("library_files").delete().eq("name", `${PREFIX}-released`);
    const { error } = await student.from("library_files").insert(row("forged"));
    expect(error).not.toBeNull();
    const { data } = await admin
      .from("library_files")
      .select("release_on")
      .eq("name", `${PREFIX}-released`)
      .eq("variant", "main")
      .single();
    expect(data?.release_on).toBe(addDays(today, -1));
  });

  it("lets the teacher change the release date and nothing else", async () => {
    const release = await teacher
      .from("library_files")
      .update({ release_on: today })
      .eq("name", `${PREFIX}-hidden`)
      .select("id");
    expect(release.error).toBeNull();
    expect(release.data).toHaveLength(1);
    expect(await seenBy(student)).toContain("hidden");

    const rename = await teacher
      .from("library_files")
      .update({ object_key: "somewhere/else.pdf" })
      .eq("name", `${PREFIX}-hidden`);
    expect(rename.error).not.toBeNull();
    expect((await teacher.from("library_files").insert(row("by-hand"))).error).not.toBeNull();
  });

  it("lets the teacher delete", async () => {
    await teacher.from("library_files").delete().eq("name", `${PREFIX}-scheduled`);
    expect(await seenBy(teacher)).not.toContain("scheduled");
  });
});
