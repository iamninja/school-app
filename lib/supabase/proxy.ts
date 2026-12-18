import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hasEnvVars } from "../utils";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  // If the env vars are not set, skip proxy check. You can remove this
  // once you setup the project.
  if (!hasEnvVars) {
    return supabaseResponse;
  }

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Do not run code between createServerClient and
  // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  // IMPORTANT: If you remove getClaims() and you use server-side rendering
  // with the Supabase client, your users may be randomly logged out.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  if (
    request.nextUrl.pathname !== "/" &&
    !user &&
    !request.nextUrl.pathname.startsWith("/auth") &&
    !request.nextUrl.pathname.startsWith("/demo") &&
    !request.nextUrl.pathname.startsWith("/practice") &&
    !request.nextUrl.pathname.startsWith("/api/cron") &&
    // Viva Wallet: the webhook is called by Viva's servers (no session; it
    // re-checks every payment with Viva's API), and /pay is where Viva sends
    // the customer back, or where a family opens the teacher's payment link
    // - neither may require a login.
    !request.nextUrl.pathname.startsWith("/api/viva/") &&
    // modus-upload on the teacher's PC: no session, a bearer token that the
    // route checks itself. Exactly this path - /api/library/<id> needs a
    // signed-in user.
    request.nextUrl.pathname !== "/api/library/sync" &&
    !request.nextUrl.pathname.startsWith("/pay/")
  ) {
    // no user - each role has its own login page, so send unauthenticated
    // visitors to the home page to pick one rather than guessing which
    // role's login page applies to this route. /practice is open to guests
    // (public sections only - decided in lib/practice-server.ts). /demo is exempt too - it's
    // the public, no-login preview and is never expected to have a session.
    // /api/cron is exempt for a different reason (audit finding I1,
    // 2026-09-05): Vercel Cron carries an Authorization bearer header, not
    // a session cookie, so this redirect was firing before the route's
    // own independent, sufficient auth (a constant-time-compared shared
    // secret - see app/api/cron/monthly-charges/route.ts) ever got a
    // chance to run. This session gate was never protecting that route in
    // the first place, so exempting it doesn't remove a real check.
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is.
  // If you're creating a new response object with NextResponse.next() make sure to:
  // 1. Pass the request in it, like so:
  //    const myNewResponse = NextResponse.next({ request })
  // 2. Copy over the cookies, like so:
  //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
  // 3. Change the myNewResponse object to fit your needs, but avoid changing
  //    the cookies!
  // 4. Finally:
  //    return myNewResponse
  // If this is not done, you may be causing the browser and server to go out
  // of sync and terminate the user's session prematurely!

  return supabaseResponse;
}
