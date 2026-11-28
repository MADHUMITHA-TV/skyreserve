export default {
  testEnvironment: "node",

  // Runs BEFORE any app code is imported, so the test database is chosen first.
  setupFiles: ["<rootDir>/tests/env.setup.js"],

  setupFilesAfterEnv: ["<rootDir>/tests/setup.js"],

  collectCoverage: true,

  collectCoverageFrom: [
    "src/**/*.js",
    "!src/server.js"
  ],

  transform: {},

  testMatch: [
    "**/tests/**/*.test.js"
  ]
};
