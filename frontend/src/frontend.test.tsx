// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Auth } from './features/Auth';
import { api, ApiError } from './api';
import { roleLinks } from './App';
import { orderInput, submissionIntent } from './orderIntent';
import { connectTracking, streamParser } from './tracking';
import { Landing } from './features/Landing';
import { FeatureCards } from './features/DemoFeatures';
import { observeDemoRequests, recordDemoRequest } from './demoInspection';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function enveloped(data: unknown, status = 200) {
  return Response.json({ success: true, data }, { status });
}
const user = { id: 'user', role: 'CUSTOMER', name: 'Taylor', email: 't@example.test' };

describe('interactive assessment demo', () => {
  it('shows each feature as a selectable control and retains the selected scenario', () => {
    const select = vi.fn();
    const page = render(<FeatureCards selected={null} select={select} />);
    expect(screen.getAllByRole('button')).toHaveLength(12);
    const capacity = screen.getByRole('button', { name: /^Rider capacity/ });
    fireEvent.click(capacity);
    expect(select).toHaveBeenCalledWith('capacity');
    page.rerender(<FeatureCards selected="capacity" select={select} />);
    expect(capacity.getAttribute('aria-pressed')).toBe('true');
  });
  it('offers the walkthrough only when the assessment server enables it', () => {
    const page = render(
      <MemoryRouter>
        <Landing demoEnabled={false} />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: 'Launch Interactive Demo' })).toBeNull();
    expect(screen.getByText('Verified local benchmark')).toBeTruthy();
    page.rerender(
      <MemoryRouter>
        <Landing demoEnabled />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Launch Interactive Demo' }).getAttribute('href')).toBe('/demo');
  });

  it('only records allowlisted route templates, status and timings in the inspector', () => {
    const log = vi.fn();
    const stop = observeDemoRequests(log);
    try {
      recordDemoRequest('POST', '/auth/login', 200, performance.now());
      recordDemoRequest(
        'POST',
        '/riders/opaque-rider/offers/opaque-offer/accept?token=private',
        409,
        performance.now(),
        { error: { code: 'OFFER_EXPIRED', message: 'private response' }, headers: { cookie: 'private' } }
      );
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith({
        method: 'POST',
        endpoint: '/api/riders/:id/offers/:offerId/accept',
        status: 409,
        durationMs: expect.any(Number),
        data: { errorCode: 'OFFER_EXPIRED' }
      });
    } finally {
      stop();
    }
    recordDemoRequest('GET', '/orders/opaque-order', 200, performance.now());
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('requests mock payment without sending an amount or signature', async () => {
    const fetcher = vi.fn().mockResolvedValue(enveloped({ processed: true }));
    vi.stubGlobal('fetch', fetcher);
    expect(await api.payDemo('customer-token', 'order/id')).toEqual({ processed: true });
    expect(fetcher.mock.calls[0][0]).toBe('/api/demo/orders/order%2Fid/payment');
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer customer-token' },
      body: undefined
    });
  });
});

