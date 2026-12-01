import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handleGenerateStructureRequest } from '../_lib/structureGenerator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(
    req,
    res,
    '/api/admin/generate-structure',
    handleGenerateStructureRequest
  );
}
