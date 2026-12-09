import { useEffect, useState } from 'react';
import { navigate } from '../App';
import { Badge, Brand, CopyField, QrImage, Spinner, Toggle, useCountdown } from '../components/ui';
import { groupToken } from '../lib/device';
import { CAPABILITY_LIST, grantedCount, mergeCapabilities, type Capabilities } from '../lib/protocol';
import { useConnection } from '../state/ConnectionProvider';

const FEATURES = [
  { title: 'Live screen', text: 'Watch the other phone or laptop screen in real time, at up to 60 fps.' },
  { title: 'Remote control', text: 'Tap, scroll and type on the shared screen from your own device.' },
  { title: 'Any file', text: 'Browse a folder you approve, pull files down, push files back up.' },
  { title: 'Clipboard bridge', text: 'Move copied text between devices in either direction.' },
  { title: 'Camera & mic', text: 'Switch the live feed to the camera, or talk back through the speaker.' },
  { title: 'Remote actions', text: 'Open links, show notifications, vibrate, go fullscreen, keep awake.' },
];

export function Home() {
  const {
    phase,
    token,
    shareUrl,
    expiresAt,
    error,
    pendingGuest,
    caps,
    createRoom,
    approve,
    deny,
    endSession,
    reset,
  } = useConnection();
  const [code, setCode] = useState('');
  const [granted, setGranted] = useState<Capabilities>(caps);
  const countdown = useCountdown(expiresAt);

  useEffect(() => {
    if (pendingGuest) setGranted(mergeCapabilities(pendingGuest.caps));
  }, [pendingGuest]);

  function openCode() {
    const clean = code.trim();
    if (!clean) return;
    navigate(`/join?token=${encodeURIComponent(clean)}`);
  }

  const active = phase !== 'idle';

  return (
    <div className="page">
      <header className="topbar">
        <Brand />
        <div className="topbar-actions">
          {phase === 'connected' ? (
            <>
              <Badge tone="good">Session live</Badge>
              <button type="button" className="btn btn-ghost" onClick={() => navigate('/session')}>
                Open console
              </button>
            </>
          ) : (
            <span className="topbar-note">Peer-to-peer · end-to-end encrypted</span>
          )}
        </div>
      </header>

      <main className="home">
        <section className="hero">
          <span className="eyebrow">
            <span className="dot" /> Two devices. One secure connection.
          </span>
          <h1>
            Your other device,
            <br />
            <span className="gradient-text">in your hands.</span>
          </h1>
          <p>
            Connect a phone to a phone or laptop with a QR code. Approve exactly what the other side may
            see, then watch the screen, control it, move files, sync the clipboard and reach the camera —
            all over an encrypted peer-to-peer link.
          </p>
          <div className="hero-badges">
            <Badge tone="info">WebRTC encrypted</Badge>
            <Badge>No account</Badge>
            <Badge>Approval required</Badge>
            <Badge>Revoke anytime</Badge>
          </div>
        </section>

        {!active && (
          <section className="pair-grid">
            <div className="card card-accent">
              <h2>Share this device</h2>
              <p className="muted">
                Create a one-time pairing link. Scan the QR from the other device, then approve what it
                may access.
              </p>
              <button type="button" className="btn btn-primary btn-wide" onClick={() => void createRoom()}>
                Create pairing link
              </button>
              <span className="fineprint">Links expire after 30 minutes and work once.</span>
            </div>
            <div className="card">
              <h2>Connect to a device</h2>
              <p className="muted">Paste the pairing code or token you were given.</p>
              <label className="field">
                <span>Pairing code</span>
                <input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') openCode();
                  }}
                  placeholder="e.g. 8QK3 MZP1 4TVN"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <button type="button" className="btn btn-secondary btn-wide" onClick={openCode} disabled={!code.trim()}>
                Request access
              </button>
              <span className="fineprint">The other device must approve your request.</span>
            </div>
          </section>
        )}

        {phase === 'starting' && (
          <section className="card state-card">
            <Spinner label="Preparing a secure pairing link…" />
          </section>
        )}

        {phase === 'waiting' && token && shareUrl && (
          <section className="card pair-live">
            <div className="pair-live-head">
              <div>
                <h2>Scan to connect</h2>
                <p className="muted">
                  Point the other device camera at this code, or share the link below.
                </p>
              </div>
              <div className="pair-live-meta">
                <span className="pill-label">Expires in</span>
                <span className="pill-value">{countdown}</span>
              </div>
            </div>
            <div className="pair-live-body">
              <QrImage value={shareUrl} />
              <div className="pair-live-details">
                <div className="token-block">
                  <span className="pill-label">Pairing code</span>
                  <code>{groupToken(token)}</code>
                </div>
                <CopyField value={shareUrl} />
                <div className="row">
                  <Spinner label="Waiting for a device to connect…" />
                </div>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => reset()}>
                  Cancel link
                </button>
              </div>
            </div>
          </section>
        )}

        {phase === 'approving' && pendingGuest && (
          <section className="card approval-card">
            <div className="approval-head">
              <div>
                <Badge tone="warn">Access request</Badge>
                <h2>{pendingGuest.device.name ?? 'A device'} wants to connect</h2>
                <p className="muted">
                  {[pendingGuest.device.platform, pendingGuest.device.browser, pendingGuest.device.screen]
                    .filter(Boolean)
                    .join(' · ') || 'Unknown device'}
                </p>
              </div>
              <div className="approval-count">
                <strong>{grantedCount(granted)}</strong>
                <span>of {CAPABILITY_LIST.length} granted</span>
              </div>
            </div>
            <div className="toggle-grid">
              {CAPABILITY_LIST.map((meta) => (
                <Toggle
                  key={meta.key}
                  label={meta.label}
                  detail={meta.detail}
                  checked={granted[meta.key]}
                  onChange={(next) => setGranted((prev) => ({ ...prev, [meta.key]: next }))}
                />
              ))}
            </div>
            <div className="approval-actions">
              <button type="button" className="btn btn-ghost" onClick={deny}>
                Deny
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void approve(granted)}>
                Approve selected access
              </button>
            </div>
            <p className="fineprint">
              Nothing is shared before you approve. You can end the session at any time.
            </p>
          </section>
        )}

        {phase === 'connecting' && (
          <section className="card state-card">
            <Spinner label="Establishing the encrypted peer connection…" />
          </section>
        )}

        {phase === 'connected' && (
          <section className="card state-card">
            <Badge tone="good">Connected</Badge>
            <h2>Session is live</h2>
            <p className="muted">Open the console to share your screen, files and more.</p>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => navigate('/session')}>
                Open console
              </button>
              <button type="button" className="btn btn-ghost" onClick={endSession}>
                End session
              </button>
            </div>
          </section>
        )}

        {phase === 'ended' && (
          <section className="card state-card">
            <Badge tone="warn">Session ended</Badge>
            <h2>The connection is closed</h2>
            <p className="muted">All media tracks were stopped and permissions were released.</p>
            <button type="button" className="btn btn-primary" onClick={() => reset()}>
              Start again
            </button>
          </section>
        )}

        {phase === 'error' && (
          <section className="card state-card state-error">
            <Badge tone="danger">Connection problem</Badge>
            <h2>Could not complete the pairing</h2>
            <p className="muted">{error ?? 'Please try again.'}</p>
            <button type="button" className="btn btn-primary" onClick={() => reset()}>
              Try again
            </button>
          </section>
        )}

        <section className="feature-grid">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature">
              <h3>{feature.title}</h3>
              <p>{feature.text}</p>
            </article>
          ))}
        </section>

        <section className="how">
          <h2>How it works</h2>
          <ol>
            <li>
              <strong>Pair.</strong> The sharing device creates a one-time link and shows a QR code.
            </li>
            <li>
              <strong>Approve.</strong> The other device requests access; you pick which capabilities to grant.
            </li>
            <li>
              <strong>Access.</strong> Both devices open an encrypted WebRTC session — screen, control, files,
              clipboard, camera, mic and remote actions.
            </li>
            <li>
              <strong>Revoke.</strong> End the session and every track, permission and shared folder is released.
            </li>
          </ol>
          <p className="fineprint">
            Screen and microphone capture need a secure (https) origin. Folder browsing needs Chrome or Edge
            on desktop. The browser always asks you to confirm screen capture.
          </p>
        </section>
      </main>

      <footer className="footer">
        <span>PHONE CONNECT · peer-to-peer remote access</span>
        <span>Nothing is stored on the server. Signaling only introduces the two devices.</span>
      </footer>
    </div>
  );
}
