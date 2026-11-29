import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { currentAdmin } from '../plugins/admin-auth.js';
import {
  couponParamsSchema,
  createCouponSchema,
  updateCouponSchema,
} from './admin-coupon.schemas.js';
import { AdminCouponService } from './admin-coupon.service.js';

const adminCouponRoutes: FastifyPluginAsync = async (fastify) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const service = new AdminCouponService(app.prisma);

  app.addHook('preHandler', app.requireAdmin);

  app.get('/', async () => service.list());

  app.get('/articles', async () => service.articles());

  app.post('/', { schema: { body: createCouponSchema } }, async (request, reply) => {
    const coupon = await service.create(currentAdmin(request).admin.id, request.body);
    return reply.code(201).send(coupon);
  });

  app.patch(
    '/:id',
    { schema: { params: couponParamsSchema, body: updateCouponSchema } },
    async (request) =>
      service.update(request.params.id, currentAdmin(request).admin.id, request.body),
  );
};

export default adminCouponRoutes;
