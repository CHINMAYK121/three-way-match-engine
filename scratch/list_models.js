import dotenv from 'dotenv';
import fetch from 'node-fetch';

dotenv.config();

const apiKey = process.env.GEMINI_API_KEY;

async function main() {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    const data = await res.json();
    if (data.models) {
      const names = data.models.map(m => m.name);
      console.log(names.filter(n => n.includes('gemini')));
    } else {
      console.log("No models found:", data);
    }
  } catch (err) {
    console.error(err);
  }
}
main();
