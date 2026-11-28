import dotenv from "dotenv";

// Always use the test settings, even if the shell or .env says otherwise.
dotenv.config({ path: ".env.test", override: true });

const url = process.env.DATABASE_URL || "";
let dbName = "";
try {
  dbName = new URL(url).pathname.replace("/", "");
} catch {
  // handled below
}

if (!dbName.endsWith("_test")) {
  throw new Error(
    `Refusing to run tests: DATABASE_URL points at "${dbName}", not a *_test database.`
  );
}

// Dev .env is also read later by src/config/env.js, but dotenv never overwrites
// variables that are already set. Pin the risky ones here so tests can never
// reach Atlas or the real Gemini API.
process.env.AUDIT_STORAGE = "mysql";
process.env.MONGODB_URI = "";
process.env.GEMINI_API_KEY = "test-key-not-real";
