import { createClient } from "@/lib/supabase/server";
import { signLibraryObjectUrl } from "@/lib/library/r2";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

/**
 * Opens a library PDF. The row is read as the signed-in user, so row-level
 * security on library_files decides: the teacher, or a student of that grade
 * or their parent once the file is released. Then it redirects to a short-lived signed URL.
 * Anyone else gets a 404, whether or not the file exists.
 *
 * A #page=63 on the link isn't sent here; the browser carries it over to
 * the redirect's target.
 */
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { data: file, error } = await supabase
    .from("library_files")
    .select("object_key")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!file) return notFound();

  const url = await signLibraryObjectUrl(file.object_key);
  if (!url) {
    console.error("Library: R2 is not configured (R2_* environment variables)");
    return new Response("The library is not available", { status: 503 });
  }

  // no-store: a cached redirect would outlive both the signed URL and a
  // file being hidden again.
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "private, no-store" },
  });
}
