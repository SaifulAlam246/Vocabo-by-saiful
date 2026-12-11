import {
  runVercelHandler,
  type VercelRequest,
  type VercelResponse,
} from '../../../_lib/vercelAdapter.js';
import { handleBulkImportJobByIdRequest } from '../../../_lib/bulkImportManager.js';

function extractJobIdFromUrl(url: string | undefined): string {
  if (!url) return '';
  try {
    const parsed = new URL(url, 'http://localhost');
    const segments = parsed.pathname.split('/').filter(Boolean);
    return decodeURIComponent(segments[segments.length - 1] ?? '');
  } catch {
    return '';
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  await runVercelHandler(req, res, '/api/admin/bulk-import/jobs/[id]', (minimalReq, minimalRes) =>
    handleBulkImportJobByIdRequest(
      {
        ...minimalReq,
        url: req.url,
      },
      minimalRes,
      { jobId: extractJobIdFromUrl(req.url) }
    )
  );
}
