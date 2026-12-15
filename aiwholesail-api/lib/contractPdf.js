/**
 * Shared branded PDF generator for Real Estate Contracts, Assignments, LOIs,
 * and Proof-of-Funds letters.
 *
 * Used by both `routes/contracts.js` (REST API) and `lib/agent/tools/contractsGenerator.js`
 * (AI Agent & Dispositions subagent).
 */

const PDFDocument = require('pdfkit');
const {
  COLORS,
  PAGE,
  drawPageHeader,
  drawSectionHeader,
  drawCallout,
  drawFooter,
  formatCurrency: brandFormatCurrency,
  formatDate: brandFormatDate,
} = require('./pdfBrand');

const CONTRACT_TITLES = {
  assignment_agreement: 'WHOLESALE ASSIGNMENT OF CONTRACT',
  purchase_agreement: 'REAL ESTATE PURCHASE AGREEMENT',
  letter_of_intent: 'LETTER OF INTENT TO PURCHASE',
  proof_of_funds: 'PROOF OF FUNDS',
};

function renderProofOfFunds(doc, data) {
  const { propertyAddress, buyer = {}, proofOfFunds = {} } = data;

  const issuer = {
    name: proofOfFunds.issuerName || buyer.name || '',
    entity: proofOfFunds.issuerEntity || buyer.entity || '',
    title: proofOfFunds.issuerTitle || '',
    address: proofOfFunds.issuerAddress || buyer.address || '',
    phone: proofOfFunds.issuerPhone || buyer.phone || '',
    email: proofOfFunds.issuerEmail || buyer.email || '',
  };

  const todayIso = new Date().toISOString();
  const expIso = proofOfFunds.expirationDate || '';
  const amountStr = brandFormatCurrency(proofOfFunds.amount);

  drawPageHeader(doc, {
    subtitle: 'PROOF OF FUNDS',
    date: brandFormatDate(todayIso),
  });

  doc.y = 90;
  doc
    .font('Helvetica-Bold')
    .fontSize(22)
    .fillColor(COLORS.ink)
    .text('PROOF OF FUNDS LETTER', PAGE.MARGIN, doc.y, {
      width: doc.page.width - PAGE.MARGIN * 2,
      align: 'center',
    });
  doc.moveDown(0.3);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(COLORS.muted)
    .text(`Issued ${brandFormatDate(todayIso)}`, {
      width: doc.page.width - PAGE.MARGIN * 2,
      align: 'center',
    });
  doc.moveDown(2);

  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor(COLORS.ink)
    .text('TO WHOM IT MAY CONCERN:', PAGE.MARGIN, doc.y);
  doc.moveDown(1);

  const buyerLabel = buyer.entity
    ? `${buyer.name} (${buyer.entity})`
    : (buyer.name || '_______________');

  const propertyClause = propertyAddress
    ? ` for the purchase of the property located at ${propertyAddress}`
    : '';

  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor(COLORS.text)
    .text(
      `This letter confirms that ${buyerLabel} has the financial resources readily available to ` +
      `complete a real estate transaction${propertyClause}. The funds are unencumbered, in good standing, ` +
      `and immediately accessible for closing.`,
      PAGE.MARGIN,
      doc.y,
      {
        width: doc.page.width - PAGE.MARGIN * 2,
        align: 'left',
        lineGap: 2,
      }
    );
  doc.moveDown(1.2);

  drawCallout(
    doc,
    `Funds available: ${amountStr}\n` +
    (proofOfFunds.fundsSource ? `Source: ${proofOfFunds.fundsSource}\n` : '') +
    (expIso ? `Letter valid through: ${brandFormatDate(expIso)}` : 'Letter valid for 30 days from issuance'),
    { title: 'Verified Funds', tone: 'cyan' }
  );

  if (issuer.phone || issuer.email) {
    drawSectionHeader(doc, 'Verification');
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    doc.text(
      'For verification of these funds, please contact the issuer below directly:',
      { width: doc.page.width - PAGE.MARGIN * 2 }
    );
    doc.moveDown(0.4);
    if (issuer.phone) doc.text(`Phone: ${issuer.phone}`);
    if (issuer.email) doc.text(`Email: ${issuer.email}`);
    doc.moveDown(0.8);
  }

  doc.moveDown(1);
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor(COLORS.text)
    .text('Sincerely,', PAGE.MARGIN, doc.y);
  doc.moveDown(2.5);

  const sigLineW = 260;
  const sigStartY = doc.y;
  doc
    .save()
    .moveTo(PAGE.MARGIN, sigStartY)
    .lineTo(PAGE.MARGIN + sigLineW, sigStartY)
    .lineWidth(0.6)
    .strokeColor(COLORS.ink)
    .stroke()
    .restore();
  doc.y = sigStartY + 4;

  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor(COLORS.ink)
    .text(issuer.name || '_______________', PAGE.MARGIN, doc.y);

  if (issuer.title || issuer.entity) {
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(COLORS.muted)
      .text(
        [issuer.title, issuer.entity].filter(Boolean).join(' · '),
        PAGE.MARGIN,
        doc.y
      );
  }
  if (issuer.address) {
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(COLORS.muted)
      .text(issuer.address, PAGE.MARGIN, doc.y);
  }
  doc.moveDown(2);

  drawCallout(
    doc,
    'This Proof of Funds is provided as a good-faith representation of available funds at the time of issuance ' +
    'and does not constitute a commitment to lend or guarantee of closing. Recipients are encouraged to verify ' +
    'directly with the issuer using the contact information above.',
    { title: 'Notice', tone: 'amber' }
  );

  drawFooter(doc, { tagline: 'Proof of Funds · verify directly with issuer' });
}

