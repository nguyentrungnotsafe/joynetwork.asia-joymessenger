export function uint8ToBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isFirestoreMediaUrl(url: string): boolean {
  return url.startsWith('fsatt://') || url.startsWith('fsavatar://');
}

export function parseFirestoreAttachmentUrl(
  url: string
): { conversationId: string; attachmentId: string } | null {
  if (!url.startsWith('fsatt://')) return null;
  const rest = url.slice('fsatt://'.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0 || slashIdx >= rest.length - 1) return null;
  const conversationId = rest.slice(0, slashIdx).trim();
  const attachmentId = rest.slice(slashIdx + 1).trim();
  if (!conversationId || !attachmentId || attachmentId.includes('/')) return null;
  return { conversationId, attachmentId };
}
