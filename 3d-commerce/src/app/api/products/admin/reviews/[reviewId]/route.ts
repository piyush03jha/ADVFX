import { revalidateProductCatalog } from "@/lib/revalidate-catalog";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE } from "@/app/api/auth/admin/login/route";
import { getBackendApiUrl } from "@/lib/backend-api";

export async function PATCH(request: Request, context: { params: Promise<{ reviewId: string }> }) {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
  const { reviewId } = await context.params;
  try {
    const response = await fetch(
      getBackendApiUrl("products/admin/reviews/" + encodeURIComponent(reviewId)),
      {
        method: "PATCH",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: await request.text(),
        cache: "no-store",
      },
    );
    const data = await response.json().catch(() => null);
    if (response.ok) {
      revalidateProductCatalog();
    }
    return NextResponse.json(data ?? { error: "Review update failed." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Admin service is unavailable." }, { status: 503 });
  }
}
