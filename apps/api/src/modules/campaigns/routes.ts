import type { FastifyInstance } from 'fastify';
import { authenticate, authOf, requireRole } from '../../plugins/auth.js';
import { idempotent } from '../../plugins/idempotency.js';
import * as svc from './service.js';
import { campaignId, campaignsQuery, createCampaignBody } from './schemas.js';

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  app.get('/campaigns', { preHandler: [authenticate] }, async (req) => svc.listCampaigns(app.db, authOf(req), campaignsQuery.parse(req.query).status));
  app.get('/campaigns/:id', { preHandler: [authenticate] }, async (req) => svc.getCampaign(app.db, authOf(req), campaignId.parse(req.params).id));
  app.post('/campaigns', { preHandler: [authenticate, requireRole('autorite'), idempotent] }, async (req, reply) =>
    reply.code(201).send(await svc.createCampaign(app.db, authOf(req), createCampaignBody.parse(req.body))),
  );
  app.patch('/campaigns/:id/close', { preHandler: [authenticate, requireRole('autorite'), idempotent] }, async (req) =>
    svc.closeCampaign(app.db, authOf(req), campaignId.parse(req.params).id),
  );
}
