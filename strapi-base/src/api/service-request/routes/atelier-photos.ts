/** Only explicitly authorized participants can read private photos. */
export default {
  routes: [{
    method: 'GET',
    path: '/atelier/requests/:id/photos/:position',
    handler: 'api::service-request.service-request.readPhoto',
    config: { auth: { scope: ['api::service-request.service-request.readPhoto'] } },
  }],
}
