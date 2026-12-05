import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const USER_PROTECTED_PREFIXES = ["/dashboard", "/onboarding"];
const ADMIN_AUTH_PAGES = ["/admin/login", "/admin/reset-password"];
const USER_AUTH_PAGES = ["/login", "/register"];

export async function middleware(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey || !supabaseUrl.startsWith("https://")) {
    return NextResponse.next();
  }

  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({
          request: { headers: request.headers },
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isAdminAuthPage = ADMIN_AUTH_PAGES.some((prefix) =>
    pathname.startsWith(prefix)
  );
  const isAdminProtected = pathname.startsWith("/admin") && !isAdminAuthPage;
  const isUserProtected = USER_PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );
  const isUserAuthPage = USER_AUTH_PAGES.some((prefix) =>
    pathname.startsWith(prefix)
  );

  // Protect /admin/* separately from normal user login
  if (isAdminProtected && !user) {
    const adminLoginUrl = request.nextUrl.clone();
    adminLoginUrl.pathname = "/admin/login";
    return NextResponse.redirect(adminLoginUrl);
  }

  if (isUserProtected && !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (isUserAuthPage && user) {
    const dashUrl = request.nextUrl.clone();
    dashUrl.pathname = "/dashboard";
    return NextResponse.redirect(dashUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/telegram/webhook|api/cron|auth/callback|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
