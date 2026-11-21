import { z } from 'zod';
import { SPECIES } from '../animals/schemas.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue : AAAA-MM-JJ.').refine((d) => !Number.isNaN(Date.parse(d)), 'Date invalide.');

export const createCampaignBody = z
  .object({
    title: z.string().trim().min(3).max(120),
    vaccine: z.string().trim().min(2).max(120),
    species: z.enum(SPECIES).optional(),
    zoneId: z.string().uuid().optional(),
    startsOn: isoDate,
    endsOn: isoDate,
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.endsOn < v.startsOn) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endsOn'], message: 'La fin ne peut pas précéder le début.' });
  });
export type CreateCampaignBody = z.infer<typeof createCampaignBody>;

export const campaignsQuery = z.object({ status: z.enum(['active', 'close']).optional() });
export const campaignId = z.object({ id: z.string().uuid() });
