import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handlePracticeStudioGenerateRequest } from '../_lib/practiceStudioGenerator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(
    req,
    res,
    '/api/practice-studio/generate',
    handlePracticeStudioGenerateRequest
  );
}
