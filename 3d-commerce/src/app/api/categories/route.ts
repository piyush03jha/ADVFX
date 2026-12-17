import { revalidateProductCatalog } from "@/lib/revalidate-catalog";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE } from "@/app/api/auth/admin/login/route";
import { getBackendApiUrl, backendFetch } from "@/lib/backend-api";

export async function GET(request: Request) {
  try {
    // Preserve the full management list for existing admin callers; storefront callers explicitly request public counts.
    const includeInactive = new URL(request.url).searchParams.get("includeInactive") !== "false";
    const response = await backendFetch(getBackendApiUrl(`categories?includeInactive=${includeInactive}`), { cache: "no-store" });
    const data = await response.json().catch(() => []);
    return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Category service is unavailable." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const token=(await cookies()).get(ADMIN_COOKIE)?.value;
  if(!token) return NextResponse.json({error:"Authentication is required."},{status:401});
  try {
    const response=await backendFetch(getBackendApiUrl("categories"),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:await request.text(),cache:"no-store"});
    const data=await response.json().catch(()=>null);
    if (response.ok) {
      revalidateProductCatalog();
    }
    return NextResponse.json(data??{error:"Unable to create category."},{status:response.status});
  } catch { return NextResponse.json({error:"Category service is unavailable."},{status:503}); }
}