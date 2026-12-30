import type { QbRequest, QbRequestKind, QbRequests } from '../types/qbRequest';
import callApi from './callApi';

/** Asks the background for something only qBittorrent has: see types/qbRequest.ts */
export default function qbRequest<K extends QbRequestKind>(
  kind: K,
  args: QbRequests[K]['args']
): Promise<QbRequests[K]['answer']> {
  return callApi<QbRequests[K]['answer']>({
    action: 'qbRequest',
    request: { kind, ...args } as unknown as QbRequest,
  });
}
