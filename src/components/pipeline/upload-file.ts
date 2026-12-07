/**
 * Browser-side helpers for a direct upload: the file goes to S3 with the presigned POST that
 * `startUploadAction` returned, not through the app's server.
 */

/** SHA-256 of a file, as hex. Needs a secure context (https or localhost), which the app has. */
export async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class StoreUploadError extends Error {
  /** `blocked`: the browser could not reach the store at all (network, or CORS). `refused`: it answered with an error. */
  constructor(readonly reason: 'blocked' | 'refused') {
    super(`The file store ${reason === 'blocked' ? 'could not be reached' : 'refused the file'}`);
    this.name = 'StoreUploadError';
  }
}

/**
 * POST the file to a presigned S3 POST: its fields first, the file last. XMLHttpRequest, not
 * fetch, because only it reports upload progress.
 */
export function postToStore(url: string, fields: Record<string, string>, file: File, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    form.append('file', file, file.name);

    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new StoreUploadError('refused')));
    request.onerror = () => reject(new StoreUploadError('blocked'));
    request.ontimeout = () => reject(new StoreUploadError('blocked'));
    request.send(form);
  });
}
