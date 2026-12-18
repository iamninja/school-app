import { TeacherLibrary } from "@/components/teacher-library";
import { requireCompanionTeacher } from "@/app/teacher-app/session";

/**
 * Library tab: the console's library on the phone. Browse, open and
 * release, hide or schedule one file at a time; changing many at once
 * stays on the console.
 */
export default async function TeacherAppLibraryPage() {
  const { supabase, teacherId } = await requireCompanionTeacher();
  // Same warning as the console: a class without a grade sees no files.
  const { data: ungraded } = await supabase
    .from("classes")
    .select("name")
    .eq("teacher_id", teacherId)
    .is("archived_at", null)
    .is("grade", null)
    .order("name", { ascending: true });

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Library</h1>
      <TeacherLibrary
        classesWithoutGrade={(ungraded ?? []).map((c) => c.name)}
        bulk={false}
      />
    </div>
  );
}
