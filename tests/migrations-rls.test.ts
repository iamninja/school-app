import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every table a migration creates in `public` must have row level security
 * turned on by some migration (TODO I3). PostgREST exposes `public` to every
 * signed-in user, so a table created without RLS would be readable and
 * writable by any student or parent. Reads the migration files only, so it
 * runs in CI without a database.
 */

const MIGRATIONS = path.join(__dirname, "..", "supabase", "migrations");
const NAME = String.raw`(?:"?public"?\.)"?(\w+)"?`;

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

function publicTablesWithoutRls(files: { name: string; sql: string }[]) {
  const created = new Set<string>();
  const enabled = new Set<string>();
  for (const { sql: raw } of files) {
    const sql = stripComments(raw);
    for (const statement of sql.split(";")) {
      const create = statement.match(
        new RegExp(String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?${NAME}`, "i"),
      );
      if (create) created.add(create[1].toLowerCase());

      const drop = statement.match(
        new RegExp(String.raw`drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, "i"),
      );
      if (drop) {
        created.delete(drop[1].toLowerCase());
        enabled.delete(drop[1].toLowerCase());
      }

      const rls = statement.match(
        new RegExp(
          String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+(enable|disable)\s+row\s+level\s+security`,
          "i",
        ),
      );
      if (rls) {
        const table = rls[1].toLowerCase();
        if (rls[2].toLowerCase() === "enable") enabled.add(table);
        else enabled.delete(table);
      }
    }
  }
  return [...created].filter((table) => !enabled.has(table)).sort();
}

describe("migrations: row level security on public tables", () => {
  it("turns RLS on for every table created in public", () => {
    const files = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => ({ name, sql: readFileSync(path.join(MIGRATIONS, name), "utf8") }));
    expect(files.length).toBeGreaterThan(0);
    expect(publicTablesWithoutRls(files)).toEqual([]);
  });

  it("catches a table created without RLS, or with RLS turned off later", () => {
    expect(
      publicTablesWithoutRls([
        { name: "1.sql", sql: "create table public.a (id int);\ncreate table public.b (id int);" },
        { name: "2.sql", sql: "alter table public.a enable row level security;" },
      ]),
    ).toEqual(["b"]);
    expect(
      publicTablesWithoutRls([
        {
          name: "1.sql",
          sql: 'CREATE TABLE IF NOT EXISTS "public"."c" (id int);\nALTER TABLE ONLY "public"."c"\n  ENABLE ROW LEVEL SECURITY;',
        },
        { name: "2.sql", sql: "alter table public.c disable row level security;" },
      ]),
    ).toEqual(["c"]);
  });

  it("ignores dropped tables, other schemas and comments", () => {
    expect(
      publicTablesWithoutRls([
        {
          name: "1.sql",
          sql: "create table private.secret (id int);\n-- create table public.not_real (id int);\ncreate table public.gone (id int);\ndrop table public.gone;",
        },
      ]),
    ).toEqual([]);
  });
});
