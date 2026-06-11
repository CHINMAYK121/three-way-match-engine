# Three-Way Match Engine

A Node.js backend that automates **three-way matching** of Purchase Orders (PO), Goods Receipt Notes (GRN), and Invoices. Upload PDF documents, let Google Gemini extract structured data, and get an instant match verdict with detailed item-level breakdowns.

---

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Setup](#setup)
- [API Reference](#api-reference)
- [Item Matching Key](#item-matching-key)
- [Out-of-Order Upload Handling](#out-of-order-upload-handling)
- [Matching Rules](#matching-rules)
- [Additional Validations](#additional-validations)
- [Match Status Values](#match-status-values)
- [Data Model](#data-model)
- [Assumptions](#assumptions)
- [Tradeoffs](#tradeoffs)
- [What I Would Improve](#what-i-would-improve)

---

## Overview

In procurement workflows, a **three-way match** cross-references three documents to ensure that what was ordered (PO), what was received (GRN), and what was billed (Invoice) are consistent. This engine:

1. Accepts PDF uploads for each document type (PO, GRN, Invoice).
2. Extracts structured data (line items, quantities, dates, vendor info) using the **Google Gemini API**.
3. Runs a rule-based matching engine that compares quantities and dates across all three documents.
4. Returns a detailed match result with per-item breakdowns and reason codes.

---

## Tech Stack

| Layer            | Technology                        |
| ---------------- | --------------------------------- |
| Runtime          | Node.js                          |
| Framework        | Express                          |
| Database         | MongoDB via Mongoose              |
| AI Extraction    | Google Gemini API (`gemini-flash-latest`) |
| File Upload      | Multer                           |
| PDF Parsing      | pdf-parse                        |

---

## Setup

### Prerequisites

- Node.js v18+
- MongoDB (local or Atlas)
- A Google Gemini API key

### Installation

```bash
git clone <repo-url>
cd three-way-match-engine
npm install
```

### Environment Variables

Copy the example env file and fill in your values:

```bash
cp .env.example .env
```

| Variable       | Description                          | Example                                      |
| -------------- | ------------------------------------ | -------------------------------------------- |
| `PORT`         | Server port                          | `3000`                                       |
| `MONGODB_URI`  | MongoDB connection string            | `mongodb://localhost:27017/three_way_match`   |
| `GEMINI_API_KEY`| Your Google Gemini API key          | `AIza...`                                    |

### Run

```bash
npm start
```

The server starts on `http://localhost:3000`.

---

## API Reference

### 1. Upload Document

```
POST /documents/upload
Content-Type: multipart/form-data
```

| Field          | Type   | Description                            |
| -------------- | ------ | -------------------------------------- |
| `file`         | File   | PDF document to upload                 |
| `documentType` | Text   | One of: `po`, `grn`, `invoice`         |

**Response `201 Created`:**

```json
{
  "success": true,
  "document": {
    "_id": "665...",
    "documentType": "po",
    "poNumber": "CI4PO05788",
    "parsedData": { ... },
    "originalFilename": "purchase-order.pdf",
    "createdAt": "2026-06-11T07:00:00.000Z"
  },
  "currentMatchStatus": "insufficient_documents"
}
```

---

### 2. Get Document by ID

```
GET /documents/:id
```

Returns the parsed document by its MongoDB `_id`. The `rawText` field is excluded from the response.

**Response `200 OK`:**

```json
{
  "success": true,
  "document": {
    "_id": "665...",
    "documentType": "po",
    "poNumber": "CI4PO05788",
    "parsedData": { ... },
    "originalFilename": "purchase-order.pdf",
    "createdAt": "2026-06-11T07:00:00.000Z"
  }
}
```

**Response `404 Not Found`** — if no document exists with the given ID.

---

### 3. Get Match Result

```
GET /match/:poNumber
```

Returns the match result for a given PO number, along with all linked documents.

**Response `200 OK`:**

```json
{
  "success": true,
  "poNumber": "CI4PO05788",
  "matchResult": {
    "overallStatus": "mismatch",
    "reasons": [
      "invoice_date_after_po_date:IN25MH2504251",
      "FG-P-F-0503: grn_qty_exceeds_po_qty"
    ],
    "itemBreakdown": [ ... ],
    "documentSummary": {
      "poCount": 1,
      "grnCount": 1,
      "invoiceCount": 1
    },
    "lastEvaluatedAt": "2026-06-11T07:00:00.000Z"
  },
  "linkedDocuments": {
    "po": [ ... ],
    "grns": [ ... ],
    "invoices": [ ... ]
  }
}
```

**Response `404 Not Found`** — if no documents exist for the given PO number.

---

## Item Matching Key

We use description-based normalization to match items across documents.

In real-world procurement, each system assigns its own item codes:
- **PO** uses internal SKU codes like `FG-P-F-0503`
- **GRN** uses numeric warehouse codes like `11423`
- **Invoice** uses the vendor's alphanumeric codes like `PSM-CSVM24`

Because direct SKU matching fails across these different coding systems, the matching engine applies a robust **description-based normalization** (`normalizeItemKey()`) at upload time:
1. Converts descriptions to lowercase.
2. Resolves spelling variations and synonyms (e.g., `vegetable` -> `veg`, `kabab` -> `kebab`, `pieces` -> `pcs`, `cuts` -> `cut`).
3. Normalizes decimal quantities (e.g., `24.0` -> `24`) and trims spaces before units (e.g., `250 g` -> `250g`).
4. Strips brand names, filler prefixes, and common descriptive adjectives (such as `psm`, `rtc`, `frozen`, `skinless`, `cheesy`, `chicken`, `meatigo`).
5. Tokenizes, sorts, and joins the remaining words alphabetically to build a layout-insensitive key (e.g., both `"Spicy Veg Momos 24.0 Pieces"` and `"PSM Cheesy Spicy Vegetable Momos 24Pcs"` resolve to the key `24pcs-momos-spicy-veg`).

This pre-computed `itemKey` is persisted in the database under `parsedData.items[].itemKey` and is used to group and aggregate quantities.

---

## Out-of-Order Upload Handling

The match engine **recomputes on every upload**. Documents can be uploaded in any order:

1. **First upload** (e.g., just a PO): returns `insufficient_documents` because all three document types are not yet present.
2. **Second upload** (e.g., a GRN): still returns `insufficient_documents`.
3. **Third upload** (e.g., an Invoice): now all three types exist — a full match is computed and the result is returned.

The `MatchResult` is **upserted** (not appended) on every upload. This means each new upload triggers a fresh evaluation, and the result always reflects the latest set of documents.

---

## Matching Rules

The engine evaluates four quantity/date rules. Each produces a specific **reason code** when violated:

| #  | Rule                                   | Reason Code                    | Description                                              |
| -- | -------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| 1  | GRN quantity exceeds PO quantity       | `grn_qty_exceeds_po_qty`       | Total received quantity across GRNs is more than ordered  |
| 2  | Invoice quantity exceeds GRN quantity  | `invoice_qty_exceeds_grn_qty`  | Billed quantity exceeds what was actually received        |
| 3  | Invoice quantity exceeds PO quantity   | `invoice_qty_exceeds_po_qty`   | Billed quantity exceeds what was originally ordered       |
| 4  | Invoice date is after PO date         | `invoice_date_after_po_date`   | Invoice was dated after the purchase order                |

---

## Additional Validations

| Validation         | Reason Code          | Description                                        |
| ------------------ | -------------------- | -------------------------------------------------- |
| Duplicate PO       | `duplicate_po`       | More than one PO document exists for a PO number   |
| Item missing in PO | `item_missing_in_po` | A GRN/Invoice line item has no corresponding PO item |

---

## Match Status Values

| Status                    | Meaning                                                        |
| ------------------------- | -------------------------------------------------------------- |
| `matched`                 | All items and dates align across PO, GRN, and Invoice          |
| `partially_matched`       | Some items match, but others have discrepancies                |
| `mismatch`                | Significant discrepancies found (quantity overages, date issues)|
| `insufficient_documents`  | Not all three document types (PO, GRN, Invoice) are present   |

---

## Data Model

### Document

Stores each uploaded document (PO, GRN, or Invoice) as a single unified model.

| Field              | Type     | Description                                      |
| ------------------ | -------- | ------------------------------------------------ |
| `documentType`     | String   | `po`, `grn`, or `invoice`                        |
| `poNumber`         | String   | PO number linking related documents              |
| `parsedData`       | Object   | Structured data extracted by Gemini              |
| `rawText`          | String   | Raw text extracted from the PDF (excluded in API)|
| `originalFilename` | String   | Original uploaded filename                       |
| `createdAt`        | Date     | Timestamp of upload                              |

### MatchResult

Stores the computed match result for a PO number.

| Field              | Type     | Description                                      |
| ------------------ | -------- | ------------------------------------------------ |
| `poNumber`         | String   | PO number (unique)                               |
| `overallStatus`    | String   | One of the match status values                   |
| `reasons`          | [String] | List of reason codes explaining the status       |
| `itemBreakdown`    | [Object] | Per-item comparison with quantities and status   |
| `documentSummary`  | Object   | Counts of each document type (`poCount`, `grnCount`, `invoiceCount`) |
| `lastEvaluatedAt`  | Date     | Timestamp of the last match evaluation           |

---

## Assumptions

- **One PO per `poNumber`**: Each PO number maps to exactly one purchase order. Multiple POs with the same number trigger a `duplicate_po` warning.
- **Positive quantities**: All quantities are expected to be positive numbers.
- **Dates in document timezone**: Date comparisons use the dates as extracted from documents without timezone conversion.
- **Gemini may return null**: If Gemini cannot extract a field, it may return `null`. The engine handles missing fields gracefully.
- **SKU normalization uses description parsing**: Cross-system item matching relies on normalized descriptions. If descriptions differ too wildly or contain no common words, the engine will treat them as separate items.

---

## Tradeoffs

| Decision                  | Rationale                                                    |
| ------------------------- | ------------------------------------------------------------ |
| **Synchronous matching**  | Simplicity — match is computed inline during upload. Acceptable for low-volume use; would need a job queue at scale. |
| **No authentication**     | This is a demonstration/submission project. Production use would require auth middleware (JWT, API keys, etc.). |
| **Relies on Gemini accuracy** | Extraction quality depends on the AI model. Malformed or low-quality PDFs may produce incorrect parsed data. |

---

## What I Would Improve

- **Async job queue**: Move PDF parsing and match computation to a background worker (e.g., Bull + Redis) for better scalability and resilience.
- **Unit tests**: Add comprehensive test coverage with Jest/Mocha for the matching engine, API routes, and Gemini extraction.
- **Swagger/OpenAPI docs**: Auto-generate interactive API documentation.
- **Cloud storage**: Store uploaded PDFs in S3/GCS instead of local disk.
- **WebSockets**: Push real-time match status updates to connected clients.
- **Confidence scores**: Return a confidence score from Gemini extraction to flag uncertain parses.

---

## Sample Data

See the `sample-data/` directory for example JSON payloads showing what Gemini extracts from each document type and what a match result looks like.

---

## License

MIT
