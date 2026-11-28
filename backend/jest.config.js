export default {
  testEnvironment: "node",

  // Runs BEFORE any app code is imported, so the test database is chosen first.
  setupFiles: ["<rootDir>/tests/env.setup.js"],

  setupFilesAfterEnv: ["<rootDir>/tests/setup.js"],

  collectCoverage: true,

  coverageReporters: ["text", "lcov", "json-summary"],

  collectCoverageFrom: [
    "src/**/*.js",
    "!src/server.js"
  ],

  // Floor, not a target: set just below the real numbers measured on 2026-11-28
  // (statements 59.24, branches 44.47, functions 37.79, lines 59.66).
  coverageThreshold: {
    global: {
      statements: 55,
      branches: 40,
      functions: 33,
      lines: 55
    }
  },

  transform: {},

  testMatch: [
    "**/tests/**/*.test.js"
  ]
};
