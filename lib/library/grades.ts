// The library's class keys (modus-chapters.tex in modus-tools) and the
// school grade each of the app's classes maps to (lib/class-grades.ts).

/**
 * Which library grade a class's students see. Keep in step with
 * library_class_of_grade in supabase/migrations/*_parent-library-access.sql,
 * which is what enforces it (tests/library.test.ts compares the two).
 */
export const LIBRARY_CLASS_BY_GRADE: Readonly<Record<string, string>> = {
  gym_a: "g7",
  gym_b: "g8",
  gym_c: "g9",
  lyk_a: "g10",
  lyk_b: "g11",
  lyk_c: "g12",
  lyk_grad: "g12",
  epal_a: "v10",
  epal_b: "v11",
  epal_c: "v12",
  epal_grad: "v12",
};
