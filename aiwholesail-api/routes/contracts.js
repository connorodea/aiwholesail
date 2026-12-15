const express = require('express');
const { body, param, validationResult } = require('express-validator');
const { query } = require('../config/database');
const { authenticate } = require('../middleware/auth');
const { logEvent, EVENTS } = require('../lib/events');
const { asyncHandler } = require('../middleware/errorHandler');
const { generateContractPdf } = require('../lib/contractPdf');

const router = express.Router();

/**
 * GET /api/contracts
 * List all contracts for the authenticated user
 */
router.get('/', authenticate, asyncHandler(async (req, res) => {
  const result = await query(
    'SELECT * FROM contracts WHERE user_id = $1 ORDER BY created_at DESC',
    [req.user.id]
  );

  res.json({ contracts: result.rows });
}));

/**
 * GET /api/contracts/:id
 * Get a specific contract
 */
router.get('/:id', authenticate, [
  param('id').isUUID(),
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Invalid contract ID' });
  }

  const result = await query(
    'SELECT * FROM contracts WHERE id = $1 AND user_id = $2',
    [req.params.id, req.user.id]
  );

  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Contract not found' });
  }

  res.json(result.rows[0]);
}));

/**
 * GET /api/contracts/:id/download
 * Re-generate and return base64 PDF for an existing saved contract
 */
router.get('/:id/download', authenticate, [
  param('id').isUUID(),
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Invalid contract ID' });
  }

  const result = await query(
    'SELECT * FROM contracts WHERE id = $1 AND user_id = $2',
    [req.params.id, req.user.id]
  );

  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Contract not found' });
  }

  const row = result.rows[0];
  const pdfBase64 = await generateContractPdf(row.contract_type, row.contract_data || {});
  res.json({
    contract: row,
    pdfBase64,
  });
}));

/**
 * GET /api/contracts/lead/:leadId
 * Get contracts for a specific lead
 */
router.get('/lead/:leadId', authenticate, [
  param('leadId').isUUID(),
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Invalid lead ID' });
  }

  const result = await query(
    'SELECT * FROM contracts WHERE lead_id = $1 AND user_id = $2 ORDER BY created_at DESC',
    [req.params.leadId, req.user.id]
  );

  res.json({ contracts: result.rows });
}));

/**
 * POST /api/contracts/generate
 * Generate a contract PDF and save the record
 */
router.post('/generate', authenticate, [
  body('contractType').isIn(['assignment_agreement', 'purchase_agreement', 'letter_of_intent', 'proof_of_funds']).withMessage('Valid contract type required'),
  body('buyer').isObject().withMessage('Buyer data required'),
  body('propertyAddress').custom((val, { req }) => {
    if (req.body.contractType === 'proof_of_funds') return true;
    if (!val) throw new Error('Property address required');
    return true;
  }),
  body('seller').custom((val, { req }) => {
    if (req.body.contractType === 'proof_of_funds') return true;
    if (!val || typeof val !== 'object') throw new Error('Seller data required');
    return true;
  }),
  body('proofOfFunds.amount').custom((val, { req }) => {
    if (req.body.contractType !== 'proof_of_funds') return true;
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) throw new Error('Proof-of-funds amount must be a positive number');
    return true;
  }),
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Validation failed', errors: errors.array() });
  }

  const contractData = req.body;
  const { contractType } = contractData;

  const pdfBase64 = await generateContractPdf(contractType, contractData);
  const pdfFilename = `${contractType}_${Date.now()}.pdf`;

  const result = await query(
    `INSERT INTO contracts (user_id, lead_id, contract_type, contract_data, pdf_filename)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [
      req.user.id,
      contractData.leadId || null,
      contractType,
      JSON.stringify(contractData),
      pdfFilename,
    ]
  );

  logEvent(req.user.id, EVENTS.CONTRACT_GENERATED, { contract_type: contractType });

  res.status(201).json({
    contract: result.rows[0],
    pdfBase64,
  });
}));

/**
 * DELETE /api/contracts/:id
 * Delete a contract
 */
router.delete('/:id', authenticate, [
  param('id').isUUID(),
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Invalid contract ID' });
  }

  const result = await query(
    'DELETE FROM contracts WHERE id = $1 AND user_id = $2 RETURNING id',
    [req.params.id, req.user.id]
  );

  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Contract not found' });
  }

  res.json({ message: 'Contract deleted', id: result.rows[0].id });
}));

module.exports = router;
