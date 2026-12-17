import { CreateCustomBuildHeightRangeDto, CreateCustomBuildOptionDto, UpdateCustomBuildCategoryDto, UpdateCustomBuildHeightRangeDto, UpdateCustomBuildOptionDto } from "./custom-build.config.dto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CustomRequestStatus,
  NotificationType,
  Prisma,
} from "@prisma/client";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { StorageService } from "../storage/storage.service";
import { ShippingService } from "../shipping/shipping.service";
import { DEFAULT_GST_RATE_BPS } from "../pricing/pricing.service";
import { CreateCustomRequestDto } from "./dto/create-custom-request.dto";
import { CustomPricingDto } from "./dto/custom-pricing.dto";
import { ConfirmCustomPaymentDto } from "./dto/confirm-custom-payment.dto";
import { normalizeWhatsAppPhone, queueWhatsAppOrder } from "../notifications/whatsapp-order";

type CustomPricingInput = Pick<
  CustomPricingDto,
  | "category"
  | "bodyType"
  | "headType"
  | "subjectType"
  | "personCount"
  | "petCount"
  | "sizeCm"
>;

const TRANSITIONS: Record<CustomRequestStatus, CustomRequestStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "CANCELLED"],
  UNDER_REVIEW: ["IN_PRODUCTION", "CANCELLED"],
  IN_PRODUCTION: ["PREVIEW_READY", "CANCELLED"],
  PREVIEW_READY: ["CUSTOMER_REVIEW", "CANCELLED"],
  CUSTOMER_REVIEW: ["REVISION_REQUESTED", "APPROVED", "CANCELLED"],
  REVISION_REQUESTED: ["IN_PRODUCTION", "CANCELLED"],
  APPROVED: ["ORDERABLE", "CANCELLED"],
  ORDERABLE: [],
  CANCELLED: [],
};

