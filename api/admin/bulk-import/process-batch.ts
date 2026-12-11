import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../../_lib/vercelAdapter.js';
import { handleBulkImportProcessBatchRequest } from '../../_lib/bulkImportManager.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(
    req,
    res,
    '/api/admin/bulk-import/process-batch',
    (minimalReq, minimalRes) =>
      handleBulkImportProcessBatchRequest(
        {
          ...minimalReq,
          url: req.url,
        },
        minimalRes
      )
  );
}
