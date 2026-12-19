import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { storedSyllabus, syllabusChipLabel } from "@/lib/assessments/syllabus";
import type { HomeworkExerciseLink } from "@/lib/types/database";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Links from each assessment's ύλη to the book, at the page the chapter or
 * section starts. Only for books this user may open: library_files is read
 * as them, so row-level security decides (a student of that grade, or their
 * parent, once the book is released), as for homework (lib/homework/links.ts).
 * Keyed by assessment id; one with no openable ύλη has no entry.
 */
export async function assessmentSyllabusLinks(
  supabase: SupabaseServerClient,
  rows: { id: string; syllabus?: unknown }[],
): Promise<Map<string, HomeworkExerciseLink[]>> {
  const byAssessment = new Map(rows.map((row) => [row.id, storedSyllabus(row.syllabus)]));
  const fileIds = [...new Set([...byAssessment.values()].flat().map((item) => item.file_id))];
  const links = new Map<string, HomeworkExerciseLink[]>();
  if (fileIds.length === 0) return links;

  const { data, error } = await supabase.from("library_files").select("id").in("id", fileIds);
  // The links are extra: without the library the assessment still shows.
  if (error) return links;
  const openable = new Set(((data ?? []) as { id: string }[]).map((row) => row.id));

  for (const [assessmentId, items] of byAssessment) {
    const list = items
      .filter((item) => openable.has(item.file_id))
      .map((item) => ({
        label: syllabusChipLabel(item),
        page: item.page,
        href: `/api/library/${item.file_id}#page=${item.page}`,
      }));
    if (list.length > 0) links.set(assessmentId, list);
  }
  return links;
}
