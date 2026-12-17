import { Controller, Get, ServiceUnavailableException, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../auth/guards/auth.guard";
import { AdminGuard } from "../auth/guards/admin.guard";
import { B2Inventory } from "../storage/b2-inventory";

type Snapshot = Awaited<ReturnType<B2Inventory["usage"]>>;
@Controller("admin/storage")
@UseGuards(AuthGuard, AdminGuard)
export class AdminStorageController {
  private snapshot?: Snapshot;
  private checkedAt = 0;
  private pending?: Promise<Snapshot>;
  private error?: string;
  @Get()
  async usage() {
    if (Date.now() - this.checkedAt >= 5 * 60 * 1000 || this.pending) {
      if (!this.pending) {
        this.checkedAt = Date.now();
        this.pending = B2Inventory.connect().then(api => api.usage()).then(snapshot => {
          this.snapshot = snapshot; this.error = undefined; return snapshot;
        }).catch(() => {
          this.error = "Backblaze inventory unavailable; check account limits and listFiles permission.";
          throw new ServiceUnavailableException(this.error);
        }).finally(() => { this.pending = undefined; });
      }
      try { await this.pending; } catch (error) { if (!this.snapshot) throw error; }
    }
    if (!this.snapshot) throw new ServiceUnavailableException(this.error ?? "Storage inventory unavailable");
    const configured = Number(process.env.STORAGE_MONITOR_CAP_GB ?? 10);
    const capBytes = Number.isFinite(configured) && configured > 0 ? Math.round(configured * 1e9) : null;
    return { ...this.snapshot, capBytes, stale: Boolean(this.error), warning: this.error ?? null };
  }
}
