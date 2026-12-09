import process from 'node:process';

process.loadEnvFile('.env');

import pg from 'pg';
import { MongoClient } from 'mongodb';

const { Pool } = pg;

export const pgPool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const mongoClient = new MongoClient(process.env.MONGO_URL);
let mongoDb;

export async function getMongoDb() {
  if (!mongoDb) {
    await mongoClient.connect();
    mongoDb = mongoClient.db(process.env.MONGO_DB_NAME || 'pocket_guide');
  }
  return mongoDb;
}