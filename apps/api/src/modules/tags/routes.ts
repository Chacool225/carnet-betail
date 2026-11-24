import type { FastifyInstance } from 'fastify';
import { authenticate, authOf, requireRole } from '../../plugins/auth.js';
import { idempotent } from '../../plugins/idempotency.js';
import * as svc from './service.js';
import { assignBody, releaseBody, attachBody, exportQuery, generateBody, importBody, tagsQuery } from './schemas.js';

export async function tagRoutes(app: FastifyInstance): Promise<void> {
  const boss = [authenticate, requireRole('autorite')];
  app.get('/tags', { preHandler: boss }, async (req) => svc.list(app.db, authOf(req), tagsQuery.parse(req.query)));
  app.get('/tags/summary', { preHandler: boss }, async () => svc.summary(app.db));
  app.get('/tags/export.csv', { preHandler: boss }, async (req, reply) =>
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="boucles.csv"')
      .send(await svc.exportCsv(app.db, exportQuery.parse(req.query))),
  );
  app.post('/tags/generate', { preHandler: [...boss, idempotent] }, async (req, reply) =>
    reply.code(201).send(await svc.generate(app.db, authOf(req), generateBody.parse(req.body))),
  );
  app.post('/tags/import', { preHandler: [...boss, idempotent] }, async (req, reply) =>
    reply.code(201).send(await svc.importTags(app.db, authOf(req), importBody.parse(req.body))),
  );
  app.post('/tags/assign', { preHandler: [...boss, idempotent] }, async (req) => svc.assign(app.db, authOf(req), assignBody.parse(req.body)));
  app.post('/tags/release', { preHandler: [...boss, idempotent] }, async (req) => svc.release(app.db, authOf(req), releaseBody.parse(req.body)));
  app.get('/tags/mine', { preHandler: [authenticate, requireRole('agent')] }, async (req) => svc.mine(app.db, authOf(req)));
  app.post('/tags/attach', { preHandler: [authenticate, requireRole('agent'), idempotent] }, async (req) =>
    svc.attach(app.db, authOf(req), attachBody.parse(req.body)),
  );
}
