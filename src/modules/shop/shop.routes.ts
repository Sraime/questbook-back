import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { tooManyRequests } from '../../lib/errors.js';
import { browseShopSchema, redeemCouponSchema, shopItemIdParamsSchema } from './shop.schemas.js';
import { ShopService } from './shop.service.js';

const shopRoutes: FastifyPluginAsync = async (fastify) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const service = new ShopService(app.prisma);

  app.addHook('preHandler', app.authenticate);

  app.get('/items', async (request) => ({
    items: await service.list(request.user.sub),
  }));

  // A shelf, paged. `/items` keeps answering with everything: the app reads
  // the tokens an account owns there, and versions already released call it.
  app.get('/catalogue', { schema: { querystring: browseShopSchema } }, async (request) =>
    service.browse(request.user.sub, request.query),
  );

  app.get(
    '/items/:id',
    { schema: { params: shopItemIdParamsSchema } },
    async (request) => service.get(request.user.sub, request.params.id),
  );

  app.get(
    '/items/:id/image',
    { schema: { params: shopItemIdParamsSchema } },
    async (request, reply) => {
      const image = await service.image(request.params.id);
      return reply
        .type(image.type)
        .header('etag', `"${image.hash}"`)
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(image.bytes);
    },
  );

  app.post(
    '/items/:id/purchase',
    { schema: { params: shopItemIdParamsSchema } },
    async (request) => service.purchase(request.user.sub, request.params.id),
  );

  // The code travels in the body, which the logger redacts, and has a budget
  // of its own: a code is short enough to be guessed by whoever may try a
  // few hundred a minute under the application-wide limit.
  app.post(
    '/coupons/redeem',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '5 minutes',
          // Read by the player in the coupon dialog, like the other refusals.
          errorResponseBuilder: () =>
            tooManyRequests('Trop d’essais d’affilée : réessaie dans quelques minutes.'),
        },
      },
      schema: { body: redeemCouponSchema },
    },
    async (request) => service.redeemCoupon(request.user.sub, request.body.code),
  );
};

export default shopRoutes;
