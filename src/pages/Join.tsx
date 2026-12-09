import { useState } from 'react';
import { navigate } from '../App';
import { Badge, Brand, Spinner, Toggle } from '../components/ui';
import {
  ALL_CAPABILITIES,
  CAPABILITY_LIST,
  grantedCount,
  type Capabilities,
} from '../lib/protocol';
import { useConnection } from '../state/ConnectionProvider';

export function Join() {
  const initial = new URLSearchParams(window.location.search).get('token') ?? '';
  const { phase, join, error, reset, requested } = useConnection();
  const [token, setToken] = useState(initial);
  const [wanted, setWanted] = useState<Capabilities>(ALL_CAPABILITIES);

  function request() {
    const clean = token.trim();
    if (!clean) return;
    void join(clean, wanted);
  }

  const busy = phase === 'starting' || phase === 'awaiting-approval' || phase === 'connecting';

  return (
    <div className="page">
      <header className="topbar">
        <button type="button" className="brand-button" onClick={() => navigate('/')}>
          <Brand />
        </button>
        <Badge tone="info">Secure pairing</Badge>
      </header>

      <main className="join">
        <section className="card join-card">
          {phase === 'idle' || phase === 'starting' ? (
            <>
              <span className="eyebrow">
                <span className="dot" /> Join a device
              </span>
              <h1>Request access</h1>
              <p className="muted">
                Ask the sharing device for access. It will review exactly what you are asking for and
                approve or deny the request.
              </p>

              <label className="field">
                <span>Pairing token</span>
                <input
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder="Paste the token from the pairing link"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>

              <div className="join-caps">
                <div className="join-caps-head">
                  <strong>What you are requesting</strong>
                  <span className="muted">
                    {grantedCount(wanted)} of {CAPABILITY_LIST.length}
                  </span>
                </div>
                {CAPABILITY_LIST.map((meta) => (
                  <Toggle
                    key={meta.key}
                    label={meta.label}
                    detail={meta.detail}
                    checked={wanted[meta.key]}
                    onChange={(next) => setWanted((prev) => ({ ...prev, [meta.key]: next }))}
                  />
                ))}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-wide"
                onClick={request}
                disabled={!token.trim() || phase === 'starting'}
              >
                {phase === 'starting' ? 'Sending request…' : 'Request access'}
              </button>
              <p className="fineprint">
                A one-time token can only be used while the sharing device is waiting. Nothing is shared
                until it approves.
              </p>
            </>
          ) : null}

          {phase === 'awaiting-approval' && (
            <>
              <Badge tone="warn">Waiting for approval</Badge>
              <h1>Request sent</h1>
              <p className="muted">
                Check the other device. It must approve your request before the encrypted session opens.
              </p>
              <Spinner label="Waiting for the device to approve…" />
              <div className="summary">
                {CAPABILITY_LIST.filter((meta) => requested[meta.key]).map((meta) => (
                  <span key={meta.key} className="chip">
                    {meta.label}
                  </span>
                ))}
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => reset()}>
                Cancel request
              </button>
            </>
          )}

          {phase === 'connecting' && (
            <>
              <Badge tone="good">Approved</Badge>
              <h1>Connecting</h1>
              <Spinner label="Opening the encrypted peer session…" />
            </>
          )}

          {(phase === 'error' || phase === 'ended') && (
            <>
              <Badge tone={phase === 'error' ? 'danger' : 'warn'}>
                {phase === 'error' ? 'Request failed' : 'Session ended'}
              </Badge>
              <h1>{phase === 'error' ? 'Access not granted' : 'Connection closed'}</h1>
              <p className="muted">
                {phase === 'error'
                  ? error ?? 'The device denied the request or the link expired.'
                  : 'The session was closed. You can request access again with a new token.'}
              </p>
              <div className="row">
                <button type="button" className="btn btn-primary" onClick={() => reset()}>
                  Try another token
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
                  Back home
                </button>
              </div>
            </>
          )}
        </section>

        {busy && (
          <aside className="card join-aside">
            <h2>While you wait</h2>
            <ul className="ticks">
              <li>The sharing device sees your platform, browser and screen size.</li>
              <li>You can end the session from the console at any time.</li>
              <li>Screen and camera streams never touch the server.</li>
            </ul>
          </aside>
        )}
      </main>
    </div>
  );
}
