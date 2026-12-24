import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { prisma } from "./db.js";

const config = getEnv();
const server = createApp().listen(config.PORT, () => {
  console.info(`Twiggy Genie API listening on port ${config.PORT}`);
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.info(`Received ${signal}; shutting down`);

  server.close(async (error) => {
    try {
      await prisma.$disconnect();
    } catch {
      console.error("Failed to disconnect Prisma during shutdown");
      process.exitCode = 1;
    }

    if (error) {
      console.error("Failed to close HTTP server during shutdown");
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
