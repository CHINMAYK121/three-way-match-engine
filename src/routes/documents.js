import express from 'express';
import multer from 'multer';
import Document from '../models/Document.js';
import MatchResult from '../models/MatchResult.js';
import { parseDocumentWithGemini, normalizeItemKey } from '../services/geminiParser.js';
import { computeAndSaveMatch } from '../services/matchEngine.js';

const router = express.Router();

// ─────────────────────────────────────────────────────────────────────────────
// Multer config — memory storage, PDF only
// ─────────────────────────────────────────────────────────────────────────────
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (file.mimetype === 'application/pdf') {
    cb(null, true);
  } else {
    cb(new Error('Only PDF files are accepted. Please upload a .pdf file.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /documents/upload
// ─────────────────────────────────────────────────────────────────────────────
router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    // Validate file
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded.' });
    }

    // Validate documentType
    const { documentType } = req.body;
    if (!documentType || !['po', 'grn', 'invoice'].includes(documentType)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or missing documentType. Must be one of: po, grn, invoice.'
      });
    }

    // Extract raw text from PDF using pdf-parse
    // Using the lib path directly to avoid the default import crash (Bug #1)
    const pdfParse = (await import('pdf-parse/lib/pdf-parse.js')).default;
    const pdfData = await pdfParse(req.file.buffer);
    const rawText = pdfData.text;

    if (!rawText || rawText.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Could not extract text from the uploaded PDF. The file may be empty or image-only.'
      });
    }

    console.log(`[documents] Processing ${documentType}: ${req.file.originalname} (${rawText.length} chars)`);

    // Parse with Gemini
    const parsedData = await parseDocumentWithGemini(rawText, documentType);

    // Extract poNumber from parsed data
    const poNumber = parsedData.poNumber;
    if (!poNumber) {
      return res.status(422).json({
        success: false,
        error: 'Could not extract poNumber from the document. Ensure the document contains a valid PO reference.'
      });
    }
    // Enrich items with pre-computed itemKey
    if (parsedData.items && Array.isArray(parsedData.items)) {
      parsedData.items = parsedData.items.map(item => ({
        ...item,
        itemKey: normalizeItemKey(item.description)
      }));
    }
    // Save document to MongoDB
    const document = await Document.create({
      documentType,
      poNumber,
      parsedData,
      rawText,
      originalFilename: req.file.originalname
    });

    console.log(`[documents] Saved ${documentType} document: ${document._id} for PO: ${poNumber}`);

    // Immediately trigger match engine
    const matchResult = await computeAndSaveMatch(poNumber);
    const currentMatchStatus = matchResult.overallStatus;

    console.log(`[documents] Match status for ${poNumber}: ${currentMatchStatus}`);

    // Return response (exclude rawText from document)
    const docResponse = document.toObject();
    delete docResponse.rawText;

    return res.status(201).json({
      success: true,
      document: docResponse,
      currentMatchStatus
    });

  } catch (error) {
    console.error(`[documents] Upload error: ${error.message}`);
    next(error);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /documents/:id
// ─────────────────────────────────────────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const doc = await Document.findById(req.params.id).select('-rawText').lean();
    if (!doc) {
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }
    return res.status(200).json({ success: true, document: doc });
  } catch (error) {
    // Handle invalid ObjectId format
    if (error.name === 'CastError') {
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }
    next(error);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Multer error handler
// ─────────────────────────────────────────────────────────────────────────────
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      error: err.code === 'LIMIT_FILE_SIZE'
        ? 'File too large. Maximum size is 10MB.'
        : `Upload error: ${err.message}`
    });
  }
  if (err && err.message && err.message.includes('Only PDF')) {
    return res.status(400).json({ success: false, error: err.message });
  }
  next(err);
});

export default router;
