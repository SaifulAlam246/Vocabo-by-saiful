import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleGenerateVocabRequest } from './api/_lib/vocabGenerator.ts';
import { handleGenerateStructureRequest } from './api/_lib/structureGenerator.ts';
import { handlePracticeEvaluateRequest } from './api/_lib/sentencePracticeEvaluator.ts';
import { handlePracticeStudioGenerateRequest } from './api/_lib/practiceStudioGenerator.ts';
import { handlePracticeStudioEvaluateRequest } from './api/_lib/practiceStudioEvaluator.ts';
import { handleAdminUsersRequest } from './api/_lib/adminUsersManager.ts';
import {
  handleBulkImportJobByIdRequest,
  handleBulkImportJobsRequest,
  handleBulkImportProcessBatchRequest,
} from './api/_lib/bulkImportManager.ts';
import { handleSessionValidationRequest } from './api/_lib/sessionValidator.ts';
import { buildApiErrorBody, extractStatusCode } from './api/_lib/serverAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.use('/api', (_req, res, next) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  // Server-side AI Vocabulary Generator API (Admin-authenticated)
  app.all('/api/admin/generate-vocab', async (req, res) => {
    try {
      await handleGenerateVocabRequest(
        {
          method: req.method,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in AI vocabulary generator.',
          })
        );
      }
    }
  });

  // Server-side AI Sentence Structure Generator API (Admin-authenticated)
  app.all('/api/admin/generate-structure', async (req, res) => {
    try {
      await handleGenerateStructureRequest(
        {
          method: req.method,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in AI sentence structure generator.',
          })
        );
      }
    }
  });

  // Server-side 30-Day Session Lifetime Verification API
  app.all('/api/auth/session', async (req, res) => {
    try {
      await handleSessionValidationRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Unable to validate authentication session.',
          })
        );
      }
    }
  });

  // Server-side Admin User Management API (Admin-authenticated)
  app.all('/api/admin/users', async (req, res) => {
    try {
      await handleAdminUsersRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in admin user management.',
          })
        );
      }
    }
  });

  app.all('/api/admin/users/:id', async (req, res) => {
    try {
      await handleAdminUsersRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res,
        { targetUserId: req.params.id }
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in admin user management.',
          })
        );
      }
    }
  });

  // Server-side Admin Bulk Vocabulary Import APIs (Admin-authenticated)
  app.all('/api/admin/bulk-import/jobs', async (req, res) => {
    try {
      await handleBulkImportJobsRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in bulk vocabulary import jobs.',
          })
        );
      }
    }
  });

  app.all('/api/admin/bulk-import/jobs/:id', async (req, res) => {
    try {
      await handleBulkImportJobByIdRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res,
        { jobId: req.params.id }
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in bulk vocabulary import job status.',
          })
        );
      }
    }
  });

  app.all('/api/admin/bulk-import/process-batch', async (req, res) => {
    try {
      await handleBulkImportProcessBatchRequest(
        {
          method: req.method,
          url: req.originalUrl || req.url,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in bulk vocabulary batch processor.',
          })
        );
      }
    }
  });

  // Server-side Smart Sentence Practice Evaluation API
  app.all('/api/sentence-practice/evaluate', async (req, res) => {
    try {
      await handlePracticeEvaluateRequest(
        {
          method: req.method,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in sentence practice evaluator.',
          })
        );
      }
    }
  });

  // Server-side AI Practice Studio Generator API
  app.all('/api/practice-studio/generate', async (req, res) => {
    try {
      await handlePracticeStudioGenerateRequest(
        {
          method: req.method,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in AI practice generator.',
          })
        );
      }
    }
  });

  // Server-side AI Practice Studio Evaluation API
  app.all('/api/practice-studio/evaluate', async (req, res) => {
    try {
      await handlePracticeStudioEvaluateRequest(
        {
          method: req.method,
          headers: req.headers,
          body: req.body,
          ip: req.ip,
        },
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json(
          buildApiErrorBody(err, {
            code: 'INTERNAL_ERROR',
            fallback: 'Internal server error in AI practice evaluator.',
          })
        );
      }
    }
  });

  // Ensure unknown /api/* routes and /api JSON body parse errors never fall through to HTML
  app.use('/api', (_req, res) => {
    res.status(404).json(buildApiErrorBody('API route not found.', { code: 'NOT_FOUND' }));
  });

  app.use(
    '/api',
    (
      err: { status?: number; statusCode?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (res.headersSent) return;
      const status = extractStatusCode(err, 400);
      res.status(status).json(
        buildApiErrorBody(err, {
          code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
          fallback: 'Invalid API request.',
        })
      );
    }
  );

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (req, res) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) {
          res.status(404).json(buildApiErrorBody('API route not found.', { code: 'NOT_FOUND' }));
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