@Injectable()
export class CustomBuildService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly shipping: ShippingService,
  ) {}

  async quote(input: CustomPricingInput) {
    const calculated = await this.calculateConfiguredPrice(input);
    return { currency: calculated.currency, amountMinor: calculated.amountMinor, priceMinor: calculated.amountMinor, breakdown: calculated.breakdown };
  }

  private async calculateConfiguredPrice(input: CustomPricingInput) {
    if (!Number.isInteger(input.sizeCm) || input.sizeCm < 5 || input.sizeCm > 500) {
      throw new BadRequestException("Choose a configured whole-centimetre height point from 5 to 500 cm.");
    }
    const category = await this.prisma.customBuildCategory.findUnique({
      where: { slug: input.category },
      include: {
        options: { where: { isActive: true }, orderBy: [{ section: "asc" }, { sortOrder: "asc" }] },
        heightRanges: { where: { isActive: true }, orderBy: { minCm: "asc" } },
      },
    });
    if (!category || !category.isActive) throw new BadRequestException("Custom category is unavailable");

    const heightCm = input.sizeCm;
    const range = category.heightRanges.find((item) => heightCm >= item.minCm && heightCm <= item.maxCm);
    if (!range) {
      const available = category.heightRanges.map((item) => `${item.minCm}–${item.maxCm} cm`).join(", ");
      throw new BadRequestException(
        available
          ? `No price is configured for a height of ${heightCm} cm. Available heights: ${available}.`
          : "No height pricing is configured for this category yet.",
      );
    }

    const by = (section: string, slug?: string) => slug ? category.options.find((o) => o.section === section && o.slug === slug) : undefined;
    const selected: { section: string; slug: string; name: string; priceMinor: number }[] = [];
    // The admin-set range price is the base price. Selected body/frame options
    // add their own admin-set price on top, exactly as they are shown on the form.
    let amountMinor = range.priceMinor;
    if (category.slug === "person") {
      // Body/frame add-ons only apply when the admin still has options in that
      // section. Previously a missing section made every height fail with
      // "invalid configuration", even though the height itself was priced.
      const hasOptions = (section: string) => category.options.some((o) => o.section === section);
      for (const [section, slug, label] of [
        ["body", input.bodyType, "body type"],
        ["frame", input.subjectType, "frame"],
      ] as const) {
        if (!hasOptions(section)) continue;
        const option = by(section, slug);
        if (!option) {
          throw new BadRequestException(
            slug
              ? `The selected ${label} "${slug}" is not available. Please choose another option.`
              : `Please choose a ${label}.`,
          );
        }
        amountMinor += option.priceMinor;
        selected.push(option);
      }
    }

    return {
      amountMinor,
      currency: category.currency,
      breakdown: {
        category: category.slug,
        categoryName: category.name,
        bodyType: input.bodyType ?? null,
        headType: input.headType ?? null,
        subjectType: input.subjectType ?? null,
        personCount: input.personCount ?? null,
        petCount: input.petCount ?? null,
        heightCm,
        heightRange: { minCm: range.minCm, maxCm: range.maxCm, priceMinor: range.priceMinor },
        selectedOptions: selected.map((o) => ({ section: o.section, slug: o.slug, name: o.name, priceMinor: o.priceMinor })),
      },
    };
  }

  async getPublicConfig() {
    const categories = await this.prisma.customBuildCategory.findMany({
      where: { isActive: true },
      include: {
        options: { where: { isActive: true }, orderBy: [{ section: "asc" }, { sortOrder: "asc" }] },
        heightRanges: { where: { isActive: true }, orderBy: { minCm: "asc" } },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return { categories };
  }

  async getAdminConfig() {
    return this.prisma.customBuildCategory.findMany({
      include: {
        options: { orderBy: [{ section: "asc" }, { sortOrder: "asc" }] },
        heightRanges: { orderBy: { minCm: "asc" } },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
  }

  async createConfigCategory(data: { slug: string; name: string; description?: string; basePriceMinor?: number; sortOrder?: number; isActive?: boolean }) {
    return this.prisma.customBuildCategory.create({ data: { slug: data.slug.trim().toLowerCase(), name: data.name.trim(), description: data.description?.trim() || null, basePriceMinor: data.basePriceMinor ?? 0, sortOrder: data.sortOrder ?? 0, isActive: data.isActive !== false } });
  }
  async deleteConfigCategory(id: string) {
    const category = await this.prisma.customBuildCategory.findUnique({ where: { id }, select: { id: true, slug: true } });
    if (!category) throw new NotFoundException("Custom category not found");
    const requestCount = await this.prisma.customRequest.count({ where: { category: category.slug } });
    if (requestCount > 0) {
      // Preserve historical custom requests and their category configuration.
      throw new ConflictException("This category has existing custom orders. Deactivate it instead of deleting it.");
    }
    return this.prisma.customBuildCategory.delete({ where: { id } });
  }

  async updateConfigCategory(id: string, dto: UpdateCustomBuildCategoryDto) { return this.prisma.customBuildCategory.update({ where: { id }, data: dto }); }
  async createConfigOption(categoryId: string, dto: CreateCustomBuildOptionDto) { return this.prisma.customBuildOption.create({ data: { ...dto, categoryId, priceMinor: dto.priceMinor ?? 0, sortOrder: dto.sortOrder ?? 0, isActive: dto.isActive !== false } }); }
  async updateConfigOption(id: string, dto: UpdateCustomBuildOptionDto) { return this.prisma.customBuildOption.update({ where: { id }, data: dto }); }
  async deleteConfigOption(id: string) { return this.prisma.customBuildOption.delete({ where: { id } }); }

  private async assertHeightRangeValid(categoryId: string, minCm: number, maxCm: number, isActive: boolean, ignoreId?: string) {
    if (!Number.isInteger(minCm) || !Number.isInteger(maxCm) || minCm < 5 || maxCm > 500) {
      throw new BadRequestException("Height points must be whole centimetres from 5 to 500 cm");
    }
    if (minCm > maxCm) throw new BadRequestException("Minimum height cannot be greater than maximum height");
    if (!isActive) return;
    const overlapping = await this.prisma.customBuildHeightRange.findFirst({
      where: { categoryId, isActive: true, id: ignoreId ? { not: ignoreId } : undefined, minCm: { lte: maxCm }, maxCm: { gte: minCm } },
    });
    if (overlapping) {
      throw new ConflictException(`Overlaps the existing ${overlapping.minCm}–${overlapping.maxCm} cm range. Ranges are inclusive and must not overlap.`);
    }
  }

  async createConfigHeightRange(categoryId: string, dto: CreateCustomBuildHeightRangeDto) {
    const category = await this.prisma.customBuildCategory.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) throw new NotFoundException("Custom category not found");
    const isActive = dto.isActive !== false;
    await this.assertHeightRangeValid(categoryId, dto.minCm, dto.maxCm, isActive);
    return this.prisma.customBuildHeightRange.create({
      data: { categoryId, minCm: dto.minCm, maxCm: dto.maxCm, priceMinor: dto.priceMinor, sortOrder: dto.sortOrder ?? 0, isActive },
    });
  }

  async updateConfigHeightRange(id: string, dto: UpdateCustomBuildHeightRangeDto) {
    const current = await this.prisma.customBuildHeightRange.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("Height range not found");
    await this.assertHeightRangeValid(
      current.categoryId,
      dto.minCm ?? current.minCm,
      dto.maxCm ?? current.maxCm,
      dto.isActive ?? current.isActive,
      id,
    );
    return this.prisma.customBuildHeightRange.update({ where: { id }, data: dto });
  }

  async deleteConfigHeightRange(id: string) {
    return this.prisma.customBuildHeightRange.delete({ where: { id } });
  }

  async uploadConfigOptionImage(id: string, file: { originalname: string; mimetype: string; buffer: Buffer }) {
    const option = await this.prisma.customBuildOption.findUnique({ where: { id } });
    if (!option) throw new NotFoundException("Custom option not found");
    if (!file.buffer?.length || file.buffer.length > 5 * 1024 * 1024) throw new BadRequestException("Option image must be between 1 byte and 5 MB");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) throw new BadRequestException("Only JPG, PNG and WebP are supported");
    const stored = await this.storage.saveCustomBuildOptionImage(id, file.originalname, file.buffer);
    const updated = await this.prisma.customBuildOption.update({ where: { id }, data: { imageUrl: stored.storageUrl } });
    if (option.imageUrl?.startsWith("/storage/")) { try { await this.storage.delete(option.imageUrl.replace(/^\/storage\//, "")); } catch {} }
    return updated;
  }

  async uploadConfigCategoryImage(id: string, file: { originalname: string; mimetype: string; buffer: Buffer }) {
    const category = await this.prisma.customBuildCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException("Custom category not found");
    if (!file.buffer?.length || file.buffer.length > 5 * 1024 * 1024) throw new BadRequestException("Category image must be between 1 byte and 5 MB");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) throw new BadRequestException("Only JPG, PNG and WebP are supported");
    const stored = await this.storage.saveCustomBuildCategoryImage(id, file.originalname, file.buffer);
    const updated = await this.prisma.customBuildCategory.update({ where: { id }, data: { imageUrl: stored.storageUrl } });
    if (category.imageUrl?.startsWith("/storage/")) { try { await this.storage.delete(category.imageUrl.replace(/^\/storage\//, "")); } catch {} }
    return updated;
  }

  async checkoutQuote(userId: string, requestId: string, shippingAddressId: string, db: Prisma.TransactionClient = this.prisma) {
    const request = await db.customRequest.findFirst({ where: { id: requestId, userId } });
    if (!request) throw new NotFoundException("Custom request not found");
    if (!request.priceMinor || request.priceMinor <= 0 || request.priceCurrency !== "INR") {
      throw new BadRequestException("Custom request is missing a valid INR price");
    }
    const address = await db.address.findFirst({ where: { id: shippingAddressId, userId } });
    if (!address) throw new NotFoundException("Shipping address not found");
    const postalCode = address.postalCode?.trim().toUpperCase();
    if (postalCode) {
      const zone = await db.deliveryZone.findUnique({ where: { postalCode }, select: { active: true, coverage: true } });
      if (zone?.active && zone.coverage === "NOT_DELIVERED") throw new BadRequestException("We currently do not deliver to postal code " + postalCode);
    }
    const subtotalMinor = request.priceMinor;
    // Weight-based shipping is reserved for regular catalog checkout.
    const shipping = await this.shipping.quote({ subtotalMinor, weightGrams: 0, excludeWeightBased: true, country: address.country || "IN", state: address.state || "" });
    if (!shipping.ruleId) {
      throw new BadRequestException("Custom delivery charges are not configured for this address. Please contact support or choose another delivery address.");
    }
    const taxMinor = Math.round(subtotalMinor * DEFAULT_GST_RATE_BPS / 10000);
    const shippingMinor = shipping.amountMinor;
    return { currency: "INR", subtotalMinor, shippingMinor, taxMinor, totalMinor: subtotalMinor + shippingMinor + taxMinor, gstRateBps: DEFAULT_GST_RATE_BPS, shipping };
  }

  async checkout(
    userId: string,
    requestId: string,
    shippingAddressId: string,
    idempotencyKey?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
    // Serialize checkouts for the same request, including attempts with
    // different idempotency keys in two browser tabs.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "CustomRequest" WHERE "id" = ${requestId} AND "userId" = ${userId} FOR UPDATE`);
    const request = await tx.customRequest.findFirst({
      where: { id: requestId, userId },
    });
    if (!request) throw new NotFoundException("Custom request not found");
    if (!request.category || !request.sizeCm || !request.priceMinor || !request.priceCurrency) {
      throw new BadRequestException("Custom request is missing a valid price configuration");
    }

    const address = await tx.address.findFirst({
      where: { id: shippingAddressId, userId },
    });
    if (!address) throw new NotFoundException("Shipping address not found");

    const postalCode = address.postalCode?.trim().toUpperCase();
    if (postalCode) {
      const deliveryZone = await tx.deliveryZone.findUnique({
        where: { postalCode },
        select: { active: true, coverage: true },
      });
      if (deliveryZone?.active && deliveryZone.coverage === "NOT_DELIVERED") {
        throw new BadRequestException(
          "We currently do not deliver to postal code " + postalCode,
        );
      }
    }

    if (request.status === "CANCELLED") {
      throw new BadRequestException("Cancelled custom requests cannot be purchased");
    }
    if (request.status === "IN_PRODUCTION") {
      throw new ConflictException("This custom order has already been paid.");
    }

    if (request.orderId) {
      const linkedOrder = await tx.order.findUnique({
        where: { id: request.orderId },
        include: {
          payment: true,
          shipment: true,
          shippingAddress: true,
          customRequest: true,
        },
      });
      if (linkedOrder?.status === "PENDING_PAYMENT") {
        // Recalculate tax and delivery when the address or shipping rules change.
        const totals = await this.checkoutQuote(userId, requestId, shippingAddressId, tx);
        if (linkedOrder.payment?.providerOrderId || (linkedOrder.payment && linkedOrder.payment.status !== "PENDING" && linkedOrder.payment.status !== "FAILED")) {
          if (linkedOrder.shippingAddressId !== address.id || linkedOrder.totalMinor !== totals.totalMinor) {
            throw new ConflictException("Payment has already been prepared. Please contact support to change the delivery address or total.");
          }
          return { requestId: request.id, order: linkedOrder };
        }
        // Reuse the unpaid order, but honour the address picked on this attempt.
        if (linkedOrder.shippingAddressId !== address.id || linkedOrder.totalMinor !== totals.totalMinor) {
          const updated = await tx.order.update({
            where: { id: linkedOrder.id },
            data: {
              shippingAddressId: address.id,
              subtotalMinor: totals.subtotalMinor,
              shippingMinor: totals.shippingMinor,
              taxMinor: totals.taxMinor,
              totalMinor: totals.totalMinor,
              shippingRuleId: totals.shipping.ruleId,
              payment: { update: { amountMinor: totals.totalMinor } },
              shippingAddressSnapshot: {
                fullName: address.fullName,
                phone: address.phone,
                line1: address.line1,
                line2: address.line2,
                city: address.city,
                state: address.state,
                postalCode: address.postalCode,
                country: address.country,
              },
            },
            include: {
              payment: true,
              shipment: true,
              shippingAddress: true,
              customRequest: true,
            },
          });
          return { requestId: request.id, order: updated };
        }
        return { requestId: request.id, order: linkedOrder };
      }
      // A cancelled unpaid order must not dead-end the customer: fall through and
      // create a fresh order. Any other status means the request is already paid.
      if (linkedOrder && linkedOrder.status !== "CANCELLED") {
        throw new ConflictException("This custom order already has an order and cannot be checked out again.");
      }
    }

    const totals = await this.checkoutQuote(userId, requestId, shippingAddressId, tx);
    const amountMinor = totals.totalMinor;
    const idempotency = idempotencyKey?.trim() || undefined;

    if (idempotency) {
      const existing = await tx.order.findFirst({
        where: { userId, idempotencyKey: idempotency },
        include: {
          payment: true,
          shipment: true,
          shippingAddress: true,
          customRequest: true,
        },
      });
      if (existing) {
        if (existing.customRequest?.id !== requestId || existing.status !== "PENDING_PAYMENT") {
          throw new ConflictException("This checkout key belongs to another or closed order. Refresh checkout before trying again.");
        }
        if (existing.shippingAddressId !== address.id || existing.totalMinor !== totals.totalMinor) {
          throw new ConflictException("This checkout key has a different address or total. Refresh checkout before trying again.");
        }
        return { requestId, order: existing };
      }
    }

    const order = await tx.order.create({
      data: {
        orderNumber: `ADV-${new Date().getFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`,
        idempotencyKey: idempotency ?? null,
        checkoutSource: "CUSTOM",
        userId,
        status: "PENDING_PAYMENT",
        currency: request.priceCurrency,
        subtotalMinor: totals.subtotalMinor,
        discountMinor: 0,
        shippingMinor: totals.shippingMinor,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        shippingRuleId: totals.shipping.ruleId,
        shippingAddressId: address.id,
        shippingAddressSnapshot: {
          fullName: address.fullName,
          phone: address.phone,
          line1: address.line1,
          line2: address.line2,
          city: address.city,
          state: address.state,
          postalCode: address.postalCode,
          country: address.country,
        },
        customRequest: { connect: { id: request.id } },
        payment: {
          create: {
            provider: "RAZORPAY",
            status: "PENDING",
            amountMinor,
            currency: request.priceCurrency,
          },
        },
        shipment: { create: { status: "PENDING" } },
      },
      include: {
        payment: true,
        shipment: true,
        shippingAddress: true,
        customRequest: true,
      },
    });

    await tx.customRequestQuote.upsert({
      where: { customRequestId: request.id },
      create: {
        customRequestId: request.id,
        currency: request.priceCurrency,
        amountMinor,
      },
      update: {
        currency: request.priceCurrency,
        amountMinor,
      },
    });

    return { requestId: request.id, order };
    }, { timeout: 15000 });
  }

  async create(userId: string, dto: CreateCustomRequestDto) {
    const existing = await this.prisma.customRequest.findUnique({
      where: { submissionKey: dto.submissionKey },
      include: { media: true, quote: true, order: true },
    });
    if (existing) {
      if (existing.userId !== userId) throw new ConflictException("Submission key is already in use");
      return existing;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, phone: true },
    });
    if (!user) throw new NotFoundException("User not found");

    const address = await this.prisma.address.findFirst({
      where: { id: dto.shippingAddressId, userId },
    });
    if (!address) throw new NotFoundException("Delivery address not found");
    if (!normalizeWhatsAppPhone(address.phone, address.country)) {
      throw new BadRequestException("Enter a valid WhatsApp mobile number for the delivery address");
    }
    if (["IN", "INDIA"].includes(address.country.trim().toUpperCase()) && !/^\d{6}$/.test(address.postalCode.trim())) {
      throw new BadRequestException("Enter a valid 6-digit delivery PIN code");
    }

    const shippingAddressSnapshot = {
      addressId: address.id,
      fullName: address.fullName,
      phone: address.phone,
      line1: address.line1,
      line2: address.line2,
      city: address.city,
      state: address.state,
      postalCode: address.postalCode,
      country: address.country,
    };

    const configured = await this.calculateConfiguredPrice(dto);
    const sizeLabel = `${dto.sizeCm} cm`;
    const requirements = [
      dto.requirements.trim(),
      `Category: ${dto.category}`,
      dto.bodyType ? `Body type: ${dto.bodyType}` : "",
      dto.headType ? `Head type: ${dto.headType}` : "",
      dto.subjectType ? `Subject type: ${dto.subjectType}` : "",
      dto.personCount != null ? `People: ${dto.personCount}` : "",
      dto.petCount != null ? `Pets: ${dto.petCount}` : "",
      `Size: ${sizeLabel}`,
    ].filter(Boolean).join("\n");

    const pricedRequest = await this.prisma.$transaction(async (tx) => {
      const request = await tx.customRequest.create({
        data: {
          userId,
          submissionKey: dto.submissionKey,
          title: dto.title.trim(),
          requirements,
          dimensions: dto.dimensions?.trim() || sizeLabel,
          preferredMaterial: dto.preferredMaterial?.trim() || null,
          preferredScale: dto.preferredScale?.trim() || sizeLabel,
          notes: dto.notes?.trim() || null,
          contactName: address.fullName || user.name,
          contactPhone: address.phone || user.phone,
          shippingAddressSnapshot,
          category: dto.category,
          bodyType: dto.bodyType ?? null,
          headType: dto.headType ?? null,
          subjectType: dto.subjectType ?? null,
          personCount: dto.personCount ?? null,
          petCount: dto.petCount ?? null,
          sizeCm: dto.sizeCm,
          priceMinor: configured.amountMinor,
          priceCurrency: "INR",
          pricedAt: new Date(),
          referenceFileCount: 0,
          configurationSnapshot: JSON.stringify(configured.breakdown),
          status: "SUBMITTED",
        },
        include: { media: true, quote: true, order: true },
      });
  
      await tx.customRequestQuote.upsert({
        where: { customRequestId: request.id },
        create: {
          customRequestId: request.id,
          currency: "INR",
          amountMinor: configured.amountMinor,
        },
        update: {
          currency: "INR",
          amountMinor: configured.amountMinor,
        },
      });
  
      return tx.customRequest.findUniqueOrThrow({
        where: { id: request.id },
        include: { media: true, quote: true, order: true },
      });
    });

    // A notification outage must not turn an already-saved order into a 500,
    // which encourages duplicate submissions on retry.
    try {
      await this.notifications.create(userId, {
        type: NotificationType.CUSTOM_REQUEST_SUBMITTED,
        title: "Custom request submitted",
        message: `Your custom request “${pricedRequest.title}” is under review. We’ll contact you on WhatsApp before payment.`,
        entityType: "CUSTOM_REQUEST",
        entityId: pricedRequest.id,
      });
    } catch (error) {
      console.error("Custom request saved but notification failed", { requestId: pricedRequest.id, error });
    }

    return pricedRequest;
  }

  async confirmManualPayment(id: string, dto: ConfirmCustomPaymentDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "CustomRequest" WHERE "id" = ${id} FOR UPDATE`,
      );
      if (locked.length === 0) throw new NotFoundException("Custom request not found");

      const request = await tx.customRequest.findUnique({
        where: { id },
        include: { order: { include: { payment: true, shipment: true } } },
      });
      if (!request) throw new NotFoundException("Custom request not found");
      if (request.status === "CANCELLED") {
        throw new BadRequestException("Cancelled custom requests cannot be marked as paid");
      }

      if (request.order) {
        const paid = request.order.payment;
        if (
          paid?.provider === "MANUAL" &&
          paid.status === "CAPTURED" &&
          paid.amountMinor === dto.amountMinor
        ) {
          return { request, order: request.order, alreadyConfirmed: true };
        }
        if (paid?.status === "CAPTURED" && paid.amountMinor !== dto.amountMinor) {
          throw new ConflictException("Payment was already recorded with a different amount");
        }
        throw new ConflictException("This custom request already has an active order");
      }

      const snapshot = request.shippingAddressSnapshot;
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new BadRequestException("The custom request is missing a delivery address");
      }
      if (!request.contactPhone?.trim()) {
        throw new BadRequestException("The custom request is missing a WhatsApp number");
      }

      const now = new Date();
      const order = await tx.order.create({
        data: {
          orderNumber: `ADV-${now.getFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`,
          checkoutSource: "CUSTOM",
          userId: request.userId,
          status: "CONFIRMED",
          currency: "INR",
          // The admin enters the final amount agreed with the customer on
          // WhatsApp. It is the all-inclusive recorded total for this order.
          subtotalMinor: dto.amountMinor,
          discountMinor: 0,
          shippingMinor: 0,
          taxMinor: 0,
          totalMinor: dto.amountMinor,
          shippingAddressSnapshot: snapshot as Prisma.InputJsonValue,
          whatsappPhone: request.contactPhone,
          whatsappOptedInAt: now,
          customRequest: { connect: { id: request.id } },
          payment: {
            create: {
              provider: "MANUAL",
              status: "CAPTURED",
              amountMinor: dto.amountMinor,
              currency: "INR",
              method: "whatsapp",
              methodDetail: dto.paymentReference?.trim() || null,
              paidAt: now,
            },
          },
          shipment: { create: { status: "PENDING" } },
        },
        include: { payment: true, shipment: true },
      });

      const updatedRequest = await tx.customRequest.update({
        where: { id: request.id },
        data: {
          status: "IN_PRODUCTION",
          priceMinor: dto.amountMinor,
          priceCurrency: "INR",
          pricedAt: now,
        },
      });
      await tx.customRequestQuote.upsert({
        where: { customRequestId: request.id },
        create: { customRequestId: request.id, currency: "INR", amountMinor: dto.amountMinor },
        update: { currency: "INR", amountMinor: dto.amountMinor },
      });
      await queueWhatsAppOrder(tx, order, "CONFIRMED");

      return { request: updatedRequest, order, alreadyConfirmed: false };
    }, { timeout: 15_000, maxWait: 5_000 });

    if (!result.alreadyConfirmed) {
      try {
        await this.notifications.create(result.request.userId, {
          type: NotificationType.ORDER_CONFIRMED,
          title: "Custom payment confirmed",
          message: `Payment for order ${result.order.orderNumber} has been recorded. Shipment tracking will appear after dispatch.`,
          entityType: "ORDER",
          entityId: result.order.id,
        });
      } catch (error) {
        console.error("Custom payment saved but notification failed", {
          requestId: id,
          orderId: result.order.id,
          error,
        });
      }
    }

    return result;
  }


  async mine(userId: string) {
    return this.prisma.customRequest.findMany({
      where: { userId },
      include: { media: true, quote: true, order: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async mineOne(userId: string, id: string) {
    const request = await this.prisma.customRequest.findFirst({
      where: { id, userId },
      include: {
        media: true,
        quote: true,
        revisions: true,
        order: { include: { payment: true, shipment: true, items: true } },
      },
    });
    if (!request) throw new NotFoundException("Custom request not found");
    return request;
  }

  async findAllAdmin(status?: CustomRequestStatus) {
    return this.prisma.customRequest.findMany({
      where: status ? { status } : undefined,
      include: {
        user: true,
        media: true,
        quote: true,
        revisions: true,
        order: { include: { payment: true, shipment: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneAdmin(id: string) {
    const request = await this.prisma.customRequest.findUnique({
      where: { id },
      include: {
        user: true,
        media: true,
        quote: true,
        revisions: true,
        order: { include: { payment: true, shipment: true, items: true } },
      },
    });
    if (!request) throw new NotFoundException("Custom request not found");
    return request;
  }

  async updateStatus(id: string, status: CustomRequestStatus) {
    const request = await this.findOneAdmin(id);
    if (status === "CANCELLED") {
      return this.prisma.customRequest.update({
        where: { id },
        data: { status: "CANCELLED" },
        include: { user: true, media: true, quote: true, order: true },
      });
    }

    const allowed = TRANSITIONS[request.status];
    if (!allowed?.includes(status)) {
      throw new BadRequestException(
        `Cannot change custom request from ${request.status} to ${status}`,
      );
    }

    return this.prisma.customRequest.update({
      where: { id },
      data: { status },
      include: { user: true, media: true, quote: true, order: true },
    });
  }

  private formatMoney(amountMinor: number | null, currency: string) {
    if (amountMinor == null) return `${currency} 0`;
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amountMinor / 100);
  }
}
