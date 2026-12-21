import type { TransmissionResponse } from './TransmissionTransport';

/**
 * What the services need from a transport: where the server is, which feature
 * level it speaks, and one call that sends a Transmission-style RPC request.
 *
 * The services were written against TransmissionTransport. Typing them against
 * this interface instead lets the qBittorrent transport stand in for it without
 * touching a line of their logic: it answers the same requests with the same
 * shapes, translated from qBittorrent's WebUI API.
 */
export interface RpcTransport {
  url: string;
  rpcVersion: number;
  sendAction(
    body: Record<string, unknown>,
    customParser?: (text: string) => TransmissionResponse,
    timeoutMs?: number
  ): Promise<TransmissionResponse>;
}
