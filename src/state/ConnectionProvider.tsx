import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { PeerSession, type SignalPayload } from '../lib/peer';
import { SignalClient, type ServerMessage } from '../lib/signal';
import {
  mergeCapabilities,
  noCapabilities,
  type ActivityEntry,
  type Capabilities,
  type DeviceSnapshot,
  type FsEntry,
  type MediaKind,
  type PeerControl,
  type ReceivedFile,
  type RemoteActionName,
  type RemoteInput,
} from '../lib/protocol';
import { detectDevice, fetchIceServers, formatBytes, makeId } from '../lib/device';
import {
  canPickDirectory,
  downloadBlob,
  ensurePermission,
  listDirectory,
  pickDirectory,
  readFileAt,
  writeFileAt,
} from '../lib/files';

export type Role = 'host' | 'guest';

export type Phase =
  | 'idle'
  | 'starting'
  | 'waiting'
  | 'approving'
  | 'awaiting-approval'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'error';

export interface ChatMessage {
  id: string;
  mine: boolean;
  text: string;
  at: number;
}

export interface TransferState {
  id: string;
  name: string;
  size: number;
  progress: number;
  direction: 'in' | 'out';
  state: 'active' | 'done' | 'failed';
  note?: string;
}

export interface MediaState {
  video: MediaKind | null;
  audio: boolean;
}

export interface PendingGuest {
  caps: Capabilities;
  device: Partial<DeviceSnapshot>;
}

export interface ActionResult {
  ok: boolean;
  message?: string;
}

type Reply = { resolve: (message: PeerControl) => void; reject: (error: Error) => void };

interface ConnectionValue {
  role: Role | null;
  phase: Phase;
  error: string | null;
  token: string | null;
  shareUrl: string | null;
  expiresAt: number | null;
  caps: Capabilities;
  requested: Capabilities;
  pendingGuest: PendingGuest | null;
  remoteDevice: DeviceSnapshot | null;
  remoteMedia: MediaState;
  media: MediaState;
  peerState: RTCPeerConnectionState | 'new';
  latency: number | null;
  localPreview: MediaStream | null;
  remoteStream: MediaStream | null;
  messages: ChatMessage[];
  activity: ActivityEntry[];
  transfers: TransferState[];
  files: ReceivedFile[];
  remoteClipboard: string;
  remoteCursor: { x: number; y: number; at: number } | null;
  folderName: string | null;
  folderSupported: boolean;
  micOn: boolean;
  talking: boolean;
  createRoom: () => Promise<void>;
  approve: (granted: Capabilities) => Promise<void>;
  deny: () => void;
  join: (token: string, requested: Capabilities) => Promise<void>;
  endSession: () => void;
  reset: () => void;
  shareScreen: () => Promise<void>;
  shareCamera: () => Promise<void>;
  stopVideo: () => Promise<void>;
  toggleMic: () => Promise<void>;
  startTalk: () => Promise<void>;
  stopTalk: () => Promise<void>;
  connectFolder: () => Promise<void>;
  disconnectFolder: () => void;
  sendChat: (text: string) => void;
  sendInput: (event: RemoteInput) => void;
  sendFile: (file: File) => Promise<void>;
  listFiles: (path: string) => Promise<FsEntry[]>;
  downloadFile: (path: string, name: string) => Promise<void>;
  uploadFile: (path: string, file: File) => Promise<void>;
  requestClipboard: () => void;
  shareClipboard: () => Promise<void>;
  pushClipboard: (text: string) => Promise<void>;
  sendAction: (name: RemoteActionName, value?: string) => Promise<ActionResult>;
}

const ConnectionContext = createContext<ConnectionValue | null>(null);

