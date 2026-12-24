import express, { type ErrorRequestHandler } from "express";
import { checkDatabaseConnection } from "./db.js";
import { createHealthRouter, type DatabaseHealthCheck } from "./routes/health.routes.js";

export function createApp(checkDatabase: DatabaseHealthCheck = checkDatabaseConnection) {
  const app = express();

  app.use(express.json());
  app.use("/api/health", createHealthRouter(checkDatabase));

  app.use((_request, response) => {
    response.status(404).json({ error: "Not found" });
  });

  const handleErrors: ErrorRequestHandler = (error, _request, response, _next) => {
    void _next;
    if (error?.type === "entity.parse.failed") {
      response.status(400).json({ error: "Invalid JSON request body" });
      return;
    }

    if (error?.type === "entity.too.large") {
      response.status(413).json({ error: "Request body too large" });
      return;
    }

    response.status(500).json({ error: "Internal server error" });
  };
  app.use(handleErrors);

  return app;
}
