/** Both participants need these explicit permissions; access is checked per request. */
export default {
  routes: [
    {
      method: 'GET',
      path: '/atelier/messages/unread',
      handler: 'api::service-request.service-request.unreadSummary',
      config: { auth: { scope: ['api::service-request.service-request.unreadSummary'] } },
    },
    {
      method: 'POST',
      path: '/atelier/requests/:id/messages/read',
      handler: 'api::service-request.service-request.markThreadRead',
      config: { auth: { scope: ['api::service-request.service-request.markThreadRead'] } },
    },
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
