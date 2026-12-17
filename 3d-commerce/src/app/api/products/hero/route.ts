import { NextResponse } from "next/server";

import { getBackendApiUrl, backendFetch } from "@/lib/backend-api";

export async function GET() {
  try {
    const response = await backendFetch(getBackendApiUrl("products/hero"), {
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);

    return NextResponse.json(
      data ?? { error: "Unable to load hero products." },
      {
        status: response.status,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  } catch {
    return NextResponse.json(
      { error: "Catalog service is unavailable." },
      { status: 503 },
    );
  }
}
