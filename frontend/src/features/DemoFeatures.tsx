import {
  ShieldCheck,
  Copy,
  Workflow,
  MapPin,
  Radio,
  Timer,
  GitMerge,
  Bike,
  Map,
  CreditCard,
  MessageCircle,
  Gauge
} from 'lucide-react';

export const demoFeatures = [
  {
    id: 'auth',
    name: 'Authentication',
    tab: 'Overview',
    icon: ShieldCheck,
    detail: 'Read three authenticated profiles and try reading the customer order as the rider.'
  },
  {
    id: 'idempotency',
    name: 'Idempotency',
    tab: 'Customer',
    icon: Copy,
    detail: 'Replay the exact checkout payload and key, then compare the two returned order IDs.'
  },
  {
    id: 'state',
    name: 'Order state machine',
    tab: 'Restaurant',
    icon: Workflow,
    detail: 'Try to skip straight from PLACED to READY, then follow the legal lifecycle.'
  },
  {
    id: 'location',
    name: 'Rider locations',
    tab: 'Rider',
    icon: MapPin,
    detail: 'Send real five-second pings, pause them to observe freshness, or take the rider offline.'
  },
  {
    id: 'dispatch',
    name: 'Nearest-rider dispatch',
    tab: 'Rider',
    icon: Radio,
    detail:
      'Start both riders while the food is in preparation, then mark the order READY. Inspect who receives the offer.'
  },
  {
    id: 'expiry',
    name: 'Offer expiry',
    tab: 'Rider',
    icon: Timer,
    detail:
      'Start both riders before READY. Leave the first offer untouched for its server-defined lifetime and test late acceptance.'
  },
  {
    id: 'concurrency',
    name: 'Concurrent acceptance',
    tab: 'Rider',
    icon: GitMerge,
    detail: 'Send two concurrent accepts for one offer and compare the assignment with the idempotent replay.'
  },
  {
    id: 'capacity',
    name: 'Rider capacity',
    tab: 'Rider',
    icon: Bike,
    detail:
      'Use a capacity session. Assign its one-slot rider to the first order, then put a second order into READY.'
  },
  {
    id: 'tracking',
    name: 'Live tracking',
    tab: 'Live Tracking',
    icon: Map,
    detail: 'Follow the owned order stream, location, ETA and timeline.'
  },
  {
    id: 'payments',
    name: 'Mock payments',
    tab: 'Customer',
    icon: CreditCard,
    detail: 'Verify the kitchen payment gate, record a mock event and replay that event.'
  },
  {
    id: 'support',
    name: 'Grounded AI support',
    tab: 'AI Support',
    icon: MessageCircle,
    detail: 'Ask about the selected order and see the source of the actual answer.'
  },
  {
    id: 'rate',
    name: 'Rate limiting',
    tab: 'Engineering',
    icon: Gauge,
    detail:
      'Issue three requests in an independent, per-demo-actor bucket. It allows two per minute and leaves normal routes untouched.'
  }
] as const;

export type Feature = (typeof demoFeatures)[number]['id'];
export const demoTabs = [
  'Overview',
  'Customer',
  'Restaurant',
  'Rider',
  'Live Tracking',
  'AI Support',
  'Engineering'
] as const;
export type DemoTab = (typeof demoTabs)[number];

export function FeatureCards({
  selected,
  select
}: {
  selected: Feature | null;
  select: (feature: Feature) => void;
}) {
  return (
    <div className="feature-grid">
      {demoFeatures.map(({ id, name, icon: Icon, detail }) => (
        <button type="button" key={id} aria-pressed={selected === id} onClick={() => select(id)}>
          <Icon size={19} aria-hidden="true" />
          <strong>{name}</strong>
          <span>{detail}</span>
        </button>
      ))}
    </div>
  );
}
