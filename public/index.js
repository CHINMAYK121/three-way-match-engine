document.addEventListener('DOMContentLoaded', () => {
  // ─── XSS-safe text escaper ───
  const esc = (s) => {
    if (s == null) return '';
    const d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  };

  // ─── Elements ───
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const fileInfo = document.getElementById('fileInfo');
  const uploadForm = document.getElementById('uploadForm');
  const uploadBtn = document.getElementById('uploadBtn');
  const uploadSpinner = document.getElementById('uploadSpinner');
  const uploadFeedback = document.getElementById('uploadFeedback');
  const documentType = document.getElementById('documentType');

  const poSearchInput = document.getElementById('poSearchInput');
  const searchBtn = document.getElementById('searchBtn');
  const matchLoading = document.getElementById('matchLoading');
  const matchResultArea = document.getElementById('matchResultArea');

  const statusBanner = document.getElementById('statusBanner');
  const statusBadge = document.getElementById('statusBadge');
  const summaryText = document.getElementById('summaryText');

  const poDocNum = document.getElementById('poDocNum');
  const poDocMeta = document.getElementById('poDocMeta');
  const grnDocNum = document.getElementById('grnDocNum');
  const grnDocMeta = document.getElementById('grnDocMeta');
  const invoiceDocNum = document.getElementById('invoiceDocNum');
  const invoiceDocMeta = document.getElementById('invoiceDocMeta');

  const itemTableBody = document.getElementById('itemTableBody');
  const alertsSection = document.getElementById('alertsSection');
  const alertsList = document.getElementById('alertsList');

  // Max file size constant (10MB)
  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  const ALLOWED_EXTENSIONS = ['.pdf'];

  // ─── Drag & Drop Handling ───
  let dragCounter = 0; // Prevents flicker on child elements

  dropZone.addEventListener('click', () => fileInput.click());

  dropZone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    dropZone.classList.add('dragover');
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
  });

  dropZone.addEventListener('dragleave', () => {
    dragCounter--;
    if (dragCounter === 0) {
      dropZone.classList.remove('dragover');
    }
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
      fileInput.files = e.dataTransfer.files;
      updateFileInfo();
    }
  });

  fileInput.addEventListener('change', updateFileInfo);

  function updateFileInfo() {
    if (fileInput.files.length) {
      const file = fileInput.files[0];
      const sizeMb = (file.size / (1024 * 1024)).toFixed(2);

      // Client-side file size validation
      if (file.size > MAX_FILE_SIZE) {
        fileInfo.textContent = `${file.name} (${sizeMb} MB) — ⚠ Too large! Max 10MB.`;
        fileInfo.style.color = 'var(--danger, #ef4444)';
        return;
      }

      // Client-side extension validation
      const ext = '.' + file.name.split('.').pop().toLowerCase();
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        fileInfo.textContent = `${file.name} — ⚠ Unsupported format.`;
        fileInfo.style.color = 'var(--danger, #ef4444)';
        return;
      }

      fileInfo.textContent = `${file.name} (${sizeMb} MB)`;
      fileInfo.style.color = '';
    } else {
      fileInfo.textContent = 'No file selected';
      fileInfo.style.color = '';
    }
  }

  // ─── Safe JSON response parser ───
  async function safeJson(response) {
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Server returned an invalid response. Please try again.');
    }
  }

  // ─── Upload Form Submit ───
  uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (!fileInput.files.length) {
      fileInfo.textContent = '⚠ Please select a file first.';
      fileInfo.style.color = 'var(--danger, #ef4444)';
      return;
    }

    const file = fileInput.files[0];
    if (file.size > MAX_FILE_SIZE) {
      uploadFeedback.className = 'feedback-panel feedback-error';
      uploadFeedback.textContent = 'File too large. Maximum size is 10MB.';
      uploadFeedback.style.display = 'block';
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('documentType', documentType.value);

    // Toggle button state
    uploadBtn.disabled = true;
    uploadSpinner.style.display = 'inline-block';
    uploadFeedback.style.display = 'none';

    try {
      const response = await fetch('/documents/upload', {
        method: 'POST',
        body: formData
      });

      const result = await safeJson(response);

      if (response.ok && result.success) {
        uploadFeedback.className = 'feedback-panel feedback-success';
        const doc = result.document || {};
        uploadFeedback.innerHTML = `
          <strong>Upload &amp; Extraction Succeeded!</strong>
          <p>Document ID: <code>${esc(doc._id)}</code></p>
          <p>Parsed PO Number: <strong>${esc(doc.poNumber)}</strong></p>
          <p>Match trigger complete.</p>
        `;
        
        // Auto fill PO search input and trigger search
        if (doc.poNumber) {
          poSearchInput.value = doc.poNumber;
          fetchMatchResult(doc.poNumber);
        }
        
        // Reset form
        fileInput.value = '';
        updateFileInfo();
      } else {
        throw new Error(result.error || 'Server responded with an error');
      }
    } catch (error) {
      uploadFeedback.className = 'feedback-panel feedback-error';
      uploadFeedback.innerHTML = `
        <strong>Extraction Failed</strong>
        <p>${esc(error.message)}</p>
      `;
    } finally {
      uploadBtn.disabled = false;
      uploadSpinner.style.display = 'none';
      uploadFeedback.style.display = 'block';
    }
  });

  // ─── Search Match Result ───
  searchBtn.addEventListener('click', () => {
    const poNumber = poSearchInput.value.trim();
    if (poNumber) fetchMatchResult(poNumber);
  });

  poSearchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      const poNumber = poSearchInput.value.trim();
      if (poNumber) fetchMatchResult(poNumber);
    }
  });

  async function fetchMatchResult(poNumber) {
    matchLoading.style.display = 'flex';
    matchResultArea.style.display = 'none';

    try {
      const response = await fetch(`/match/${encodeURIComponent(poNumber)}`);
      
      if (!response.ok) {
        let errMsg = 'Match record not found';
        try {
          const errResult = await response.json();
          errMsg = errResult.error || errMsg;
        } catch { /* non-JSON error response */ }
        throw new Error(errMsg);
      }

      const matchData = await safeJson(response);
      renderMatchResult(matchData);
    } catch (error) {
      // Inline error display instead of blocking alert()
      matchResultArea.style.display = 'block';
      statusBadge.className = 'status-badge status-mismatch';
      statusBadge.textContent = 'Error';
      summaryText.textContent = error.message;
      itemTableBody.innerHTML = '';
      alertsSection.style.display = 'none';
    } finally {
      matchLoading.style.display = 'none';
    }
  }

  function formatDate(dateString) {
    if (!dateString) return '-';
    const d = new Date(dateString);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function renderMatchResult(data) {
    // Map new API shape: data.matchResult holds the result, data.linkedDocuments holds docs
    const mr = data.matchResult || {};
    const status = mr.overallStatus || 'unknown';
    const linkedDocs = data.linkedDocuments || {};

    // 1. Status Banner
    statusBadge.className = `status-badge status-${status}`;
    statusBadge.textContent = status.replace(/_/g, ' ');
    summaryText.textContent = (mr.reasons || []).join('; ') || 'No issues detected.';

    // 2. Documents Grid
    // PO Card
    const poList = linkedDocs.po || [];
    if (poList.length > 0) {
      const po = poList[0];
      poDocNum.textContent = po.parsedData?.poNumber || po.poNumber || 'PO';
      poDocMeta.textContent = '';
      poDocMeta.appendChild(document.createTextNode(formatDate(po.parsedData?.poDate)));
      poDocMeta.appendChild(document.createElement('br'));
      poDocMeta.appendChild(document.createTextNode(po.parsedData?.vendorName || ''));
      document.getElementById('poDocCard').style.opacity = '1';
    } else {
      poDocNum.textContent = 'Missing PO';
      poDocMeta.textContent = 'Upload Purchase Order';
      document.getElementById('poDocCard').style.opacity = '0.5';
    }

    // GRN Card
    const grnList = linkedDocs.grns || [];
    if (grnList.length > 0) {
      grnDocNum.textContent = `${grnList.length} GRN(s) Recv`;
      grnDocMeta.textContent = '';
      grnList.forEach((g, i) => {
        if (i > 0) grnDocMeta.appendChild(document.createElement('br'));
        grnDocMeta.appendChild(document.createTextNode(
          `${g.parsedData?.grnNumber || 'GRN'} (${formatDate(g.parsedData?.grnDate)})`
        ));
      });
      document.getElementById('grnDocCard').style.opacity = '1';
    } else {
      grnDocNum.textContent = 'Missing GRN';
      grnDocMeta.textContent = 'Upload Goods Receipt Note';
      document.getElementById('grnDocCard').style.opacity = '0.5';
    }

    // Invoice Card
    const invList = linkedDocs.invoices || [];
    if (invList.length > 0) {
      invoiceDocNum.textContent = `${invList.length} Invoice(s)`;
      invoiceDocMeta.textContent = '';
      invList.forEach((inv, i) => {
        if (i > 0) invoiceDocMeta.appendChild(document.createElement('br'));
        invoiceDocMeta.appendChild(document.createTextNode(
          `${inv.parsedData?.invoiceNumber || 'Invoice'} (${formatDate(inv.parsedData?.invoiceDate)})`
        ));
      });
      document.getElementById('invoiceDocCard').style.opacity = '1';
    } else {
      invoiceDocNum.textContent = 'Missing Invoice';
      invoiceDocMeta.textContent = 'Upload Billing Invoice';
      document.getElementById('invoiceDocCard').style.opacity = '0.5';
    }

    // 3. Item Level Table Rows
    itemTableBody.innerHTML = '';
    const items = mr.itemBreakdown || [];

    if (items.length === 0) {
      const emptyRow = document.createElement('tr');
      const emptyCell = document.createElement('td');
      emptyCell.colSpan = 6;
      emptyCell.style.textAlign = 'center';
      emptyCell.style.color = 'var(--text-muted)';
      emptyCell.textContent = 'No items to reconcile. Please verify that documents exist and contain lines.';
      emptyRow.appendChild(emptyCell);
      itemTableBody.appendChild(emptyRow);
    } else {
      items.forEach(item => {
        const tr = document.createElement('tr');
        
        const statusText = (item.status || 'unknown').toUpperCase();
        const statusClass = `item-status-${item.status}`;

        const codeCell = document.createElement('td');
        const codeBold = document.createElement('strong');
        codeBold.textContent = item.itemKey;
        codeCell.appendChild(codeBold);

        const poQtyCell = document.createElement('td');
        poQtyCell.className = 'num-col';
        poQtyCell.textContent = item.poQty;

        const grnQtyCell = document.createElement('td');
        grnQtyCell.className = 'num-col';
        grnQtyCell.textContent = item.totalGrnQty;

        const invQtyCell = document.createElement('td');
        invQtyCell.className = 'num-col';
        invQtyCell.textContent = item.invoiceQty;

        const statusCell = document.createElement('td');
        const statusSpan = document.createElement('span');
        statusSpan.className = statusClass;
        statusSpan.textContent = statusText;
        statusCell.appendChild(statusSpan);

        const insightCell = document.createElement('td');
        if (item.reasons && item.reasons.length > 0) {
          item.reasons.forEach(r => {
            const tag = document.createElement('span');
            tag.className = 'audit-error-tag';
            tag.textContent = r.replace(/_/g, ' ');
            insightCell.appendChild(tag);
            insightCell.appendChild(document.createTextNode(' '));
          });
        } else {
          const okTag = document.createElement('span');
          okTag.className = 'audit-tag';
          okTag.textContent = 'audit OK';
          insightCell.appendChild(okTag);
        }

        tr.appendChild(codeCell);
        tr.appendChild(poQtyCell);
        tr.appendChild(grnQtyCell);
        tr.appendChild(invQtyCell);
        tr.appendChild(statusCell);
        tr.appendChild(insightCell);
        itemTableBody.appendChild(tr);
      });
    }

    // 4. Global Alerts (reasons)
    alertsList.innerHTML = '';
    const globalReasons = mr.reasons || [];

    if (globalReasons.length > 0) {
      alertsSection.style.display = 'block';
      globalReasons.forEach(reason => {
        const li = document.createElement('li');
        const [type, detail] = reason.split(':');
        const text = type.replace(/_/g, ' ') + (detail ? ` (${detail.trim()})` : '');
        li.textContent = text;
        alertsList.appendChild(li);
      });
    } else {
      alertsSection.style.display = 'none';
    }

    // Reveal UI
    matchResultArea.style.display = 'block';
  }
});
