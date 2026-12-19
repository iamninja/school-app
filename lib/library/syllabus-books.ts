import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { LIBRARY_CLASS_BY_GRADE } from "@/lib/library/grades";
import type { SyllabusBookRow } from "@/lib/assessments/syllabus";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

const SYLLABUS_TYPES = ["book", "exercise-book"];

/**
 * The books of a school grade (classes.grade, e.g. "gym_c") an assessment's
 * ύλη can be picked from: the library's books and exercise books with
 * chapters or sections, in library order. None for no grade, a grade with no
 * books, or when the library can't be read: typing the ύλη always works.
 */
export async function loadSyllabusBookRows(
  supabase: SupabaseServerClient,
  grade: string | null,
): Promise<SyllabusBookRow[]> {
  const classKey = grade ? LIBRARY_CLASS_BY_GRADE[grade] : undefined;
  if (!classKey) return [];
  const { data, error } = await supabase
    .from("library_files")
    .select("id, name, subject_key, subject_label, title, chapters, exercises")
    .eq("class_key", classKey)
    .eq("variant", "main")
    .in("type_key", SYLLABUS_TYPES)
    .order("subject_key")
    .order("name");
  if (error) return [];
  return ((data ?? []) as SyllabusBookRow[]).filter(
    (row) => (row.chapters?.length ?? 0) > 0 || (row.exercises?.length ?? 0) > 0,
  );
}

/** The same books, read by id: what the assessment actions resolve picks against. */
export async function loadSyllabusBookRowsById(
  supabase: SupabaseServerClient,
  fileIds: string[],
): Promise<SyllabusBookRow[]> {
  if (fileIds.length === 0) return [];
  const { data, error } = await supabase
    .from("library_files")
    .select("id, name, subject_key, subject_label, title, chapters, exercises")
    .in("id", fileIds)
    .eq("variant", "main")
    .in("type_key", SYLLABUS_TYPES)
    .order("subject_key")
    .order("name");
  if (error) throw error;
  return (data ?? []) as SyllabusBookRow[];
}
