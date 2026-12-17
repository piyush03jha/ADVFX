import { SiteContentController } from './site-content.controller';
import type { PrismaService } from '../prisma/prisma.service';

const entries = [{ id: 'times', question: 'When?', answer: 'Tomorrow' }];
function controller(value: unknown) {
  return new SiteContentController({
    siteSetting: { findUnique: async () => ({ value: JSON.stringify(value) }) },
  } as unknown as PrismaService);
}

describe('public admin content', () => {
  it('reads both previously saved FAQ text and new FAQ arrays', async () => {
    for (const value of [entries, JSON.stringify(entries)]) {
      await expect(controller(value).get('faq')).resolves.toEqual({ key: 'faq', value: entries });
    }
  });
  it('keeps plain text and structured policy sections intact', async () => {
    for (const value of ['Updated terms', { sections: [{ title: 'Terms', body: 'Content' }] }]) {
      await expect(controller(value).get('terms')).resolves.toEqual({ key: 'terms', value });
    }
  });
});
