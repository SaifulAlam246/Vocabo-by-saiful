import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handlePracticeEvaluateRequest } from '../_lib/sentencePracticeEvaluator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(
    req,
    res,
    '/api/sentence-practice/evaluate',
    handlePracticeEvaluateRequest
  );
}
