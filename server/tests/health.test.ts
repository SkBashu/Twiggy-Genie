import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";

describe("health endpoints", () => {
  it("reports that the API is running", async () => {
    const response = await request(createApp()).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", service: "twiggy-genie-api" });
  });

  it("returns 404 for unknown routes", async () => {
    const response = await request(createApp()).get("/api/unknown");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
  });

  it("handles malformed JSON without exposing internals", async () => {
    const response = await request(createApp())
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid JSON request body" });
  });

  it("reports unavailable when the database check fails", async () => {
    const checkDatabase = vi.fn().mockRejectedValue(new Error("connection details"));
    const response = await request(createApp(checkDatabase)).get("/api/health/ready");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "error", database: "unavailable" });
    expect(JSON.stringify(response.body)).not.toContain("connection details");
  });

  it("reports ready when the database check succeeds", async () => {
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const response = await request(createApp(checkDatabase)).get("/api/health/ready");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", database: "ok" });
  });
});
