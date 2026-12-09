export type CapabilityKey =
  | 'screen'
  | 'control'
  | 'files'
  | 'clipboard'
  | 'camera'
  | 'mic'
  | 'device'
  | 'actions';

export type Capabilities = Record<CapabilityKey, boolean>;

export interface CapabilityMeta {
  key: CapabilityKey;
  label: string;
  detail: string;
}

export const CAPABILITY_LIST: CapabilityMeta[] = [
  { key: 'screen', label: 'See this screen', detail: 'Live view of the screen, window or tab you share.' },
  { key: 'control', label: 'Control this device', detail: 'Tap, scroll and type inside the shared browser session.' },
  { key: 'files', label: 'Browse approved files', detail: 'List and download files from the folder you pick, and save uploads into it.' },
  { key: 'clipboard', label: 'Sync clipboard', detail: 'Move copied text between the two devices.' },
  { key: 'camera', label: 'Use camera', detail: 'Stream this device camera on demand.' },
  { key: 'mic', label: 'Use microphone', detail: 'Stream this device microphone and talk back to it.' },
  { key: 'device', label: 'Device details', detail: 'Platform, screen, battery, network and storage.' },
  { key: 'actions', label: 'Remote actions', detail: 'Open links, show notifications, vibrate, go fullscreen, keep awake.' },
];

export const ALL_CAPABILITIES: Capabilities = {
  screen: true,
  control: true,
  files: true,
  clipboard: true,
  camera: true,
  mic: true,
  device: true,
  actions: true,
};

export function noCapabilities(): Capabilities {
  return {
    screen: false,
    control: false,
    files: false,
    clipboard: false,
    camera: false,
    mic: false,
    device: false,
    actions: false,
  };
}

export function mergeCapabilities(input: unknown): Capabilities {
  const base = noCapabilities();
  if (!input || typeof input !== 'object') return base;
  for (const meta of CAPABILITY_LIST) {
    base[meta.key] = Boolean((input as Record<string, unknown>)[meta.key]);
  }
  return base;
}

export function grantedCount(caps: Capabilities): number {
  return CAPABILITY_LIST.filter((meta) => caps[meta.key]).length;
}

export interface DeviceInfo {
  name: string;
  platform: string;
  browser: string;
  screen: string;
  language: string;
  timezone: string;
  memory?: string;
  cores?: number;
  touch?: boolean;
}

export interface DeviceSnapshot extends DeviceInfo {
  battery?: { level: number; charging: boolean } | null;
  network?: { effectiveType?: string; downlink?: number; rtt?: number } | null;
  storage?: { quota: number; usage: number } | null;
  onlineAt?: number;
  viewport?: string;
}

export type RemoteInput =
  | { kind: 'pointer'; action: 'down' | 'move' | 'up'; x: number; y: number; button?: number }
  | { kind: 'wheel'; dx: number; dy: number; x?: number; y?: number }
  | { kind: 'key'; action: 'down' | 'up'; key: string; code?: string; ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean }
  | { kind: 'text'; text: string }
  | { kind: 'action'; name: RemoteActionName; value?: string };

export type RemoteActionName =
  | 'open-url'
  | 'notify'
  | 'vibrate'
  | 'fullscreen'
  | 'wake-lock'
  | 'clipboard-write';

export type FsEntryKind = 'file' | 'directory';

export interface FsEntry {
  name: string;
  path: string;
  kind: FsEntryKind;
  size: number;
  modified: number;
}

export interface TransferMeta {
  purpose?: 'share' | 'download' | 'upload';
  path?: string;
}

export type MediaKind = 'screen' | 'camera';

export type PeerControl =
  | { type: 'hello'; device: DeviceSnapshot; caps: Capabilities }
  | { type: 'chat'; id: string; text: string; at: number }
  | { type: 'media'; video: MediaKind | null; audio: boolean; note?: string }
  | { type: 'input'; event: RemoteInput }
  | { type: 'clipboard'; text: string; at: number }
  | { type: 'clipboard-request' }
  | { type: 'fs-request'; id: string; op: 'list' | 'read'; path: string }
  | { type: 'fs-response'; id: string; ok: boolean; entries?: FsEntry[]; file?: { name: string; size: number; mime: string }; error?: string }
  | { type: 'action'; id: string; name: RemoteActionName; value?: string }
  | { type: 'action-result'; id: string; ok: boolean; message?: string }
  | { type: 'file-start'; id: string; name: string; size: number; mime: string; purpose?: TransferMeta['purpose']; path?: string }
  | { type: 'file-end'; id: string }
  | { type: 'file-cancel'; id: string; reason?: string }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'revoke' }
  | { type: 'ping'; at: number }
  | { type: 'pong'; at: number };

export interface ReceivedFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  url: string;
  purpose: TransferMeta['purpose'];
  path?: string;
}

export interface ActivityEntry {
  id: string;
  at: number;
  tone: 'info' | 'good' | 'warn';
  text: string;
}
