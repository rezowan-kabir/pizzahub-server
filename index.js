import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Database connection
const client = new MongoClient(process.env.MONGODB_URL);

export async function connectToMongoDB() {
  await client.connect();
  console.log("MongoDB connected successfully!");
  return client;
}

export async function disconnectFromMongoDB() {
  await client.close();
}

// Home route
app.get("/", (req, res) => {
  res.send("PizzaHub server is running!");
});

// Start server
async function startServer() {
  await connectToMongoDB();

  app.listen(port, () => {
    console.log(`PizzaHub server running on port ${port}`);
  });
}

startServer();

export default app;
