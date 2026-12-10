import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import fs from "fs";
import path from "path";
import { env } from "./config/env";
import { apiRouter } from "./routes/api";

export function createApp() {
  const app = express();
  app.use(cors({ origin: env.CORS_ORIGIN.split(",").map((o) => o.trim()) }));
  app.use(express.json({ limit: "100kb" }));
  app.use("/api", apiRouter);

  // In production one process serves the API and the built React app.
  const clientDist = path.resolve(__dirname, "../../client/dist");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(clientDist, "index.html")));
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    console.error("[error]", err);
    res.status(500).json({ error: "Internal error" });
  };
  app.use(onError);
  return app;
}
