// Catalog uses the same format allowlist as the conversion worker (3D formats only).
export const CATALOG_MODEL_ACCEPT = ".glb,.gltf,.obj,.stl,.3mf,.fbx,.ply,.abc,.usd,.usda,.usdc,.usdz,.bvh,.zip";
// Compatibility export for catalog UI consumers; no application size cap.
export const CATALOG_MODEL_MAX_BYTES = Number.POSITIVE_INFINITY;

export function validateCatalogModel(file: File) {
  const extension = "." + file.name.toLowerCase().split(".").pop();
  if (!CATALOG_MODEL_ACCEPT.split(",").includes(extension)) {
    throw new Error("Unsupported 3D format. Choose GLB, glTF, OBJ, STL, 3MF, FBX, PLY, Alembic, USD, BVH or ZIP.");
  }
  if (file.size <= 0) {
    throw new Error("Choose a non-empty 3D file.");
  }
}

export type CatalogConversionJob = {
  id: string;
  targetProductId?: string | null;
  originalName: string;
  status: string;
  stage: string;
  originalSize?: string | null;
  outputSize?: string | null;
  errorMessage?: string | null;
  optimizerWarning?: string | null;
  publishedFileId?: string | null;
};

export function isCatalogConversionActive(job?: CatalogConversionJob) {
  return Boolean(job && job.status !== "FAILED" && job.stage !== "PUBLISHED" && !(job.stage === "READY" && job.errorMessage));
}

interface ConversionUploadProgress {
  (percent: number): void;
}

interface UploadSession {
  jobId: string;
  key: string;
  uploadId: string;
  partSize: number;
  parts: { partNumber: number; url: string }[];
}

interface UploadedPart {
  PartNumber: number;
  ETag: string;
}

export async function uploadConversionDirect(
  file: File,
  onProgress: ConversionUploadProgress,
  signal?: AbortSignal,
  options?: { targetProductId?: string; optimizationPreset?: "BALANCED" | "SMALLEST" },
) {
  const base = `/api/3d-conversion`;

  const post = async (
    path: string,
    body: unknown,
    requestSignal: AbortSignal | null | undefined = signal,
  ) => {
    // Completion is idempotent by job ID. Retry past the API's 30s
    // COMPLETING lease, without repeating the file PUTs or creating a job.
    const completing = path.endsWith("/complete");
    const delays = completing ? [1000, 2000, 4000, 8000, 16000, 5000] :
      path === "/upload" ? [700, 1400] : [];
    const payload = JSON.stringify(body);
    for (let attempt = 0; ; attempt++) {
      requestSignal?.throwIfAborted();
      let response: Response;
      try {
        response = await fetch(base + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          signal: requestSignal,
          cache: "no-store",
        });
      } catch (error) {
        if (requestSignal?.aborted || attempt >= delays.length) throw error;
        await new Promise(resolve => window.setTimeout(resolve, delays[attempt]));
        continue;
      }
      const data = await response.json().catch(() => null);
      if (response.ok && data) return data;
      const retryable = [502, 503, 504].includes(response.status) ||
        (completing && (response.ok || [408, 409, 429, 500].includes(response.status)));
      if (!retryable || attempt >= delays.length) {
        if (completing && retryable) {
          throw new Error("Could not confirm upload. Check conversion status before uploading again.");
        }
        throw new Error(data?.message ?? data?.error ?? `Upload request failed (${response.status})`);
      }
      await new Promise(resolve => window.setTimeout(resolve, delays[attempt]));
    }
  };

  const session = (await post("/upload", {
    originalName: file.name,
    size: file.size,
    targetProductId: options?.targetProductId || undefined,
    optimizationPreset: options?.optimizationPreset || "BALANCED",
  })) as UploadSession;
  const etags: UploadedPart[] = [];
  let doneBytes = 0;
  const sessionController = new AbortController();
  // Preserve the first real part-upload failure. Aborting sibling uploads can
  // otherwise make Promise.all report their AbortError ("Upload cancelled")
  // instead of the storage/network error that caused the cancellation.
  let firstUploadFailure: unknown = null;
  const onSessionAbort = () => sessionController.abort();
  signal?.addEventListener("abort", onSessionAbort, { once: true });

  const putPart = async (part: UploadSession["parts"][number]) => {
    const start = (part.partNumber - 1) * session.partSize;
    const blob = file.slice(
      start,
      Math.min(file.size, start + session.partSize),
    );

    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 180_000);

      const onAbort = () => controller.abort();
      const onSession = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      sessionController.signal.addEventListener("abort", onSession, { once: true });

      try {
        if (signal?.aborted || sessionController.signal.aborted) {
          throw new DOMException("Upload cancelled", "AbortError");
        }

        if (navigator.onLine === false) {
          await new Promise<void>((resolve, reject) => {
            const cleanup = () => {
              window.removeEventListener("online", handleOnline);
              controller.signal.removeEventListener("abort", handleAbort);
            };
            const handleOnline = () => { cleanup(); resolve(); };
            const handleAbort = () => { cleanup(); reject(controller.signal.reason); };
            window.addEventListener("online", handleOnline, { once: true });
            controller.signal.addEventListener("abort", handleAbort, { once: true });
          });
        }

        const response = await fetch(part.url, {
          method: "PUT",
          body: blob,
          signal: controller.signal,
        });

        if (!response.ok) {
          const error = Object.assign(
            new Error(`Storage returned ${response.status}`),
            { status: response.status },
          );
          throw error;
        }

        const etag = response.headers.get("ETag");

        if (!etag) {
          throw Object.assign(
            new Error("Bucket CORS must expose the ETag response header"),
            { status: 400 },
          );
        }

        etags.push({
          PartNumber: part.partNumber,
          ETag: etag,
        });

        doneBytes += blob.size;
        onProgress(doneBytes === file.size ? 100 : Math.floor((doneBytes / file.size) * 100));
        return;
      } catch (error) {
        const status =
          typeof error === "object" &&
          error !== null &&
          "status" in error
            ? Number((error as { status?: number }).status)
            : undefined;

        if (signal?.aborted || sessionController.signal.aborted) {
          throw error;
        }

        if (status === 400 || status === 403 || attempt >= 6) {
          firstUploadFailure ??= error;
          sessionController.abort();
          throw error;
        }

        await new Promise((resolve) =>
          window.setTimeout(
            resolve,
            Math.min(20_000, 600 * 2 ** attempt) +
              Math.random() * 300,
          ),
        );
      } finally {
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        sessionController.signal.removeEventListener("abort", onSession);
      }
    }
  };

  let nextPart = 0;
  const workers = Math.min(3, session.parts.length);

  try {
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (nextPart < session.parts.length) {
          const part = session.parts[nextPart];
          nextPart += 1;
          await putPart(part);
        }
      }),
    );
  } catch (error) {
    await post(
      `/${session.jobId}/abort`,
      { uploadId: session.uploadId },
      null,
    ).catch(() => undefined);
    throw firstUploadFailure ?? error;
  } finally {
    signal?.removeEventListener("abort", onSessionAbort);
  }

  return post(`/${session.jobId}/complete`, {
    key: session.key,
    uploadId: session.uploadId,
    size: file.size,
    originalName: file.name,
    parts: etags,
  });
}
