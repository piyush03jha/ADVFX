import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE } from "@/app/api/auth/admin/login/route";
import { getBackendApiUrl, backendFetch } from "@/lib/backend-api";
import { revalidateProductCatalog } from "@/lib/revalidate-catalog";

async function proxy(request: Request, params: Promise<{ id: string }>, method: "PATCH" | "DELETE") {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
  const { id } = await params;
  try {
    const response = await backendFetch(getBackendApiUrl("products/" + encodeURIComponent(id)), {
      method,
      headers: { Authorization: "Bearer " + token, ...(method === "PATCH" ? { "Content-Type": "application/json", Prefer: "return=minimal" } : {}) },
      body: method === "PATCH" ? await request.text() : undefined,
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);

    if (response.ok) {
      try {
        revalidateProductCatalog(id);
      } catch (error) {
        // The database write already committed. Do not tell the admin to repeat it.
        console.error("Catalog revalidation failed after product save", id, error);
      }
    } else if (method === "PATCH" && response.status >= 500) {
      const requestId = response.headers.get("x-request-id");
      const message = response.status === 500
        ? "Unable to confirm the product save. Check the catalog before retrying."
        : data?.message || "Unable to reach the catalog service. Please retry.";
      return NextResponse.json({
        message: requestId ? message + " Request ID " + requestId : message,
      }, { status: response.status });
    }

    return NextResponse.json(data ?? { error: "Product operation failed." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Catalog service is unavailable." }, { status: 503 });
  }
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const response = await backendFetch(getBackendApiUrl("products/" + encodeURIComponent(id)), { cache: "no-store" });
    const data = await response.json().catch(() => null);
    return NextResponse.json(data ?? { error: "Product lookup failed." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Catalog service is unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return proxy(request, context.params, "PATCH");
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return proxy(request, context.params, "DELETE");
}
