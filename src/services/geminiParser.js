import { GoogleGenerativeAI } from '@google/generative-ai';

// ─────────────────────────────────────────────────────────────────────────────
// Gemini client singleton
// ─────────────────────────────────────────────────────────────────────────────
let genAI;

const getGenAIClient = () => {
  if (!genAI) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not set in environment variables.');
    }
    genAI = new GoogleGenerativeAI(apiKey);
  }
  return genAI;
};

const getModel = () => {
  const client = getGenAIClient();
  const modelName = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  return client.getGenerativeModel({
    model: modelName,
    generationConfig: { responseMimeType: 'application/json' }
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// Retry wrapper — honours API-suggested retry delays for 429/503 errors
// ─────────────────────────────────────────────────────────────────────────────
const withRetry = async (fn, maxRetries = 4, initialDelayMs = 2000) => {
  let delay = initialDelayMs;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const msg = err.message || '';
      const isRetryable = msg.includes('503') || msg.includes('429') ||
        msg.includes('Service Unavailable') || msg.includes('ResourceExhausted') ||
        msg.includes('overloaded') || msg.includes('Too Many Requests');
      if (isRetryable && attempt < maxRetries) {
        const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
        const apiDelay = retryMatch ? Math.ceil(parseFloat(retryMatch[1])) * 1000 : null;
        const waitMs = (apiDelay || delay) + Math.floor(Math.random() * 2000);
        console.log(`[geminiParser] Retryable error (attempt ${attempt}/${maxRetries}). Waiting ${(waitMs / 1000).toFixed(1)}s...`);
        await new Promise(r => setTimeout(r, waitMs));
        delay *= 2;
      } else {
        throw err;
      }
    }
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Clean Gemini response — strip markdown fences before JSON.parse
// ─────────────────────────────────────────────────────────────────────────────
const cleanAndParse = (responseText) => {
  const cleaned = responseText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    console.error(`[geminiParser] JSON parse error: ${e.message}. Raw response:\n${responseText}`);
    throw new Error('Gemini returned unparseable JSON output');
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Date parser — handles DD-M-YYYY, DD/MM/YYYY, YYYY-MM-DD, and natural language
// ─────────────────────────────────────────────────────────────────────────────
export const parseDate = (dateStr) => {
  if (!dateStr) return null;
  // DD-MM-YYYY or DD/MM/YYYY (handles single-digit day/month)
  const match = dateStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (match) {
    const [, d, m, y] = match;
    return new Date(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
  }
  // YYYY-MM-DD (ISO)
  const isoMatch = dateStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return new Date(dateStr);
  }
  // Fallback: try native Date constructor
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
};

// ─────────────────────────────────────────────────────────────────────────────
// PROMPTS — type-specific, with all required extraction rules
// ─────────────────────────────────────────────────────────────────────────────
const PO_PROMPT = `You are a precise document parsing assistant. Extract structured data from the following Purchase Order document.

Return ONLY a valid JSON object (no markdown, no backticks, no explanation):
{
  "poNumber": "string",
  "poDate": "YYYY-MM-DD",
  "vendorName": "string",
  "items": [
    {
      "sku": "string",
      "description": "string",
      "quantity": number,
      "unitPrice": number
    }
  ]
}

CRITICAL RULES:
1. For sku: look for a dedicated item code, SKU, product code, or part number COLUMN. Extract the exact value.
2. All quantities and prices must be numbers, not strings.
3. poDate must be ISO format YYYY-MM-DD. Handle DD-MM-YYYY or DD/MM/YYYY by converting.
4. If a field cannot be found, use null.`;

const GRN_PROMPT = `You are a precise document parsing assistant. Extract structured data from the following Goods Receipt Note (GRN) document.

Return ONLY a valid JSON object (no markdown, no backticks, no explanation):
{
  "grnNumber": "string",
  "poNumber": "string",
  "grnDate": "YYYY-MM-DD",
  "vendorName": "string",
  "items": [
    {
      "sku": "string",
      "description": "string",
      "receivedQuantity": number
    }
  ]
}

CRITICAL RULES:
1. For receivedQuantity, use the "Recv Qty" or "Received Quantity" column. Do NOT use "Exp Qty" or "Expected Quantity". These are DIFFERENT columns — do NOT confuse them.
2. For sku: extract the exact item/SKU/product code from the document.
3. The PO number may appear as "PO No.", "PO Reference", "Order No.", or similar — extract it as poNumber.
4. All quantities must be numbers. grnDate must be YYYY-MM-DD.
5. If a field cannot be found, use null.`;

const INVOICE_PROMPT = `You are a precise document parsing assistant. Extract structured data from the following Invoice document.

Return ONLY a valid JSON object (no markdown, no backticks, no explanation):
{
  "invoiceNumber": "string",
  "poNumber": "string",
  "invoiceDate": "YYYY-MM-DD",
  "vendorName": "string",
  "items": [
    {
      "sku": "string",
      "description": "string",
      "quantity": number,
      "unitPrice": number
    }
  ]
}

CRITICAL RULES:
1. IMPORTANT: The PO number may appear as "Customer Order No.", "Customer Order Number", "PO No.", "Purchase Order No.", "Order No.", or "Reference". Extract it as poNumber regardless of the label used.
2. For sku: extract the exact item/SKU/product code from the invoice.
3. All quantities and prices must be numbers. invoiceDate must be YYYY-MM-DD.
4. If a field cannot be found, use null.`;

// ─────────────────────────────────────────────────────────────────────────────
// MAIN EXPORT: parseDocument(rawText, documentType)
// ─────────────────────────────────────────────────────────────────────────────
export const parseDocumentWithGemini = async (rawText, documentType) => {
  let prompt;
  if (documentType === 'po') {
    prompt = PO_PROMPT;
  } else if (documentType === 'grn') {
    prompt = GRN_PROMPT;
  } else if (documentType === 'invoice') {
    prompt = INVOICE_PROMPT;
  } else {
    throw new Error(`Unsupported documentType: ${documentType}`);
  }

  const fullPrompt = `${prompt}\n\nDocument text:\n${rawText}`;

  console.log(`[geminiParser] Parsing ${documentType} document...`);
  const model = getModel();
  const result = await withRetry(() => model.generateContent(fullPrompt));
  const responseText = result.response.text();
  const parsed = cleanAndParse(responseText);
  console.log(`[geminiParser] Successfully parsed ${documentType}:`, JSON.stringify(parsed));
  return parsed;
};

/**
 * Normalizes item descriptions across different documents to a canonical sorted token format.
 * This is crucial because different systems (PO, GRN, Invoices) use different description naming conventions
 * for the exact same products.
 *
 * @param {string} description
 * @returns {string} canonical key
 */
export const normalizeItemKey = (description) => {
  if (!description) return 'unknown';

  let s = description.toLowerCase().trim();

  // 1. Normalize spelling variations and synonyms
  s = s.replace(/vegetable/g, 'veg');
  s = s.replace(/kabab/g, 'kebab');
  s = s.replace(/pieces/g, 'pcs');
  s = s.replace(/cuts/g, 'cut');

  // 2. Normalize decimals (e.g. 24.0 -> 24)
  s = s.replace(/(\d+)\.0\b/g, '$1');

  // 3. Remove space between number and unit (e.g. "250 g" -> "250g")
  s = s.replace(/(\d+)\s+(g|pcs)\b/g, '$1$2');

  // 4. Remove brand names, filler words, and prefixes
  s = s.replace(/\bpsm\b/g, '');
  s = s.replace(/\brtc\b/g, '');
  s = s.replace(/\bfrozen\b/g, '');
  s = s.replace(/\bskinless\b/g, '');
  s = s.replace(/\bcheesy\b/g, '');
  s = s.replace(/\bchicken\b/g, '');
  s = s.replace(/\bmeatigo\b/g, '');

  // 5. Remove any non-alphanumeric chars
  s = s.replace(/[^a-z0-9]/g, ' ');

  // 6. Tokenize, sort, and join to build a robust layout-insensitive key
  const tokens = s.split(/\s+/).filter(Boolean);
  tokens.sort();

  return tokens.join('-');
};

