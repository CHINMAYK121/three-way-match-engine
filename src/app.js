import express from 'express';
import dotenv from 'dotenv';
import connectDB from './config/db.js';
import documentRoutes from './routes/documents.js';
import Document from './models/Document.js';
import MatchResult from './models/MatchResult.js';
import { computeAndSaveMatch } from './services/matchEngine.js';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Request logging
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// JSON body parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static frontend (bonus feature)
app.use(express.static('public'));

// ─────────────────────────────────────────────────────────────────────────────
// Mount routes — NO /api/v1 prefix per assignment spec
// ─────────────────────────────────────────────────────────────────────────────
app.use('/documents', documentRoutes);

// GET /match/:poNumber — returns match result for a PO number
app.get('/match/:poNumber', async (req, res, next) => {
  try {
    const { poNumber } = req.params;
    console.log(`[match] Fetching match result for: ${poNumber}`);

    // Check if any documents exist for this poNumber
    const docCount = await Document.countDocuments({ poNumber });
    if (docCount === 0) {
      return res.status(404).json({
        success: false,
        error: `No documents found for PO number: ${poNumber}`
      });
    }

    // Check for existing match result
    let matchResult = await MatchResult.findOne({ poNumber }).lean();

    // If no cached result, compute fresh
    if (!matchResult) {
      console.log(`[match] No cached result. Computing match for: ${poNumber}`);
      matchResult = (await computeAndSaveMatch(poNumber)).toObject();
    }

    // Return all linked documents grouped by type
    const allDocs = await Document.find({ poNumber }).select('-rawText').lean();
    const linkedDocuments = {
      po: allDocs.filter(d => d.documentType === 'po'),
      grns: allDocs.filter(d => d.documentType === 'grn'),
      invoices: allDocs.filter(d => d.documentType === 'invoice')
    };

    return res.status(200).json({
      success: true,
      poNumber,
      matchResult: {
        overallStatus: matchResult.overallStatus,
        reasons: matchResult.reasons,
        itemBreakdown: matchResult.itemBreakdown,
        documentSummary: matchResult.documentSummary,
        lastEvaluatedAt: matchResult.lastEvaluatedAt
      },
      linkedDocuments
    });
  } catch (error) {
    console.error(`[match] Error: ${error.message}`);
    next(error);
  }
});

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', service: 'three-way-match-engine' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('[error]', err.message);
  const statusCode = err.status || err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    error: err.message || 'Internal Server Error'
  });
});

// Start server
const startServer = async () => {
  await connectDB();
  app.listen(PORT, () => {
    console.log(`[app] Server running on port ${PORT}`);
  });
};

startServer().catch(err => {
  console.error('[app] Fatal startup error:', err.message);
  process.exit(1);
});
