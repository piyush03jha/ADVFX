import { NextResponse } from "next/server";

import { AUTH_COOKIE_NAME } from "@/lib/auth";
import { getBackendApiUrl, getTrustedClientIpHeaders, backendFetch } from "@/lib/backend-api";

function isSafeRequestOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const requestOrigin = new URL(request.url).origin;
    return origin === requestOrigin;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!isSafeRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      captchaToken?: string;
      captchaAnswer?: string;
      remember?: boolean;
    };
    const email = body.email?.trim().toLowerCase();
    const password = body.password ?? "";
    const captchaToken = body.captchaToken?.trim() ?? "";
    const captchaAnswer = body.captchaAnswer?.trim() ?? "";
    const remember = body.remember !== false;

    if (!email || !password || !captchaToken) {
      return NextResponse.json({ error: "Email, password, and CAPTCHA are required." }, { status: 400 });
    }

    const backendResponse = await backendFetch(getBackendApiUrl("auth/login"), {
      method: "POST",
      headers: { ...(await getTrustedClientIpHeaders(request)), "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, captchaToken, captchaAnswer }),
      cache: "no-store",
    });

    const data = (await backendResponse.json()) as {
      token?: string;
      user?: { id: string; name: string | null; email: string; role?: string };
      message?: string | string[];
    };

    if (!backendResponse.ok || !data.token || !data.user) {
      const message = Array.isArray(data.message) ? data.message[0] : data.message;
      return NextResponse.json(
        { error: message ?? "Unable to sign in." },
        { status: backendResponse.status || 502 },
      );
    }

    const response = NextResponse.json({
      user: {
        id: data.user.id,
        name: data.user.name ?? "",
        email: data.user.email,
      },
    });

    response.cookies.set(AUTH_COOKIE_NAME, data.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      // A non-persistent cookie is removed when the browser closes. The
      // server-side session still has its normal expiry and can be used again
      // only after a fresh sign-in.
      ...(remember ? { maxAge: 60 * 60 * 24 * 30 } : {}),
    });

    return response;
  } catch {
    return NextResponse.json(
      { error: "Authentication service is unavailable. Please try again." },
      { status: 503 },
    );
  }
}
