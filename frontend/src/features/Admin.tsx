import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { ErrorNotice, Empty, Field, PageHead, SectionHead, date } from '../components/common';
import { Button, Card, Input } from '../components/ui/primitives';

export function AdminPage({ token }: { token: string }) {
  const overview = useQuery({
    queryKey: ['admin-overview', token],
    queryFn: ({ signal }) => api.overview(token, signal),
    refetchInterval: 10000
  });
  const [role, setRole] = useState<'RESTAURANT' | 'RIDER'>('RESTAURANT');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [notice, setNotice] = useState('');
  const total = Object.values(overview.data?.orderCounts ?? {}).reduce((sum, count) => sum + count, 0);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await action();
      await overview.refetch();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  function provision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const base = {
      role,
      name: fields.get('name'),
      email: fields.get('email'),
      password: fields.get('password')
    };
    const details =
      role === 'RESTAURANT'
        ? {
            restaurantName: fields.get('restaurantName'),
            latitude: Number(fields.get('latitude')),
            longitude: Number(fields.get('longitude'))
          }
        : { capacity: Number(fields.get('capacity')) };
    void perform(async () => {
      await api.provision(token, { ...base, ...details });
      form.reset();
      setNotice('Operational profile created.');
    });
  }
  return (
    <>
      <PageHead
        title="Operations"
        description="Review dispatch escalations and provision approved staff profiles."
      />
      <ErrorNotice error={overview.error || error} />
      {notice && <p role="status">{notice}</p>}
      {overview.data && (
        <dl className="operations-stats">
          <div>
            <dt>Total orders</dt>
            <dd>{total}</dd>
          </div>
          <div>
            <dt>Active deliveries</dt>
            <dd>{overview.data.activeDeliveries}</dd>
          </div>
          <div>
            <dt>Available riders</dt>
            <dd>{overview.data.availableRiders}</dd>
          </div>
          <div>
            <dt>Occupied / available rider slots</dt>
            <dd>
              {overview.data.occupiedRiderSlots} / {overview.data.availableRiderSlots}
            </dd>
          </div>
          <div>
            <dt>Unassigned READY</dt>
            <dd>{overview.data.unassignedReady}</dd>
          </div>
          <div>
            <dt>Exhausted READY</dt>
            <dd>{overview.data.exhaustedReady}</dd>
          </div>
        </dl>
      )}
      <div className="workspace-grid">
        <Card>
          <SectionHead title="Dispatch overview" />
          {overview.isPending && <p role="status">Loading operations…</p>}
          {overview.data && (
            <>
              <ul className="distribution" aria-label="Order status distribution">
                {Object.entries(overview.data.orderCounts).map(([status, count]) => (
                  <li key={status}>
                    <span>{status.replaceAll('_', ' ')}</span>
                    <meter min={0} max={Math.max(total, 1)} value={count} aria-label={status + ' orders'} />
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
              {!overview.data.dispatchEscalations.length && (
                <Empty title="No dispatch escalations">Exhausted orders will appear here.</Empty>
              )}
              {overview.data.dispatchEscalations.map((order) => (
                <div className="order-item" key={order.id}>
                  <div>
                    <strong>#{order.id.slice(-8)}</strong>
                    <p>
                      {order.dispatchExhaustionReason.replaceAll('_', ' ').toLowerCase()} ·{' '}
                      {date(order.dispatchExhaustedAt)}
                    </p>
                  </div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        await api.retryDispatch(token, order.id);
                        setNotice('Dispatch retry queued.');
                      })
                    }
                  >
                    Retry dispatch
                  </Button>
                </div>
              ))}
            </>
          )}
        </Card>
        <Card>
          <SectionHead title="Provision profile" />
          <form className="form-stack" onSubmit={provision}>
            <Field label="Role">
              <select
                value={role}
                onChange={(event) => setRole(event.target.value === 'RIDER' ? 'RIDER' : 'RESTAURANT')}
              >
                <option value="RESTAURANT">Restaurant</option>
                <option value="RIDER">Rider</option>
              </select>
            </Field>
            <Field label="Account name">
              <Input name="name" required maxLength={120} />
            </Field>
            <Field label="Email address">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Initial password">
              <Input name="password" type="password" autoComplete="new-password" required minLength={8} />
            </Field>
            {role === 'RESTAURANT' ? (
              <>
                <Field label="Restaurant name">
                  <Input name="restaurantName" required maxLength={120} />
                </Field>
                <div className="form-grid">
                  <Field label="Latitude">
                    <Input
                      name="latitude"
                      type="number"
                      step="any"
                      min={-85.05112878}
                      max={85.05112878}
                      required
                    />
                  </Field>
                  <Field label="Longitude">
                    <Input name="longitude" type="number" step="any" min={-180} max={180} required />
                  </Field>
                </div>
              </>
            ) : (
              <Field label="Capacity">
                <Input name="capacity" type="number" min={1} max={10} step={1} defaultValue={1} required />
              </Field>
            )}
            <Button type="submit" disabled={busy}>
              Create approved profile
            </Button>
          </form>
        </Card>
      </div>
    </>
  );
}
