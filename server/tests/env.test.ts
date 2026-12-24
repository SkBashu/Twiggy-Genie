import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env.js";

describe("environment configuration", () => {
  it("rejects a missing database URL", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("rejects non-PostgreSQL database URLs", () => {
    expect(() => parseEnv({ DATABASE_URL: "https://example.test/db" })).toThrow(
      /PostgreSQL URL scheme/,
    );
  });

  it("rejects an invalid port", () => {
    expect(() =>
      parseEnv({ DATABASE_URL: "postgresql://user:pass@localhost:5432/db", PORT: "70000" }),
    ).toThrow(/PORT/);
  });
});
