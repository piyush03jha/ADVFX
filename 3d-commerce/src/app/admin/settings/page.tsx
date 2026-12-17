"use client";
import { useEffect,useState } from "react";
import { AdminPage,AdminCard,AdminButton } from "@/components/admin/AdminKit";
import { faqItems } from "@/config/faq";
type Featured={id:string;name:string;slug:string};
export default function StoreControls(){
 const [featured,setFeatured]=useState<Featured[]>([]),[limit,setLimit]=useState("6"),[saving,setSaving]=useState(false),[message,setMessage]=useState("");
 const [content,setContent]=useState({contactEmail:"",phone:"",tagline:"",privacy:"",terms:"",refund:"",shipping:"",faq:JSON.stringify(faqItems,null,2)});
 async function load(){const r=await fetch("/api/admin/settings",{cache:"no-store"});if(!r.ok)return;const d=await r.json();const h=d.settings?.hero;const sc=d.settings?.siteContent; if(h?.maxItems)setLimit(String(h.maxItems));if(Array.isArray(d.featured))setFeatured(d.featured);if(sc)setContent(x=>({...x,...sc}));}
 useEffect(()=>{void load()},[]);
 async function save() {
   let faq;
   try {
     faq = JSON.parse(content.faq);
     if (!Array.isArray(faq) || !faq.length || !faq.every(item =>
       ["id", "question", "answer"].every(key => typeof item?.[key] === "string" && item[key].trim())
     )) throw new Error();
   } catch {
     setMessage("Enter a valid FAQ JSON array with an id, question and answer for each item.");
     return;
   }
   setSaving(true);
   setMessage("");
   try {
     const { privacy, terms, refund, shipping } = content;
     const response = await fetch("/api/admin/settings", {
       method: "PATCH",
       headers: { "Content-Type": "application/json" },
       body: JSON.stringify({ hero: { maxItems: Number(limit) }, siteContent: content, privacy, terms, refund, shipping, faq }),
     });
     if (!response.ok) throw new Error();
     setMessage("Store and policy content saved.");
   } catch {
     setMessage("Unable to save settings.");
   } finally {
     setSaving(false);
   }
 }
 const field=(key:keyof typeof content,label:string,multi=false)=><label className="block text-[10px] text-muted">{label}{multi?<textarea value={content[key]} onChange={e=>setContent({...content,[key]:e.target.value})} className="mt-2 min-h-32 w-full rounded-xl border border-border bg-background p-3 text-sm text-foreground"/>:<input value={content[key]} onChange={e=>setContent({...content,[key]:e.target.value})} className="mt-2 h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"/>}</label>;
 return <AdminPage title="Store controls" eyebrow="Content" description="Manage storefront presentation, contact information and policy content from the admin workspace.">
 <AdminCard><h2 className="text-sm font-semibold">Hero configuration</h2><p className="mt-1 text-[10px] text-muted">Featured catalog products appear in the hero.</p><label className="mt-5 block max-w-xs text-[10px] text-muted">Maximum hero products<input value={limit} onChange={e=>setLimit(e.target.value)} type="number" min="1" max="12" className="mt-2 h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"/></label></AdminCard>
 <AdminCard><h2 className="text-sm font-semibold">Business contact</h2><div className="mt-5 grid gap-4 sm:grid-cols-2">{field("contactEmail","Contact email")}{field("phone","Phone")}{field("tagline","Store tagline")}</div></AdminCard>
 <AdminCard><h2 className="text-sm font-semibold">Policy pages</h2><p className="mt-1 text-[10px] text-muted">Each non-empty policy replaces its default sections with your plain text. FAQ must be a JSON array with id, question and answer fields. Update this when your legal/business terms change.</p><div className="mt-5 grid gap-4 lg:grid-cols-2">{field("privacy","Privacy policy",true)}{field("terms","Terms & conditions",true)}{field("refund","Refund policy",true)}{field("shipping","Shipping policy",true)}{field("faq","FAQ (JSON)",true)}</div></AdminCard>
 <AdminCard className="mt-5"><h2 className="text-sm font-semibold">Currently featured</h2><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{featured.map(p=><div key={p.id} className="rounded-xl border border-border bg-background p-4 text-xs leading-5">{p.name}</div>)}{!featured.length&&<p className="text-xs text-muted">No products are featured.</p>}</div></AdminCard>
 <div className="sticky bottom-4 z-20 mt-5 flex flex-col gap-3 rounded-2xl border border-border bg-background/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:p-4"><span className="text-xs text-muted">{message}</span><AdminButton onClick={()=>void save()} disabled={saving}>{saving?"Saving…":"Save all content"}</AdminButton></div>
 </AdminPage>
}
