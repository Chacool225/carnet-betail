import type { FastifyInstance } from 'fastify';
import { authenticate, authOf, requireRole } from '../../plugins/auth.js';
import { idempotent } from '../../plugins/idempotency.js';
import * as svc from './service.js';
import { agentParams, agentsQuery, createAgentBody, updateAgentBody } from './schemas.js';

export async function agentRoutes(app: FastifyInstance): Promise<void> {
  const boss = [authenticate, requireRole('autorite')];
  app.get('/agents', { preHandler: boss }, async (req) => svc.listAgents(app.db, agentsQuery.parse(req.query)));
  app.post('/agents', { preHandler: [...boss, idempotent] }, async (req, reply) =>
    reply.code(201).send(await svc.createAgent(app.db, authOf(req), createAgentBody.parse(req.body))),
  );
  app.get('/agents/:id', { preHandler: boss }, async (req) => svc.getAgent(app.db, agentParams.parse(req.params).id));
  app.patch('/agents/:id', { preHandler: [...boss, idempotent] }, async (req) =>
    svc.updateAgent(app.db, authOf(req), agentParams.parse(req.params).id, updateAgentBody.parse(req.body)),
  );
  app.post('/agents/:id/reset-password', { preHandler: [...boss, idempotent] }, async (req) =>
    svc.resetAgentPassword(app.db, authOf(req), agentParams.parse(req.params).id),
  );
}
