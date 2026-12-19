import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import { registerApiRoutes } from "./api/_shared.js";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  registerApiRoutes(app);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, { maxAge: "7d", immutable: true }));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`GPS.Pea.TKT running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
