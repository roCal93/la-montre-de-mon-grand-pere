/** Both roles need the explicitly scoped permissions; actions are role-checked by the controller. */
export default {
  routes: [
    { method: 'GET', path: '/atelier/requests/:id/quotes', handler: 'api::service-request.service-request.readQuotes',
      config: { auth: { scope: ['api::service-request.service-request.readQuotes'] } } },
    { method: 'POST', path: '/atelier/requests/:id/quotes', handler: 'api::service-request.service-request.commandQuote',
      config: { auth: { scope: ['api::service-request.service-request.commandQuote'] } } },
  ],
}
