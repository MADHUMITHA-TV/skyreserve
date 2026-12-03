import http from 'k6/http';
import { check, fail } from 'k6';

// Connectivity check: can we log in and read the seat list?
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
  check(loginRes, { 'login succeeded': (r) => r.status === 200 });
  const token = loginRes.json('data.accessToken');
  console.log(`Token acquired: ${token ? 'yes' : 'NO'}`);

  const seatsRes = http.get(
    `${BASE_URL}/api/v1/flights/${FLIGHT_ID}/seats/available`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  console.log(`Seats response status: ${seatsRes.status}`);

  const seats = seatsRes.json('data');
  console.log(`Seats returned: ${Array.isArray(seats) ? seats.length : 'not an array'}`);
}