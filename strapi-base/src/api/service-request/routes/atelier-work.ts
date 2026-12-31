export default {
  routes: [
    { method: 'GET', path: '/atelier/requests/:id/work/photos/:entryId', handler: 'api::service-request.service-request.readWorkPhoto',
      config: { auth: { scope: ['api::service-request.service-request.readWorkPhoto'] } } },
    { method: 'GET', path: '/atelier/requests/:id/work', handler: 'api::service-request.service-request.readWork',
      config: { auth: { scope: ['api::service-request.service-request.readWork'] } } },
    { method: 'POST', path: '/atelier/requests/:id/work', handler: 'api::service-request.service-request.commandWork',
      config: { auth: { scope: ['api::service-request.service-request.commandWork'] } } },
  ],
}
