import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLASS_GRADES } from "@/lib/class-grades";
import { LIBRARY_CLASS_BY_GRADE } from "@/lib/library/grades";

describe("library grades", () => {
  it("maps every class grade to a library class", () => {
    expect(Object.keys(LIBRARY_CLASS_BY_GRADE).sort()).toEqual(
      CLASS_GRADES.map((grade) => grade.code).sort(),
    );
  });

  it("matches the mapping the database enforces", () => {
    const dir = path.join(process.cwd(), "supabase", "migrations");
    const file = readdirSync(dir)
      .sort()
      .findLast((name) =>
        readFileSync(path.join(dir, name), "utf8").includes(
          "function public.is_student_of_library_class(class_key_param",
        ),
      );
    const sql = readFileSync(path.join(dir, file!), "utf8");
    const mapping = Object.fromEntries(
      [...sql.matchAll(/when '(\w+)' then '(\w+)'/g)].map((m) => [m[1], m[2]]),
    );
    expect(mapping).toEqual(LIBRARY_CLASS_BY_GRADE);
  });
});
