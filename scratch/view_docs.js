import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Document from '../src/models/Document.js';

dotenv.config();

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const docs = await Document.find({ poNumber: 'CI4PO05788' });
  for (const doc of docs) {
    console.log(`=== ${doc.documentType.toUpperCase()} (Filename: ${doc.originalFilename}) ===`);
    console.log("Parsed Data Header:", {
      poNumber: doc.parsedData.poNumber,
      date: doc.parsedData.poDate || doc.parsedData.grnDate || doc.parsedData.invoiceDate,
      vendor: doc.parsedData.vendorName
    });
    console.log(`Items count: ${doc.parsedData.items.length}`);
    console.log("First 3 items:", doc.parsedData.items.slice(0, 3));
    console.log("\n");
  }
  await mongoose.disconnect();
}
main();
