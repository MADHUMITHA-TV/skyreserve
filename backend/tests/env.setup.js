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
