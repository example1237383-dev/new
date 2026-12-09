import type { FsEntry } from './protocol';

interface EntryHandle {
  kind: 'file' | 'directory';
  name: string;
  getFile?: () => Promise<File>;
}

type IterableDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<EntryHandle>;
};

type WritableFileHandle = FileSystemFileHandle & {
  createWritable(options?: { keepExistingData?: boolean }): Promise<{
    write(data: Blob | ArrayBuffer | string): Promise<void>;
    close(): Promise<void>;
    abort?(): Promise<void>;
  }>;
};

export function canPickDirectory(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const picker = window.showDirectoryPicker;
  if (typeof picker !== 'function') return null;
  const handle = await picker.call(window, { mode: 'readwrite', id: 'phone-connect-files' });
  return handle ?? null;
}

export async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const candidate = handle as FileSystemDirectoryHandle & {
    queryPermission?: (descriptor: { mode: 'readwrite' }) => Promise<PermissionState>;
    requestPermission?: (descriptor: { mode: 'readwrite' }) => Promise<PermissionState>;
  };
  if (candidate.queryPermission) {
    const state = await candidate.queryPermission({ mode: 'readwrite' });
    if (state === 'granted') return true;
  }
  if (candidate.requestPermission) {
    const state = await candidate.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return true;
}

export function normalizePath(path: string): string {
  return path
    .split('/')
    .filter((part) => part.length > 0 && part !== '.' && part !== '..')
    .join('/');
}

export function parentPath(path: string): string {
  const parts = normalizePath(path).split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function joinPath(path: string, name: string): string {
  const base = normalizePath(path);
  return base ? `${base}/${name}` : name;
}

async function resolveDirectory(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<FileSystemDirectoryHandle> {
  const parts = normalizePath(path).split('/').filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = await current.getDirectoryHandle(part);
  }
  return current;
}

export async function listDirectory(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<FsEntry[]> {
  const directory = await resolveDirectory(root, path);
  const entries: FsEntry[] = [];
  for await (const handle of (directory as IterableDirectory).values()) {
    let size = 0;
    let modified = 0;
    if (handle.kind === 'file' && handle.getFile) {
      try {
        const file = await handle.getFile();
        size = file.size;
        modified = file.lastModified;
      } catch {
        // unreadable entry, keep metadata minimal
      }
    }
    entries.push({
      name: handle.name,
      path: joinPath(path, handle.name),
      kind: handle.kind,
      size,
      modified,
    });
  }
  return entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function readFileAt(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  const clean = normalizePath(path);
  const parts = clean.split('/').filter(Boolean);
  const name = parts.pop();
  if (!name) throw new Error('Invalid file path');
  const directory = await resolveDirectory(root, parts.join('/'));
  const handle = (await directory.getFileHandle(name)) as FileSystemFileHandle;
  return handle.getFile();
}

export async function writeFileAt(
  root: FileSystemDirectoryHandle,
  path: string,
  blob: Blob,
): Promise<void> {
  const clean = normalizePath(path);
  const parts = clean.split('/').filter(Boolean);
  const name = parts.pop();
  if (!name) throw new Error('Invalid file path');
  const directory = await resolveDirectory(root, parts.join('/'));
  const handle = (await directory.getFileHandle(name, { create: true })) as WritableFileHandle;
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
}

export function downloadBlob(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
