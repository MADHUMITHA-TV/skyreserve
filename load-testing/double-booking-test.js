import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter } from 'k6/metrics';

// All settings come from the environment, never from this file.
// Example (on the load generator):
//   export BASE_URL=http://<app-private-ip>:5000
//   export FLIGHT_ID=<load-test flight id>
//   export LOGIN_EMAIL=loadtest.user@skyreserve.test
//   read -s LOGIN_PASSWORD; export LOGIN_PASSWORD
//   k6 run double-booking-test.js
const BASE_URL = __ENV.BASE_URL;
const FLIGHT_ID = __ENV.FLIGHT_ID;
const LOGIN_EMAIL = __ENV.LOGIN_EMAIL;
const LOGIN_PASSWORD = __ENV.LOGIN_PASSWORD;
const CONTENDERS = Number(__ENV.CONTENDERS || 50);

const lockWins = new Counter('lock_wins');
const lockConflicts = new Counter('lock_conflicts');
const lockOther = new Counter('lock_other');

export const options = {
  scenarios: {
    contention: {
      executor: 'shared-iterations',
      vus: CONTENDERS,
      iterations: CONTENDERS,
      maxDuration: '30s',
    },
  },
  thresholds: {
    // Exactly one winner, every other request cleanly rejected (409).
    lock_wins: ['count==1'],
    lock_conflicts: [`count==${CONTENDERS - 1}`],
    lock_other: ['count==0'],
  },
};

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

  // One real available seat: every virtual user races for this same seat.
  const seatsRes = http.get(
    `${BASE_URL}/api/v1/flights/${FLIGHT_ID}/seats/available`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const seats = seatsRes.json('data');
  if (!Array.isArray(seats) || seats.length === 0) {
    fail(`No available seats (status ${seatsRes.status}). Run the reset script.`);
  }

  const targetSeatId = seats[0].id;
  console.log(`${CONTENDERS} virtual users will race to lock seat ${targetSeatId}`);

  return { token, targetSeatId };
}

export default function (data) {
  const { token, targetSeatId } = data;
  const headers = { Authorization: `Bearer ${token}` };

  const res = http.post(`${BASE_URL}/api/v1/bookings/lock/${targetSeatId}`, null, { headers });

  if (res.status === 200) {
    lockWins.add(1);
  } else if (res.status === 409) {
    lockConflicts.add(1);
  } else {
    lockOther.add(1);
  }

  check(res, {
    'request was either the winner (200) or cleanly rejected (409)': (r) =>
      r.status === 200 || r.status === 409,
  });
}

export function teardown(data) {
  // Release the winning lock so the test can be re-run immediately.
  http.post(`${BASE_URL}/api/v1/bookings/unlock/${data.targetSeatId}`, null, {
    headers: { Authorization: `Bearer ${data.token}` },
  });
}