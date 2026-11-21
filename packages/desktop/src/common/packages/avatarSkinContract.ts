/**
 * Data-only UCON UI package ABI v1. The host paints every shape in Canvas;
 * untrusted packages cannot inject scripts, CSS, paths, URLs or executable hooks.
 * Signed manifests are validated again by the consumer before display.
 */
import { z } from 'zod';

export const avatarAppearanceSchema = z
  .object({
    ears: z.enum(['none', 'round', 'fin', 'wing', 'square', 'antenna']).optional(),
    eyes: z
      .enum(['dots', 'smile', 'code', 'scan', 'nodes', 'terminal', 'app', 'shield', 'chart', 'chat', 'spark'])
      .optional(),
    nose: z.enum(['none', 'dot', 'plate', 'triangle']).optional(),
    beard: z.enum(['none', 'short', 'sage', 'circuit']).optional(),
    mouth: z.enum(['none', 'soft', 'line', 'speaker', 'grin']).optional(),
    headwear: z.enum(['none', 'cap', 'hood', 'visor', 'crown', 'headset']).optional(),
    outfit: z.enum(['suit', 'uniform', 'cloak', 'robe', 'armor', 'jacket']).optional(),
    apron: z.enum(['none', 'plain', 'chef', 'mechanic', 'lab']).optional(),
    prop: z.enum(['none', 'tablet', 'scanner', 'wrench', 'staff', 'shield', 'orb', 'brush', 'book']).optional(),
  })
  .strict();

export const avatarSkinSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/)
      .max(100),
    name: z.string().trim().min(1).max(80),
    archetype: z.enum([
      'core',
      'engineer',
      'scholar',
      'navigator',
      'maker',
      'interface',
      'guardian',
      'artist',
      'analyst',
      'communicator',
    ]),
    appearance: avatarAppearanceSchema.optional(),
  })
  .strict();

export type PackageAvatarSkinContribution = z.infer<typeof avatarSkinSchema>;
