import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, MapPin, Package, Radio, Route } from 'lucide-react';
import { api, type Session } from '../api';
import { Button, Input } from '../components/ui/primitives';
import { ErrorNotice, Field } from '../components/common';

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-icon">
        <Route size={23} />
      </span>
      <span>
        tomato<span className="brand-live">live</span>
        <small>DELIVERY WORKSPACE</small>
      </span>
    </div>
  );
}
export function Auth({ onLogin, demo }: { onLogin: (session: Session) => void; demo?: () => void }) {
  const [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false),
    [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email')).trim(),
      password = String(form.get('password'));
    setError(null);
    setNotice('');
    if (new TextEncoder().encode(password).length > 72) {
      setError(new Error('Use a password of at most 72 bytes.'));
      return;
    }
    setBusy(true);
    try {
      if (register) {
        await api.signup({ name: String(form.get('name')).trim(), email, password });
        setRegister(false);
        setNotice('Registration received. Sign in to continue.');
        return;
      }
      onLogin(await api.login({ email, password }));
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-panel">
        <a href="/" aria-label="Tomato Live home">
          <Brand />
        </a>
        <div className="auth-inner">
          <h1>{register ? 'Create an account' : 'Welcome back.'}</h1>
          <p>
            {register
              ? 'Set up your customer account to place and track orders.'
              : 'Sign in to manage your deliveries in one place.'}
          </p>
          <form onSubmit={submit}>
            {register && (
              <Field label="Full name">
                <Input name="name" required maxLength={120} autoComplete="name" placeholder="Your name" />
              </Field>
            )}
            <Field label="Email address">
              <Input name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
            </Field>
            <Field label="Password">
              <span className="password-wrap">
                <Input
                  name="password"
                  type={show ? 'text' : 'password'}
                  required
                  minLength={register ? 8 : 1}
                  autoComplete={register ? 'new-password' : 'current-password'}
                  placeholder={register ? 'At least 8 characters' : 'Enter your password'}
                />
                <button
                  type="button"
                  aria-label={show ? 'Hide password' : 'Show password'}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </Field>
            <ErrorNotice error={error} />
            {notice && (
              <p className="success" role="status">
                {notice}
              </p>
            )}
            <Button disabled={busy} type="submit">
              {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
              <ArrowRight size={17} />
            </Button>
          </form>
          <p className="auth-switch">
            {register ? 'Already registered?' : 'New to Tomato Live?'}{' '}
            <button
              onClick={() => {
                setRegister(!register);
                setError(null);
                setNotice('');
              }}
              disabled={busy}
            >
              {register ? 'Sign in' : 'Create an account'}
            </button>
          </p>
          {demo && (
            <Button variant="outline" onClick={demo}>
              Open Demo Lab <ArrowRight size={16} />
            </Button>
          )}
        </div>
      </section>
      <section className="auth-art">
        <div className="art-grid" aria-hidden="true">
          <div className="art-route" />
          <span className="art-node node-a">
            <Package size={34} />
          </span>
          <span className="art-node node-b">
            <Radio size={31} />
          </span>
          <span className="art-node node-c">
            <MapPin size={40} />
          </span>
        </div>
        <div className="art-caption">
          <h2>
            Every delivery,
            <br />
            in view.
          </h2>
          <p>Orders, dispatch and live tracking in one workspace.</p>
        </div>
      </section>
    </main>
  );
}
