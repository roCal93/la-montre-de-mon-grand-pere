/** Both participants need these explicit permissions; access is checked per request. */
export default {
  routes: [
    {
      method: 'GET',
      path: '/atelier/requests/:id/messages',
      handler: 'api::service-request.service-request.readThread',
      config: { auth: { scope: ['api::service-request.service-request.readThread'] } },
    },
    {
      method: 'POST',
      path: '/atelier/requests/:id/messages',
      handler: 'api::service-request.service-request.sendMessage',
      config: { auth: { scope: ['api::service-request.service-request.sendMessage'] } },
    },
  ],
}
