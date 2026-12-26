import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type Actor, type OrderInput } from '../api';
import { Badge, ErrorNotice, SectionHead } from '../components/common';
import { Button } from '../components/ui/primitives';

export function CapacityProbe({
  customer,
  kitchen,
  rider,
  body,
  firstAssigned,
  order,
  onOrder
}: {
  customer: Actor;
  kitchen: Actor;
  rider: Actor;
  body: OrderInput;
  firstAssigned: boolean;
  order: string | null;
  onOrder: (order: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [result, setResult] = useState('');
  const snapshot = useQuery({
    queryKey: ['capacity-probe', order],
    enabled: !!order,
    queryFn: async ({ signal }) => {
      const [detail, offers, assignments] = await Promise.all([
        api.detail(customer.token, order!, signal),
        api.myOffers(rider.token, signal),
        api.riderOrders(rider.token, 'active', undefined, signal)
      ]);
      return { detail, assignments, offer: offers.find((item) => item.order_id === order) };
    },
    refetchInterval: (query) => (query.state.data?.detail.rider ? false : 2500)
  });

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.create(customer.token, body, 'demo-capacity:' + customer.id);
      const detail = await api.detail(customer.token, next.id);
      if (detail.paymentStatus === 'PENDING') await api.payDemo(customer.token, next.id);
      if (detail.status === 'PLACED') await api.status(kitchen.token, next.id, 'ACCEPTED');
      if (['PLACED', 'ACCEPTED'].includes(detail.status)) await api.status(kitchen.token, next.id, 'READY');
      onOrder(next.id);
      setResult('The second real order reached READY.');
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    if (!snapshot.data?.offer) return;
    setBusy(true);
    setError(null);
    try {
      const accepted = await api.accept(rider.token, rider.id, snapshot.data.offer.offer_id);
      setResult('The API assigned order ' + accepted.order.id + ' after a slot became free.');
    } catch (failure) {
      setError(failure);
    } finally {
      await snapshot.refetch();
      setBusy(false);
    }
  }

  const current = snapshot.data;
  return (
    <section className="demo-feature-panel form-stack">
      <SectionHead
        title="One-slot capacity check"
        detail="Keep Rider 2’s pings off. The second order should wait while Rider 1 has an active assignment."
      />
      <ErrorNotice error={error || snapshot.error} />
      {!order && (
        <Button disabled={!firstAssigned || busy} onClick={() => void submit()}>
          Try a second order at capacity
        </Button>
      )}
      {current && (
        <>
          <p>
            Second order <Badge value={current.detail.status} /> · Rider 1 active load{' '}
            {current.assignments.length}/{rider.capacity}
          </p>
          <p>
            {current.detail.rider
              ? 'Second assignment confirmed'
              : current.offer
                ? 'Offer observed after capacity became available'
                : current.assignments.length === rider.capacity
                  ? 'No offer or assignment while Rider 1 is full'
                  : 'Waiting for the dispatch worker'}
          </p>
          {current.offer && (
            <Button disabled={busy} onClick={() => void accept()}>
              Accept capacity order offer
            </Button>
          )}
        </>
      )}
      {result && <p role="status">{result}</p>}
    </section>
  );
}
