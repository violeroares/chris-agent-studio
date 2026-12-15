import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ATTACHMENTS_IMAGE_METHOD, type AttachmentDTO } from '@cas/protocol';
import type { ChatClient } from './ChatView';
import { Icon } from './icons';
import { formatBytes, isDisplayImage } from './attachment-helpers';

/**
 * Attachment views of the renderer (CAS 0.0.8, E2/E3; ADR-107).
 *
 * - `AttachmentChips`: the composer row — thumbnails for images, an icon plus
 *   name and size for documents, a remove button before sending and an honest
 *   state per attachment (preparing, failed).
 * - `MessageAttachments`: the images and files a sent message carries.
 * - `ImageLightbox`: the enlarged view, closed with Escape or the backdrop.
 *
 * Image bytes are fetched once per attachment through `attachments.image`
 * (a data URL built in the Core Host from the stored blob). Failures show an
 * honest error, never a broken placeholder pretending to be an image.
 */

/**
 * Loads the data URLs of the image attachments in view. The set of ids is
 * passed explicitly so several components can share one client without
 * stepping on each other; an id is fetched at most once per mount.
 */
function useImageDataUrls(client: ChatClient | null, ids: readonly string[]): Record<string, string | null | undefined> {
  const [urls, setUrls] = useState<Record<string, string | null | undefined>>({});
  const inflight = useRef(new Set<string>());
  const key = ids.join(',');
  useEffect(() => {
    if (client === null) return;
    for (const id of key === '' ? [] : key.split(',')) {
      if (inflight.current.has(id)) continue;
      inflight.current.add(id);
      // `attachments.image` now also serves pending (staged) attachments, so the
      // composer preview shows the real image before sending.
      void client
        .request(ATTACHMENTS_IMAGE_METHOD, { id })
        .then((result) => {
          const dataUrl = (result as { dataUrl: string | null }).dataUrl;
          setUrls((current) => ({ ...current, [id]: dataUrl }));
        })
        .catch(() => {
          setUrls((current) => ({ ...current, [id]: null }));
        })
        .finally(() => {
          inflight.current.delete(id);
        });
    }
  }, [client, key]);
  return urls;
}

