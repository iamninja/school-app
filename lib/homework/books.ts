import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { LIBRARY_CLASS_BY_GRADE } from "@/lib/library/grades";
import { toPickerBooks, type PickerBook, type PickerBookRow } from "@/lib/homework/exercises";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

// Books and exercise books: worksheets are handed out whole, not set by number.
const PICKER_TYPES = ["book", "exercise-book"];

/**
 * The books a class's homework can be picked from: the library's books of
 * the class's grade that have numbered exercises, in library order. None for
 * a class with no grade, a grade with no books (Β΄ Λυκείου), or when the
 * library can't be read: the picker is extra, typing always works.
 */
export async function loadPickerBooks(
  supabase: SupabaseServerClient,
  teacherId: string,
  classId: string,
): Promise<PickerBook[]> {
  const { data: classRow, error: classError } = await supabase
    .from("classes")
    .select("grade")
    .eq("id", classId)
    .eq("teacher_id", teacherId)
    .maybeSingle();
  const grade = (classRow as { grade: string | null } | null)?.grade;
  const classKey = grade ? LIBRARY_CLASS_BY_GRADE[grade] : undefined;
  if (classError || !classKey) return [];

  const { data, error } = await supabase
    .from("library_files")
    .select("id, name, subject_key, subject_label, title, exercises")
    .eq("class_key", classKey)
    .eq("variant", "main")
    .in("type_key", PICKER_TYPES)
    .order("subject_key")
    .order("name");
  if (error) return [];

  const rows = ((data ?? []) as PickerBookRow[]).filter((row) => row.exercises.length > 0);
  return toPickerBooks(rows);
}
