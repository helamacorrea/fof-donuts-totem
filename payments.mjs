export const methods = { pix: 'qr', credit: 'credit_card', debit: 'debit_card' };

export function dynamicQrOrder(reference, cents, pos, expiration) {
  const amount = (cents / 100).toFixed(2);
  return {
    type: 'qr', total_amount: amount, external_reference: reference, expiration_time: expiration,
    config: { qr: { external_pos_id: pos, mode: 'dynamic' } },
    transactions: { payments: [{ amount }] }
  };
}

export function pixCode(order) {
  const code = order.type_response?.qr_data;
  return typeof code === 'string' && /^000201/i.test(code) && /0014br\.gov\.bcb\.pix/i.test(code) ? code : null;
}

export class ProviderError extends Error {
  constructor(status, retryAfter = 0) {
    super('O Mercado Pago não confirmou a operação.');
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function mercadoPago(token, log = () => {}) {
  if (!token) throw new Error('Configure MP_ACCESS_TOKEN com a credencial de teste.');
  async function request(operation, attempt, path, { method = 'GET', key, body, headers } = {}) {
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const record = (fields) => log('provider_request', attempt, {
      operation, startedAt, durationMs: Math.round(performance.now() - started),
      ...(operation === 'simulate' && { requestedStatus: body.status }), ...fields
    });
    let response;
    try {
      response = await fetch('https://api.mercadopago.com' + path, {
        method,
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...(key && { 'X-Idempotency-Key': key }),
          ...headers
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (error) {
      record({ error: error.name === 'TimeoutError' ? 'timeout' : 'connection' });
      throw new ProviderError(503);
    }
    if (!response.ok) {
      const retryAfter = response.headers.get('retry-after');
      const delay = retryAfter && (/^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now());
      const retryAfterMs = Math.max(0, delay || 0);
      record({ httpStatus: response.status, retryAfterMs });
      throw new ProviderError(response.status, retryAfterMs);
    }
    let order;
    try {
      const raw = await response.text();
      order = raw ? JSON.parse(raw) : null;
    } catch {
      record({ httpStatus: response.status, error: 'unreadable_response' });
      throw new ProviderError(502);
    }
    record({
      httpStatus: response.status, providerOrderId: order?.id ?? attempt.provider_id,
      providerStatus: order?.status, providerUpdatedAt: order?.last_updated_date
    });
    return order;
  }

  const path = id => '/v1/orders/' + encodeURIComponent(id);
  return {
    create(attempt, cents, terminalId) {
      return request('create', attempt, '/v1/orders', {
        method: 'POST', key: attempt.id,
        body: {
          type: 'point', external_reference: attempt.id, expiration_time: 'PT5M',
          transactions: { payments: [{ amount: (cents / 100).toFixed(2) }] },
          config: {
            point: { terminal_id: terminalId, print_on_terminal: 'no_ticket' },
            payment_method: { default_type: methods[attempt.method] }
          }
        }
      });
    },
    createQr(attempt, cents, pos) {
      return request('create', attempt, '/v1/orders', {
        method: 'POST', key: attempt.id, body: dynamicQrOrder(attempt.id, cents, pos, 'PT5M')
      });
    },
    get(attempt) { return request('poll', attempt, path(attempt.provider_id)); },
    cancel(attempt) {
      return request('cancel', attempt, path(attempt.provider_id) + '/cancel', {
        method: 'POST', key: attempt.cancel_key,
        headers: attempt.integration === 'qr' ? undefined : { 'x-allow-cancelable-status': 'at_terminal' }
      });
    },
    simulate(attempt, status) {
      const method = methods[attempt.method];
      const card = method === 'credit_card' ? { payment_method_id: 'visa', installments: 1 }
        : method === 'debit_card' ? { payment_method_id: 'debvisa' } : {};
      const details = { processed: 'accredited', failed: 'insufficient_amount' };
      const body = status === 'expired' ? { status }
        : { status, status_detail: details[status], payment_method_type: method, ...card };
      return request('simulate', attempt, path(attempt.provider_id) + '/events', {
        method: 'POST', body
      });
    }
  };
}
