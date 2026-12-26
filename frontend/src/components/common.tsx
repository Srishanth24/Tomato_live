import { AlertCircle, PackageOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError, type Status } from '../api';
export const statusText: Record<Status, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  READY: 'Ready',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled'
};
export function Badge({ value }: { value: string }) {
  const tone = ['DELIVERED', 'SUCCEEDED', 'ONLINE', 'Live'].includes(value)
    ? 'green'
    : ['CANCELLED', 'FAILED', 'OFFLINE', 'Disconnected'].includes(value)
      ? 'red'
      : ['PLACED', 'PENDING', 'Connecting', 'Reconnecting'].includes(value)
        ? 'amber'
        : 'neutral';
  return (
    <span className={'badge ' + tone}>
      <span />
      {statusText[value as Status] ||
        { SUCCEEDED: 'Paid', PENDING: 'Pending', FAILED: 'Failed', ONLINE: 'Online', OFFLINE: 'Offline' }[
          value
        ] ||
        value}
    </span>
  );
}
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      <AlertCircle size={17} />
      <div>
        {error instanceof Error ? error.message : 'Something went wrong.'}
        {error instanceof ApiError && error.status >= 500 && (
          <div>
            HTTP {error.status} · {error.code}
            {error.requestId ? ' · Request ' + error.requestId : ''}
          </div>
        )}
        {error instanceof ApiError && error.status === 429 && error.retryAfterMs > 0 && (
          <div>Retry in about {Math.ceil(error.retryAfterMs / 1000)} seconds.</div>
        )}
      </div>
    </div>
  );
}
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <PackageOpen size={23} />
      </span>
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function SectionHead({
  title,
  detail,
  action
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {detail && <p>{detail}</p>}
      </div>
      {action}
    </div>
  );
}
export function PageHead({
  title,
  description,
  children
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children}
    </header>
  );
}
export const amount = (value: string | number) =>
  Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const date = (value: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
