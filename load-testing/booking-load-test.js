import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Counter } from 'k6/metrics';

// All settings come from the environment, never from this file.
//   export BASE_URL=http://<app-private-ip>:5000
//   export FLIGHT_ID=<load-test flight id>
//   export LOGIN_EMAIL=loadtest.user@skyreserve.test
//   read -s LOGIN_PASSWORD; export LOGIN_PASSWORD
//   k6 run --summary-export=results/<date>-<scenario>.json booking-load-test.js
const BASE_URL = __ENV.BASE_URL;
const FLIGHT_ID = __ENV.FLIGHT_ID;
const LOGIN_EMAIL = __ENV.LOGIN_EMAIL;
const LOGIN_PASSWORD = __ENV.LOGIN_PASSWORD;

export const options = {
  scenarios: {
    booking_flow: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 50 },
        { duration: '1m', target: 50 },
        { duration: '30s', target: 200 },
        { duration: '1m', target: 200 },
        { duration: '30s', target: 500 },
        { duration: '1m', target: 500 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.05'],
    // These always-true thresholds make k6 report each step separately
    // in the saved summary (p95, average and so on).
    'http_req_duration{step:lock}': ['p(95)>=0'],
    'http_req_duration{step:booking}': ['p(95)>=0'],
    'http_req_duration{step:payment_create}': ['p(95)>=0'],
    'http_req_duration{step:payment_pay}': ['p(95)>=0'],
    'http_req_duration{step:cancel}': ['p(95)>=0'],
    'http_req_duration{step:unlock}': ['p(95)>=0'],
  },
};

const seatLockFailures = new Counter('seat_lock_failures');
const bookingFailures = new Counter('booking_failures');
const paymentFailures = new Counter('payment_failures');
const completedFlows = new Counter('completed_flows');

export function setup() {
  if (!BASE_URL || !FLIGHT_ID || !LOGIN_EMAIL || !LOGIN_PASSWORD) {
    fail('Set BASE_URL, FLIGHT_ID, LOGIN_EMAIL and LOGIN_PASSWORD first.');
  }

  const loginRes = http.post(
    `${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ email: LOGIN_EMAIL, password: LOGIN_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  const token = loginRes.json('data.accessToken');
  if (loginRes.status !== 200 || !token) {
    fail(`Login failed with status ${loginRes.status}`);
  }

  const seatsRes = http.get(
    `${BASE_URL}/api/v1/flights/${FLIGHT_ID}/seats/available`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const seats = seatsRes.json('data');
  if (!Array.isArray(seats) || seats.length < 500) {
    fail(`Need at least 500 available seats, found ${Array.isArray(seats) ? seats.length : 0}. Run the reset script.`);
  }

  const seatIds = seats.map((s) => s.id);
  console.log(`Setup complete. ${seatIds.length} seats available for testing.`);
  return { token, seatIds };
}

export default function (data) {
  const { token, seatIds } = data;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // Each virtual user owns one seat, so this test measures throughput, not
  // seat collisions. Same-seat contention is covered by double-booking-test.js.
  const seatId = seatIds[(__VU - 1) % seatIds.length];

  // 1. Lock the seat
  const lockRes = http.post(`${BASE_URL}/api/v1/bookings/lock/${seatId}`, null, {
    headers,
    tags: { step: 'lock' },
  });
  if (!check(lockRes, { 'seat locked': (r) => r.status === 200 })) {
    seatLockFailures.add(1);
    sleep(0.1);
    return;
  }

  // 2. Create the booking
  const bookingRes = http.post(
    `${BASE_URL}/api/v1/bookings`,
    JSON.stringify({
      flightId: FLIGHT_ID,
      seatId,
      passengers: [{ firstName: 'Load', lastName: 'Test', age: 30, gender: 'MALE' }],
    }),
    { headers, tags: { step: 'booking' } }
  );
  if (!check(bookingRes, { 'booking created': (r) => r.status === 201 })) {
    bookingFailures.add(1);
    http.post(`${BASE_URL}/api/v1/bookings/unlock/${seatId}`, null, {
      headers,
      tags: { step: 'unlock' },
    });
    sleep(0.1);
    return;
  }
  const bookingId = bookingRes.json('data.id');

  // 3. Create the payment (needs a unique Idempotency-Key header)
  const paymentHeaders = Object.assign({}, headers, {
    'Idempotency-Key': `IDEMP-${__VU}-${__ITER}-${Date.now()}`,
  });
  const paymentRes = http.post(
    `${BASE_URL}/api/v1/payments`,
    JSON.stringify({ bookingId, paymentMethod: 'UPI' }),
    { headers: paymentHeaders, tags: { step: 'payment_create' } }
  );
  if (!check(paymentRes, { 'payment created': (r) => r.status === 201 })) {
    paymentFailures.add(1);
    // Free the seat right away so a failed payment does not strand inventory.
    http.patch(`${BASE_URL}/api/v1/bookings/${bookingId}/cancel`, null, {
      headers,
      tags: { step: 'cancel' },
    });
    http.post(`${BASE_URL}/api/v1/bookings/unlock/${seatId}`, null, {
      headers,
      tags: { step: 'unlock' },
    });
    sleep(0.1);
    return;
  }
  const paymentId = paymentRes.json('data.id');

  // 4. Complete the payment
  const payRes = http.post(
    `${BASE_URL}/api/v1/payments/${paymentId}/pay`,
    JSON.stringify({ transactionId: `TXN-${__VU}-${__ITER}-${Date.now()}` }),
    { headers, tags: { step: 'payment_pay' } }
  );
  const payOk = check(payRes, { 'payment completed': (r) => r.status === 200 });
  if (!payOk) paymentFailures.add(1);

  // 5. Cancel the booking (recycles the seat) and release the Redis lock.
  http.patch(`${BASE_URL}/api/v1/bookings/${bookingId}/cancel`, null, {
    headers,
    tags: { step: 'cancel' },
  });
  http.post(`${BASE_URL}/api/v1/bookings/unlock/${seatId}`, null, {
    headers,
    tags: { step: 'unlock' },
  });

  if (payOk) completedFlows.add(1);
  sleep(0.1);
}