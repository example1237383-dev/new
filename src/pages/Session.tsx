import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { navigate } from '../App';
import { Badge, Brand, Empty, Meter, Stat, TabBar } from '../components/ui';
import { formatBytes } from '../lib/device';
import {
  CAPABILITY_LIST,
  grantedCount,
  type FsEntry,
  type MediaKind,
  type RemoteActionName,
} from '../lib/protocol';
import { useConnection } from '../state/ConnectionProvider';

type Tab = 'access' | 'chat' | 'files' | 'clipboard' | 'actions' | 'device' | 'log';

const TABS: { id: Tab; label: string }[] = [
  { id: 'access', label: 'Access' },
  { id: 'chat', label: 'Chat' },
  { id: 'files', label: 'Files' },
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'actions', label: 'Actions' },
  { id: 'device', label: 'Device' },
  { id: 'log', label: 'Log' },
];

export function Session() {
  const { role, phase, endSession, reset } = useConnection();

  if (phase === 'idle' || !role) {
    return (
      <div className="page">
        <header className="topbar">
          <button type="button" className="brand-button" onClick={() => navigate('/')}>
            <Brand />
          </button>
        </header>
        <main className="join">
          <section className="card state-card">
            <Badge tone="warn">No active session</Badge>
            <h1>Nothing connected yet</h1>
            <p className="muted">Create a pairing link or request access from the home page first.</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
              Go home
            </button>
          </section>
        </main>
      </div>
    );
  }

  if (phase === 'ended' || phase === 'error') {
    return (
      <div className="page">
        <header className="topbar">
          <button type="button" className="brand-button" onClick={() => navigate('/')}>
            <Brand />
          </button>
        </header>
        <main className="join">
          <section className="card state-card">
            <Badge tone={phase === 'error' ? 'danger' : 'warn'}>
              {phase === 'error' ? 'Session error' : 'Session ended'}
            </Badge>
            <h1>The connection is closed</h1>
            <p className="muted">
              Every media track was stopped, the data channel closed and shared folder access was released.
            </p>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => reset()}>
                Start a new session
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
                Home
              </button>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return role === 'host' ? <HostConsole onEnd={endSession} /> : <GuestConsole onEnd={endSession} />;
}

function SessionHeader({ role, onEnd }: { role: 'host' | 'guest'; onEnd: () => void }) {
  const { phase, peerState, latency, caps, remoteDevice } = useConnection();
  const connected = phase === 'connected';
  return (
    <header className="session-header">
      <div className="session-header-left">
        <Brand />
        <Badge tone={role === 'host' ? 'info' : 'good'}>
          {role === 'host' ? 'Sharing this device' : `Controlling ${remoteDevice?.name ?? 'device'}`}
        </Badge>
      </div>
      <div className="session-header-right">
        <span className={`status-pill${connected ? ' is-live' : ''}`}>
          <span className="dot" />
          {connected ? 'Encrypted session' : phase === 'connecting' ? 'Connecting…' : phase}
        </span>
        <span className="session-meta">{peerState}</span>
        <span className="session-meta">{latency !== null ? `${latency} ms` : '—'}</span>
        <span className="session-meta">{grantedCount(caps)}/{CAPABILITY_LIST.length} access</span>
        <button type="button" className="btn btn-danger btn-small" onClick={onEnd}>
          End session
        </button>
      </div>
    </header>
  );
}

function RemoteCursor() {
  const { remoteCursor } = useConnection();
  if (!remoteCursor) return null;
  return (
    <div className="remote-cursor" style={{ left: remoteCursor.x, top: remoteCursor.y }} aria-hidden="true">
      <span className="remote-cursor-dot" />
      <span className="remote-cursor-label">Remote pointer</span>
    </div>
  );
}

function useMediaElement(stream: MediaStream | null, muted: boolean) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (element.srcObject !== stream) element.srcObject = stream;
    if (stream) void element.play().catch(() => undefined);
  }, [stream, muted]);
  return ref;
}

