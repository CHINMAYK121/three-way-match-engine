import mongoose from 'mongoose';

const itemBreakdownSchema = new mongoose.Schema({
  itemKey: { type: String, required: true },
  description: { type: String, default: '' },
  poQty: { type: Number, default: 0 },
  totalGrnQty: { type: Number, default: 0 },
  invoiceQty: { type: Number, default: 0 },
  status: {
    type: String,
    required: true,
    enum: ['matched', 'partially_received', 'mismatch']
  },
  reasons: [String]
}, { _id: false });

const matchResultSchema = new mongoose.Schema({
  poNumber: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  overallStatus: {
    type: String,
    required: true,
    enum: ['matched', 'partially_matched', 'mismatch', 'insufficient_documents']
  },
  reasons: [String],
  itemBreakdown: [itemBreakdownSchema],
  documentSummary: {
    poCount: { type: Number, default: 0 },
    grnCount: { type: Number, default: 0 },
    invoiceCount: { type: Number, default: 0 }
  },
  lastEvaluatedAt: {
    type: Date,
    default: Date.now
  }
});

const MatchResult = mongoose.model('MatchResult', matchResultSchema);
export default MatchResult;
