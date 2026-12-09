export type MediaKind = 'screen' | 'camera';

export interface DeviceInfo {
  name: string;
  platform: string;
  browser: string;
  screen: string;
  language: string;
  timezone: string;
}

export type PeerControl =
  | { type: 'hello'; device: DeviceInfo }
  | { type: 'chat'; id: string; text: string; at: number }
  | { type: 'media'; video: MediaKind | null; audio: boolean }
  | { type: 'file-start'; id: string; name: string; size: number; mime: string }
  | { type: 'file-end'; id: string }
  | { type: 'file-cancel'; id: string; reason?: string }
  | { type: 'ping'; at: number }
  | { type: 'pong'; at: number };

export type SignalPayload =
  | { kind: 'offer'; sdp: RTCSessionDescriptionInit }
  | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
  | { kind: 'ice'; candidate: RTCIceCandidateInit };

export interface ReceivedFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  url: string;
}

export interface PeerHandlers {
  onSignal: (payload: SignalPayload) => void;
  onStateChange: (state: RTCPeerConnectionState) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onChannelOpen: () => void;
  onChannelClose: () => void;
  onControl: (message: PeerControl) => void;
  onLatency: (ms: number) => void;
  onFileProgress: (id: string, received: number, size: number, direction: 'in' | 'out') => void;
  onFileReceived: (file: ReceivedFile) => void;
  onFileFailed: (id: string, reason: string) => void;
}

const CHUNK_SIZE = 16 * 1024;
const BUFFER_HIGH_WATER = 1_000_000;

interface InboundFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  received: number;
  parts: BlobPart[];
}

/**
 * A single WebRTC session between two devices.
 *
 * The host is the offerer: it opens one data channel and two transceivers
 * (video + audio) so that screen/camera/microphone can be swapped later with
 * `replaceTrack`, without renegotiation. The guest answers and adopts the
 * offered transceivers for its own outgoing media.
 */
export class PeerSession {
  readonly pc: RTCPeerConnection;
  readonly remoteStream = new MediaStream();

  private channel: RTCDataChannel | null = null;
  private videoSender: RTCRtpSender | null = null;
  private audioSender: RTCRtpSender | null = null;
  private inbound: InboundFile | null = null;
  private destroyed = false;