function HostStage() {
  const {
    localPreview,
    media,
    caps,
    shareScreen,
    shareCamera,
    stopVideo,
    toggleMic,
    micOn,
    transfers,
  } = useConnection();
  const videoRef = useMediaElement(localPreview, true);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That action could not start.');
    }
  }

  const label: Record<MediaKind, string> = { screen: 'Sharing screen', camera: 'Sharing camera' };

  return (
    <div className="stage-column">
      <div className="stage">
        {localPreview && media.video ? (
          <video ref={videoRef} className="stage-video" muted playsInline autoPlay />
        ) : (
          <div className="stage-placeholder">
            <span className="stage-glyph" aria-hidden="true">▣</span>
            <strong>Nothing is being shared yet</strong>
            <span className="muted">
              Start screen or camera sharing. The other device sees only what you share.
            </span>
          </div>
        )}
        {localPreview && media.video && (
          <span className="stage-tag">
            <span className="dot" /> {label[media.video]} · {media.audio ? 'audio on' : 'audio off'}
          </span>
        )}
        <RemoteCursor />
      </div>

      <div className="stage-toolbar">
        <button
          type="button"
          className="btn btn-primary btn-small"
          disabled={!caps.screen}
          onClick={() => void run(shareScreen)}
        >
          Share screen
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          disabled={!caps.camera}
          onClick={() => void run(shareCamera)}
        >
          Share camera
        </button>
        <button
          type="button"
          className={`btn btn-small ${micOn ? 'btn-primary' : 'btn-secondary'}`}
          disabled={!caps.mic}
          onClick={() => void run(toggleMic)}
        >
          {micOn ? 'Mute microphone' : 'Unmute microphone'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={!media.video}
          onClick={() => void run(stopVideo)}
        >
          Stop video
        </button>
      </div>

      {error && <p className="inline-error">{error}</p>}
      {(!caps.screen || !caps.control) && (
        <p className="fineprint">
          You approved limited access. Screen, control, files, clipboard, camera, mic and actions each need
          their own permission.
        </p>
      )}

      {transfers.length > 0 && (
        <div className="transfers">
          {transfers.slice(0, 4).map((transfer) => (
            <div key={transfer.id} className="transfer">
              <span className="transfer-name">
                {transfer.direction === 'in' ? '↓' : '↑'} {transfer.name}
              </span>
              <Meter value={transfer.progress} />
              <span className="transfer-meta">
                {transfer.state === 'failed' ? 'failed' : transfer.state === 'done' ? 'done' : `${Math.round(transfer.progress * 100)}%`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GuestStage() {
  const { remoteStream, remoteMedia, caps, sendInput, talking, startTalk, stopTalk } = useConnection();
  const videoRef = useMediaElement(remoteStream, false);
  const [controlOn, setControlOn] = useState(true);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canControl = caps.control && controlOn;

  function point(event: ReactPointerEvent<HTMLVideoElement>, action: 'down' | 'move' | 'up') {
    if (!canControl) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    sendInput({ kind: 'pointer', action, x, y, button: event.button });
  }

  function key(name: string, code: string) {
    if (!caps.control) return;
    sendInput({ kind: 'key', action: 'down', key: name, code });
    sendInput({ kind: 'key', action: 'up', key: name, code });
  }

  async function talk() {
    setError(null);
    try {
      if (talking) stopTalk();
      else await startTalk();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Microphone unavailable.');
    }
  }

  return (
    <div className="stage-column">
      <div className="stage">
        {remoteMedia.video ? (
          <video
            ref={videoRef}
            className={`stage-video${canControl ? ' is-controlled' : ''}`}
            playsInline
            autoPlay
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              point(event, 'down');
            }}
            onPointerMove={(event) => point(event, 'move')}
            onPointerUp={(event) => point(event, 'up')}
            onWheel={(event) =>
              sendInput({ kind: 'wheel', dx: event.deltaX, dy: event.deltaY })
            }
          />
        ) : (
          <div className="stage-placeholder">
            <span className="stage-glyph" aria-hidden="true">◉</span>
            <strong>No live video yet</strong>
            <span className="muted">
              The sharing device has not started screen or camera sharing. Chat, files and clipboard still work.
            </span>
          </div>
        )}
        {remoteMedia.video && (
          <span className="stage-tag">
            <span className="dot" /> {remoteMedia.video === 'screen' ? 'Live screen' : 'Live camera'}
            {remoteMedia.audio ? ' · audio' : ''}
          </span>
        )}
      </div>

      <div className="stage-toolbar">
        <button type="button" className={`btn btn-small ${talking ? 'btn-primary' : 'btn-secondary'}`} onClick={() => void talk()} disabled={!caps.mic}>
          {talking ? 'Stop talking' : 'Talk back'}
        </button>
        <button
          type="button"
          className={`btn btn-small ${controlOn ? 'btn-secondary' : 'btn-ghost'}`}
          onClick={() => setControlOn((prev) => !prev)}
          disabled={!caps.control}
        >
          {controlOn ? 'Control on' : 'Control off'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => document.documentElement.requestFullscreen().catch(() => undefined)}
        >
          Fullscreen
        </button>
      </div>

      {caps.control && (
        <div className="keyrow">
          {[
            ['Enter', 'Enter'],
            ['Backspace', 'Backspace'],
            ['Tab', 'Tab'],
            ['Escape', 'Escape'],
            ['ArrowUp', 'ArrowUp'],
            ['ArrowDown', 'ArrowDown'],
            ['ArrowLeft', 'ArrowLeft'],
            ['ArrowRight', 'ArrowRight'],
          ].map(([name, code]) => (
            <button key={code} type="button" className="btn btn-ghost btn-tiny" onClick={() => key(name, code)}>
              {name.replace('Arrow', '↑↓←→'.charAt(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(name)))}
            </button>
          ))}
          <form
            className="type-row"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (!typed) return;
              sendInput({ kind: 'text', text: typed });
              setTyped('');
            }}
          >
            <input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="Type on the shared device…"
            />
            <button type="submit" className="btn btn-secondary btn-small">
              Send
            </button>
          </form>
        </div>
      )}

      {error && <p className="inline-error">{error}</p>}
    </div>
  );
}

function AccessPanel() {
  const { role, caps, requested, remoteDevice, folderName, folderSupported, connectFolder, disconnectFolder } =
    useConnection();
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setError(null);
    try {
      await connectFolder();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Folder selection failed.');
    }
  }

  return (
    <div className="panel-body">
      <h3>Granted access</h3>
      <ul className="cap-list">
        {CAPABILITY_LIST.map((meta) => {
          const granted = role === 'guest' ? caps[meta.key] : caps[meta.key];
          const asked = requested[meta.key];
          return (
            <li key={meta.key} className={granted ? 'is-granted' : 'is-denied'}>
              <span className="cap-check">{granted ? '✓' : '×'}</span>
              <span className="cap-copy">
                <strong>{meta.label}</strong>
                <span>{meta.detail}</span>
                {role === 'guest' && !granted && asked && <span className="cap-note">Requested but not granted</span>}
              </span>
            </li>
          );
        })}
      </ul>

      {role === 'host' ? (
        <div className="subpanel">
          <h4>Shared folder</h4>
          {folderName ? (
            <>
              <p className="muted">
                <strong>{folderName}</strong> is available. The controller can list and download files and
                upload new ones into this folder.
              </p>
              <button type="button" className="btn btn-ghost btn-small" onClick={disconnectFolder}>
                Remove folder access
              </button>
            </>
          ) : (
            <>
              <p className="muted">
                Pick a folder to let the controller browse it. Nothing outside that folder is reachable, and
                the browser asks for permission first.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={!folderSupported}
                onClick={() => void connect()}
              >
                Choose folder
              </button>
              {!folderSupported && (
                <p className="fineprint">Folder sharing needs Chrome or Edge on desktop.</p>
              )}
            </>
          )}
          {error && <p className="inline-error">{error}</p>}
        </div>
      ) : (
        <div className="subpanel">
          <h4>Sharing device</h4>
          <p className="muted">
            {remoteDevice
              ? `${remoteDevice.name} · ${remoteDevice.platform} · ${remoteDevice.browser}`
              : 'Waiting for device details…'}
          </p>
        </div>
      )}
    </div>
  );
}

function ChatPanel() {
  const { messages, sendChat } = useConnection();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  return (
    <div className="panel-body chat-panel">
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 ? (
          <Empty title="No messages yet" text="Messages travel over the encrypted data channel." />
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`bubble${message.mine ? ' is-mine' : ''}`}>
              <span>{message.text}</span>
              <time>{new Date(message.at).toLocaleTimeString()}</time>
            </div>
          ))
        )}
      </div>
      <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          sendChat(text);
          setText('');
        }}
      >
        <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Message the other device" />
        <button type="submit" className="btn btn-primary btn-small" disabled={!text.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

function GuestFiles() {
  const { caps, listFiles, downloadFile, uploadFile, sendFile, files } = useConnection();
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef<(target: string) => Promise<void>>(async () => undefined);

  const load = useCallback(
    async (target: string) => {
      setLoading(true);
      setError(null);
      try {
        const list = await listFiles(target);
        setEntries(list);
        setPath(target);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not read that folder.');
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [listFiles],
  );

  loadRef.current = load;

  useEffect(() => {
    if (caps.files) void loadRef.current('');
  }, [caps.files]);

  if (!caps.files) {
    return (
      <div className="panel-body">
        <Empty title="File access not granted" text="The sharing device did not grant file browsing." />
      </div>
    );
  }

  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

  return (
    <div className="panel-body">
      <div className="files-head">
        <button type="button" className="btn btn-ghost btn-tiny" onClick={() => void load(parent)} disabled={!path}>
          ↑ Up
        </button>
        <code className="path">{path ? `/${path}` : '/'}</code>
        <button type="button" className="btn btn-ghost btn-tiny" onClick={() => void load(path)}>
          Refresh
        </button>
      </div>

      {loading && <p className="muted">Reading folder…</p>}
      {error && <p className="inline-error">{error}</p>}

      <ul className="file-list">
        {entries.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              className="file-name"
              onClick={() => {
                if (entry.kind === 'directory') void load(entry.path);
                else void downloadFile(entry.path, entry.name).catch((cause: unknown) => {
                  setError(cause instanceof Error ? cause.message : 'Download failed.');
                });
              }}
            >
              <span className="file-icon">{entry.kind === 'directory' ? '▸' : '≡'}</span>
              <span>{entry.name}</span>
            </button>
            <span className="file-meta">
              {entry.kind === 'directory' ? 'folder' : formatBytes(entry.size)}
            </span>
          </li>
        ))}
        {!loading && entries.length === 0 && !error && (
          <li className="muted">This folder is empty.</li>
        )}
      </ul>

      <div className="subpanel">
        <h4>Upload into this folder</h4>
        <input
          type="file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void uploadFile(path ? `${path}/${file.name}` : file.name, file)
              .then(() => load(path))
              .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Upload failed.'));
          }}
        />
      </div>

      <div className="subpanel">
        <h4>Send a file to the device</h4>
        <input
          type="file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void sendFile(file).catch((cause: unknown) =>
              setError(cause instanceof Error ? cause.message : 'Transfer failed.'),
            );
          }}
        />
        {files.length > 0 && (
          <ul className="file-list">
            {files.map((file) => (
              <li key={file.id}>
                <a className="file-name" href={file.url} download={file.name}>
                  <span className="file-icon">↓</span>
                  <span>{file.name}</span>
                </a>
                <span className="file-meta">{formatBytes(file.size)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function HostFiles() {
  const { folderName, folderSupported, connectFolder, disconnectFolder, transfers } = useConnection();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="panel-body">
      <h3>Folder the controller can reach</h3>
      {folderName ? (
        <>
          <p className="muted">
            Sharing <strong>{folderName}</strong>. Downloads come from this folder; uploads are saved here.
          </p>
          <button type="button" className="btn btn-ghost btn-small" onClick={disconnectFolder}>
            Stop sharing folder
          </button>
        </>
      ) : (
        <>
          <p className="muted">
            Choose a folder to expose. The browser asks for permission and only that folder is reachable.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={!folderSupported}
            onClick={() => {
              setError(null);
              void connectFolder().catch((cause: unknown) =>
                setError(cause instanceof Error ? cause.message : 'Folder selection failed.'),
              );
            }}
          >
            Choose folder
          </button>
          {!folderSupported && <p className="fineprint">Folder sharing needs Chrome or Edge on desktop.</p>}
        </>
      )}
      {error && <p className="inline-error">{error}</p>}

      <div className="subpanel">
        <h4>Transfers</h4>
        {transfers.length === 0 ? (
          <p className="muted">No transfers yet.</p>
        ) : (
          <ul className="transfer-list">
            {transfers.map((transfer) => (
              <li key={transfer.id}>
                <span>
                  {transfer.direction === 'in' ? '↓' : '↑'} {transfer.name}
                </span>
                <Meter value={transfer.progress} />
                <span className="transfer-meta">
                  {transfer.state === 'failed' ? 'failed' : transfer.state === 'done' ? 'done' : `${Math.round(transfer.progress * 100)}%`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function FilesPanel() {
  const { role } = useConnection();
  return role === 'host' ? <HostFiles /> : <GuestFiles />;
}

function ClipboardPanel() {
  const { role, caps, remoteClipboard, shareClipboard, pushClipboard, requestClipboard } = useConnection();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!caps.clipboard) {
    return (
      <div className="panel-body">
        <Empty title="Clipboard not granted" text="The sharing device did not grant clipboard access." />
      </div>
    );
  }

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clipboard action failed.');
    }
  }

  return (
    <div className="panel-body">
      <h3>Remote clipboard</h3>
      <pre className="clipboard-box">{remoteClipboard || 'Nothing received yet.'}</pre>
      <div className="row">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => void navigator.clipboard.writeText(remoteClipboard).catch(() => setError('Copy was blocked.'))}
          disabled={!remoteClipboard}
        >
          Copy text
        </button>
        {role === 'host' ? (
          <button type="button" className="btn btn-secondary btn-small" onClick={() => void run(shareClipboard)}>
            Send my clipboard
          </button>
        ) : (
          <button type="button" className="btn btn-secondary btn-small" onClick={requestClipboard}>
            Read device clipboard
          </button>
        )}
      </div>

      <div className="subpanel">
        <h4>Push text to the other device</h4>
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} placeholder="Paste text here…" />
        <button
          type="button"
          className="btn btn-primary btn-small"
          disabled={!text}
          onClick={() => void run(async () => {
            await pushClipboard(text);
            setText('');
          })}
        >
          Send text
        </button>
      </div>
      {error && <p className="inline-error">{error}</p>}
    </div>
  );
}

function ActionsPanel() {
  const { role, caps, sendAction } = useConnection();
  const [url, setUrl] = useState('https://');
  const [note, setNote] = useState('Hello from the other device');
  const [result, setResult] = useState<string | null>(null);

  if (role === 'host') {
    return (
      <div className="panel-body">
        <Empty
          title="Remote actions run here"
          text="When the controller opens a link, shows a notification, vibrates the device or toggles fullscreen, it happens on this device."
        />
      </div>
    );
  }

  if (!caps.actions) {
    return (
      <div className="panel-body">
        <Empty title="Remote actions not granted" text="The sharing device did not grant action access." />
      </div>
    );
  }

  async function run(name: RemoteActionName, value?: string) {
    const outcome = await sendAction(name, value);
    setResult(`${name}: ${outcome.message ?? (outcome.ok ? 'done' : 'failed')}`);
  }

  return (
    <div className="panel-body">
      <h3>Run something on the device</h3>
      <div className="subpanel">
        <label className="field">
          <span>Open a link</span>
          <input value={url} onChange={(event) => setUrl(event.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => void run('open-url', url)}>
          Open on device
        </button>
      </div>
      <div className="subpanel">
        <label className="field">
          <span>Notification text</span>
          <input value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => void run('notify', note)}>
          Show notification
        </button>
      </div>
      <div className="subpanel">
        <h4>Device controls</h4>
        <div className="row wrap">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void run('vibrate')}>
            Vibrate
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void run('fullscreen')}>
            Toggle fullscreen
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void run('wake-lock')}>
            Keep screen awake
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void run('clipboard-write', note)}>
            Copy text on device
          </button>
        </div>
      </div>
      {result && <p className="fineprint">{result}</p>}
    </div>
  );
}

function DevicePanel() {
  const { remoteDevice, role, latency, peerState } = useConnection();
  if (!remoteDevice) {
    return (
      <div className="panel-body">
        <Empty title="Waiting for device details" text="The other device shares its platform once connected." />
      </div>
    );
  }
  return (
    <div className="panel-body">
      <h3>{role === 'host' ? 'Connected device' : 'Sharing device'}</h3>
      <div className="stat-grid">
        <Stat label="Name" value={remoteDevice.name} />
        <Stat label="Platform" value={remoteDevice.platform} />
        <Stat label="Browser" value={remoteDevice.browser} />
        <Stat label="Screen" value={remoteDevice.screen} />
        <Stat label="Viewport" value={remoteDevice.viewport ?? '—'} />
        <Stat label="Language" value={remoteDevice.language} />
        <Stat label="Timezone" value={remoteDevice.timezone} />
        <Stat
          label="Battery"
          value={remoteDevice.battery ? `${remoteDevice.battery.level}%${remoteDevice.battery.charging ? ' ⚡' : ''}` : '—'}
        />
        <Stat
          label="Network"
          value={remoteDevice.network?.effectiveType ? `${remoteDevice.network.effectiveType} · ${remoteDevice.network.downlink ?? '?'} Mbps` : '—'}
        />
        <Stat label="CPU cores" value={remoteDevice.cores ?? '—'} />
        <Stat label="Touch" value={remoteDevice.touch ? 'Yes' : 'No'} />
        <Stat
          label="Storage"
          value={
            remoteDevice.storage
              ? `${formatBytes(remoteDevice.storage.usage)} / ${formatBytes(remoteDevice.storage.quota)}`
              : '—'
          }
        />
      </div>
      <p className="fineprint">
        Link: {peerState} · round trip {latency !== null ? `${latency} ms` : '—'}
      </p>
    </div>
  );
}

function LogPanel() {
  const { activity } = useConnection();
  if (activity.length === 0) {
    return (
      <div className="panel-body">
        <Empty title="Nothing logged yet" text="Session events appear here as they happen." />
      </div>
    );
  }
  return (
    <div className="panel-body">
      <ul className="log-list">
        {activity.map((entry) => (
          <li key={entry.id} className={`log-${entry.tone}`}>
            <time>{new Date(entry.at).toLocaleTimeString()}</time>
            <span>{entry.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Panel({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<Tab>('access');
  return (
    <aside className="side-panel">
      <TabBar tabs={TABS} active={tab} onChange={setTab} />
      <div className="panel-scroll">
        {tab === 'access' && <AccessPanel />}
        {tab === 'chat' && <ChatPanel />}
        {tab === 'files' && <FilesPanel />}
        {tab === 'clipboard' && <ClipboardPanel />}
        {tab === 'actions' && <ActionsPanel />}
        {tab === 'device' && <DevicePanel />}
        {tab === 'log' && <LogPanel />}
      </div>
      {children}
    </aside>
  );
}

function HostConsole({ onEnd }: { onEnd: () => void }) {
  return (
    <div className="session">
      <SessionHeader role="host" onEnd={onEnd} />
      <main className="session-main">
        <HostStage />
        <Panel>
          <p className="fineprint panel-footer">
            Approve only what the other device needs. Ending the session stops every track immediately.
          </p>
        </Panel>
      </main>
    </div>
  );
}

function GuestConsole({ onEnd }: { onEnd: () => void }) {
  return (
    <div className="session">
      <SessionHeader role="guest" onEnd={onEnd} />
      <main className="session-main">
        <GuestStage />
        <Panel>
          <p className="fineprint panel-footer">
            Actions run on the sharing device with the permissions it granted. Revoke by ending the session.
          </p>
        </Panel>
      </main>
    </div>
  );
}