async function generateContractPdf(contractType, data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 60, size: 'LETTER', bufferPages: true });
    const buffers = [];

    doc.on('data', chunk => buffers.push(chunk));
    doc.on('end', () => {
      const pdfBuffer = Buffer.concat(buffers);
      resolve(pdfBuffer.toString('base64'));
    });
    doc.on('error', reject);

    if (contractType === 'proof_of_funds') {
      renderProofOfFunds(doc, data);
      doc.end();
      return;
    }

    const { propertyAddress, propertyLegalDescription, seller, buyer, assignee, terms } = data;
    const titleText = CONTRACT_TITLES[contractType] || 'CONTRACT';

    drawPageHeader(doc, {
      subtitle: titleText,
      date: brandFormatDate(new Date().toISOString()),
    });

    doc.y = 90;
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(COLORS.ink)
      .text(titleText, PAGE.MARGIN, doc.y, {
        width: doc.page.width - PAGE.MARGIN * 2,
        align: 'center',
      });
    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(COLORS.muted)
      .text(`Executed ${brandFormatDate(new Date().toISOString())}`, {
        width: doc.page.width - PAGE.MARGIN * 2,
        align: 'center',
      });
    doc.moveDown(1.5);

    drawSectionHeader(doc, 'Parties');
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);

    doc.text(`SELLER: ${seller?.name || '_______________'}${seller?.entity ? ` (${seller.entity})` : ''}`);
    doc.text(`Address: ${seller?.address || '_______________'}`);
    doc.text(`Phone: ${seller?.phone || '_______________'}  ·  Email: ${seller?.email || '_______________'}`);
    doc.moveDown(0.6);

    doc.text(`BUYER: ${buyer?.name || '_______________'}${buyer?.entity ? ` (${buyer.entity})` : ''}`);
    doc.text(`Address: ${buyer?.address || '_______________'}`);
    doc.text(`Phone: ${buyer?.phone || '_______________'}  ·  Email: ${buyer?.email || '_______________'}`);
    doc.moveDown(0.6);

    if (contractType === 'assignment_agreement' && assignee?.name) {
      doc.text(`ASSIGNEE: ${assignee.name}${assignee.entity ? ` (${assignee.entity})` : ''}`);
      doc.text(`Address: ${assignee.address || '_______________'}`);
      doc.text(`Phone: ${assignee.phone || '_______________'}  ·  Email: ${assignee.email || '_______________'}`);
      doc.moveDown(0.6);
    }
    doc.moveDown(0.5);

    drawSectionHeader(doc, 'Property');
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    doc.text(`Address: ${propertyAddress || '_______________'}`);
    if (propertyLegalDescription) {
      doc.text(`Legal Description: ${propertyLegalDescription}`);
    }
    doc.moveDown(1);

    drawSectionHeader(doc, 'Terms and Conditions');
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);

    doc.text(`1. Purchase Price: ${brandFormatCurrency(terms?.purchasePrice)}`);
    doc.text(`2. Earnest Money Deposit: ${brandFormatCurrency(terms?.earnestMoney)}`);

    if (contractType === 'assignment_agreement') {
      doc.text(`3. Assignment Fee: ${brandFormatCurrency(terms?.assignmentFee)}`);
    }

    doc.text(`${contractType === 'assignment_agreement' ? '4' : '3'}. Closing Date: ${brandFormatDate(terms?.closingDate)}`);
    doc.text(`${contractType === 'assignment_agreement' ? '5' : '4'}. Inspection Period: ${terms?.inspectionPeriod || 10} days from execution`);
    doc.moveDown(0.6);

    const contingencies = [];
    if (terms?.inspectionContingency) contingencies.push('Inspection');
    if (terms?.financingContingency) contingencies.push('Financing');
    if (terms?.appraisalContingency) contingencies.push('Appraisal');

    if (contingencies.length > 0) {
      doc.text(`Contingencies: ${contingencies.join(', ')}`);
    } else {
      doc.text('Contingencies: None (as-is sale)');
    }
    doc.moveDown(0.5);

    if (terms?.titleCompany) {
      doc.text(`Title Company: ${terms.titleCompany}`);
    }
    if (terms?.closingAgent) {
      doc.text(`Closing Agent: ${terms.closingAgent}`);
    }
    doc.moveDown(0.6);

    if (terms?.additionalTerms) {
      drawSectionHeader(doc, 'Additional Terms');
      doc.font('Helvetica').fontSize(10).fillColor(COLORS.text).text(terms.additionalTerms);
      doc.moveDown(1);
    }

    if (contractType === 'assignment_agreement') {
      drawCallout(
        doc,
        'Buyer hereby assigns all rights, title, and interest in this Purchase Agreement to the Assignee named above. ' +
        'Assignee agrees to assume all obligations of the Buyer under the original Purchase Agreement. ' +
        'The Assignment Fee shall be paid at closing.',
        { title: 'Assignment Clause', tone: 'cyan' }
      );
    } else if (contractType === 'letter_of_intent') {
      drawCallout(
        doc,
        'This Letter of Intent is not a binding agreement to purchase or sell the above-described property. ' +
        'It is intended to set forth the general terms upon which the parties may enter into a formal Purchase Agreement. ' +
        'Either party may withdraw from negotiations at any time without liability.',
        { title: 'Non-Binding Nature', tone: 'amber' }
      );
    }

    doc.moveDown(1.5);
    drawSectionHeader(doc, 'Signatures');
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    doc.moveDown(0.5);

    const sigLine = '_______________________________________          _______________';

    doc.text(sigLine);
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted)
      .text(`Seller: ${seller?.name || ''}                                         Date`);
    doc.moveDown(1.5);

    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text).text(sigLine);
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted)
      .text(`Buyer: ${buyer?.name || ''}                                          Date`);
    doc.moveDown(1.5);

    if (contractType === 'assignment_agreement' && assignee?.name) {
      doc.font('Helvetica').fontSize(10).fillColor(COLORS.text).text(sigLine);
      doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted)
        .text(`Assignee: ${assignee.name}                                       Date`);
    }

    doc.moveDown(2);
    drawCallout(
      doc,
      'This document is a template generated by AIWholesail and should be reviewed by a qualified attorney licensed in the relevant jurisdiction before execution. AIWholesail does not provide legal advice.',
      { title: 'Attorney Review Recommended', tone: 'amber' }
    );

    drawFooter(doc, { tagline: 'Contract template · attorney review recommended' });

    doc.end();
  });
}

module.exports = {
  CONTRACT_TITLES,
  generateContractPdf,
};
