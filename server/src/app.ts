import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import fs from "fs";
import path from "path";
import { env } from "./config/env";
import { basicAuth } from "./lib/auth";
import { apiRouter } from "./routes/api";
import { v2Router } from "./routes/v2";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // On a public host, set APP_PASSWORD: every search spends SerpAPI and AI credit.
  if (env.APP_PASSWORD) app.use(basicAuth(env.APP_PASSWORD));
  app.use(cors({ origin: env.CORS_ORIGIN.split(",").map((o) => o.trim()) }));
  // Sending a full result list to the sheet needs a bigger body than a search does.
  app.use("/api/sheet", express.json({ limit: "5mb" }));
  app.use("/api/v2", express.json({ limit: "5mb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use("/api/v2", v2Router);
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
