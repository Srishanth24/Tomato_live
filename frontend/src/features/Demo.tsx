import { useEffect, useState, useRef } from 'react';
import { FlaskConical } from 'lucide-react';
import { api, ApiError, expiry, readStorage, saveStorage, type Actors } from '../api';
import { ErrorNotice, PageHead, SectionHead } from '../components/common';
import { Button, Card } from '../components/ui/primitives';
import { OrderForm, Support, Tracking } from './Customer';
import { Restaurant, Rider } from './Operations';

const prefix = 'tomato.demo.';
const near = { latitude: 17.385, longitude: 78.4867 };
function activeActors() {
  const stored = readStorage<Actors>(prefix + 'actors');
  return stored &&
    [...stored.customers, ...stored.restaurants, ...stored.riders].every(
      (actor) => expiry(actor.token) > Date.now()
    )
    ? stored
    : null;
}
export function Demo() {
  const [actors, setActors] = useState(activeActors),
    [order, setOrder] = useState(() => (activeActors() ? readStorage<string>(prefix + 'order') : null));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();

  const identity = useRef(actors);
  identity.current = actors;
  const [step, setStep] = useState('customer');
  const [until, setUntil] = useState(() => readStorage<number>(prefix + 'cooldown') || 0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (actors && !activeActors()) {
        setActors(null);
        setOrder(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [actors]);
  async function provision() {
    if (busy || Date.now() < until) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.actors();
      saveStorage(prefix + 'actors', result);
      saveStorage(prefix + 'order', null);
      const cooldown = Date.now() + 300000;
      saveStorage(prefix + 'cooldown', cooldown);
      setUntil(cooldown);
      setOrder(null);
      setActors(result);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 429) {
        const cooldown = Date.now() + (reason.retryAfterMs || 300000);
        saveStorage(prefix + 'cooldown', cooldown);
        setUntil(cooldown);
      }
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const rejected = (event: Event) => {
      const current = identity.current;
      if (
        current &&
        [...current.customers, ...current.restaurants, ...current.riders].some(
          (actor) => actor.token === (event as CustomEvent<string>).detail
        )
      ) {
        saveStorage(prefix + 'actors', null);
        saveStorage(prefix + 'order', null);
        setActors(null);
        setOrder(null);
        setError(new Error('The demo session expired. Provision new actors when available.'));
      }
    };
    window.addEventListener('tomato:expired', rejected);
    return () => window.removeEventListener('tomato:expired', rejected);
  }, []);
  const customer = actors?.customers[0],
    restaurant = actors?.restaurants[0],
    rider = actors?.riders[0];
  return (
    <>
      <PageHead title="Demo Lab" description="Walk through a real order on an isolated assessment backend." />
      {!customer || !restaurant || !rider ? (
        <Card className="demo-start">
          <SectionHead
            title="Provision demo actors"
            detail="Creates one customer, one restaurant and one rider. Actor tokens stay in this tab."
            action={
              <span className="section-icon">
                <FlaskConical size={21} />
              </span>
            }
          />
          <ErrorNotice error={error} />
          <Button disabled={busy || now < until} onClick={() => void provision()}>
            {busy
              ? 'Provisioning…'
              : now < until
                ? 'Provision again in ' + Math.ceil((until - now) / 1000) + 's'
                : 'Provision actors'}
          </Button>
        </Card>
      ) : (
        <div className="demo-layout">
          <Card>
            <SectionHead title="Delivery walkthrough" detail="Each actor uses a separate backend token." />
            <div className="actions demo-tabs">
              {['customer', 'restaurant', 'rider'].map((role) => (
                <Button
                  key={role}
                  variant={step === role ? 'default' : 'outline'}
                  aria-pressed={step === role}
                  onClick={() => setStep(role)}
                >
                  {role[0].toUpperCase() + role.slice(1)}
                </Button>
              ))}
            </div>
            {step === 'customer' && (
              <>
                <OrderForm
                  token={customer.token}
                  scope={customer.id}
                  restaurantId={restaurant.id}
                  initialPoint={{ latitude: 17.39, longitude: 78.49 }}
                  onCreated={(id) => {
                    setOrder(id);
                    saveStorage(prefix + 'order', id);
                  }}
                />
                {order && (
                  <div className="command">
                    <strong>Record payment locally</strong>
                    <p>Run from the backend project folder with the isolated server configuration.</p>
                    <code>node scripts/demo-payment.js {order} &lt;order-total&gt;</code>
                  </div>
                )}
              </>
            )}
            {step === 'restaurant' &&
              (order ? (
                <Restaurant key={order} token={restaurant.token} orderId={order} />
              ) : (
                <p>Create the customer order first.</p>
              ))}
            <div hidden={step !== 'rider'}>
              <Rider token={rider.token} scope={rider.id} actorId={rider.id} demo workPoint={near} />
            </div>
          </Card>
          {order && (
            <div className="tracking-stack">
              <Tracking key={order} token={customer.token} order={order} supportLink={false} />
              <Support key={order + 'support'} token={customer.token} order={order} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
