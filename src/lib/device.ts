import type { DeviceSnapshot } from './protocol';

function browserName(ua: string): string {
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

function platformName(ua: string, fallback: string): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return fallback || 'Unknown';
}

export function detectDevice(): DeviceSnapshot {
  const ua = navigator.userAgent;
  const platform = platformName(ua, navigator.platform);
  const browser = browserName(ua);
  return {
    name: `${browser} on ${platform}`,
    platform,
    browser,
    screen: `${window.screen.width}×${window.screen.height} @${window.devicePixelRatio}x`,
    language: navigator.language || 'en',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function groupToken(token: string): string {
  return (token.match(/.{1,4}/g) ?? [token]).slice(0, 8).join(' ');
}

export async function fetchIceServers(): Promise<RTCIceServer[]> {
  try {
    const response = await fetch('/api/ice', { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('ICE request failed');
    const body = (await response.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(body.iceServers) && body.iceServers.length > 0) return body.iceServers;
  } catch {
    // fall through to the public default
  }
  return [{ urls: 'stun:stun.l.google.com:19302' }];
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}
