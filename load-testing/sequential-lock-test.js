import http from 'k6/http';
import { sleep, fail } from 'k6';

// Baseline: lock 20 different seats one after another (no concurrency).
// All 20 should succeed, which proves a lock failure under load comes from
// contention or load, not from a bug in the lock itself.
// Settings come from the environment: BASE_URL, FLIGHT_ID, LOGIN_EMAIL, LOGIN_PASSWORD.
const BASE_URL = __ENV.BASE_URL;
const FLIGHT_ID = __ENV.FLIGHT_ID;
const LOGIN_EMAIL = __ENV.LOGIN_EMAIL;
const LOGIN_PASSWORD = __ENV.LOGIN_PASSWORD;

export const options = {
  vus: 1,
  iterations: 1,
};

export default function () {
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
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  const seatsRes = http.get(
    `${BASE_URL}/api/v1/flights/${FLIGHT_ID}/seats/available`,
    { headers }
  );
  const seats = seatsRes.json('data');
  if (!Array.isArray(seats) || seats.length < 20) {
    fail(`Need at least 20 available seats, found ${Array.isArray(seats) ? seats.length : 0}`);
  }

  let successCount = 0;
  for (let i = 0; i < 20; i++) {
    const seatId = seats[i].id;
    const res = http.post(`${BASE_URL}/api/v1/bookings/lock/${seatId}`, null, { headers });
    console.log(`Attempt ${i}: status=${res.status}`);
    if (res.status === 200) {
      successCount++;
      // Release it right away so no seat stays locked.
      http.post(`${BASE_URL}/api/v1/bookings/unlock/${seatId}`, null, { headers });
    }
    sleep(0.2);
  }
  console.log(`Sequential test: ${successCount}/20 succeeded with zero concurrency.`);
}