/** Composer chips (E2): one per staged attachment, removable before sending. */
export function AttachmentChips({
  client,
  items,
  onRemove,
  onOpenImage,
}: {
  client: ChatClient | null;
  items: readonly { key: string; name: string; sizeBytes: number; mimeType: string; record: AttachmentDTO | null }[];
  onRemove: (key: string) => void;
  onOpenImage?: ((attachment: AttachmentDTO) => void) | undefined;
}) {
  const { t } = useTranslation();
  const imageIds = useMemo(
    () => items.flatMap((item) => (item.record !== null && isDisplayImage(item.record) ? [item.record.id] : [])),
    [items],
  );
  const urls = useImageDataUrls(client, imageIds);
  if (items.length === 0) return null;
  return (
    <div className="cmp-atts" data-testid="cmp-atts">
      {items.map((item) => {
        const record = item.record;
        const preparing = record === null;
        const image = record !== null && isDisplayImage(record);
        const dataUrl = image && record !== null ? urls[record.id] : undefined;
        const openable = image && dataUrl !== undefined && dataUrl !== null && onOpenImage !== undefined;
        return (
          <span className={image ? 'file-chip file-chip-img' : 'file-chip'} data-testid={`cmp-att-${item.key}`} key={item.key}>
            {image && record !== null ? (
              openable ? (
                <button
                  type="button"
                  className="fc-thumb"
                  data-testid={`cmp-att-open-${item.key}`}
                  title={t('attachOpenImage')}
                  onClick={() => onOpenImage?.(record)}
                >
                  <img src={dataUrl ?? undefined} alt="" />
                </button>
              ) : (
                <span className="fc-thumb" aria-hidden="true">
                  {dataUrl === undefined || dataUrl === null ? <Icon name="image" size="sm" /> : <img src={dataUrl ?? undefined} alt="" />}
                </span>
              )
            ) : (
              <span className="fi">
                <Icon name="doc" size="sm" />
              </span>
            )}
            <span className="fc-name">
              <b>{item.name}</b>
              <small>
                {preparing ? t('attachProcessing') : formatBytes(record !== null ? record.sizeBytes : item.sizeBytes)}
              </small>
            </span>
            <button
              type="button"
              className="ib sm fc-remove"
              data-testid={`cmp-att-remove-${item.key}`}
              title={t('attachRemove')}
              aria-label={`${t('attachRemove')}: ${item.name}`}
              onClick={() => onRemove(item.key)}
            >
              <Icon name="x" size="xs" />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/**
 * Read-only chips for attachments that travel inside a queued message: the row
 * shows what the message carries without offering a remove (the queue owns the
 * row, the composer owns its own chips).
 */
export function AttachmentPreviewChips({
  client,
  attachments,
}: {
  client: ChatClient | null;
  attachments: readonly { readonly id: string; readonly name: string; readonly sizeBytes: number; readonly mimeType: string }[];
}) {
  const imageIds = useMemo(() => attachments.filter((item) => isDisplayImage(item)).map((item) => item.id), [attachments]);
  const urls = useImageDataUrls(client, imageIds);
  if (attachments.length === 0) return null;
  return (
    <span className="cmp-atts q-atts" data-testid="queue-atts">
      {attachments.map((item) => {
        const image = isDisplayImage(item);
        const dataUrl = image ? urls[item.id] : undefined;
        return (
          <span className={image ? 'file-chip file-chip-img' : 'file-chip'} data-testid={`queue-att-${item.id}`} key={item.id}>
            {image ? (
              <span className="fc-thumb" aria-hidden="true">
                {dataUrl === undefined || dataUrl === null ? <Icon name="image" size="sm" /> : <img src={dataUrl ?? undefined} alt="" />}
              </span>
            ) : (
              <span className="fi">
                <Icon name="doc" size="sm" />
              </span>
            )}
            <span className="fc-name">
              <b>{item.name}</b>
              <small>{formatBytes(item.sizeBytes)}</small>
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** The attachments a sent message carries (E3): images inline, files as chips. */
export function MessageAttachments({
  client,
  attachments,
  onOpenImage,
}: {
  client: ChatClient | null;
  attachments: readonly AttachmentDTO[];
  onOpenImage?: ((attachment: AttachmentDTO) => void) | undefined;
}) {
  const { t } = useTranslation();
  const imageIds = useMemo(() => attachments.filter(isDisplayImage).map((item) => item.id), [attachments]);
  const urls = useImageDataUrls(client, imageIds);
  if (attachments.length === 0) return null;
  return (
    <div className="u-atts" data-testid="msg-atts">
      {attachments.map((item) =>
        isDisplayImage(item) ? (
          <button
            type="button"
            className="att-img"
            data-testid={`att-img-${item.id}`}
            key={item.id}
            title={t('attachOpenImage')}
            aria-label={`${t('attachOpenImage')}: ${item.name}`}
            onClick={() => onOpenImage?.(item)}
          >
            {urls[item.id] === undefined || urls[item.id] === null ? (
              <span className="att-img-fallback">
                <Icon name="image" size="sm" />
                <span>{urls[item.id] === null ? t('attachImageFailed') : t('attachProcessing')}</span>
              </span>
            ) : (
              <img src={urls[item.id] ?? undefined} alt={item.name} />
            )}
          </button>
        ) : (
          <span className="file-chip" data-testid={`att-file-${item.id}`} key={item.id}>
            <span className="fi">
              <Icon name="doc" size="sm" />
            </span>
            <span className="fc-name">
              <b>{item.name}</b>
              <small>{formatBytes(item.sizeBytes)}</small>
            </span>
          </span>
        ),
      )}
    </div>
  );
}

/**
 * The enlarged image (E3): Escape or a click on the backdrop closes it. The
 * image keeps its proportions; the dialog takes focus and Escape is captured
 * before the composer's own key handlers. The data URL is loaded here so the
 * enlarged view is always the stored bytes, never a cached thumbnail.
 */
export function ImageLightbox({
  client,
  attachment,
  onClose,
}: {
  client: ChatClient | null;
  attachment: AttachmentDTO;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (client === null) return;
    let live = true;
    void client
      .request(ATTACHMENTS_IMAGE_METHOD, { id: attachment.id })
      .then((result) => {
        if (live) setDataUrl((result as { dataUrl: string | null }).dataUrl);
      })
      .catch(() => {
        if (live) setDataUrl(null);
      });
    return () => {
      live = false;
    };
  }, [client, attachment.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div
      className="lightbox"
      data-testid="att-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={t('attachLightbox')}
      tabIndex={-1}
      ref={ref}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="lightbox-body">
        {dataUrl === null ? (
          <p className="lightbox-error" role="alert">
            <Icon name="alert" size="sm" />
            {t('attachImageFailed')}
          </p>
        ) : dataUrl === undefined ? (
          <p className="lightbox-error">
            <span className="spin" aria-hidden="true" />
            {t('attachProcessing')}
          </p>
        ) : (
          <img src={dataUrl} alt={attachment.name} />
        )}
        <p className="lightbox-name">
          {attachment.name} · {formatBytes(attachment.sizeBytes)}
          {attachment.mimeType === 'image/gif' ? ` · ${t('attachGifNote')}` : ''}
        </p>
        <button type="button" className="ib lightbox-close" data-testid="att-lightbox-close" title={t('close')} aria-label={t('close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}
