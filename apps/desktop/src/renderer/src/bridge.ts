import { StudioClient, type StudioTransport } from '@cas/protocol';

export function createBridgeTransport(): StudioTransport {
  return {
    send(data: unknown): void {
      window.casBridge.send(data);
    },
    onMessage(handler: (data: unknown) => void): () => void {
      return window.casBridge.onMessage(handler);
    },
    close(): void {
      window.casBridge.close();
    },
  };
}

export async function connectBridge(): Promise<StudioClient> {
  await window.casBridge.connect();
  return new StudioClient(createBridgeTransport());
}
