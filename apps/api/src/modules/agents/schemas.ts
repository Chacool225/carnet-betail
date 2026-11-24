import { z } from 'zod';
import { passwordField, phoneField } from '../auth/schemas.js';

const text = (max: number) => z.string().trim().max(max);

export const createAgentBody = z.object({
  name: z.string().trim().min(2).max(80),
  phone: phoneField,
  email: z.string().trim().toLowerCase().email().max(120).optional(),
  zoneId: z.string().uuid(),
  organisation: text(120).optional(),
  title: text(80).optional(),
  notes: text(500).optional(),
  /** Mot de passe de départ. Absent : l'application en génère un et le montre une seule fois. */
  password: passwordField.optional(),
});
export type CreateAgentBody = z.infer<typeof createAgentBody>;

export const updateAgentBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: phoneField,
    email: z.string().trim().toLowerCase().email().max(120).nullable(),
    zoneId: z.string().uuid(),
    organisation: text(120).nullable(),
    title: text(80).nullable(),
    notes: text(500).nullable(),
    active: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification.' });
export type UpdateAgentBody = z.infer<typeof updateAgentBody>;

export const agentParams = z.object({ id: z.string().uuid() });
export const agentsQuery = z.object({
  q: z.string().trim().max(60).optional(),
  zoneId: z.string().uuid().optional(),
  active: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type AgentsQuery = z.infer<typeof agentsQuery>;
