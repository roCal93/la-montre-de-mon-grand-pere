/** Dedicated scoped permissions for the Atelier role. No generic CRUD. */
export default {
  routes: [
    {
      method: 'GET',
      path: '/atelier/pro/requests',
      handler: 'api::service-request.service-request.proList',
      config: { auth: { scope: ['api::service-request.service-request.proList'] } },
    },
    {
      method: 'GET',
      path: '/atelier/pro/requests/:id',
      handler: 'api::service-request.service-request.proDetail',
      config: { auth: { scope: ['api::service-request.service-request.proDetail'] } },
    },
    {
      method: 'POST',
      path: '/atelier/pro/requests/:id/review',
      handler: 'api::service-request.service-request.proReview',
      config: { auth: { scope: ['api::service-request.service-request.proReview'] } },
    },
  ],
}
