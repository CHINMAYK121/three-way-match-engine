import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from './db.js';
import Document from '../models/Document.js';
import MatchResult from '../models/MatchResult.js';

dotenv.config();

const clearDB = async () => {
  try {
    await connectDB();
    
    console.log('[clearDb] Clearing Document collection...');
    const docRes = await Document.deleteMany({});
    console.log(`[clearDb] Deleted ${docRes.deletedCount} documents.`);

    console.log('[clearDb] Clearing MatchResult collection...');
    const matchRes = await MatchResult.deleteMany({});
    console.log(`[clearDb] Deleted ${matchRes.deletedCount} match results.`);

    console.log('[clearDb] Database cleared successfully.');
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('[clearDb] Error clearing database:', error.message);
    process.exit(1);
  }
};

clearDB();
