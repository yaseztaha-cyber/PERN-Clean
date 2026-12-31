/**
 * Public Benchmark Results API (read-only, unauthenticated).
 *
 * Exposes ONLY benchmark runs that were explicitly published
 * (research_experiments.is_published = TRUE) and completed successfully.
 *
 * This router deliberately:
 *  - never accepts writes,
 *  - never starts a benchmark job,
 *  - never returns organization ids, authors, or unpublished runs,
 *  - does not bypass authorization for /api/research (private research).
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const research = require('../services/research-engine');
const logger = require('../utils/logger');

// GET /api/public/benchmarks?dataset_id=&target_variable=&benchmark_type=&search=&limit=&offset=
router.get('/benchmarks', async (req, res) => {
  try {
    const runs = await research.listPublishedBenchmarks({
      dataset_id: req.query.dataset_id,
      target_variable: req.query.target_variable,
      benchmark_type: req.query.benchmark_type,
      search: req.query.search,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.set('Cache-Control', 'public, max-age=60');
    res.json(runs);
  } catch (err) {
    logger.error('[PublicBenchmarks] list failed', { error: err.message });
    res.status(500).json({ error: 'Unable to load published benchmark results' });
  }
});

// GET /api/public/benchmarks/:id
router.get('/benchmarks/:id', async (req, res) => {
  try {
    const run = await research.getPublishedBenchmark(req.params.id);
    if (!run) {
      return res.status(404).json({ error: 'Published benchmark result not found' });
    }
    res.set('Cache-Control', 'public, max-age=60');
    res.json(run);
  } catch (err) {
    logger.error('[PublicBenchmarks] get failed', { error: err.message });
    res.status(500).json({ error: 'Unable to load published benchmark result' });
  }
});

// ---------------------------------------------------------------------------
// Model Laboratory registry (read-only).
//
// The pern-ai Model Laboratory writes a sanitized snapshot (no filesystem
// paths, no organization data, no artifacts) with:
//
//     python -m app.model_lab export-public
//
// This router only ever reads that fixed, environment-configured file; the
// path is never derived from request input, and nothing here can write or
// start a job.  Point MODEL_LAB_REGISTRY at a mounted file in deployment.
// ---------------------------------------------------------------------------
const MODEL_LAB_REGISTRY = process.env.MODEL_LAB_REGISTRY
  || path.join(__dirname, '..', '..', 'pern-ai', 'models', 'model_lab', 'public_registry.json');

function loadModelLabRegistry() {
  try {
    return JSON.parse(fs.readFileSync(MODEL_LAB_REGISTRY, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      logger.error('[PublicBenchmarks] model lab registry unreadable', { error: err.message });
    }
    return null;
  }
}

function modelLabMissing(res) {
  return res.status(404).json({
    error: 'Model Laboratory registry not published',
    hint: 'run `python -m app.model_lab export-public` in pern-ai (or set MODEL_LAB_REGISTRY)',
  });
}

// GET /api/public/model-lab/registry
router.get('/model-lab/registry', (req, res) => {
  const registry = loadModelLabRegistry();
  if (!registry) return modelLabMissing(res);
  res.set('Cache-Control', 'public, max-age=60');
  res.json(registry);
});

// GET /api/public/model-lab/models
router.get('/model-lab/models', (req, res) => {
  const registry = loadModelLabRegistry();
  if (!registry) return modelLabMissing(res);
  res.set('Cache-Control', 'public, max-age=60');
  res.json(registry.models || []);
});

// GET /api/public/model-lab/models/:id
router.get('/model-lab/models/:id', (req, res) => {
  const registry = loadModelLabRegistry();
  if (!registry) return modelLabMissing(res);
  const model = (registry.models || []).find((m) => m.model_id === req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found in the public registry' });
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ ...model, card: (registry.model_cards || {})[req.params.id] || null });
});

// GET /api/public/model-lab/runs/:id
router.get('/model-lab/runs/:id', (req, res) => {
  const registry = loadModelLabRegistry();
  if (!registry) return modelLabMissing(res);
  const run = (registry.runs || []).find((r) => r.run_id === req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found in the public registry' });
  res.set('Cache-Control', 'public, max-age=60');
  res.json(run);
});

module.exports = router;
