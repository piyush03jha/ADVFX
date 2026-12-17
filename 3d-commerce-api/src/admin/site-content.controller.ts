import { Controller, Get, Param } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('site-content')
export class SiteContentController {
  constructor(private readonly prisma: PrismaService) {}
  @Get(':key')
  async get(@Param('key') key: string) {
    const allowed = new Set(['siteContent','privacy','terms','refund','shipping','faq','contactEmail']);
    if (!allowed.has(key)) return { key, value: null };
    const row = await this.prisma.siteSetting.findUnique({ where: { key } });
    if (!row) return { key, value: null };
    let value: unknown = row.value;
    try {
      value = JSON.parse(row.value);
      // Older versions saved the FAQ editor's JSON text as a JSON string.
      if (key === 'faq' && typeof value === 'string') {
        const entries: unknown = JSON.parse(value);
        if (Array.isArray(entries)) value = entries;
      }
    } catch {
      // Preserve legacy plain text and let the storefront validate the shape.
    }
    return { key, value };
  }
}
