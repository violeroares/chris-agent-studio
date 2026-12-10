export {};

declare global {
  interface Window {
    readonly casBridge: {
      connect(): Promise<void>;
      send(data: unknown): void;
      onMessage(handler: (data: unknown) => void): () => void;
      /** Core Host disconnect notice (H03): invalidates the bridge session. */
      onDisconnected(handler: (reason: string) => void): () => void;
      close(): void;
    };
    readonly casWindow?: {
      setTheme(preference: 'light' | 'dark' | 'auto'): Promise<void>;
      setZoom(percent: number): Promise<void>;
    };
  }
}
