import { z } from 'zod';

export const MAX_GENERATE = 1000;   // boucles générées en une fois
export const MAX_IMPORT = 5000;     // boucles importées en une fois
export const MAX_FREE_STOCK = 20000; // stock libre total, pour éviter qu'une erreur de clic ne remplisse la base

/** Même règle que la boucle d'un animal : 15 chiffres (ISO 11784/11785), ou ancienne boucle hexadécimale avec au moins une lettre. */
export const RFID_RE = /^(?:\d{15}|(?=[0-9A-F]*[A-F])[0-9A-F]{10,24})$/;
export const normalizeRfid = (v: string): string => v.replace(/[\s.-]/g, '').toUpperCase();
const rfid = z.string().transform(normalizeRfid).refine((v) => RFID_RE.test(v), 'Boucle RFID : 15 chiffres (norme ISO 11784/11785).');

const batchName = z.string().trim().min(1).max(60);

export const generateBody = z.object({ count: z.number().int().min(1).max(MAX_GENERATE), batch: batchName.optional() });
export const importBody = z.object({ rfids: z.array(z.string().max(60)).min(1).max(MAX_IMPORT), batch: batchName.optional() });
export const attachBody = z.object({ code: z.string().trim().min(3).max(40).transform((v) => v.toUpperCase()), rfid });
export const MAX_ASSIGN = 500; // boucles attribuées à un agent en une fois
export const assignBody = z
  .object({
    agentId: z.string().uuid(),
    /** Prend les plus anciennes boucles libres non attribuées… */
    count: z.number().int().min(1).max(MAX_ASSIGN).optional(),
    /** …ou exactement celles-ci. */
    rfids: z.array(z.string().max(60)).min(1).max(MAX_ASSIGN).optional(),
    batch: batchName.optional(),
  })
  .refine((v) => !!v.count !== !!v.rfids, { message: 'Indiquez un nombre de boucles ou une liste de numéros, pas les deux.' });
export const releaseBody = z.object({ agentId: z.string().uuid(), rfids: z.array(z.string().max(60)).min(1).max(MAX_ASSIGN).optional() });
export type AssignBody = z.infer<typeof assignBody>;
export type ReleaseBody = z.infer<typeof releaseBody>;

export const tagsQuery = z.object({
  agentId: z.string().uuid().optional(),
  status: z.enum(['libre', 'attribuee']).optional(),
  batch: batchName.optional(),
  q: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const exportQuery = z.object({ status: z.enum(['libre', 'attribuee']).optional(), batch: batchName.optional(), agentId: z.string().uuid().optional() });
export type TagsQuery = z.infer<typeof tagsQuery>;
export type AttachBody = z.infer<typeof attachBody>;
