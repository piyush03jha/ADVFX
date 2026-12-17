"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";

type Group = { visibleBytes: number; hiddenBytes: number; visibleFiles: number; hiddenVersions: number; unfinished: number };
type Snapshot = { scannedAt: string; groups: Record<string, Group>; capBytes: number | null; stale: boolean; warning: string | null };
const size = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + " GB" : (bytes / 1e6).toFixed(2) + " MB";
export default function StoragePage() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/storage", { cache: "no-store" });
      if (!response.ok) throw new Error("Storage inventory unavailable. Check Backblaze limits and key permissions.");
      setData(await response.json());
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to load storage"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const groups = Object.entries(data?.groups ?? {});
  const visible = groups.reduce((total, [, g]) => total + g.visibleBytes, 0);
  const hidden = groups.reduce((total, [, g]) => total + g.hiddenBytes, 0);
  const percent = data?.capBytes ? (visible + hidden) / data.capBytes * 100 : null;
  return <section className="space-y-5 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold">Storage management</h1><p className="text-sm text-muted">Read-only Backblaze version inventory. Refresh uses a five-minute server cache.</p></div>
      <Button disabled={loading} onClick={() => void load()}>{loading ? "Scanning…" : "Refresh"}</Button>
    </div>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {data && <>
      <p className="text-xs text-muted">Last successful scan: {new Date(data.scannedAt).toLocaleString()}{data.stale || error ? " · Stale data" : ""}</p>
      {data.warning && <p role="alert" className="text-sm text-amber-600">{data.warning}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[["Total version bytes", visible + hidden], ["Current visible", visible], ["Hidden / superseded", hidden]].map(([label, bytes]) => <div key={String(label)} className="rounded-xl border border-current/15 p-4"><p className="text-sm text-muted">{label}</p><p className="text-2xl font-semibold">{size(Number(bytes))}</p></div>)}
      </div>
      {percent !== null && <div className="rounded-xl border border-current/15 p-4">
        <p className="text-sm">Configured storage threshold: {percent.toFixed(1)}% of {size(data.capBytes!)}</p>
        <div className="mt-2 h-2 overflow-hidden rounded bg-current/10"><div className={percent >= 90 ? "h-full bg-red-500" : "h-full bg-emerald-500"} style={{ width: Math.min(100, percent) + "%" }} /></div>
        {percent >= 90 && <p className="mt-2 text-sm text-red-500">Storage is near or above the configured threshold.</p>}
      </div>}
      <div className="overflow-x-auto rounded-xl border border-current/15"><table className="w-full text-left text-sm"><thead><tr>{["Prefix","Visible","Hidden versions","Visible files","Hidden count","Unfinished"].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead><tbody>
        {groups.sort((a,b) => (b[1].visibleBytes+b[1].hiddenBytes)-(a[1].visibleBytes+a[1].hiddenBytes)).map(([name,g]) => <tr key={name} className="border-t border-current/10"><td className="p-3 font-medium">{name}</td><td className="p-3">{size(g.visibleBytes)}</td><td className="p-3">{size(g.hiddenBytes)}</td><td className="p-3">{g.visibleFiles}</td><td className="p-3">{g.hiddenVersions}</td><td className="p-3">{g.unfinished}</td></tr>)}
      </tbody></table></div>
      <p className="text-xs text-muted">Hidden versions are not necessarily immediately reclaimable. Unfinished upload part bytes, live transfer usage and actual Backblaze account caps are not included. No objects can be deleted from this page.</p>
    </>}
  </section>;
}
