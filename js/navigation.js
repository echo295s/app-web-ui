const SITE_ROOT_URL = new URL("../", import.meta.url);
const APPS_ROOT_URL = new URL("apps/", SITE_ROOT_URL);
const RETURN_TO_PARAM = "returnTo";

export function redirectToLogin({ returnAfterLogin = false } = {}) {
  const loginUrl = new URL("index.html", SITE_ROOT_URL);
  if (returnAfterLogin) {
    loginUrl.searchParams.set(RETURN_TO_PARAM, window.location.href);
  }
  window.location.href = loginUrl.href;
}

function getReturnUrl() {
  const returnTo = new URLSearchParams(window.location.search).get(RETURN_TO_PARAM);
  if (!returnTo) {
    return null;
  }

  try {
    const url = new URL(returnTo, SITE_ROOT_URL);
    if (url.origin === APPS_ROOT_URL.origin && url.pathname.startsWith(APPS_ROOT_URL.pathname)) {
      return url;
    }
  } catch {
    // Invalid return URLs fall back to the app selector.
  }
  return null;
}

export function redirectAfterLogin() {
  window.location.href = (getReturnUrl() ?? new URL("index.html", APPS_ROOT_URL)).href;
}
