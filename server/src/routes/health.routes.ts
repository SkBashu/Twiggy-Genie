import { Router } from "express";

export type DatabaseHealthCheck = () => Promise<void>;

export function createHealthRouter(checkDatabase: DatabaseHealthCheck): Router {
  const router = Router();

  router.get("/", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "twiggy-genie-api",
    });
  });

  router.get("/ready", async (_request, response) => {
    try {
      await checkDatabase();
      response.status(200).json({ status: "ok", database: "ok" });
    } catch {
      response.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  return router;
}
