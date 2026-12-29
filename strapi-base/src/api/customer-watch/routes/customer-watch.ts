/** Explicit, authenticated, owner-scoped read routes. No generic CRUD. */
export default {
  routes: [
    {
      method: 'GET',
      path: '/atelier/my-watches',
      handler: 'api::customer-watch.customer-watch.mine',
      config: { auth: { scope: ['api::customer-watch.customer-watch.mine'] } },
    },
    {
      method: 'GET',
      path: '/atelier/my-watches/:id',
      handler: 'api::customer-watch.customer-watch.mineOne',
      config: { auth: { scope: ['api::customer-watch.customer-watch.mineOne'] } },
    },
  ],
}
