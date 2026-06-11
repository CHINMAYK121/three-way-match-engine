import mongoose from 'mongoose';

const documentSchema = new mongoose.Schema({
  documentType: {
    type: String,
    required: true,
    enum: ['po', 'grn', 'invoice']
  },
  poNumber: {
    type: String,
    required: true,
    index: true
  },
  parsedData: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  rawText: {
    type: String,
    required: true
  },
  originalFilename: {
    type: String,
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Compound index for efficient lookups
documentSchema.index({ poNumber: 1, documentType: 1 });

const Document = mongoose.model('Document', documentSchema);
export default Document;
