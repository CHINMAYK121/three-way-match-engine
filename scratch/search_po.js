import fs from 'fs';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

async function main() {
  const buffer = fs.readFileSync('/Users/chinnu/Desktop/Or/three-way-match-engine/Upload/PO.pdf');
  const data = await pdfParse(buffer);
  const text = data.text;
  
  console.log("Includes '11423'?", text.includes('11423'));
  console.log("Includes '19022010'?", text.includes('19022010'));
  
  // Print lines with 11423
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    if (line.includes('11423')) {
      console.log(`Line ${idx}: ${line}`);
      // Print surrounding context
      console.log(`Context:\n${lines.slice(Math.max(0, idx-5), idx+5).join('\n')}`);
    }
  });
}
main();
