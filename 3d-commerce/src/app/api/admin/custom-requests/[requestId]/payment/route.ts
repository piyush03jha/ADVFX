import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { ADMIN_COOKIE } from "@/app/api/auth/admin/login/route";
import { backendFetch, getBackendApiUrl } from "@/lib/backend-api";

type RouteContext = { params: Promise<{ requestId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });

  try {
    const { requestId } = await context.params;
    const response = await backendFetch(
      getBackendApiUrl(`custom-requests/admin/${encodeURIComponent(requestId)}/payment`),
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(await request.json()),
        cache: "no-store",
      },
    );
    const data = await response.json().catch(() => null);
    return NextResponse.json(data ?? { error: "Unable to record custom payment." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Custom payment service is unavailable." }, { status: 503 });
  }
}
