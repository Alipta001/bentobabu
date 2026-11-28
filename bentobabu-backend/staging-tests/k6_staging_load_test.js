/**
 * BentoBabu Staging Load Test Script (DO NOT RUN AGAINST PRODUCTION)
 *
 * Pre-requisites:
 *   - Backend running in staging with STAGING_LOAD_TEST=true & MOCK_RECEIPTS=true
 *   - Dedicated staging MongoDB & Upstash Redis
 *   - Pre-seeded staging test customers (STAGING_TEST_USERS_JSON)
 *
 * Example (Read-only local smoke test):
 *   STAGING_READ_ONLY=true \
 *   STAGING_FRONTEND_URL=http://localhost:3000 \
 *   STAGING_API_URL=http://localhost:4000/api/v1 \
 *   k6 run bentobabu-backend/staging-tests/k6_staging_load_test.js
 *
 * Example (Mixed checkout staging load test):
 *   k6 run \
 *     -e STAGING_FRONTEND_URL=https://staging.bentobabu.com \
 *     -e STAGING_API_URL=https://staging-api.bentobabu.com/api/v1 \
 *     -e STAGING_PROD_ID=<stagingProductId> \
 *     -e STAGING_TEST_USERS_JSON='[{"email":"load1@test.bentobabu.in","password":"Pass123!","addressId":"<addrId>"}]' \
 *     bentobabu-backend/staging-tests/k6_staging_load_test.js
 */

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const ALLOWED_STAGING_HOSTS = new Set([
  'staging.bentobabu.com',
  'staging-api.bentobabu.com',
  'localhost',
  '127.0.0.1',
]);

const FORBIDDEN_PROD_HOSTS = new Set([
  'bentobabu.com',
  'www.bentobabu.com',
  'api.bentobabu.com',
]);

function extractHost(urlStr) {
  const match = String(urlStr || '').match(/^https?:\/\/([^/:]+)/i);
  return match ? match[1].toLowerCase() : '';
}

function assertSafeStagingUrl(label, urlStr) {
  if (!urlStr) {
    throw new Error(`Missing required staging env var: ${label}`);
  }
  const host = extractHost(urlStr);
  if (!host || FORBIDDEN_PROD_HOSTS.has(host)) {
    throw new Error(`ABORTED: ${label} resolves to production host (${host})`);
  }
  const isAllowed =
    ALLOWED_STAGING_HOSTS.has(host) || host.endsWith('.onrender.com');
  if (!isAllowed) {
    throw new Error(`ABORTED: ${label} host (${host}) is not in staging allowlist`);
  }
}

const IS_READ_ONLY = String(__ENV.STAGING_READ_ONLY || '').trim().toLowerCase() === 'true';
const FRONTEND_URL = __ENV.STAGING_FRONTEND_URL;
const API_URL = __ENV.STAGING_API_URL;
const PROD_ID = __ENV.STAGING_PROD_ID;
const RAW_USERS = __ENV.STAGING_TEST_USERS_JSON;

assertSafeStagingUrl('STAGING_FRONTEND_URL', FRONTEND_URL);
assertSafeStagingUrl('STAGING_API_URL', API_URL);

let TEST_USERS = [];
if (!IS_READ_ONLY) {
  if (!PROD_ID) throw new Error('Missing required staging env var: STAGING_PROD_ID');
  if (!RAW_USERS) throw new Error('Missing required staging env var: STAGING_TEST_USERS_JSON');

  TEST_USERS = JSON.parse(RAW_USERS);
  if (!Array.isArray(TEST_USERS) || TEST_USERS.length === 0) {
    throw new Error('STAGING_TEST_USERS_JSON must be a non-empty JSON array');
  }
}

const publicReadDuration = new Trend('public_read_duration', true);
const checkoutDuration = new Trend('checkout_duration', true);
const orderSuccessRate = new Rate('order_creation_success');

