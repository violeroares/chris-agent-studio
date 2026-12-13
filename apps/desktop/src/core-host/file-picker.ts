import type { AttachmentFileInput } from './attachments-service';
import {
  CORE_HOST_FILES_PICKED_TYPE,
  CORE_HOST_PICK_FILES_TYPE,
} from '../shared/ports';

/**
 * Native file picker for attachments (CAS 0.0.8, ADR-107): the Core Host asks
 * main to open the dialog; main answers with the chosen files' content over
 * the control channel (never paths — E7). The same request/response pattern
 * as the folder and avatar pickers.
 */

export type FilePicker = () => Promise<readonly AttachmentFileInput[] | null>;

interface ParentPortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  off(event: 'message', listener: (event: { data: unknown }) => void): void;
}

export function createFilePicker(parentPort: ParentPortLike): FilePicker {
  return () =>
    new Promise((resolve) => {
      const id = Date.now() + Math.floor(Math.random() * 1_000_000);
      const onMessage = (event: { data: unknown }): void => {
        const data = event.data as { type?: unknown; id?: unknown; files?: unknown } | null;
        if (data?.type !== CORE_HOST_FILES_PICKED_TYPE || data.id !== id) {
          return;
        }
        parentPort.off('message', onMessage);
        if (!Array.isArray(data.files)) {
          resolve(null);
          return;
        }
        resolve(
          data.files.filter(
            (file): file is AttachmentFileInput =>
              file !== null &&
              typeof file === 'object' &&
              typeof (file as AttachmentFileInput).name === 'string' &&
              typeof (file as AttachmentFileInput).data === 'string',
          ),
        );
      };
      parentPort.on('message', onMessage);
      parentPort.postMessage({ type: CORE_HOST_PICK_FILES_TYPE, id });
    });
}