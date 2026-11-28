import { connectMongo, disconnectMongo } from "../src/config/mongo.js";

const ok = await connectMongo();
console.log(ok ? "MongoDB OK" : "MongoDB FAILED");
await disconnectMongo();
process.exit(ok ? 0 : 1);