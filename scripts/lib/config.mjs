// Validates the build configuration. Kept free of file access so tests can use it.

const HEADER_NAME = /^[A-Za-z0-9-]+$/;
const SCHEME = /^[A-Za-z0-9_-]*$/;

/**
 * @param {unknown} raw parsed JSON from the config file
 * @returns {{apiOrigin: string, apiBasePath: string, authHeader: string, authScheme: string}}
 */
export function normalizeConfig(raw) {
  if (raw === null || typeof raw !== "object") {
    throw new Error("The config must be a JSON object.");
  }
  const c = /** @type {Record<string, unknown>} */ (raw);

  if (typeof c.apiOrigin !== "string") throw new Error('"apiOrigin" is required.');
  let url;
  try {
    url = new URL(c.apiOrigin);
  } catch {
    throw new Error('"apiOrigin" is not a valid URL.');
  }
  if (url.protocol !== "https:") throw new Error('"apiOrigin" must use https.');
  if (url.username || url.password) throw new Error('"apiOrigin" must not contain credentials.');
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new Error('"apiOrigin" must be an origin only (no path, query or fragment).');
  }

  const apiBasePath = c.apiBasePath === undefined ? "/api/v1" : c.apiBasePath;
  if (
    typeof apiBasePath !== "string" ||
    !apiBasePath.startsWith("/") ||
    apiBasePath.endsWith("/") ||
    /[\s?#]/.test(apiBasePath)
  ) {
    throw new Error('"apiBasePath" must start with "/", have no trailing "/" and no query.');
  }

  const authHeader = c.authHeader === undefined ? "Authorization" : c.authHeader;
  if (typeof authHeader !== "string" || !HEADER_NAME.test(authHeader)) {
    throw new Error('"authHeader" must be a plain header name.');
  }

  const authScheme = c.authScheme === undefined ? "Bearer" : c.authScheme;
  if (typeof authScheme !== "string" || !SCHEME.test(authScheme)) {
    throw new Error('"authScheme" must be a single word, or an empty string for a bare key.');
  }

  return { apiOrigin: url.origin, apiBasePath, authHeader, authScheme };
}

/** Names of the functions exported from the Apps Script entry file. */
export function exportedFunctionNames(source) {
  const names = [];
  const re = /^export\s+function\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(source)) !== null) names.push(m[1]);
  return names;
}
