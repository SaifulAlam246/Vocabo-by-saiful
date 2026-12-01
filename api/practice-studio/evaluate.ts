import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handlePracticeStudioEvaluateRequest } from '../_lib/practiceStudioEvaluator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(
    req,
    res,
    '/api/practice-studio/evaluate',
    handlePracticeStudioEvaluateRequest
  );
}