export function useConnection(): ConnectionValue {
  const context = useContext(ConnectionContext);
  if (!context) throw new Error('useConnection must be used inside <ConnectionProvider>');
  return context;
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<Role | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [caps, setCaps] = useState<Capabilities>(noCapabilities());
  const [requested, setRequested] = useState<Capabilities>(noCapabilities());
  const [pendingGuest, setPendingGuest] = useState<PendingGuest | null>(null);
  const [remoteDevice, setRemoteDevice] = useState<DeviceSnapshot | null>(null);
  const [remoteMedia, setRemoteMedia] = useState<MediaState>({ video: null, audio: false });
  const [media, setMedia] = useState<MediaState>({ video: null, audio: false });
  const [peerState, setPeerState] = useState<RTCPeerConnectionState | 'new'>('new');
  const [latency, setLatency] = useState<number | null>(null);
  const [localPreview, setLocalPreview] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [transfers, setTransfers] = useState<TransferState[]>([]);
  const [files, setFiles] = useState<ReceivedFile[]>([]);
  const [remoteClipboard, setRemoteClipboard] = useState('');
  const [remoteCursor, setRemoteCursor] = useState<{ x: number; y: number; at: number } | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(false);
  const [talking, setTalking] = useState(false);

  const signalRef = useRef<SignalClient | null>(null);
  const peerRef = useRef<PeerSession | null>(null);
  const roleRef = useRef<Role | null>(null);
  const phaseRef = useRef<Phase>('idle');
  const capsRef = useRef<Capabilities>(noCapabilities());
  const pendingSignals = useRef<SignalPayload[]>([]);
  const replies = useRef(new Map<string, Reply>());
  const directoryRef = useRef<FileSystemDirectoryHandle | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const talkStreamRef = useRef<MediaStream | null>(null);
  const pingTimer = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  function transition(next: Phase) {
    phaseRef.current = next;
    setPhase(next);
  }

  function log(tone: ActivityEntry['tone'], text: string) {
    setActivity((prev) => [
      { id: makeId(), at: Date.now(), tone, text },
      ...prev,
    ].slice(0, 120));
  }

  function fail(message: string) {
    setError(message);
    transition('error');
    log('warn', message);
  }

  function errorText(value: unknown): string {
    if (value instanceof Error) return value.message;
    return typeof value === 'string' ? value : 'Something went wrong.';
  }

  async function snapshot(): Promise<DeviceSnapshot> {
    const base = detectDevice();
    const result: DeviceSnapshot = {
      ...base,
      memory: 'deviceMemory' in navigator ? `${(navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? '?'} GB` : undefined,
      cores: navigator.hardwareConcurrency,
      touch: navigator.maxTouchPoints > 0,
      onlineAt: Date.now(),
      viewport: `${window.innerWidth}×${window.innerHeight}`,
    };
    try {
      const battery = await (
        navigator as Navigator & {
          getBattery?: () => Promise<{ level: number; charging: boolean }>;
        }
      ).getBattery?.();
      if (battery) result.battery = { level: Math.round(battery.level * 100), charging: battery.charging };
    } catch {
      result.battery = null;
    }
    const connection = (
      navigator as Navigator & {
        connection?: { effectiveType?: string; downlink?: number; rtt?: number };
      }
    ).connection;
    result.network = connection
      ? { effectiveType: connection.effectiveType, downlink: connection.downlink, rtt: connection.rtt }
      : null;
    try {
      if (navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        result.storage = { quota: estimate.quota ?? 0, usage: estimate.usage ?? 0 };
      }
    } catch {
      result.storage = null;
    }
    return result;
  }

  function updateTransfer(id: string, patch: Partial<TransferState> & { direction: 'in' | 'out' }) {
    setTransfers((prev) => {
      const index = prev.findIndex((item) => item.id === id);
      if (index === -1) {
        return [
          {
            id,
            name: 'File transfer',
            size: patch.size ?? 0,
            progress: patch.progress ?? 0,
            direction: patch.direction,
            state: patch.state ?? 'active',
            note: patch.note,
          },
          ...prev,
        ].slice(0, 20);
      }
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  function stopStreams() {
    for (const ref of [screenStreamRef, cameraStreamRef, micStreamRef, talkStreamRef]) {
      const stream = ref.current;
      if (!stream) continue;
      for (const track of stream.getTracks()) track.stop();
      ref.current = null;
    }
    setLocalPreview(null);
    setMedia({ video: null, audio: false });
    setMicOn(false);
    setTalking(false);
  }

  function closeEverything(clearRoom: boolean) {
    if (pingTimer.current) {
      window.clearInterval(pingTimer.current);
      pingTimer.current = null;
    }
    for (const reply of replies.current.values()) reply.reject(new Error('Session ended.'));
    replies.current.clear();
    peerRef.current?.destroy();
    peerRef.current = null;
    signalRef.current?.close();
    signalRef.current = null;
    stopStreams();
    wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
    directoryRef.current = null;
    setFolderName(null);
    setRemoteStream(null);
    setRemoteDevice(null);
    setRemoteMedia({ video: null, audio: false });
    setPeerState('new');
    setLatency(null);
    setRemoteCursor(null);
    if (clearRoom) {
      setToken(null);
      setExpiresAt(null);
      setPendingGuest(null);
      setCaps(noCapabilities());
      capsRef.current = noCapabilities();
    }
  }

  function reset() {
    closeEverything(true);
    setRole(null);
    roleRef.current = null;
    setError(null);
    setMessages([]);
    setActivity([]);
    setTransfers([]);
    setFiles([]);
    setRemoteClipboard('');
    setRequested(noCapabilities());
    transition('idle');
  }

  function startPing() {
    if (pingTimer.current) window.clearInterval(pingTimer.current);
    pingTimer.current = window.setInterval(() => {
      peerRef.current?.sendControl({ type: 'ping', at: Date.now() });
    }, 3000);
  }

  async function sendHello() {
    const device = await snapshot();
    peerRef.current?.sendControl({ type: 'hello', device, caps: capsRef.current });
  }

  function handleChannelOpen() {
    transition('connected');
    log('good', 'Encrypted peer session established.');
    setError(null);
    void sendHello();
    startPing();
    peerRef.current?.sendControl({
      type: 'media',
      video: media.video,
      audio: media.audio,
    });
  }

  async function createSignal(handler: (message: ServerMessage) => void) {
    const client = await SignalClient.open();
    client.onClose = () => {
      if (phaseRef.current === 'ended' || phaseRef.current === 'idle') return;
      log('warn', 'Signaling connection closed.');
      transition('ended');
    };
    client.setHandler(handler);
    signalRef.current = client;
    return client;
  }

  async function handleIncomingSignal(payload: SignalPayload) {
    const peer = peerRef.current;
    if (peer) await peer.handleSignal(payload);
    else pendingSignals.current.push(payload);
  }

  function handleHostSignal(message: ServerMessage) {
    switch (message.t) {
      case 'room':
        setToken(message.token);
        setExpiresAt(message.expiresAt);
        transition('waiting');
        log('good', 'Pairing link is live. Waiting for a device.');
        break;
      case 'peer-joined': {
        const guest = message.guest;
        setPendingGuest({
          caps: mergeCapabilities(guest?.caps),
          device: (guest?.device ?? {}) as Partial<DeviceSnapshot>,
        });
        transition('approving');
        log('info', 'A device is requesting access. Review the permissions.');
        break;
      }
      case 'peer-left':
        if (phaseRef.current === 'connected') {
          log('warn', 'The connected device left the session.');
          transition('ended');
        } else {
          setPendingGuest(null);
          transition('waiting');
          log('info', 'The device disconnected before approval.');
        }
        break;
      case 'signal':
        void handleIncomingSignal(message.data as SignalPayload);
        break;
      case 'error':
        fail(message.message);
        break;
      case 'expired':
        setToken(null);
        setExpiresAt(null);
        setPendingGuest(null);
        transition('waiting');
        log('warn', 'Pairing link expired. Create a new one.');
        break;
      default:
        break;
    }
  }

  function handleGuestSignal(message: ServerMessage) {
    switch (message.t) {
      case 'joined':
        transition('awaiting-approval');
        log('info', 'Waiting for the device to approve your request.');
        break;
      case 'approved':
        setCaps(mergeCapabilities(message.caps));
        capsRef.current = mergeCapabilities(message.caps);
        transition('connecting');
        log('good', 'Access approved. Establishing the encrypted session.');
        void connectPeer(false);
        break;
      case 'denied':
        fail(message.reason || 'The device denied this request.');
        break;
      case 'peer-left':
        if (phaseRef.current === 'connected') {
          log('warn', 'The device closed the session.');
          transition('ended');
        }
        break;
      case 'signal':
        void handleIncomingSignal(message.data as SignalPayload);
        break;
      case 'error':
        fail(message.message);
        break;
      default:
        break;
    }
  }

  async function connectPeer(initiator: boolean) {
    try {
      const ice = await fetchIceServers();
      peerRef.current?.destroy();
      const peer = new PeerSession(initiator, ice, {
        onSignal: (payload) => void handleIncomingSignal(payload),
        onStateChange: (state) => {
          setPeerState(state);
          if (state === 'failed') log('warn', 'Direct peer connection failed. A TURN relay may be required.');
        },
        onRemoteStream: (stream) => setRemoteStream(stream),
        onChannelOpen: handleChannelOpen,
        onChannelClose: () => {
          if (phaseRef.current === 'connected') {
            log('warn', 'The data channel closed.');
            transition('ended');
          }
        },
        onControl: (message) => void handleControl(message),
        onLatency: (ms) => setLatency(ms),
        onFileProgress: (id, received, size, direction) =>
          updateTransfer(id, {
            progress: size > 0 ? received / size : 0,
            size,
            direction,
            state: 'active',
          }),
        onFileReceived: (file) => void handleFile(file),
        onFileFailed: (id, reason) => {
          updateTransfer(id, { state: 'failed', note: reason, direction: 'in' });
          log('warn', reason);
        },
      });
      peerRef.current = peer;
      const queued = pendingSignals.current.splice(0);
      for (const payload of queued) await peer.handleSignal(payload);
      if (initiator) await peer.start();
    } catch (cause) {
      fail(errorText(cause));
    }
  }

  async function handleControl(message: PeerControl) {
    switch (message.type) {
      case 'hello':
        setRemoteDevice(message.device);
        log('info', `${message.device.name} joined the session.`);
        return;
      case 'chat':
        setMessages((prev) => [...prev, { id: message.id, mine: false, text: message.text, at: message.at }]);
        return;
      case 'clipboard':
        setRemoteClipboard(message.text);
        if (roleRef.current === 'host') {
          navigator.clipboard.writeText(message.text).catch(() => undefined);
        }
        log('info', 'Clipboard updated from the other device.');
        return;
      case 'clipboard-request':
        if (roleRef.current === 'host') await shareClipboard();
        return;
      case 'fs-request':
        await handleFsRequest(message);
        return;
      case 'fs-response': {
        const reply = replies.current.get(message.id);
        if (reply) {
          replies.current.delete(message.id);
          reply.resolve(message);
        }
        return;
      }
      case 'action':
        await handleActionRequest(message.id, message.name, message.value);
        return;
      case 'action-result': {
        const reply = replies.current.get(message.id);
        if (reply) {
          replies.current.delete(message.id);
          reply.resolve(message);
        }
        return;
      }
      case 'media':
        setRemoteMedia({ video: message.video, audio: message.audio });
        return;
      case 'notice':
        log(message.level === 'warn' ? 'warn' : 'info', message.text);
        return;
      case 'input':
        applyRemoteInput(message.event);
        return;
      case 'revoke':
        log('warn', 'The other device ended access.');
        closeEverything(false);
        transition('ended');
        return;
      default:
        return;
    }
  }

  async function handleFile(file: ReceivedFile) {
    const peer = peerRef.current;
    if (roleRef.current === 'host' && file.purpose === 'upload') {
      const directory = directoryRef.current;
      if (!directory) {
        peer?.sendControl({ type: 'notice', level: 'warn', text: 'Upload rejected: no folder is connected.' });
        return;
      }
      try {
        const response = await fetch(file.url);
        const blob = await response.blob();
        await writeFileAt(directory, file.path ?? file.name, blob);
        log('good', `Saved ${file.name} into the shared folder.`);
        peer?.sendControl({ type: 'notice', level: 'info', text: `Uploaded ${file.name} to the device folder.` });
      } catch (cause) {
        peer?.sendControl({ type: 'notice', level: 'warn', text: `Upload failed: ${errorText(cause)}` });
      }
      return;
    }
    if (file.purpose === 'download') {
      downloadBlob(file.url, file.name);
      log('good', `Downloaded ${file.name} from the device.`);
      return;
    }
    setFiles((prev) => [file, ...prev].slice(0, 30));
    setTransfers((prev) =>
      prev.map((item) => (item.id === file.id ? { ...item, state: 'done', name: file.name, progress: 1 } : item)),
    );
    log('good', `Received ${file.name} (${formatBytes(file.size)}).`);
  }

  async function handleFsRequest(message: Extract<PeerControl, { type: 'fs-request' }>) {
    const peer = peerRef.current;
    const directory = directoryRef.current;
    if (!directory) {
      peer?.sendControl({
        type: 'fs-response',
        id: message.id,
        ok: false,
        error: 'No folder is connected on this device.',
      });
      return;
    }
    try {
      if (message.op === 'list') {
        const entries = await listDirectory(directory, message.path);
        peer?.sendControl({ type: 'fs-response', id: message.id, ok: true, entries });
        return;
      }
      const file = await readFileAt(directory, message.path);
      peer?.sendControl({
        type: 'fs-response',
        id: message.id,
        ok: true,
        file: { name: file.name, size: file.size, mime: file.type },
      });
      await peer?.sendFile(message.id, file, { purpose: 'download', path: message.path });
      log('info', `Sent ${file.name} to the connected device.`);
    } catch (cause) {
      peer?.sendControl({
        type: 'fs-response',
        id: message.id,
        ok: false,
        error: errorText(cause),
      });
    }
  }

  async function handleActionRequest(id: string, name: RemoteActionName, value?: string) {
    const peer = peerRef.current;
    let ok = true;
    let message = '';
    try {
      switch (name) {
        case 'open-url': {
          const url = String(value ?? '');
          if (!/^https?:\/\//i.test(url)) throw new Error('Only http(s) links are allowed.');
          window.open(url, '_blank', 'noopener,noreferrer');
          message = 'Link opened on the device';
          break;
        }
        case 'notify': {
          if (!('Notification' in window)) throw new Error('Notifications are unavailable.');
          if (Notification.permission === 'default') await Notification.requestPermission();
          if (Notification.permission !== 'granted') throw new Error('Notification permission denied.');
          new Notification('PHONE CONNECT', { body: String(value ?? 'Remote notification') });
          message = 'Notification shown';
          break;
        }
        case 'vibrate': {
          navigator.vibrate?.([120, 60, 120]);
          message = 'Vibration sent';
          break;
        }
        case 'fullscreen': {
          if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
          else await document.exitFullscreen();
          message = 'Fullscreen toggled';
          break;
        }
        case 'wake-lock': {
          const wakeLock = (
            navigator as Navigator & {
              wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
            }
          ).wakeLock;
          if (!wakeLock) throw new Error('Wake lock is unavailable on this device.');
          wakeLockRef.current = await wakeLock.request('screen');
          message = 'Screen will stay awake';
          break;
        }
        case 'clipboard-write': {
          await navigator.clipboard.writeText(String(value ?? ''));
          message = 'Copied on the device';
          break;
        }
        default:
          throw new Error('Unknown action.');
      }
    } catch (cause) {
      ok = false;
      message = errorText(cause);
    }
    peer?.sendControl({ type: 'action-result', id, ok, message });
    log(ok ? 'good' : 'warn', `${name}: ${message}`);
  }

  function applyRemoteInput(event: RemoteInput) {
    if (!capsRef.current.control) return;
    if (event.kind === 'pointer') {
      const x = event.x * window.innerWidth;
      const y = event.y * window.innerHeight;
      setRemoteCursor({ x, y, at: Date.now() });
      const target = (document.elementFromPoint(x, y) as HTMLElement | null) ?? document.body;
      const base = {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        view: window,
        button: event.button ?? 0,
      };
      if (event.action === 'move') {
        target.dispatchEvent(
          new PointerEvent('pointermove', { ...base, pointerId: 1, pointerType: 'touch', isPrimary: true }),
        );
        target.dispatchEvent(new MouseEvent('mousemove', base));
        return;
      }
      const type = event.action === 'down' ? 'pointerdown' : 'pointerup';
      target.dispatchEvent(
        new PointerEvent(type, { ...base, pointerId: 1, pointerType: 'touch', isPrimary: true }),
      );
      if (event.action === 'down') {
        target.dispatchEvent(new MouseEvent('mousedown', base));
        target.focus?.();
      } else {
        target.dispatchEvent(new MouseEvent('mouseup', base));
        target.dispatchEvent(new MouseEvent('click', base));
      }
      return;
    }
    if (event.kind === 'wheel') {
      window.scrollBy({ left: event.dx, top: event.dy, behavior: 'auto' });
      return;
    }
    if (event.kind === 'key') {
      const target = (document.activeElement as HTMLElement | null) ?? document.body;
      const init: KeyboardEventInit = {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrl,
        altKey: event.alt,
        shiftKey: event.shift,
        metaKey: event.meta,
        bubbles: true,
        cancelable: true,
      };
      target.dispatchEvent(new KeyboardEvent(event.action === 'down' ? 'keydown' : 'keyup', init));
      return;
    }
    if (event.kind === 'text') {
      const active = document.activeElement as HTMLElement | null;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        const start = active.selectionStart ?? active.value.length;
        const end = active.selectionEnd ?? active.value.length;
        active.value = `${active.value.slice(0, start)}${event.text}${active.value.slice(end)}`;
        active.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (active?.isContentEditable) {
        document.execCommand('insertText', false, event.text);
      }
    }
  }

  async function createRoom() {
    reset();
    setRole('host');
    roleRef.current = 'host';
    transition('starting');
    try {
      const client = await createSignal(handleHostSignal);
      client.send({ t: 'create' });
    } catch (cause) {
      fail(errorText(cause));
    }
  }

  async function approve(granted: Capabilities) {
    const client = signalRef.current;
    if (!client) return;
    setCaps(granted);
    capsRef.current = granted;
    setPendingGuest(null);
    transition('connecting');
    client.send({ t: 'approve', caps: granted });
    log('good', 'Access approved with selected permissions.');
    await connectPeer(true);
  }

  function deny() {
    signalRef.current?.send({ t: 'deny', reason: 'The device denied this request.' });
    setPendingGuest(null);
    transition('waiting');
    log('warn', 'Access request denied.');
  }

  async function join(joinToken: string, wanted: Capabilities) {
    reset();
    setRole('guest');
    roleRef.current = 'guest';
    setRequested(wanted);
    setToken(joinToken);
    transition('starting');
    try {
      const device = await snapshot();
      const client = await createSignal(handleGuestSignal);
      client.send({ t: 'join', token: joinToken, caps: wanted, device });
    } catch (cause) {
      fail(errorText(cause));
    }
  }

  function endSession() {
    peerRef.current?.sendControl({ type: 'revoke' });
    closeEverything(false);
    transition('ended');
    log('info', 'Session ended.');
  }

  async function shareScreen() {
    if (!capsRef.current.screen) throw new Error('Screen access was not granted.');
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true,
    });
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    screenStreamRef.current = stream;
    setLocalPreview(stream);
    const videoTrack = stream.getVideoTracks()[0] ?? null;
    const audioTrack = stream.getAudioTracks()[0] ?? null;
    await peerRef.current?.setVideoTrack(videoTrack);
    if (audioTrack) await peerRef.current?.setAudioTrack(audioTrack);
    const state = { video: 'screen' as MediaKind, audio: Boolean(audioTrack) };
    setMedia(state);
    peerRef.current?.sendControl({ type: 'media', ...state });
    videoTrack?.addEventListener('ended', () => {
      void stopVideo();
    });
    log('good', 'Screen sharing started.');
  }

  async function shareCamera() {
    if (!capsRef.current.camera) throw new Error('Camera access was not granted.');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = stream;
    setLocalPreview(stream);
    await peerRef.current?.setVideoTrack(stream.getVideoTracks()[0] ?? null);
    const state = { video: 'camera' as MediaKind, audio: media.audio };
    setMedia(state);
    peerRef.current?.sendControl({ type: 'media', ...state });
    log('good', 'Camera sharing started.');
  }

  async function stopVideo() {
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    cameraStreamRef.current = null;
    setLocalPreview(null);
    await peerRef.current?.setVideoTrack(null);
    const state = { video: null, audio: media.audio };
    setMedia(state);
    peerRef.current?.sendControl({ type: 'media', ...state });
    log('info', 'Video sharing stopped.');
  }

  async function toggleMic() {
    if (!capsRef.current.mic) throw new Error('Microphone access was not granted.');
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
      await peerRef.current?.setAudioTrack(null);
      setMicOn(false);
      const state = { video: media.video, audio: false };
      setMedia(state);
      peerRef.current?.sendControl({ type: 'media', ...state });
      log('info', 'Microphone muted.');
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStreamRef.current = stream;
    await peerRef.current?.setAudioTrack(stream.getAudioTracks()[0] ?? null);
    setMicOn(true);
    const state = { video: media.video, audio: true };
    setMedia(state);
    peerRef.current?.sendControl({ type: 'media', ...state });
    log('good', 'Microphone is live.');
  }

  async function startTalk() {
    if (talking) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    talkStreamRef.current = stream;
    await peerRef.current?.setAudioTrack(stream.getAudioTracks()[0] ?? null);
    setTalking(true);
    log('good', 'Talk-back is live.');
  }

  async function stopTalk() {
    talkStreamRef.current?.getTracks().forEach((track) => track.stop());
    talkStreamRef.current = null;
    setTalking(false);
    await peerRef.current?.setAudioTrack(null);
    log('info', 'Talk-back stopped.');
  }

  async function connectFolder() {
    if (!canPickDirectory()) throw new Error('This browser cannot share a folder. Use Chrome or Edge.');
    const handle = await pickDirectory();
    if (!handle) return;
    const allowed = await ensurePermission(handle);
    if (!allowed) throw new Error('Folder permission was not granted.');
    directoryRef.current = handle;
    setFolderName(handle.name);
    log('good', `Folder "${handle.name}" is available to the connected device.`);
    peerRef.current?.sendControl({
      type: 'notice',
      level: 'info',
      text: `The device shared a folder: ${handle.name}`,
    });
  }

  async function disconnectFolder() {
    directoryRef.current = null;
    setFolderName(null);
    log('info', 'Folder access removed.');
  }

  function sendChat(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const message: ChatMessage = { id: makeId(), mine: true, text: trimmed.slice(0, 4000), at: Date.now() };
    setMessages((prev) => [...prev, message]);
    peerRef.current?.sendControl({ type: 'chat', id: message.id, text: message.text, at: message.at });
  }

  function sendInput(event: RemoteInput) {
    peerRef.current?.sendControl({ type: 'input', event });
  }

  async function sendFile(file: File) {
    const peer = peerRef.current;
    if (!peer) throw new Error('No active session.');
    const id = makeId();
    setTransfers((prev) => [
      { id, name: file.name, size: file.size, progress: 0, direction: 'out' as const, state: 'active' as const },
      ...prev,
    ].slice(0, 20));
    await peer.sendFile(id, file);
    setTransfers((prev) => prev.map((item) => (item.id === id ? { ...item, state: 'done', progress: 1 } : item)));
    log('good', `Sent ${file.name} (${formatBytes(file.size)}).`);
  }

  function requestFs(op: 'list' | 'read', path: string): Promise<PeerControl> {
    const peer = peerRef.current;
    if (!peer) return Promise.reject(new Error('No active session.'));
    const id = makeId();
    return new Promise<PeerControl>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        replies.current.delete(id);
        reject(new Error('The device did not answer the file request.'));
      }, 20000);
      replies.current.set(id, {
        resolve: (message) => {
          window.clearTimeout(timer);
          resolve(message);
        },
        reject: (cause) => {
          window.clearTimeout(timer);
          reject(cause);
        },
      });
      peer.sendControl({ type: 'fs-request', id, op, path });
    });
  }

  async function listFiles(path: string): Promise<FsEntry[]> {
    const reply = await requestFs('list', path);
    if (reply.type !== 'fs-response' || !reply.ok) {
      throw new Error(reply.type === 'fs-response' ? reply.error ?? 'Listing failed.' : 'Listing failed.');
    }
    return reply.entries ?? [];
  }

  async function downloadFile(path: string, name: string) {
    log('info', `Requesting ${name}…`);
    const reply = await requestFs('read', path);
    if (reply.type === 'fs-response' && !reply.ok) throw new Error(reply.error ?? 'Download failed.');
  }

  async function uploadFile(path: string, file: File) {
    const peer = peerRef.current;
    if (!peer) throw new Error('No active session.');
    const id = makeId();
    setTransfers((prev) => [
      { id, name: file.name, size: file.size, progress: 0, direction: 'out' as const, state: 'active' as const },
      ...prev,
    ].slice(0, 20));
    await peer.sendFile(id, file, { purpose: 'upload', path });
    setTransfers((prev) => prev.map((item) => (item.id === id ? { ...item, state: 'done', progress: 1 } : item)));
    log('good', `Uploaded ${file.name}.`);
  }

  function requestClipboard() {
    peerRef.current?.sendControl({ type: 'clipboard-request' });
  }

  async function shareClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      setRemoteClipboard(text);
      peerRef.current?.sendControl({ type: 'clipboard', text, at: Date.now() });
      log('good', 'Clipboard sent to the connected device.');
    } catch {
      log('warn', 'Clipboard read was blocked. Copy something, then use the button again.');
    }
  }

  async function pushClipboard(text: string) {
    peerRef.current?.sendControl({ type: 'clipboard', text, at: Date.now() });
    log('good', 'Text pushed to the device clipboard.');
  }

  function sendAction(name: RemoteActionName, value?: string): Promise<ActionResult> {
    const peer = peerRef.current;
    if (!peer) return Promise.resolve({ ok: false, message: 'No active session.' });
    const id = makeId();
    return new Promise<ActionResult>((resolve) => {
      const timer = window.setTimeout(() => {
        replies.current.delete(id);
        resolve({ ok: false, message: 'The device did not respond.' });
      }, 12000);
      replies.current.set(id, {
        resolve: (message) => {
          window.clearTimeout(timer);
          resolve(
            message.type === 'action-result'
              ? { ok: message.ok, message: message.message }
              : { ok: false, message: 'Unexpected response.' },
          );
        },
        reject: () => {
          window.clearTimeout(timer);
          resolve({ ok: false, message: 'Session ended.' });
        },
      });
      peer.sendControl({ type: 'action', id, name, value });
    });
  }

  useEffect(() => {
    if (!remoteCursor) return;
    const timer = window.setTimeout(() => setRemoteCursor(null), 2500);
    return () => window.clearTimeout(timer);
  }, [remoteCursor]);

  useEffect(() => () => closeEverything(true), []);

  const value: ConnectionValue = {
    role,
    phase,
    error,
    token,
    shareUrl: token ? `${window.location.origin}/join?token=${token}` : null,
    expiresAt,
    caps,
    requested,
    pendingGuest,
    remoteDevice,
    remoteMedia,
    media,
    peerState,
    latency,
    localPreview,
    remoteStream,
    messages,
    activity,
    transfers,
    files,
    remoteClipboard,
    remoteCursor,
    folderName,
    folderSupported: canPickDirectory(),
    micOn,
    talking,
    createRoom,
    approve,
    deny,
    join,
    endSession,
    reset,
    shareScreen,
    shareCamera,
    stopVideo,
    toggleMic,
    startTalk,
    stopTalk,
    connectFolder,
    disconnectFolder,
    sendChat,
    sendInput,
    sendFile,
    listFiles,
    downloadFile,
    uploadFile,
    requestClipboard,
    shareClipboard,
    pushClipboard,
    sendAction,
  };

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}
