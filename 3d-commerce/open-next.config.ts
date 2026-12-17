import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from
  "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";

import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";

export default defineCloudflareConfig({
  incrementalCache: kvIncrementalCache,
  // Remaining ISR routes need a working regeneration queue. Both Worker
  // environments already bind WORKER_SELF_REFERENCE. Let Next handle routes.
  queue: memoryQueue,
  enableCacheInterception: false,
});
