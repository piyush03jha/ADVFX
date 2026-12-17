import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ProcessingJobStatus } from "@prisma/client";
import { closeSync, createReadStream, openSync, readSync, promises as fs, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { totalmem as osTotalMemory } from "node:os";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { ThreeDConversionService } from "./three-d-conversion.service";
import { conversionPreviewKey } from "./three-d-conversion.constants";
import { retryIntermediateCleanup } from "./retry-intermediate-cleanup";
import { runPermanentConversionCleanup } from "./permanent-conversion-cleanup";

const execFileAsync = promisify(execFile);

/**
 * Heap for the glTF-Transform optimizer. A fixed 384 MB is enough on a 1 GB worker but
 * fails on large meshes now that the worker has more memory, so size it from the RAM
 * this container may use (35%, between 384 MB and 4 GB). Concurrency is 1, so the
 * conversion script and the optimizer never run at the same time.
 */
function defaultOptimizerNodeOptions(): string {
  const limit = (process as NodeJS.Process & { constrainedMemory?: () => number }).constrainedMemory?.() || osTotalMemory();
  const heapMb = Math.max(384, Math.min(4096, Math.floor((limit / 1024 / 1024) * 0.35)));
  return `--max-old-space-size=${heapMb}`;
}

type OptimizationPreset = "BALANCED" | "SMALLEST";

@Injectable()
export class ThreeDConversionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ThreeDConversionWorker.name);
  private readonly pollIntervalMs = this.positive(process.env.CONVERSION_WORKER_POLL_INTERVAL_MS, 2000);
  private readonly concurrency = 1;
  private readonly staleAfterMs = this.positive(process.env.CONVERSION_WORKER_STALE_AFTER_MS, 2 * 60 * 60 * 1000);
  private readonly timeoutMs = this.positive(process.env.CONVERSION_TIMEOUT_MS, 30 * 60 * 1000);
  private readonly optimizeTimeoutMs = this.positive(process.env.MODEL_OPTIMIZATION_TIMEOUT_MS, 30 * 60 * 1000);
  private running = false;
  private loop: Promise<void> | null = null;
  private active = 0;
  private nextCleanupAt = Date.now() + 60 * 60 * 1000;
  private cleanupCursor: string | undefined;
  private nextPermanentCleanupAt = Date.now() + 60 * 60 * 1000;
  private permanentCleanupCursor: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly conversionService: ThreeDConversionService,
  ) {}

  private positive(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  onModuleInit() {
    if (process.env.CONVERSION_WORKER_ENABLED !== "true") {
      this.logger.log("3D conversion worker disabled by CONVERSION_WORKER_ENABLED");
      return;
    }
    if (this.running) return;
    this.running = true;
    this.loop = this.runLoop();
    this.logger.log("3D conversion worker started (concurrency=1)");
  }

  async onModuleDestroy() {
    this.running = false;
    if (this.loop) await this.loop;
  }

  private async runLoop() {
    while (this.running) {
      try {
        await this.recoverStaleJobs();
        if (this.active === 0 && process.env.CONVERSION_CLEANUP_RETRY_ENABLED === "true" && Date.now() >= this.nextCleanupAt) {
          this.nextCleanupAt = Date.now() + 60 * 60 * 1000;
          try { this.cleanupCursor = await retryIntermediateCleanup(this.prisma, this.storage, this.cleanupCursor); }
          catch (error) { this.logger.warn("Intermediate cleanup paused until next interval: " + String(error)); }
        }
        while (this.running && this.active < this.concurrency) {
          const job = await this.claimNextJob();
          if (!job) break;
          this.active += 1;
          void this.process(job).finally(() => { this.active -= 1; });
        }
        // Run only on the designated worker, after giving queued conversions priority.
        if (this.running && this.active === 0 && process.env.CONVERSION_PERMANENT_CLEANUP_ENABLED === "true" && Date.now() >= this.nextPermanentCleanupAt) {
          this.nextPermanentCleanupAt = Date.now() + 60 * 60 * 1000;
          try {
            const result = await runPermanentConversionCleanup(this.prisma, this.permanentCleanupCursor);
            this.permanentCleanupCursor = result.cursor;
            this.logger.log(`Permanent conversion cleanup: ${result.deleted} versions, ${result.bytes} bytes`);
          } catch (error) {
            this.logger.warn("Permanent conversion cleanup stopped; fresh scan next interval: " + String(error));
          }
        }
      } catch (error) {
        this.logger.error(
          "Conversion worker loop error",
          error instanceof Error ? error.stack : String(error),
        );
      }
      if (this.running) await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
    while (this.active > 0) await new Promise((resolve) => setTimeout(resolve, 100));
  }

  private async claimNextJob() {
    const candidate = await this.prisma.threeDConversionJob.findFirst({
      where: { status: ProcessingJobStatus.QUEUED },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (!candidate) return null;

    const claimed = await this.prisma.threeDConversionJob.updateMany({
      where: { id: candidate.id, status: ProcessingJobStatus.QUEUED },
      data: {
        status: ProcessingJobStatus.PROCESSING,
        stage: "CONVERTING",
        attempts: { increment: 1 },
        startedAt: new Date(),
        completedAt: null,
        errorMessage: null,
      },
    });
    if (claimed.count !== 1) return null;

    return this.prisma.threeDConversionJob.findUnique({ where: { id: candidate.id } });
  }

  private async process(job: NonNullable<Awaited<ReturnType<ThreeDConversionWorker["claimNextJob"]>>>) {
    if (!job) return;

    const tempDir = join("/tmp", "voxel3d-conversion", randomUUID());
    const sourcePath = join(tempDir, "source" + job.inputExt);
    const convertedPath = join(tempDir, "converted.glb");
    const optimizedPath = join(tempDir, "optimized.glb");

    try {
      await fs.mkdir(tempDir, { recursive: true });

      const reusableConverted = Boolean(
        job.convertedStorageKey && (await this.storage.exists(job.convertedStorageKey)),
      );
      const sourceKey = reusableConverted ? job.convertedStorageKey! : job.sourceStorageKey;
      const originalSize = job.originalSize ? Number(job.originalSize) : await this.storage.getObjectSize(sourceKey);
      await this.storage.downloadTo(sourceKey, sourcePath);

      let animationCount = 0;

      // A lone .gltf is downloaded without its siblings, so external buffers
      // and textures can never resolve. Say so up front instead of surfacing a
      // Blender "Missing resource" stack trace.
      if (!reusableConverted && job.inputExt === ".gltf") await this.assertGltfSelfContained(sourcePath);

      const blenderInput =
        !reusableConverted && job.inputExt === ".zip"
          ? await this.prepareBlenderInput(sourcePath, job.inputExt, tempDir)
          : { path: sourcePath, ext: job.inputExt };

      if (reusableConverted || blenderInput.ext === ".glb") {
        await fs.copyFile(blenderInput.path, convertedPath);
        await this.validateGlb(convertedPath);
      } else {
        await this.convertToGlb(blenderInput.path, convertedPath, blenderInput.ext);
        await this.validateGlb(convertedPath);
      }

      animationCount = await this.hasAnimations(convertedPath) ? 1 : 0;

      // Normalize off-origin imports (including slicer build-plate offsets) before
      // publishing/optimizing. Translation only: keep geometry and orientation.
      // Animated GLBs are skipped to avoid changing animation/root transform semantics.
      if (animationCount === 0) await this.centerGlb(convertedPath);

      const convertedSize = (await fs.stat(convertedPath)).size;
      const directGlbSource = job.inputExt === ".glb" && !reusableConverted;
      const convertedKey = directGlbSource
        ? job.sourceStorageKey
        : "conversions/" + job.id + "/converted/model.glb";

      if (!directGlbSource) {
        await this.storage.uploadFileFromPath(convertedKey, convertedPath, "model/gltf-binary");
      }

      await this.prisma.threeDConversionJob.update({
        where: { id: job.id },
        data: {
          originalSize: BigInt(originalSize),
          convertedStorageKey: convertedKey,
          convertedSize: BigInt(convertedSize),
          stage: "OPTIMIZING",
        },
      });

      const preset: OptimizationPreset =
        job.optimizationPreset === "SMALLEST" ? "SMALLEST" : "BALANCED";
      const candidate = await this.optimizeModel(
        convertedPath,
        optimizedPath,
        preset,
        animationCount > 0,
      );

      await this.validateGlb(candidate.path);
      // Successful optimization has already decoded the model; do not decode again.
      // Fallback models still need the existing inspection before publication.
      if (candidate.path === convertedPath) await this.inspectGlb(candidate.path);

      const optimizedSize = (await fs.stat(candidate.path)).size;
      const outputKey = "conversions/" + job.id + "/output/model.glb";
      await this.storage.uploadFileFromPath(outputKey, candidate.path, "model/gltf-binary");

      // Sequential optional pass: the main optimizer has already exited.
      const previewKey = conversionPreviewKey(job.id);
      if (await this.storage.exists(previewKey)) await this.storage.delete(previewKey);
      let previewWarning: string | null = null;
      if (optimizedSize > 3 * 1024 * 1024) {
        const previewPath = join(tempDir, "preview.glb");
        try {
          if (await this.buildStorefrontPreview(convertedPath, previewPath, optimizedSize, animationCount > 0)) {
            await this.storage.uploadFileFromPath(previewKey, previewPath, "model/gltf-binary");
          } else {
            previewWarning = "No significantly smaller preview generated; storefront uses the full model on demand.";
          }
        } catch (error) {
          await this.storage.delete(previewKey).catch(() => undefined);
          this.logger.warn(`Preview generation failed for ${job.id}: ${String(error)}`);
          previewWarning = "Lightweight preview unavailable; storefront uses the full model on demand.";
        }
      }
      const warning = [candidate.warning, previewWarning].filter(Boolean).join(" ") || null;

      await this.prisma.threeDConversionJob.update({
        where: { id: job.id },
        data: {
          status: ProcessingJobStatus.COMPLETED,
          stage: "READY",
          outputStorageKey: outputKey,
          outputSize: BigInt(optimizedSize),
          optimizerWarning: warning,
          errorMessage: null,
          completedAt: new Date(),
        },
      });

      // Catalog-owned sources survive until the replacement is published.
      // Standalone uploads can be discarded once the verified result is READY.
      if (!job.targetProductId && job.deleteSourceOnSuccess) {
        await this.conversionService.discardReadyIntermediates(job.id).catch((error) => {
          this.logger.warn(`Ready-model cleanup failed for ${job.id}: ${String(error)}`);
        });
      }

      if (job.targetProductId) {
        try {
          await this.conversionService.publish(job.id, job.targetProductId);
        } catch (error) {
          await this.prisma.threeDConversionJob.updateMany({
            where: { id: job.id, stage: "READY" },
            data: {
              errorMessage: `Publish failed: ${error instanceof Error ? error.message : String(error)}`,
            },
          });
          this.logger.error(
            `Automatic publish failed for ${job.id}`,
            error instanceof Error ? error.stack : String(error),
          );
        }
      }

      this.logger.log(
        `3D conversion job ${job.id} ready: ${originalSize} -> ${optimizedSize} bytes`,
      );
    } catch (error) {
      await this.handleFailure(job.id, error);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * One quality-driven pass. Never repeat a full decode just to hit a byte target.
   * Balanced preserves triangle counts (apart from redundant/degenerate geometry);
   * Smallest explicitly permits simplification of static models only.
   */
  private async optimizeModel(
    inputPath: string,
    outputPath: string,
    preset: OptimizationPreset,
    hasAnimations: boolean,
  ): Promise<{ path: string; warning: string | null }> {
    const simplify = preset === "SMALLEST" && !hasAnimations &&
      process.env.MODEL_OPTIMIZER_SIMPLIFY !== "false";
    const inputSize = (await fs.stat(inputPath)).size;
    const args = [
      "optimize", inputPath, outputPath,
      "--compress", "meshopt",
      "--meshopt-level", "medium",
      "--texture-compress", "webp",
      "--texture-size", preset === "SMALLEST" ? "1024" : "2048",
      "--flatten", "false", "--join", "false",
      "--instance", "false", "--palette", "false",
      "--simplify", String(simplify),
      "--simplify-ratio", "0.8",
      "--simplify-error", "0.001",
      "--simplify-lock-border", "true",
    ];
    try {
      await this.runCli(args, this.optimizeTimeoutMs);
      await this.validateGlb(outputPath);
      const outputSize = (await fs.stat(outputPath)).size;
      if (outputSize >= inputSize) {
        await fs.rm(outputPath, { force: true });
        return { path: inputPath, warning: "Compression did not reduce file size; retained converted GLB." };
      }
      return {
        path: outputPath,
        warning: simplify
          ? "Static geometry simplification enabled (80% retention target); review the model before publishing."
          : hasAnimations && preset === "SMALLEST" ? "Animation detected; mesh simplification disabled." : null,
      };
    } catch (error) {
      await fs.rm(outputPath, { force: true }).catch(() => undefined);
      this.logger.warn("GLB optimization failed; retaining converted model: " + (error instanceof Error ? error.message : String(error)));
      return { path: inputPath, warning: "Compression could not complete within worker resources; retained converted GLB. Review before publishing." };
    }
  }

  private async buildStorefrontPreview(inputPath: string, outputPath: string, highDetailBytes: number, hasAnimations: boolean): Promise<boolean> {
    const simplify = !hasAnimations && process.env.MODEL_OPTIMIZER_SIMPLIFY !== "false";
    await this.runCli([
      "optimize", inputPath, outputPath,
      "--compress", "meshopt", "--meshopt-level", "medium",
      "--texture-compress", "webp", "--texture-size", "512",
      "--flatten", "false", "--join", "false", "--instance", "false", "--palette", "false",
      "--simplify", String(simplify), "--simplify-ratio", "0.1",
      "--simplify-error", "0.005", "--simplify-lock-border", "true",
    ], this.optimizeTimeoutMs);
    await this.validateGlb(outputPath);
    return (await fs.stat(outputPath)).size < highDetailBytes * 0.8;
  }

  private async runCli(args: string[], timeoutMs: number) {
    await execFileAsync("gltf-transform", args, {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        NODE_OPTIONS: process.env.MODEL_OPTIMIZER_NODE_OPTIONS ?? defaultOptimizerNodeOptions(),
      },
    });
  }

  private async inspectGlb(path: string) {
    await this.runCli(["inspect", path], Math.min(this.optimizeTimeoutMs, 2 * 60 * 1000));
  }

  private async centerGlb(path: string) {
    const centeredPath = path + ".centered.glb";
    try {
      await this.runCli(
        ["center", path, centeredPath, "--pivot", "center"],
        Math.min(this.optimizeTimeoutMs, 3 * 60 * 1000),
      );
      await this.validateGlb(centeredPath);
      await fs.rename(centeredPath, path);
    } catch (error) {
      await fs.rm(centeredPath, { force: true }).catch(() => undefined);
      this.logger.warn(
        `Could not center GLB pivot; retaining original placement: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Reject a standalone .gltf whose buffers or images are external files.
   * Streams the file in chunks (an embedded .gltf can be hundreds of MB) and
   * only inspects short "uri" values; embedded data: URIs are far longer.
   */
  private async assertGltfSelfContained(path: string) {
    const external = new Set<string>();
    const pattern = /"uri"\s*:\s*"([^"]{1,300})"/g;
    let carry = "";

    for await (const chunk of createReadStream(path, { encoding: "utf8", highWaterMark: 4 * 1024 * 1024 })) {
      const text = carry + String(chunk);
      pattern.lastIndex = 0;
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        if (!match[1].startsWith("data:")) external.add(match[1]);
      }
      carry = text.slice(-512);
    }

    if (external.size > 0) {
      const names = [...external].slice(0, 5).join(", ") + (external.size > 5 ? ", ..." : "");
      throw new Error(
        `This .gltf references external files (${names}) that were not uploaded with it. ` +
          "Upload a ZIP containing the .gltf together with its .bin and texture files, or export a single .glb instead.",
      );
    }
  }

  private async hasAnimations(path: string): Promise<boolean> {
    const handle = await fs.open(path, "r");
    try {
      const header = Buffer.alloc(20);
      const first = await handle.read(header, 0, header.length, 0);
      if (first.bytesRead < 20) throw new Error("GLB is missing its first JSON chunk");
      if (header.toString("ascii", 0, 4) !== "glTF" || header.readUInt32LE(4) !== 2) {
        throw new Error("GLB structural validation failed");
      }

      const chunkLength = header.readUInt32LE(12);
      const chunkType = header.toString("ascii", 16, 20);
      if (chunkType !== "JSON" || chunkLength > 8 * 1024 * 1024) {
        throw new Error("GLB JSON chunk is invalid or unexpectedly large");
      }

      const jsonBuffer = Buffer.alloc(chunkLength);
      await handle.read(jsonBuffer, 0, chunkLength, 20);
      const json = JSON.parse(jsonBuffer.toString("utf8").replace(/\u0000+$/g, ""));
      return Array.isArray(json.animations) && json.animations.length > 0;
    } finally {
      await handle.close();
    }
  }

  private async validateGlb(path: string) {
    const stat = await fs.stat(path);
    if (stat.size < 20) throw new Error("GLB is empty or invalid");

    const handle = await fs.open(path, "r");
    try {
      const header = Buffer.alloc(12);
      const result = await handle.read(header, 0, 12, 0);
      if (
        result.bytesRead !== 12 ||
        header.toString("ascii", 0, 4) !== "glTF" ||
        header.readUInt32LE(4) !== 2 ||
        header.readUInt32LE(8) !== stat.size
      ) {
        throw new Error("GLB failed structural validation");
      }
    } finally {
      await handle.close();
    }
  }

  private async handleFailure(id: string, error: unknown) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
    const current = await this.prisma.threeDConversionJob.findUnique({ where: { id } });
    if (!current) return;

    const terminal = current.attempts >= current.maxAttempts;
    await this.prisma.threeDConversionJob.update({
      where: { id },
      data: {
        status: terminal ? ProcessingJobStatus.FAILED : ProcessingJobStatus.QUEUED,
        stage: terminal ? "FAILED" : "QUEUED",
        errorMessage: message,
        completedAt: terminal ? new Date() : null,
        startedAt: null,
      },
    });
    this.logger.error(`Conversion job ${id} failed: ${message}`);
  }

  private async recoverStaleJobs() {
    const uploadCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const staleUploads = await this.prisma.threeDConversionJob.updateMany({
      where: {
        status: ProcessingJobStatus.PROCESSING,
        stage: "UPLOADING",
        createdAt: { lt: uploadCutoff },
      },
      data: {
        status: ProcessingJobStatus.FAILED,
        stage: "FAILED",
        errorMessage: "Upload was never completed. Delete this job and upload the file again.",
        completedAt: new Date(),
      },
    });
    if (staleUploads.count > 0) {
      this.logger.warn(`Marked ${staleUploads.count} abandoned conversion upload(s) as failed`);
    }

    // Completion metadata is persisted before the storage call, so a worker
    // can finish the upload even if the API process died after object storage
    // completed but before PostgreSQL was moved to QUEUED.
    const completionCutoff = new Date(Date.now() - Math.max(this.pollIntervalMs * 2, 30_000));
    const completingJobs = await this.prisma.threeDConversionJob.findMany({
      where: {
        status: ProcessingJobStatus.PROCESSING,
        stage: "COMPLETING",
        updatedAt: { lt: completionCutoff },
        uploadId: { not: null },
        completionSize: { not: null },
      },
      take: 10,
      orderBy: { updatedAt: "asc" },
    });

    for (const job of completingJobs) {
      try {
        const parts = Array.isArray(job.completionParts)
          ? job.completionParts as Array<{ PartNumber: number; ETag: string }>
          : null;
        if (!parts || !job.uploadId || job.completionSize === null) {
          continue;
        }
        await this.conversionService.complete(job.id, {
          key: job.sourceStorageKey,
          uploadId: job.uploadId,
          size: Number(job.completionSize),
          parts,
        });
        this.logger.log(`Recovered multipart completion for conversion job ${job.id}`);
      } catch (error) {
        // Touch updatedAt to back off retries; otherwise a persistent storage
        // outage would retry the same job on every worker poll.
        await this.prisma.threeDConversionJob.updateMany({
          where: {
            id: job.id,
            status: ProcessingJobStatus.PROCESSING,
            stage: "COMPLETING",
          },
          data: {
            errorMessage: `Completion recovery pending: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000),
          },
        }).catch(() => undefined);
        this.logger.warn(
          `Unable to recover multipart completion for job ${job.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const cutoff = new Date(Date.now() - this.staleAfterMs);
    const staleJobs = await this.prisma.threeDConversionJob.findMany({
      where: {
        status: ProcessingJobStatus.PROCESSING,
        stage: { not: "COMPLETING" },
        startedAt: { lt: cutoff },
      },
      take: 50,
      orderBy: { startedAt: "asc" },
    });

    for (const stale of staleJobs) {
      const terminal = stale.attempts >= stale.maxAttempts;
      const recovered = await this.prisma.threeDConversionJob.updateMany({
        where: {
          id: stale.id,
          status: ProcessingJobStatus.PROCESSING,
          stage: stale.stage,
          attempts: stale.attempts,
          startedAt: { lt: cutoff },
        },
        data: {
          status: terminal ? ProcessingJobStatus.FAILED : ProcessingJobStatus.QUEUED,
          stage: terminal ? "FAILED" : "QUEUED",
          errorMessage: terminal
            ? "Conversion worker stopped unexpectedly after the maximum retry count"
            : "Recovered stale conversion worker job",
          completedAt: terminal ? new Date() : null,
          startedAt: null,
        },
      });
      if (recovered.count === 1) {
        this.logger.warn(
          `Recovered stale conversion job ${stale.id} (${terminal ? "failed after max attempts" : "requeued"})`,
        );
      }
    }
  }

  /**
   * ZIP is an asset bundle, not a model format. Extract it without flattening
   * the directory tree so relative references used by OBJ/MTL, glTF/BIN,
   * FBX, USD and similar formats continue to resolve inside Blender.
   */
  private async prepareBlenderInput(sourcePath: string, inputExt: string, tempDir: string) {
    if (inputExt !== ".zip") {
      return { path: sourcePath, ext: inputExt };
    }

    const archiveDir = join(tempDir, "archive");
    await fs.mkdir(archiveDir, { recursive: true });

    let listing: string;
    try {
      ({ stdout: listing } = await execFileAsync("unzip", ["-Z1", sourcePath], {
        timeout: Math.min(this.timeoutMs, 2 * 60 * 1000),
        maxBuffer: 8 * 1024 * 1024,
      }));
    } catch (error) {
      throw new Error(
        "Unable to inspect ZIP archive: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }

    const entries = listing
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean);

    if (entries.length === 0) throw new Error("ZIP archive is empty");
    if (entries.length > 5000) {
      throw new Error("ZIP archive contains too many files (maximum 5000)");
    }

    const safeEntries: string[] = [];
    for (const entry of entries) {
      const normalized = entry.replace(/\\/g, "/");
      const segments = normalized.split("/");
      if (
        normalized.startsWith("/") ||
        normalized.includes(String.fromCharCode(0)) ||
        segments.some((segment) => segment === "..")
      ) {
        throw new Error("ZIP archive contains an unsafe file path: " + entry);
      }

      const target = resolve(archiveDir, normalized);
      if (target !== archiveDir && !target.startsWith(archiveDir + sep)) {
        throw new Error("ZIP archive contains an unsafe extraction path");
      }
      safeEntries.push(normalized);
    }

    let totalUnpackedBytes = 0;
    try {
      const { stdout } = await execFileAsync("unzip", ["-l", sourcePath], {
        timeout: Math.min(this.timeoutMs, 2 * 60 * 1000),
        maxBuffer: 8 * 1024 * 1024,
      });
      for (const line of stdout.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.+)$/.exec(line);
        if (match) totalUnpackedBytes += Number(match[1]);
      }
    } catch (error) {
      throw new Error(
        "Unable to inspect ZIP archive sizes: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }

    const maxUnpackedBytes =
      Number(process.env.CONVERSION_MAX_ARCHIVE_UNPACKED_MB ?? 1024) * 1024 * 1024;
    if (!Number.isFinite(maxUnpackedBytes) || maxUnpackedBytes <= 0) {
      throw new Error("CONVERSION_MAX_ARCHIVE_UNPACKED_MB must be positive");
    }
    if (totalUnpackedBytes > maxUnpackedBytes) {
      throw new Error(
        `ZIP archive expands to ${Math.round(totalUnpackedBytes / 1024 / 1024)} MB; maximum is ${Math.round(maxUnpackedBytes / 1024 / 1024)} MB`,
      );
    }

    // These are the files that can be the primary scene/model. Dependency
    // files such as .mtl, .bin and textures are deliberately not candidates.
    const primaryExtensions = new Set([
      ".abc", ".usd", ".usda", ".usdc", ".usdz",
      ".svg", ".pdf", ".obj", ".ply", ".stl", ".3mf", ".bvh",
      ".fbx", ".glb", ".gltf",
    ]);

    const primaryEntries = safeEntries.filter((entry) => {
      if (entry.endsWith("/")) return false;
      return primaryExtensions.has(extname(entry).toLowerCase());
    });

    if (primaryEntries.length === 0) {
      throw new Error(
        "ZIP archive does not contain a supported primary 3D/model file. " +
        "Expected one of OBJ, glTF, GLB, FBX, USD, Alembic, PLY, STL, 3MF, BVH, SVG or PDF.",
      );
    }

    // USD commonly uses several .usd/.usda/.usdc layers: one root layer and
    // referenced dependency layers. Prefer the shallowest candidate so a
    // nested material/reference layer is not mistaken for a second model.
    // If multiple candidates exist at the same depth, the bundle is ambiguous
    // and we fail safely instead of converting an arbitrary file.
    const depth = (entry: string) => entry.split("/").filter(Boolean).length;
    const shallowestDepth = Math.min(...primaryEntries.map(depth));
    const rootCandidates = primaryEntries.filter((entry) => depth(entry) === shallowestDepth);

    if (rootCandidates.length > 1) {
      const names = rootCandidates.slice(0, 8).join(", ");
      const suffix = rootCandidates.length > 8 ? ", …" : "";
      throw new Error(
        `ZIP archive contains multiple primary model files at the root level (${rootCandidates.length}): ${names}${suffix}. Upload one primary scene/model per ZIP.`,
      );
    }

    await execFileAsync("unzip", ["-t", sourcePath], {
      timeout: this.timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
    });
    await execFileAsync("unzip", ["-qq", "-o", sourcePath, "-d", archiveDir], {
      timeout: this.timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
    });

    const verifyNoSymlinks = async (directory: string): Promise<void> => {
      const children = await fs.readdir(directory, { withFileTypes: true });
      for (const child of children) {
        const childPath = join(directory, child.name);
        if (child.isSymbolicLink()) {
          throw new Error("ZIP archives containing symbolic links are not supported");
        }
        if (child.isDirectory()) await verifyNoSymlinks(childPath);
      }
    };
    await verifyNoSymlinks(archiveDir);

    const primaryPath = resolve(archiveDir, primaryEntries[0]);
    const rel = relative(archiveDir, primaryPath);
    if (!rel || rel.startsWith(".." + sep) || resolve(archiveDir, rel) !== primaryPath) {
      throw new Error("Resolved primary model path is outside the extracted archive");
    }

    return { path: primaryPath, ext: extname(primaryEntries[0]).toLowerCase() };
  }

  /**
   * Use low-memory native converters for dense mesh formats. 3MF uses the
   * streaming package-aware converter; STL/PLY and sufficiently large OBJ use
   * the dense mesh converter. Only explicit unsupported-content exit code 3
   * may fall back to Blender; malformed/over-limit inputs fail closed.
   */
  private nativeConverterFor(sourcePath: string, ext: string): string[] | null {
    if (process.env.NATIVE_MESH_CONVERTERS === "false") return null;
    const scripts = join(process.cwd(), "scripts");
    const e = ext.toLowerCase();
    if (e === ".3mf") {
      if (process.env.THREEMF_NATIVE_CONVERTER === "false") return null;
      return [join(scripts, "threemf-to-glb.py")];
    }
    if (e === ".stl" || e === ".ply") {
      return [join(scripts, "dense-mesh-to-glb.py"), "--ext", e];
    }
    if (e === ".obj") {
      // Textured/material OBJ files must go through Blender so MTL, UV and
      // texture references survive. Keep the low-memory converter for large
      // geometry-only OBJ files.
      const fd = openSync(sourcePath, "r");
      const head = Buffer.alloc(65536);
      let n = 0;
      try {
        n = readSync(fd, head, 0, head.length, 0);
      } finally {
        closeSync(fd);
      }
      const hasMtl = /^\s*mtllib\s+/im.test(head.subarray(0, n).toString("latin1"));
      const configured = Number(process.env.VOXEL3D_NATIVE_OBJ_MIN_MB ?? 30);
      const minMb = Number.isFinite(configured) && configured >= 0 ? configured : 30;
      const size = statSync(sourcePath).size;
      return size >= minMb * 1024 * 1024 && !hasMtl
        ? [join(scripts, "dense-mesh-to-glb.py"), "--ext", e]
        : null;
    }
    return null;
  }

  private async convertToGlb(sourcePath: string, outputPath: string, ext: string) {
    const native = this.nativeConverterFor(sourcePath, ext);
    if (native) {
      const [script, ...extra] = native;
      try {
        const { stdout } = await execFileAsync(
          process.env.PYTHON_BIN || "python3",
          ["-I", script, "--input", sourcePath, "--output", outputPath, ...extra],
          { timeout: this.timeoutMs, maxBuffer: 1024 * 1024 },
        );
        this.logger.log(stdout.trim());
        return;
      } catch (error) {
        const failure = error as { code?: number; stderr?: string; message?: string };
        if (failure.code !== 3) {
          throw new Error(
            `Native ${ext} conversion failed: ` +
              (failure.stderr || failure.message || String(error)).trim().slice(-2000),
          );
        }
        this.logger.warn(`Native ${ext} converter reported unsupported content; falling back to Blender`);
      }
    }
    await this.runBlender(sourcePath, outputPath, ext);
  }

  private async runBlender(sourcePath: string, outputPath: string, ext: string) {
    const blender = process.env.BLENDER_BIN || "blender";
    const script = join(process.cwd(), "scripts", "blender-convert.py");
    const blenderArgs = [
      "--background",
      "--factory-startup",
      "--python-exit-code",
      "1",
      "--python",
      script,
      "--",
      "--input", sourcePath,
      "--output", outputPath,
      "--ext", ext,
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        blender,
        blenderArgs,
        { shell: false, stdio: ["ignore", "pipe", "pipe"] },
      );

      let stderr = "";
      let stdout = "";
      let settled = false;

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(new Error(`Blender conversion timed out after ${this.timeoutMs} ms`));
      }, this.timeoutMs);

      child.stdout?.on("data", (chunk) => { stdout = (stdout + String(chunk)).slice(-12000); });
      child.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-12000); });
      child.on("error", (error) => finish(error));
      child.on("close", (code, signal) => {
        if (code === 0) return finish();
        const oomHint =
          signal === "SIGKILL"
            ? "Blender was killed (likely out of memory on this worker). STL/PLY/3MF and large OBJ use low-memory conversion; for other formats, try a smaller file or a worker with more RAM. "
            : "";
        const output = (stderr || stdout || "").trim();
        // Prefer the converter's own final message (the last RuntimeError in
        // the Python traceback) over the full Blender log.
        const lastRuntimeError = [...output.matchAll(/RuntimeError: (.+)/g)].pop()?.[1]?.trim();
        const missingResource = /Missing resource, '([^']+)'/.exec(output)?.[1];
        const details = missingResource
          ? `The glTF references a file that was not provided (${missingResource}). Upload a ZIP containing the .gltf with its .bin and texture files, or export a single .glb.`
          : oomHint + (lastRuntimeError ?? output);
        finish(new Error(
          "Blender exited with " + (signal ? "signal " + signal : "code " + code) +
          (details ? ": " + details : ""),
        ));
      });
    });
  }

}
