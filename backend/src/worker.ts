import "dotenv/config";
import { startWorkers } from "./queue/jobs.js";

startWorkers();
console.info("Queue workers started (Redis required)");