  constructor(
    private readonly initiator: boolean,
    iceServers: RTCIceServer[],
    private readonly handlers: PeerHandlers,
  ) {
    this.pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.handlers.onSignal({ kind: 'ice', candidate: event.candidate.toJSON() });
      }
    };

    this.pc.ontrack = (event) => {
      const existing = this.remoteStream.getTracks().find((track) => track.id === event.track.id);
      if (!existing) this.remoteStream.addTrack(event.track);
      this.handlers.onRemoteStream(this.remoteStream);
    };

    this.pc.onconnectionstatechange = () => {
      this.handlers.onStateChange(this.pc.connectionState);
    };

    this.pc.ondatachannel = (event) => this.attachChannel(event.channel);

    if (initiator) {
      this.videoSender = this.pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
      this.audioSender = this.pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
      this.attachChannel(this.pc.createDataChannel('phone-connect', { ordered: true }));
    }
  }

  async start(): Promise<void> {
    if (!this.initiator || this.destroyed) return;
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.handlers.onSignal({ kind: 'offer', sdp: this.pc.localDescription?.toJSON() ?? offer });
  }

  async handleSignal(payload: SignalPayload): Promise<void> {
    if (this.destroyed) return;
    try {
      if (payload.kind === 'offer') {
        await this.pc.setRemoteDescription(payload.sdp);
        this.captureSenders();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.handlers.onSignal({ kind: 'answer', sdp: this.pc.localDescription?.toJSON() ?? answer });
      } else if (payload.kind === 'answer') {
        await this.pc.setRemoteDescription(payload.sdp);
        this.captureSenders();
      } else if (payload.kind === 'ice') {
        await this.pc.addIceCandidate(payload.candidate);
      }
    } catch {
      // Late or duplicate candidates are expected while ICE settles.
    }
  }

  private captureSenders(): void {
    for (const transceiver of this.pc.getTransceivers()) {
      const kind = transceiver.receiver.track?.kind;
      if (kind === 'video') {
        transceiver.direction = 'sendrecv';
        this.videoSender = transceiver.sender;
      } else if (kind === 'audio') {
        transceiver.direction = 'sendrecv';
        this.audioSender = transceiver.sender;
      }
    }
  }

  private attachChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.onopen = () => this.handlers.onChannelOpen();
    channel.onclose = () => this.handlers.onChannelClose();
    channel.onmessage = (event) => this.onData(event.data);
  }

  private onData(data: unknown): void {
    if (typeof data === 'string') {
      let message: PeerControl;
      try {
        message = JSON.parse(data) as PeerControl;
      } catch {
        return;
      }
      if (message.type === 'ping') {
        this.sendControl({ type: 'pong', at: message.at });
        return;
      }
      if (message.type === 'pong') {
        this.handlers.onLatency(Math.max(0, Date.now() - message.at));
        return;
      }
      if (message.type === 'file-start') {
        if (this.inbound) {
          this.handlers.onFileFailed(this.inbound.id, 'Transfer was interrupted by a new file.');
        }
        this.inbound = {
          id: message.id,
          name: message.name,
          size: message.size,
          mime: message.mime || 'application/octet-stream',
          received: 0,
          parts: [],
        };
        this.handlers.onFileProgress(message.id, 0, message.size, 'in');
        return;
      }
      if (message.type === 'file-end') {
        const inbound = this.inbound;
        if (inbound && inbound.id === message.id) {
          const blob = new Blob(inbound.parts, { type: inbound.mime });
          this.handlers.onFileReceived({
            id: inbound.id,
            name: inbound.name,
            size: blob.size,
            mime: inbound.mime,
            url: URL.createObjectURL(blob),
          });
          this.inbound = null;
        }
        return;
      }
      if (message.type === 'file-cancel') {
        if (this.inbound?.id === message.id) this.inbound = null;
        this.handlers.onFileFailed(message.id, message.reason ?? 'The sender cancelled the transfer.');
        return;
      }
      this.handlers.onControl(message);
      return;
    }

    if (data instanceof ArrayBuffer && this.inbound) {
      this.inbound.parts.push(data);
      this.inbound.received += data.byteLength;
      this.handlers.onFileProgress(this.inbound.id, this.inbound.received, this.inbound.size, 'in');
    }
  }

  sendControl(message: PeerControl): void {
    if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(message));
  }

  async setVideoTrack(track: MediaStreamTrack | null): Promise<void> {
    if (!this.videoSender) return;
    await this.videoSender.replaceTrack(track);
  }

  async setAudioTrack(track: MediaStreamTrack | null): Promise<void> {
    if (!this.audioSender) return;
    await this.audioSender.replaceTrack(track);
  }

  private async drain(): Promise<void> {
    while (this.channel && this.channel.bufferedAmount > BUFFER_HIGH_WATER) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }

  async sendFile(id: string, file: File): Promise<void> {
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') throw new Error('Data channel is not open');

    this.sendControl({
      type: 'file-start',
      id,
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    });

    let offset = 0;
    while (offset < file.size) {
      if (this.destroyed) throw new Error('Session closed');
      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const buffer = await slice.arrayBuffer();
      await this.drain();
      if (channel.readyState !== 'open') throw new Error('Data channel closed mid-transfer');
      channel.send(buffer);
      offset += buffer.byteLength;
      this.handlers.onFileProgress(id, offset, file.size, 'out');
    }

    this.sendControl({ type: 'file-end', id });
  }

  destroy(): void {
    this.destroyed = true;
    try {
      this.channel?.close();
    } catch {
      // already closed
    }
    this.channel = null;
    for (const track of this.remoteStream.getTracks()) this.remoteStream.removeTrack(track);
    this.pc.onicecandidate = null;
    this.pc.ontrack = null;
    this.pc.onconnectionstatechange = null;
    this.pc.ondatachannel = null;
    try {
      this.pc.close();
    } catch {
      // already closed
    }
  }
}
