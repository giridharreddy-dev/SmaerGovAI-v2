import { GoogleGenAI } from '@google/genai';

/**
 * Creates a Gemini AI client configured with GEMINI_API_KEY when available.
 * Returns null so callers fall back cleanly to deterministic offline mode.
 * @returns {GoogleGenAI|null}
 */
export function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : '';
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const aiClient = getGeminiClient();

export { aiClient };
