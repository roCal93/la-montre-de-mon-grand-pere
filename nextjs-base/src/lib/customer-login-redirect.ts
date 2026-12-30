/** Same-origin login return path. Never accept an external URL or browser-normalized backslash. */
export function resolvePostLoginPath(locale: string, fromParam: string | null) {
  const dashboardPath = `/${locale}/espace-client/tableau-de-bord`
  if (!fromParam || !fromParam.startsWith('/') || fromParam.startsWith('//') ||
      /[\\\u0000-\u0020\u007f]/.test(fromParam) || /%5c|%0[ad]/i.test(fromParam) || fromParam.includes('://')) return dashboardPath
  try {
    const url = new URL(fromParam, 'https://return.invalid')
    if (url.origin !== 'https://return.invalid' || url.pathname.startsWith('//') ||
        /\/(connexion|inscription|mot-de-passe-oublie)\/?$/.test(url.pathname)) return dashboardPath
    return fromParam
  } catch {
    return dashboardPath
  }
}