describe('authentication and role navigation', () => {
  it('renders the login response and passes the real session shape to the app', async () => {
    const session = { accessToken: 'token', tokenType: 'Bearer', user };
    const fetcher = vi.fn().mockResolvedValue(enveloped(session));
    vi.stubGlobal('fetch', fetcher);
    const login = vi.fn();
    render(<Auth onLogin={login} />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'order-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(login).toHaveBeenCalledWith(session));
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/login');
  });
  it('registers a customer without a role field and returns to sign in', async () => {
    const fetcher = vi.fn().mockResolvedValue(enveloped({ accepted: true }, 202));
    vi.stubGlobal('fetch', fetcher);
    render(<Auth onLogin={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Taylor' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'order-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Registration received. Sign in to continue.')).toBeTruthy();
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/signup');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      name: 'Taylor',
      email: user.email,
      password: 'order-pass'
    });
  });
  it('limits navigation to authenticated role features', () => {
    expect(roleLinks('CUSTOMER').map((link) => link.label)).toEqual(['Orders', 'Live tracking', 'Support']);
    expect(roleLinks('RESTAURANT').map((link) => link.label)).toEqual(['Kitchen workflow']);
    expect(roleLinks('RIDER').map((link) => link.label)).toEqual(['Rider workspace']);
  });
});
describe('API contracts', () => {
  it('validates the backend precision, paired coordinates and bounds', () => {
    expect(() => orderInput('rest', '0', '17', '78')).toThrow();
    expect(() => orderInput('rest', '1.001', '17', '78')).toThrow();
    expect(() => orderInput('rest', '5', '', '78')).toThrow();
    expect(() => orderInput('rest', '5', '89', '78')).toThrow();
    expect(orderInput(' rest ', '5.10', '17', '78')).toEqual({
      restaurantId: 'rest',
      total: 5.1,
      deliveryLatitude: 17,
      deliveryLongitude: 78
    });
  });
  it('reuses the idempotency key when retrying an uncertain outcome', async () => {
    const input = orderInput('rest', '5', '17', '78');
    const intent = submissionIntent(input, null, () => 'one-intent');
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(enveloped({ id: 'order', status: 'PLACED', total: 5 }, 200));
    vi.stubGlobal('fetch', fetcher);
    await expect(api.create('token', input, intent.key)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await expect(api.create('token', input, submissionIntent(input, intent).key)).resolves.toMatchObject({
      id: 'order',
      total: 5
    });
    expect(fetcher.mock.calls.map((call) => call[1].headers['Idempotency-Key'])).toEqual([
      'one-intent',
      'one-intent'
    ]);
    expect(submissionIntent({ ...input, total: 6 }, intent, () => 'other').key).toBe('other');
  });
  it('rejects a late offer conflict and accepts only a confirmed assignment', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: 'OFFER_EXPIRED', message: 'This offer has expired.' } },
            { status: 409 }
          )
        )
        .mockResolvedValueOnce(enveloped({ order: { id: 'order', status: 'READY' }, duplicate: false }))
    );
    await expect(api.accept('token', 'rider', 'offer1')).rejects.toMatchObject({
      status: 409,
      code: 'OFFER_EXPIRED'
    });
    await expect(api.accept('token', 'rider', 'offer2')).resolves.toMatchObject({ order: { id: 'order' } });
  });
  it('preserves API error detail and rate-limit wait time', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
            { status: 429, headers: { 'Retry-After': '30' } }
          )
        )
    );
    await expect(api.actors()).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 30000,
      message: 'Too many requests.'
    });
  });
});
describe('tracking stream', () => {
  it('parses split CRLF, multiline payloads and heartbeats', () => {
    const event = vi.fn(),
      parse = streamParser(event);
    parse('event: update\r\ndata: {"type":"order.snapshot",\r');
    parse('\ndata: "status":"READY"}\r\n\r\n: comment\n\ndata: {"type":"heartbeat"}\n\n');
    expect(event.mock.calls.flat()).toEqual([
      { type: 'order.snapshot', status: 'READY' },
      { type: 'heartbeat' }
    ]);
  });
  it('reconnects and aborts the active authenticated fetch on cleanup', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init.signal.addEventListener('abort', () => reject(new Error('aborted')))
          )
      );
    vi.stubGlobal('fetch', fetcher);
    const state = vi.fn(),
      stop = connectTracking('order', 'secret', { state, event: vi.fn(), error: vi.fn() }, 5);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(state).toHaveBeenCalledWith('Reconnecting');
    expect(fetcher.mock.calls[1][1].headers.Authorization).toBe('Bearer secret');
    expect(fetcher.mock.calls[1][0]).not.toContain('secret');
    stop();
    expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true);
  });
  it('does not reconnect after terminal auth rejection', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 }));
    vi.stubGlobal('fetch', fetcher);
    const error = vi.fn(),
      stop = connectTracking('order', 'invalid', { state: vi.fn(), event: vi.fn(), error }, 3);
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.any(ApiError)));
    expect(fetcher).toHaveBeenCalledTimes(1);
    stop();
  });
});
