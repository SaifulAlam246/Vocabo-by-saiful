import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/vercelAdapter.js';
import { handleAdminUsersRequest } from '../_lib/adminUsersManager.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(req, res, '/api/admin/users', (minimalReq, minimalRes) =>
    handleAdminUsersRequest(
      {
        ...minimalReq,
        url: req.url,
      },
      minimalRes
    )
  );
}
