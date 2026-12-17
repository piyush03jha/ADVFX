import { revalidatePath } from "next/cache";
import { revalidateProductCatalog } from "@/lib/revalidate-catalog";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE } from "@/app/api/auth/admin/login/route";
import { getBackendApiUrl, backendFetch } from "@/lib/backend-api";

async function proxy(request: Request, method: string) {
  const token=(await cookies()).get(ADMIN_COOKIE)?.value;
  if(!token) return NextResponse.json({error:"Authentication is required."},{status:401});
  let body:string|undefined;
  if(method!=="GET") body=await request.text();
  try {
    const response=await backendFetch(getBackendApiUrl("admin/settings"),{method,headers:{Authorization:"Bearer "+token,...(method!=="GET"?{"Content-Type":"application/json"}:{})},body,cache:"no-store"});
    const data=await response.json().catch(()=>null);
    if (response.ok && method === "PATCH") {
      revalidateProductCatalog();
      try {
        for (const path of ["/faq", "/contact", "/privacy", "/terms", "/refund", "/shipping", "/llms.txt", "/llms-full.txt"]) {
          revalidatePath(path);
        }
      } catch (error) {
        console.error("Settings revalidation failed", error);
      }
    }
    return NextResponse.json(data??{error:"Admin service error."},{status:response.status});
  } catch { return NextResponse.json({error:"Admin service is unavailable."},{status:503}); }
}
export async function GET(request: Request){return proxy(request,"GET");}
export async function PATCH(request: Request){return proxy(request,"PATCH");}