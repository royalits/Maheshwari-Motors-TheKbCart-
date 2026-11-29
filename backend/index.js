import dns from "node:dns";
dns.setServers(["1.1.1.1", "8.8.8.8"]);

import initializeApp from "./src/app.js";
console.log("Starting application from:", process.cwd());

import { connectDB } from "./src/config/database.js";
import { normalizeStoredStringDates } from "./src/utils/index.js";

class Server {
  async start() {
    try {
      console.log("Starting server...");
      await connectDB();
      const { updated } = await normalizeStoredStringDates();
      if (updated > 0) {
        console.log(`Normalized ${updated} legacy string date record(s) to BSON Date`);
      }
      console.log("Database connected, initializing app...");
      initializeApp();
    } catch (error) {
      console.error("Error during startup:", error);
    }
  }
}

new Server().start();
