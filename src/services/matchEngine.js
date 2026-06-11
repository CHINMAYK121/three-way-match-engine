import Document from '../models/Document.js';
import MatchResult from '../models/MatchResult.js';
import { parseDate, normalizeItemKey } from './geminiParser.js';

/**
 * Runs the three-way match engine for a given PO number.
 * Fetches ALL documents from the unified Document collection,
 * computes item-level and global matching, and upserts the MatchResult.
 *
 * @param {string} poNumber
 * @returns {Promise<Object>} The upserted MatchResult document
 */
export const computeAndSaveMatch = async (poNumber) => {
  console.log(`[matchEngine] Starting match for poNumber: ${poNumber}`);

  // STEP 1 — Fetch all documents for this poNumber
  const allDocs = await Document.find({ poNumber }).lean();
  const pos = allDocs.filter(d => d.documentType === 'po');
  const grns = allDocs.filter(d => d.documentType === 'grn');
  const invoices = allDocs.filter(d => d.documentType === 'invoice');

  const documentSummary = {
    poCount: pos.length,
    grnCount: grns.length,
    invoiceCount: invoices.length
  };

  // STEP 2 — Check insufficient_documents
  if (pos.length === 0 || grns.length === 0 || invoices.length === 0) {
    const reasons = [];
    const missing = [];
    if (pos.length === 0)      { reasons.push('missing_po');      missing.push('PO');      }
    if (grns.length === 0)     { reasons.push('missing_grn');     missing.push('GRN');     }
    if (invoices.length === 0) { reasons.push('missing_invoice'); missing.push('Invoice'); }

    const summary = `Insufficient documents for matching. Missing: ${missing.join(', ')}.`;
    console.log(`[matchEngine] ${summary}`);

    return await MatchResult.findOneAndUpdate(
      { poNumber },
      {
        $set: {
          overallStatus: 'insufficient_documents',
          reasons,
          itemBreakdown: [],
          documentSummary,
          lastEvaluatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );
  }

  // STEP 3 — Check duplicate_po
  if (pos.length > 1) {
    console.log(`[matchEngine] Duplicate PO detected for: ${poNumber}`);
    return await MatchResult.findOneAndUpdate(
      { poNumber },
      {
        $set: {
          overallStatus: 'mismatch',
          reasons: ['duplicate_po'],
          itemBreakdown: [],
          documentSummary,
          lastEvaluatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );
  }

  const po = pos[0];
  const poData = po.parsedData;
  const poItems = poData.items || [];

  // STEP 4 — Build aggregated quantity maps
  // Use stored itemKey if present, otherwise fall back to normalizing description
  const getItemKey = (item) => item.itemKey || normalizeItemKey(item.description);

  const poQtyMap = {};
  const poDescMap = {};
  for (const item of poItems) {
    const key = getItemKey(item);
    poQtyMap[key] = (poQtyMap[key] || 0) + (Number(item.quantity) || 0);
    poDescMap[key] = item.description || '';
  }

  // Aggregate GRN quantities across ALL GRNs
  const grnQtyMap = {};
  for (const grn of grns) {
    for (const item of (grn.parsedData?.items || [])) {
      const key = getItemKey(item);
      grnQtyMap[key] = (grnQtyMap[key] || 0) + (Number(item.receivedQuantity) || 0);
      if (!poDescMap[key]) poDescMap[key] = item.description || '';
    }
  }

  // Aggregate Invoice quantities across ALL Invoices
  const invoiceQtyMap = {};
  for (const inv of invoices) {
    for (const item of (inv.parsedData?.items || [])) {
      const key = getItemKey(item);
      invoiceQtyMap[key] = (invoiceQtyMap[key] || 0) + (Number(item.quantity) || 0);
      if (!poDescMap[key]) poDescMap[key] = item.description || '';
    }
  }

  // STEP 5 — Item-level matching
  const allItemKeys = new Set([
    ...Object.keys(poQtyMap),
    ...Object.keys(grnQtyMap),
    ...Object.keys(invoiceQtyMap)
  ]);

  const itemBreakdown = [];

  for (const itemKey of allItemKeys) {
    const poQty = poQtyMap[itemKey] ?? 0;
    const grnQty = grnQtyMap[itemKey] ?? 0;
    const invoiceQty = invoiceQtyMap[itemKey] ?? 0;
    const reasons = [];

    // Check item existence
    if (!(itemKey in poQtyMap)) {
      reasons.push('item_missing_in_po');
    }

    // Rule 1: GRN qty must not exceed PO qty
    if (grnQty > poQty && poQty > 0) {
      reasons.push('grn_qty_exceeds_po_qty');
    }

    // Rule 2: Invoice qty must not exceed GRN qty
    if (invoiceQty > grnQty) {
      reasons.push('invoice_qty_exceeds_grn_qty');
    }

    // Rule 3: Invoice qty must not exceed PO qty
    if (invoiceQty > poQty && poQty > 0) {
      reasons.push('invoice_qty_exceeds_po_qty');
    }

    // Determine item-level status
    const hasMismatch = reasons.some(r =>
      r.includes('exceeds') || r === 'item_missing_in_po'
    );

    let status;
    if (hasMismatch) {
      status = 'mismatch';
    } else if (reasons.length === 0 && grnQty === poQty && invoiceQty === poQty) {
      status = 'matched';
    } else {
      status = 'partially_received';
    }

    itemBreakdown.push({
      itemKey,
      description: poDescMap[itemKey] || '',
      poQty,
      totalGrnQty: grnQty,
      invoiceQty,
      status,
      reasons
    });
  }

  // STEP 6 — Date validation (global check)
  // Rule 4: Invoice date must not be after PO date
  const globalReasons = [];
  const poDate = parseDate(poData.poDate);

  for (const inv of invoices) {
    const invData = inv.parsedData;
    const invDate = parseDate(invData.invoiceDate);
    if (poDate && invDate && invDate > poDate) {
      globalReasons.push(`invoice_date_after_po_date:${invData.invoiceNumber || 'unknown'}`);
    }
  }

  // STEP 7 — Determine overall status
  const allReasons = [...globalReasons];
  const anyMismatch = itemBreakdown.some(r => r.status === 'mismatch') || globalReasons.length > 0;
  const allMatched = itemBreakdown.every(r => r.status === 'matched') && globalReasons.length === 0;

  let overallStatus;
  if (anyMismatch) {
    overallStatus = 'mismatch';
  } else if (allMatched) {
    overallStatus = 'matched';
  } else {
    overallStatus = 'partially_matched';
  }

  // Collect all reasons
  itemBreakdown.forEach(item => {
    if (item.reasons.length > 0) {
      allReasons.push(`${item.itemKey}: ${item.reasons.join(', ')}`);
    }
  });

  console.log(`[matchEngine] Result for ${poNumber}: ${overallStatus}`);

  // STEP 8 — Upsert MatchResult
  return await MatchResult.findOneAndUpdate(
    { poNumber },
    {
      $set: {
        overallStatus,
        reasons: allReasons,
        itemBreakdown,
        documentSummary,
        lastEvaluatedAt: new Date()
      }
    },
    { upsert: true, new: true }
  );
};
