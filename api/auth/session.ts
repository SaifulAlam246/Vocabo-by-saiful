import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handleSessionValidationRequest } from '../_lib/sessionValidator.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(req, res, '/api/auth/session', (minimalReq, minimalRes) =>
    handleSessionValidationRequest(
      {
        ...minimalReq,
        url: req.url,
      },
      minimalRes
    )
  );
}
