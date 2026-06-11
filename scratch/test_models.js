import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';

dotenv.config();

const apiKey = process.env.GEMINI_API_KEY;
const genAI = new GoogleGenerativeAI(apiKey);

async function listModels() {
  try {
    // Note: The SDK doesn't expose listModels directly on the client sometimes, let's try calling it or making a request
    // Actually, let's test a few model names to see which ones work.
    const modelsToTest = ['gemini-flash-latest', 'gemini-2.0-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'];
    for (const modelName of modelsToTest) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const res = await model.generateContent("Say hello");
        console.log(`Model ${modelName} works:`, res.response.text());
      } catch (err) {
        console.log(`Model ${modelName} failed:`, err.message);
      }
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

listModels();
