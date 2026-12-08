import type { MailEndpoint } from "../shared/mail.ts";
import { endpointProxy } from "./endpoint-proxy.ts";

export function mailProxy({ host, port }: MailEndpoint) {
  return endpointProxy(host, port).replace(/^socks5h:/i, "socks5:") || undefined;
}
