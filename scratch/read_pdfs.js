import fs from 'fs';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

async function extractText(filePath) {
  const buffer = fs.readFileSync(filePath);
  const data = await pdfParse(buffer);
  return data.text;
}

async function main() {
  try {
    const poText = await extractText('/Users/chinnu/Desktop/Or/three-way-match-engine/Upload/PO.pdf');
    const grnText = await extractText('/Users/chinnu/Desktop/Or/three-way-match-engine/Upload/GRN.pdf');
    const invoiceText = await extractText('/Users/chinnu/Desktop/Or/three-way-match-engine/Upload/Invoice.pdf');

    console.log("==================== PO TEXT ====================");
    console.log(poText.slice(0, 1500)); // Print first 1500 chars to avoid hitting output size limit
    console.log("\n==================== GRN TEXT ====================");
    console.log(grnText.slice(0, 1500));
    console.log("\n==================== INVOICE TEXT ====================");
    console.log(invoiceText.slice(0, 1500));
  } catch (err) {
    console.error(err);
  }
}
main();