export const options = IS_READ_ONLY
  ? {
      scenarios: {
        read_only_smoke: {
          executor: 'ramping-arrival-rate',
          startRate: 1,
          timeUnit: '1s',
          preAllocatedVUs: 2,
          maxVUs: 5,
          stages: [
            { duration: '1m', target: 1 },
            { duration: '15s', target: 0 },
          ],
        },
      },
      thresholds: {
        http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '30s' }],
        public_read_duration: ['p(95)<800', 'p(99)<1500'],
      },
    }
  : {
      scenarios: {
        ramping_mixed_traffic: {
          executor: 'ramping-arrival-rate',
          startRate: 5,
          timeUnit: '1s',
          preAllocatedVUs: 30,
          maxVUs: 200,
          stages: [
            { duration: '1m', target: 10 },
            { duration: '2m', target: 25 },
            { duration: '2m', target: 50 },
            { duration: '2m', target: 75 },
            { duration: '1m', target: 0 },
          ],
        },
      },
      thresholds: {
        http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '30s' }],
        public_read_duration: ['p(95)<800', 'p(99)<1500'],
        checkout_duration: ['p(95)<1500', 'p(99)<2500'],
        order_creation_success: ['rate>0.99'],
      },
    };

export function setup() {
  console.log(
    `[k6 Staging] Mode=${IS_READ_ONLY ? 'READ_ONLY' : 'MIXED_CHECKOUT'} | Frontend=${FRONTEND_URL} | API=${API_URL}`
  );
}

const vuSessionCache = {};

function authenticateVu(vuUser) {
  const csrfRes = http.get(`${API_URL}/auth/csrf-token`);
  const csrfToken = csrfRes.json('data.csrfToken');

  const loginRes = http.post(
    `${API_URL}/auth/login`,
    JSON.stringify({ email: vuUser.email, password: vuUser.password }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken || '',
      },
    }
  );
  check(loginRes, { 'staging login 200': (r) => r.status === 200 });
  vuSessionCache[vuUser.email] = { csrfToken };
  return vuSessionCache[vuUser.email];
}

export default function () {
  if (IS_READ_ONLY) {
    group('Public Read Traffic (Read-Only Smoke)', () => {
      const home = http.get(`${FRONTEND_URL}/`);
      publicReadDuration.add(home.timings.duration);
      check(home, { 'home 200': (r) => r.status === 200 });
      sleep(1);

      const cats = http.get(`${API_URL}/categories`);
      const prods = http.get(`${API_URL}/products?limit=50`);
      publicReadDuration.add(cats.timings.duration);
      publicReadDuration.add(prods.timings.duration);
      check(cats, { 'categories 200': (r) => r.status === 200 });
      check(prods, { 'products 200': (r) => r.status === 200 });
      sleep(1);
    });
    return;
  }

  const rand = Math.random();

  // 70% Public Browsing (Home + Menu/Category/Product APIs)
  if (rand < 0.7) {
    group('Public Read Traffic', () => {
      const home = http.get(`${FRONTEND_URL}/`);
      publicReadDuration.add(home.timings.duration);
      check(home, { 'home 200': (r) => r.status === 200 });
      sleep(1);

      const cats = http.get(`${API_URL}/categories`);
      const prods = http.get(`${API_URL}/products?limit=50`);
      publicReadDuration.add(cats.timings.duration);
      publicReadDuration.add(prods.timings.duration);
      check(cats, { 'categories 200': (r) => r.status === 200 });
      check(prods, { 'products 200': (r) => r.status === 200 });
      sleep(2);
    });
    return;
  }

  // 30% Isolated Authenticated Cart + Checkout + COD Order Creation
  const vuUser = TEST_USERS[(__VU - 1) % TEST_USERS.length];
  const session = vuSessionCache[vuUser.email] || authenticateVu(vuUser);
  const headers = {
    'Content-Type': 'application/json',
    'X-CSRF-Token': session.csrfToken || '',
  };

  group('Authenticated Checkout & Order Creation', () => {
    const addRes = http.post(
      `${API_URL}/cart/items`,
      JSON.stringify({ productId: PROD_ID, quantity: 1 }),
      { headers }
    );
    check(addRes, { 'add to cart 200': (r) => r.status === 200 });

    const summaryRes = http.post(
      `${API_URL}/orders/checkout-summary`,
      JSON.stringify({ addressId: vuUser.addressId }),
      { headers }
    );
    checkoutDuration.add(summaryRes.timings.duration);
    check(summaryRes, { 'checkout summary 200': (r) => r.status === 200 });

    const orderRes = http.post(
      `${API_URL}/orders`,
      JSON.stringify({ addressId: vuUser.addressId, paymentMethod: 'COD' }),
      {
        headers: {
          ...headers,
          'Idempotency-Key': `k6-${__VU}-${__ITER}-${Date.now()}`,
        },
      }
    );
    checkoutDuration.add(orderRes.timings.duration);
    const created = check(orderRes, { 'order created 201': (r) => r.status === 201 });
    orderSuccessRate.add(created);
    sleep(2);
  });
}
