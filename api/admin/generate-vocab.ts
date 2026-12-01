import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handleGenerateVocabRequest } from '../_lib/vocabGenerator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(req, res, '/api/admin/generate-vocab', handleGenerateVocabRequest);
}
