import "server-only";

import type { createClient } from "@/lib/supabase/server";
import type { HomeworkExercise } from "@/lib/homework/exercises";
import type { HomeworkExerciseLink } from "@/lib/types/database";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

function storedExercises(value: unknown): HomeworkExercise[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is HomeworkExercise =>
      item !== null &&
      typeof item === "object" &&
      typeof item.file_id === "string" &&
      typeof item.label === "string" &&
      Number.isInteger(item.n) &&
      Number.isInteger(item.page) &&
      item.page >= 1,
  );
}

/**
 * Links from each homework's picked exercises to the book, at the page the
 * exercise starts (docs/homework-exercises-plan.md, step 3). Only for books
 * this user may open: library_files is read as them, so row-level security
 * decides (a student of that grade, or their parent, once the book is released).
 * Keyed by homework id; homework with no openable exercises has no entry.
 */
export async function homeworkExerciseLinks(
  supabase: SupabaseServerClient,
  rows: { id: string; exercises?: unknown }[],
): Promise<Map<string, HomeworkExerciseLink[]>> {
  const byHomework = new Map(rows.map((row) => [row.id, storedExercises(row.exercises)]));
  const fileIds = [...new Set([...byHomework.values()].flat().map((item) => item.file_id))];
  const links = new Map<string, HomeworkExerciseLink[]>();
  if (fileIds.length === 0) return links;

  const { data, error } = await supabase.from("library_files").select("id").in("id", fileIds);
  // The links are extra: without the library the homework still shows.
  if (error) return links;
  const openable = new Set(((data ?? []) as { id: string }[]).map((row) => row.id));

  for (const [homeworkId, exercises] of byHomework) {
    const list = exercises
      .filter((item) => openable.has(item.file_id))
      .map((item) => ({
        label: `${item.label}.${item.n}`,
        page: item.page,
        href: `/api/library/${item.file_id}#page=${item.page}`,
      }));
    if (list.length > 0) links.set(homeworkId, list);
  }
  return links;
}
