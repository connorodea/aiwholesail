/**
 * contracts_generator — Instant Branded Real Estate Contract, Assignment, LOI
 * & Proof-of-Funds PDF Generator Tool.
 *
 * Generates real branded PDFs via `lib/contractPdf.js`, persists them to the
 * `contracts` table, and streams a live 1-click downloadable PDF card straight
 * into the user's chat conversation.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { generateContractPdf, CONTRACT_TITLES } = require('../../contractPdf');
const { logEvent, EVENTS } = require('../../events');
const { requireAgentUser, emitAgentArtifact } = require('../context');
const { evaluateActionGate } = require('../actionGate');

const partySchema = z.object({
  name: z.string().optional(),
  entity: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
});

const inputSchema = z.object({
  action: z.enum([
    'generate',
    'list_contracts',
    'get_contract',
  ]).default('generate'),
  contract_id: z.string().optional().describe('UUID of saved contract (get_contract).'),
  contract_type: z.enum([
    'purchase_agreement',
    'assignment_agreement',
    'letter_of_intent',
    'proof_of_funds',
  ]).optional().describe('Type of real estate document to generate.'),
  property_address: z.string().optional().describe('Full subject property street address, city, state, ZIP.'),
  property_legal_description: z.string().optional(),
  lead_id: z.string().optional(),
  seller: partySchema.optional().describe('Property seller details.'),
  buyer: partySchema.optional().describe('Wholesaler / buyer entity details.'),
  assignee: partySchema.optional().describe('End cash-buyer assignee details (for assignment_agreement).'),
  purchase_price: z.number().positive().optional(),
  earnest_money: z.number().min(0).optional(),
  assignment_fee: z.number().min(0).optional(),
  closing_date: z.string().optional().describe('ISO date YYYY-MM-DD (defaults to +21 days if omitted).'),
  inspection_period_days: z.number().int().min(0).max(90).optional().describe('Inspection contingency window in days (default 10).'),
  inspection_contingency: z.boolean().optional(),
  financing_contingency: z.boolean().optional(),
  appraisal_contingency: z.boolean().optional(),
  title_company: z.string().optional(),
  additional_terms: z.string().optional(),
  pof_amount: z.number().positive().optional().describe('Verified funds amount (required when contract_type=proof_of_funds).'),
  pof_funds_source: z.string().optional().describe('e.g. "Private Capital Reserves / Liquid Cash Account"'),
});

const contractsGenerator = betaZodTool({
  name: 'contracts_generator',
  description:
    'Generate downloadable branded PDF real-estate documents (purchase_agreement, assignment_agreement, letter_of_intent, proof_of_funds) and save them to the user\'s Contracts vault, or list/retrieve existing contracts. Emits a live PDF download card in chat.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();

    if (input.action === 'list_contracts') {
      const res = await query(
        `SELECT id, lead_id, contract_type, pdf_filename, contract_data, created_at
           FROM contracts
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 20`,
        [user.id]
      );
      const list = res.rows.map((c) => ({
        contract_id: c.id,
        contract_type: c.contract_type,
        title: CONTRACT_TITLES[c.contract_type] || c.contract_type,
        property_address: c.contract_data?.propertyAddress || null,
        purchase_price: c.contract_data?.terms?.purchasePrice || c.contract_data?.proofOfFunds?.amount || null,
        pdf_filename: c.pdf_filename,
        created_at: c.created_at,
      }));
      return [{ type: 'text', text: JSON.stringify({ count: list.length, contracts: list }, null, 2) }];
    }

    if (input.action === 'get_contract') {
      if (!input.contract_id) {
        return [{ type: 'text', text: 'Error: contract_id is required for get_contract.' }];
      }
      const res = await query('SELECT * FROM contracts WHERE id = $1 AND user_id = $2', [input.contract_id, user.id]);
      if (res.rows.length === 0) {
        return [{ type: 'text', text: `Contract ${input.contract_id} not found.` }];
      }
      return [{ type: 'text', text: JSON.stringify(res.rows[0], null, 2) }];
    }

    // Generate contract PDF
    evaluateActionGate({ toolName: 'contracts_generator', action: 'generate', input });
    const contractType = input.contract_type || 'letter_of_intent';
    if (contractType !== 'proof_of_funds' && !input.property_address) {
      return [{ type: 'text', text: 'Error: property_address is required to generate a purchase agreement, assignment agreement, or LOI.' }];
    }

    const defaultClose = new Date(Date.now() + 21 * 86400 * 1000).toISOString().slice(0, 10);
    const buyerInfo = {
      name: input.buyer?.name || user.fullName || user.email?.split('@')[0] || 'Investor Buyer',
      entity: input.buyer?.entity || 'And/Or Assigns',
      address: input.buyer?.address || '',
      phone: input.buyer?.phone || '',
      email: input.buyer?.email || user.email || '',
    };
    const sellerInfo = {
      name: input.seller?.name || 'Owner of Record',
      entity: input.seller?.entity || '',
      address: input.seller?.address || input.property_address || '',
      phone: input.seller?.phone || '',
      email: input.seller?.email || '',
    };

    const contractData = {
      contractType,
      propertyAddress: input.property_address || '',
      propertyLegalDescription: input.property_legal_description || '',
      leadId: input.lead_id || null,
      seller: sellerInfo,
      buyer: buyerInfo,
      assignee: input.assignee || undefined,
      terms: {
        purchasePrice: input.purchase_price || 0,
        earnestMoney: input.earnest_money != null ? input.earnest_money : 1000,
        assignmentFee: input.assignment_fee != null ? input.assignment_fee : (contractType === 'assignment_agreement' ? 12000 : 0),
        closingDate: input.closing_date || defaultClose,
        inspectionPeriod: input.inspection_period_days != null ? input.inspection_period_days : 10,
        inspectionContingency: input.inspection_contingency ?? true,
        financingContingency: input.financing_contingency ?? false,
        appraisalContingency: input.appraisal_contingency ?? false,
        titleCompany: input.title_company || '',
        additionalTerms:
          input.additional_terms ||
          (contractType === 'purchase_agreement'
            ? 'Buyer may assign this Agreement without Seller consent unless prohibited by state law. Property sold in AS-IS condition with right to inspect and market equitable interest.'
            : ''),
      },
      proofOfFunds: contractType === 'proof_of_funds'
        ? {
            amount: input.pof_amount || input.purchase_price || 250000,
            fundsSource: input.pof_funds_source || 'Liquid Investment Capital Reserves',
            issuerName: buyerInfo.name,
            issuerEntity: buyerInfo.entity,
            issuerEmail: buyerInfo.email,
            issuerPhone: buyerInfo.phone,
          }
        : undefined,
    };

    const pdfBase64 = await generateContractPdf(contractType, contractData);
    const pdfFilename = `${contractType}_${Date.now()}.pdf`;

    const saved = await query(
      `INSERT INTO contracts (user_id, lead_id, contract_type, contract_data, pdf_filename)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, contract_type, pdf_filename, created_at`,
      [
        user.id,
        input.lead_id || null,
        contractType,
        JSON.stringify(contractData),
        pdfFilename,
      ]
    );

    try {
      logEvent(user.id, EVENTS.CONTRACT_GENERATED, { contract_type: contractType, source: 'ai_agent' });
    } catch { /* non-fatal */ }

    const row = saved.rows[0];
    const metaSummary = {
      contract_id: row.id,
      contract_type: contractType,
      document_title: CONTRACT_TITLES[contractType] || contractType,
      property_address: contractData.propertyAddress || null,
      buyer_name: buyerInfo.name,
      seller_name: sellerInfo.name,
      assignee_name: input.assignee?.name || null,
      purchase_price: contractType === 'proof_of_funds'
        ? contractData.proofOfFunds.amount
        : contractData.terms.purchasePrice,
      earnest_money: contractData.terms.earnestMoney,
      assignment_fee: contractData.terms.assignmentFee || null,
      closing_date: contractData.terms.closingDate,
      pdf_filename: row.pdf_filename,
      created_at: row.created_at,
    };

    emitAgentArtifact({
      kind: 'contract_pdf',
      title: `${metaSummary.document_title}`,
      subtitle: metaSummary.property_address || `$${Number(metaSummary.purchase_price || 0).toLocaleString()}`,
      data: {
        ...metaSummary,
        pdf_base64: pdfBase64,
      },
      // Persist metadata without multi-KB base64 inside chat_messages row; UI can re-download via /api/contracts/:id/download
      persistedData: metaSummary,
    });

    return [{ type: 'text', text: JSON.stringify({ generated: true, ...metaSummary }, null, 2) }];
  },
});

module.exports = { contractsGenerator };
