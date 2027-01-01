import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getRole } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session — do NOT add logic between createServerClient and getClaims.
  // getClaims verifies the JWT locally against the project's cached signing
  // keys (no Auth round-trip per navigation); with legacy HS256 keys it falls
  // back to getUser(). API routes still call getUser() for revocation checks.
  const { data: claimsData } = await supabase.auth.getClaims();
  const user = claimsData?.claims ? { id: claimsData.claims.sub } : null;

  const { pathname } = request.nextUrl;

  const isApi = pathname.startsWith("/api");
  // Landing page + auth screens are pre-auth, locale-agnostic surfaces — kept
  // outside the /en locale scheme entirely (never prefixed, never gated).
  const isPublicRoute =
    pathname === "/" || pathname.startsWith("/login") || pathname.startsWith("/signup");
  const hasLocale = pathname === "/en" || pathname.startsWith("/en/");

  // API routes enforce their own auth (requireAdmin / RLS) — never redirect them.
  if (isApi) {
    return supabaseResponse;
  }

  if (isPublicRoute) {
    // Already signed in — these routes have nothing left to offer.
    if (user) {
      const dashboardUrl = request.nextUrl.clone();
      dashboardUrl.pathname = "/en/dashboard";
      return NextResponse.redirect(dashboardUrl);
    }
    return supabaseResponse;
  }

  // Locale redirect: prefix all other non-API, non-public paths with /en.
  // Skipped for in-app navigations and prefetches: internal links have no /en,
  // and the redirect cost a full round trip per click. Next strips the RSC
  // header before the proxy, so tell them apart by Sec-Fetch-Dest (fetch =
  // "empty"; page loads = "document"). Pages read the path with or without
  // the prefix; a reload still lands on the /en URL.
  if (!hasLocale && request.headers.get("sec-fetch-dest") !== "empty") {
    const localeUrl = request.nextUrl.clone();
    localeUrl.pathname = `/en${pathname}`;
    return NextResponse.redirect(localeUrl);
  }

  // Unprefixed paths reach here for RSC fetches, so strip /en only if present:
  // the MFA and admin checks below must see the real path either way.
  const strippedPath = (hasLocale ? pathname.slice(3) : pathname) || "/";

  if (!user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  // Two-step sign-in: every dashboard page needs a session that has passed
  // the authenticator-code step (aal2). /mfa is where that happens (enrol or
  // verify); /set-password comes first for invited users, who have no
  // authenticator yet. getAuthenticatorAssuranceLevel reads the session JWT
  // locally — no extra network round-trip. The /set-password exemption only
  // applies while the user has no verified authenticator (nextLevel aal1),
  // so a password alone can't be used to change the password.
  const onMfa = strippedPath.startsWith("/mfa");
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const mfaExempt =
    onMfa || (strippedPath.startsWith("/set-password") && aal?.nextLevel !== "aal2");
  const verified = aal?.currentLevel === "aal2";
  if (!verified && !mfaExempt) {
    const mfaUrl = request.nextUrl.clone();
    mfaUrl.pathname = "/en/mfa";
    mfaUrl.search = "";
    return NextResponse.redirect(mfaUrl);
  }
  if (verified && onMfa) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = "/en/dashboard";
    return NextResponse.redirect(dashboardUrl);
  }

  // Protect /admin routes — same role check as requireAdmin() in lib/auth.ts,
  // reused directly since it's just a service-role lookup by id (no
  // session/cookie dependency to conflict with the client wired up above).
  // /analytics exposes revenue and per-seller figures, so it's admin-only too,
  // and so is New Sale (/sales itself, not /sales/log).
  if (
    strippedPath.startsWith("/admin") ||
    strippedPath.startsWith("/analytics") ||
    strippedPath === "/sales"
  ) {
    const role = await getRole(user.id);

    if (role !== "admin") {
      const dashboardUrl = request.nextUrl.clone();
      dashboardUrl.pathname = "/en/dashboard";
      return NextResponse.redirect(dashboardUrl);
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
