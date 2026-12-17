import {
  BadGatewayException,
  Controller,
  HttpException,
  HttpStatus,
  Get,
  Logger,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "./storage.service";

@Controller()
export class AssetController {
  private readonly logger = new Logger(AssetController.name);
  private readonly publishedProductAssets = new Map<
    string,
    { expiresAt: number; loadedAt: number; keys: Set<string> }
  >();
  private readonly productCacheTtlMs = 60_000;
  private readonly productRefreshMinMs = 2_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get(["categories/*", "assets/categories/*", "api/assets/categories/*"])
  async getCategoryAsset(
    @Param() params: Record<string, string | undefined>,
  ): Promise<StreamableFile> {
    const wildcard = params["splat"] ?? params["*"] ?? params["0"] ?? "";
    const normalized = this.decodeWildcard(wildcard);

    if (!normalized || normalized.includes("\0")) {
      throw new NotFoundException("Asset not found");
    }

    const segments = normalized.split("/");
    if (
      segments.length < 2 ||
      segments.some(
        (segment) =>
          !segment ||
          segment === "." ||
          segment === ".." ||
          segment.includes("\\"),
      )
    ) {
      throw new NotFoundException("Asset not found");
    }

    const [categoryId, ...rest] = segments;
    const storageKey = ["categories", categoryId, ...rest].join("/");

    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, isActive: true },
      select: { imageUrl: true },
    });

    if (!category) {
      throw new NotFoundException("Asset not found");
    }

    const storedImageKey = this.categoryImageStorageKey(category.imageUrl);
    if (storedImageKey !== storageKey) {
      throw new NotFoundException("Asset not found");
    }

    try {
      const stream = await this.storage.createReadStream(storageKey);
      return new StreamableFile(stream, {
        type: this.storage.getContentTypeForStorageKey(storageKey),
      });
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        throw error;
      }

      this.logger.error(
        `Storage read failed for ${storageKey}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new BadGatewayException("Storage is unavailable");
    }
  }

  @Get(["custom-build-categories/*", "assets/custom-build-categories/*", "api/assets/custom-build-categories/*"])
  async getCustomBuildCategoryAsset(
    @Param() params: Record<string, string | undefined>,
  ): Promise<StreamableFile> {
    return this.getCustomBuildAsset(params, "category");
  }

  @Get(["custom-build-options/*", "assets/custom-build-options/*", "api/assets/custom-build-options/*"])
  async getCustomBuildOptionAsset(
    @Param() params: Record<string, string | undefined>,
  ): Promise<StreamableFile> {
    return this.getCustomBuildAsset(params, "option");
  }

  private async getCustomBuildAsset(
    params: Record<string, string | undefined>,
    kind: "category" | "option",
  ): Promise<StreamableFile> {
    const wildcard = params["splat"] ?? params["*"] ?? params["0"] ?? "";
    const normalized = this.decodeWildcard(wildcard);

    if (!normalized || normalized.includes("\0")) {
      throw new NotFoundException("Asset not found");
    }

    const segments = normalized.split("/");
    if (
      segments.length < 2 ||
      segments.some(
        (segment) =>
          !segment ||
          segment === "." ||
          segment === ".." ||
          segment.includes("\\"),
      )
    ) {
      throw new NotFoundException("Asset not found");
    }

    const [ownerId, ...rest] = segments;
    const storageKey = [
      kind === "category" ? "custom-build-categories" : "custom-build-options",
      ownerId,
      ...rest,
    ].join("/");

    const imageUrl =
      kind === "category"
        ? (
            await this.prisma.customBuildCategory.findFirst({
              where: { id: ownerId, isActive: true },
              select: { imageUrl: true },
            })
          )?.imageUrl
        : (
            await this.prisma.customBuildOption.findFirst({
              where: { id: ownerId, isActive: true },
              select: { imageUrl: true },
            })
          )?.imageUrl;

    if (this.storageKeyFromAssetUrl(imageUrl) !== storageKey) {
      throw new NotFoundException("Asset not found");
    }

    try {
      const stream = await this.storage.createReadStream(storageKey);
      return new StreamableFile(stream, {
        type: this.storage.getContentTypeForStorageKey(storageKey),
      });
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        throw error;
      }

      this.logger.error(
        `Storage read failed for ${storageKey}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new BadGatewayException("Storage is unavailable");
    }
  }

  private storageKeyFromAssetUrl(value?: string | null): string | null {
    const raw = value?.trim();
    if (!raw) return null;

    try {
      const parsed = new URL(raw, "https://voxel3d.org");
      const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      for (const prefix of ["api/assets/", "assets/", "storage/", ""]) {
        if (!pathname.startsWith(prefix)) continue;
        const key = pathname.slice(prefix.length);
        if (
          key.startsWith("custom-build-categories/") ||
          key.startsWith("custom-build-options/")
        ) {
          return key;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  @Get(["products/*", "assets/products/*", "api/assets/products/*"])
  async getProductAsset(
    @Param() params: Record<string, string | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const wildcard = params["splat"] ?? params["*"] ?? params["0"] ?? "";
    const normalized = this.decodeWildcard(wildcard);

    if (!normalized || normalized.includes("\0")) {
      throw new NotFoundException("Asset not found");
    }

    const segments = normalized.split("/");
    if (
      segments.length < 2 ||
      segments.some(
        (segment) =>
          !segment ||
          segment === "." ||
          segment === ".." ||
          segment.includes("\\"),
      )
    ) {
      throw new NotFoundException("Asset not found");
    }

    const [productId, ...rest] = segments;
    const storageKey = ["products", productId, ...rest].join("/");
    const loadPublishedKeys = async () => {
      const product = await this.prisma.product.findFirst({
        where: { id: productId, status: "ACTIVE" },
        select: { id: true, media: { select: { url: true } } },
      });

      if (!product) {
        this.publishedProductAssets.delete(productId);
        throw new NotFoundException("Asset not found");
      }

      const keys = new Set(
        product.media
          .map((media) => this.productAssetStorageKey(media.url))
          .filter((key): key is string => key !== null),
      );
      const entry = { expiresAt: Date.now() + this.productCacheTtlMs, loadedAt: Date.now(), keys };
      this.publishedProductAssets.set(productId, entry);
      return entry;
    };

    const now = Date.now();
    let cachedAssets = this.publishedProductAssets.get(productId);

    if (cachedAssets && cachedAssets.expiresAt <= now) {
      this.publishedProductAssets.delete(productId);
      cachedAssets = undefined;
    }

    cachedAssets ??= await loadPublishedKeys();

    // The allow-list is cached, so an image uploaded after it was loaded is missing
    // from it and would 404 for up to a minute. On a miss, reload it once - but at
    // most every few seconds per product, so random URLs cannot hammer the database.
    if (!cachedAssets.keys.has(storageKey) && now - cachedAssets.loadedAt >= this.productRefreshMinMs) {
      cachedAssets = await loadPublishedKeys();
    }

    // The public route must expose only assets explicitly referenced by active
    // product media. Do not make conversion intermediates or internal bundle
    // files public merely because they share a product ID prefix.
    if (!cachedAssets.keys.has(storageKey)) {
      // A freshly uploaded image may not be published yet; never let a CDN or the
      // browser remember this 404 for the file name.
      reply.header("Cache-Control", "no-store");
      throw new NotFoundException("Asset not found");
    }

    try {
      const range = String(reply.request.headers.range ?? "").trim();
      const contentType = this.storage.getContentTypeForStorageKey(storageKey);

      reply.header("Cache-Control", "public, max-age=31536000, immutable");
      reply.header("Access-Control-Allow-Origin", "*");
      reply.header("Cross-Origin-Resource-Policy", "cross-origin");
      reply.header(
        "Access-Control-Expose-Headers",
        "Content-Length, Content-Range, Accept-Ranges",
      );
      reply.header("Accept-Ranges", "bytes");

      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!match) {
          return reply
            .code(416)
            .header("Content-Range", "bytes */0")
            .send({ error: "Invalid byte range" });
        }

        const start = Number(match[1]);
        const requestedEnd = match[2] ? Number(match[2]) : undefined;

        if (
          !Number.isSafeInteger(start) ||
          start < 0 ||
          (requestedEnd !== undefined &&
            (!Number.isSafeInteger(requestedEnd) || requestedEnd < start))
        ) {
          reply.header("Content-Range", "bytes */0");
          throw new HttpException(
            { error: "Invalid byte range" },
            HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
          );
        }

        const { stream, size, totalSize, start: actualStart, end: actualEnd } =
          await this.storage.openReadStreamRange(storageKey, start, requestedEnd);

        reply
          .code(206)
          .header("Content-Length", String(size))
          .header("Content-Range", `bytes ${actualStart}-${actualEnd}/${totalSize}`);

        return new StreamableFile(stream, { type: contentType });
      }

      const query = reply.request.query as { size?: string } | undefined;
      const { stream, size } = query?.size === "card" && contentType === "image/webp"
        ? await this.storage.openCardImage(storageKey)
        : await this.storage.openReadStream(storageKey);
      if (size !== undefined) {
        reply.header("Content-Length", String(size));
      }

      return new StreamableFile(stream, { type: contentType });
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) throw error;
      this.logger.error(
        `Storage read failed for ${storageKey}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new BadGatewayException("Storage is unavailable");
    }
  }

  private productAssetStorageKey(value?: string | null): string | null {
    const raw = value?.trim();
    if (!raw) return null;

    try {
      const pathname = decodeURIComponent(
        new URL(raw, "https://voxel3d.org").pathname,
      ).replace(/^\/+/, "");
      for (const prefix of ["api/assets/", "assets/", "storage/", ""]) {
        if (!pathname.startsWith(prefix)) continue;
        const key = pathname.slice(prefix.length);
        if (key.startsWith("products/")) return key;
      }
      return null;
    } catch {
      return null;
    }
  }

  private decodeWildcard(value: string): string {
    try {
      return decodeURIComponent(value).replace(/^\/+/, "");
    } catch {
      // Malformed percent-encoding is an invalid asset path, not a server error.
      return "";
    }
  }

  private categoryImageStorageKey(value?: string | null): string | null {
    const raw = value?.trim();
    if (!raw) return null;

    try {
      const parsed = new URL(raw, "https://voxel3d.org");
      const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      const candidates = ["api/assets/", "assets/", "storage/", ""];
      for (const prefix of candidates) {
        if (!pathname.startsWith(prefix)) continue;
        const key = pathname.slice(prefix.length);
        if (key.startsWith("categories/")) return key;
      }
      return null;
    } catch {
      return null;
    }
  }
}
