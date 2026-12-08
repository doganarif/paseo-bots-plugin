import { getProxyForUrl } from "proxy-from-env";

// Use the terminal's proxy configuration for non-HTTP endpoints, including port-specific exclusions.
export function endpointProxy(host: string, port: number) {
  const scheme = process.env.https_proxy || process.env.HTTPS_PROXY ? "https" : "http";
  const hostname = host.includes(":") ? `[${host}]` : host;
  return getProxyForUrl(`${scheme}://${hostname}:${port}`);
}
