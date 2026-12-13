// Send each file's type, so the API treats a video as a video and not as a generic file.
const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/x-m4v", ".mov": "video/quicktime", ".webm": "video/webm", ".avi": "video/x-msvideo", ".mkv": "video/x-matroska",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic", ".avif": "image/avif",
  ".pdf": "application/pdf",
};

export function extname(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** MIME type from a file name's extension, or "" when unknown. */
export function mimeFromName(name: string): string {
  return TYPES[extname(name)] ?? "";
}
