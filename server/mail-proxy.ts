import { getProxyForUrl } from "proxy-from-env";
import type { MailEndpoint } from "../shared/mail.ts";

export function mailProxy({ host, port }: MailEndpoint) {
  const scheme = process.env.https_proxy || process.env.HTTPS_PROXY ? "https" : "http";
  const hostname = host.includes(":") ? `[${host}]` : host;
  const proxy = getProxyForUrl(`${scheme}://${hostname}:${port}`);
  return proxy.replace(/^socks5h:/i, "socks5:") || undefined;
}
