// Printable finance documents (receipts, invoices, statements, certificates,
// vouchers, reports) as HTML → PDF, plus WhatsApp / SMS / email sharing.
import { Linking, Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import qrcode from 'qrcode-generator';
import { amountInWords, fmtDate, formatKes, loadDocBrand } from './lib';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const VERIFY_BASE = process.env.EXPO_PUBLIC_VERIFY_URL;
export const verifyLink = (code) => (VERIFY_BASE ? `${VERIFY_BASE.replace(/\/$/, '')}/verify/${code}` : `school360://verify/${code}`);

function qrSvg(text, cell = 3) {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: cell, margin: 0, scalable: true });
  } catch {
    return '';
  }
}

const CSS = `
  *{box-sizing:border-box} body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;margin:0;padding:28px;font-size:12px}
  .doc{max-width:760px;margin:0 auto;position:relative}
  .head{display:flex;align-items:center;gap:14px;border-bottom:3px solid #037f8c;padding-bottom:12px;margin-bottom:14px}
  .head img{width:58px;height:58px;object-fit:contain}
  .school{font-size:19px;font-weight:800;letter-spacing:.2px}
  .muted{color:#64748b} .small{font-size:10.5px}
  .title{display:flex;justify-content:space-between;align-items:flex-end;margin:6px 0 12px}
  .title h1{font-size:17px;margin:0;text-transform:uppercase;letter-spacing:1px;color:#037f8c}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;margin-bottom:12px}
  .grid div b{display:inline-block;min-width:110px;color:#475569;font-weight:600}
  table{border-collapse:collapse;width:100%;margin:8px 0}
  th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f1f5f9;font-weight:700} td.n,th.n{text-align:right;white-space:nowrap}
  tr.total td{font-weight:800;background:#f8fafc}
  .amount{font-size:22px;font-weight:800;color:#037f8c}
  .words{font-style:italic;margin:4px 0 10px}
  .foot{display:flex;justify-content:space-between;align-items:flex-end;margin-top:16px;gap:16px}
  .qr{width:92px;height:92px} .qr svg{width:92px;height:92px}
  .sign{border-top:1px solid #94a3b8;padding-top:4px;min-width:180px;text-align:center;margin-top:28px}
  .stamp{position:absolute;top:120px;right:10px;transform:rotate(-18deg);border:3px solid;padding:4px 14px;font-size:26px;font-weight:900;opacity:.18;letter-spacing:4px}
  .stamp.copy{color:#b45309;border-color:#b45309} .stamp.void{color:#dc2626;border-color:#dc2626;opacity:.35}
  .stamp.ok{color:#059669;border-color:#059669}
  .pill{display:inline-block;padding:2px 8px;border-radius:99px;background:#e2e8f0;font-weight:700;font-size:10.5px}
  .page{page-break-after:always} .page:last-child{page-break-after:auto}
  .cert{border:6px double #037f8c;padding:28px;text-align:center}
  .cert h1{font-size:26px;letter-spacing:2px;color:#037f8c;margin:6px 0}
  .cert .name{font-size:22px;font-weight:800;margin:10px 0}
  .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0}
  .kpi{border:1px solid #cbd5e1;border-radius:8px;padding:8px} .kpi b{display:block;font-size:15px}
  h2{font-size:13px;margin:16px 0 4px;color:#037f8c;text-transform:uppercase;letter-spacing:.6px}
`;

function header(school = {}) {
  const contact = [school.address, school.phone, school.email].filter(Boolean).join(' · ') || school.contact_info || '';
  return `<div class="head">${school.logo_url ? `<img src="${esc(school.logo_url)}"/>` : '<!--GROUP_LOGO-->'}
    <div><div class="school">${esc(school.name || 'School')}</div><!--GROUP_LINE-->
    <div class="muted">${esc(contact)}</div>${school.kra_pin ? `<div class="muted small">KRA PIN ${esc(school.kra_pin)}</div>` : ''}</div></div>`;
}

const wrap = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;

// Fill in the group line ("A member of …") and the group logo where the branch has none.
async function withGroupBrand(html) {
  if (!String(html).includes('<!--GROUP_')) return html;
  const b = await loadDocBrand();
  const line = b?.group_name ? `<div class="muted small">A member of ${esc(b.group_name)}${b.motto ? ` · ${esc(b.motto)}` : ''}</div>` : '';
  const logo = b?.logo_url ? `<img src="${esc(b.logo_url)}"/>` : '';
  return String(html).split('<!--GROUP_LINE-->').join(line).split('<!--GROUP_LOGO-->').join(logo);
}

export async function printHtml(rawHtml, fileBase = 'document') {
  const html = await withGroupBrand(rawHtml);
  if (Platform.OS === 'web') { await Print.printAsync({ html }); return; }
  const { uri } = await Print.printToFileAsync({ html });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: `${fileBase}.pdf` });
}

// ── Receipt ─────────────────────────────────────────────────────────────────────
export function receiptBody(d, { copy = false } = {}) {
  const p = d.payment; const st = d.student || {}; const school = d.school || {};
  const alloc = d.allocations?.length ? d.allocations : [{ label: 'School fees', amount: p.amount }];
  const stamp = p.status === 'void' ? '<div class="stamp void">VOID</div>' : copy ? '<div class="stamp copy">COPY</div>' : '';
  return `<div class="doc">${stamp}${header(school)}
    <div class="title"><h1>Official receipt</h1><div style="text-align:right"><div class="amount">${formatKes(p.amount)}</div>
      <div class="muted">No. <b>${esc(p.receipt_no)}</b></div></div></div>
    <div class="grid">
      <div><b>Date</b>${esc(fmtDate(p.paid_on))}</div><div><b>Student</b>${esc(st.name || '')}</div>
      <div><b>Admission no.</b>${esc(p.adm_no)}</div><div><b>Class</b>${esc(st.class || '—')}</div>
      <div><b>Paid by</b>${esc(d.sponsor || p.payer_name || '—')}</div><div><b>Method</b>${esc(p.method)}${p.cheque_no ? ` · Chq ${esc(p.cheque_no)}${p.cheque_bank ? ` (${esc(p.cheque_bank)})` : ''}` : ''}</div>
      <div><b>Reference</b>${esc(p.reference || '—')}</div><div><b>Term</b>${esc([p.term, p.academic_year].filter(Boolean).join(' ') || '—')}</div>
    </div>
    <div class="words">Received the sum of: <b>${esc(amountInWords(p.amount))}</b></div>
    <table><thead><tr><th>Applied to</th><th>Term</th><th class="n">Amount</th></tr></thead><tbody>
      ${alloc.map((a) => `<tr><td>${esc(a.label)}</td><td>${esc([a.term, a.academic_year].filter(Boolean).join(' ') || '—')}</td><td class="n">${formatKes(a.amount)}</td></tr>`).join('')}
      <tr class="total"><td colspan="2">Total received</td><td class="n">${formatKes(p.amount)}</td></tr>
    </tbody></table>
    <table><tbody>
      <tr><td>Balance before this payment</td><td class="n">${formatKes(d.balance_before)}</td></tr>
      <tr class="total"><td>${Number(d.balance_after) < 0 ? 'Credit after this payment' : 'Balance after this payment'}</td><td class="n">${formatKes(Math.abs(Number(d.balance_after) || 0))}</td></tr>
    </tbody></table>
    ${p.status === 'void' ? `<p style="color:#dc2626"><b>VOIDED:</b> ${esc(p.void_reason || '')}</p>` : ''}
    <div class="foot"><div>
        <div class="muted small">Served by ${esc(p.cashier_name || '—')} · ${esc(new Date(p.created_at).toLocaleString('en-KE'))}</div>
        <div class="muted small">Verify this receipt: code <b>${esc(p.verify_code)}</b> (scan the QR code or open School360 → Verify)</div>
        ${school.footer ? `<div class="small" style="margin-top:6px">${esc(school.footer)}</div>` : ''}
        <div class="sign">Signature &amp; stamp</div></div>
      <div class="qr">${qrSvg(verifyLink(p.verify_code))}</div></div></div>`;
}
export const receiptHtml = (d, opts) => wrap(`Receipt ${d.payment.receipt_no}`, receiptBody(d, opts));

export const receiptText = (d) => {
  const p = d.payment;
  return `${d.school?.name || 'School'} – fee receipt ${p.receipt_no}\n${formatKes(p.amount)} received for ${d.student?.name || ''} (${p.adm_no}) on ${fmtDate(p.paid_on)} via ${p.method}${p.reference ? ` ${p.reference}` : ''}.\n${Number(d.balance_after) < 0 ? `Credit: ${formatKes(-d.balance_after)}` : `Balance: ${formatKes(d.balance_after)}`}.\nVerify code: ${p.verify_code}`;
};

// ── Invoice ──────────────────────────────────────────────────────────────────────
export function invoiceBody(d) {
  const i = d.invoice; const st = d.student || {};
  const due = Math.max(Number(d.balance_now) || 0, 0);
  return `<div class="doc page">${i.status === 'void' ? '<div class="stamp void">VOID</div>' : ''}${header(d.school)}
    <div class="title"><h1>Fee invoice</h1><div style="text-align:right"><div class="muted">No. <b>${esc(i.invoice_no)}</b></div>
      <div class="muted">Issued ${esc(fmtDate(i.issue_date))} · Due <b>${esc(fmtDate(i.due_date))}</b></div></div></div>
    <div class="grid"><div><b>Student</b>${esc(st.name || '')}</div><div><b>Admission no.</b>${esc(i.adm_no)}</div>
      <div><b>Class</b>${esc(i.class || st.class || '—')}</div><div><b>Term</b>${esc(`${i.term} ${i.academic_year}`)}</div></div>
    <table><thead><tr><th>Item</th><th class="n">Amount</th></tr></thead><tbody>
      ${(d.lines || []).map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${formatKes(l.amount)}</td></tr>`).join('')}
      <tr class="total"><td>Term total</td><td class="n">${formatKes(i.total)}</td></tr>
      <tr><td>Arrears brought forward</td><td class="n">${formatKes(i.arrears_bf)}</td></tr>
      <tr><td>Paid towards this term</td><td class="n">-${formatKes(d.term_paid)}</td></tr>
      <tr class="total"><td>Total due now</td><td class="n">${formatKes(due)}</td></tr>
    </tbody></table>
    ${(d.pay_to || []).length ? `<h2>How to pay</h2><table><tbody>${d.pay_to.map((m) => `<tr><td>${esc(m.type === 'mobile' ? `${m.name} paybill / till` : `Bank: ${m.name}`)}</td><td><b>${esc(m.number)}</b>${m.type === 'mobile' ? ` · Account: <b>${esc(i.adm_no)}</b>` : ` · ${esc(m.note || '')} · Ref: <b>${esc(i.adm_no)}</b>`}</td></tr>`).join('')}</tbody></table>` : ''}
    <div class="foot"><div class="muted small">Pay with M-PESA from the School360 app (Fees → Pay with M-PESA), or use the admission number as the account number.<br/>Verify code: <b>${esc(i.verify_code)}</b>${d.school?.footer ? `<br/>${esc(d.school.footer)}` : ''}</div>
      <div class="qr">${qrSvg(verifyLink(i.verify_code))}</div></div></div>`;
}
export const invoicesHtml = (list) => wrap('Invoices', list.map(invoiceBody).join(''));

// ── Statement ─────────────────────────────────────────────────────────────────────
export function statementBody(d) {
  const st = d.student || {};
  return `<div class="doc page">${header(d.school)}
    <div class="title"><h1>Fee statement</h1><div class="muted">As at ${esc(fmtDate(new Date().toISOString()))}</div></div>
    <div class="grid"><div><b>Student</b>${esc(st.name || '')}</div><div><b>Admission no.</b>${esc(st.adm_no || '')}</div>
      <div><b>Class</b>${esc(st.class || '—')}</div><div><b>${Number(d.balance) < 0 ? 'Credit' : 'Balance'}</b><span class="amount" style="font-size:16px">${formatKes(Math.abs(Number(d.balance) || 0))}</span></div></div>
    <table><thead><tr><th>Date</th><th>Details</th><th class="n">Billed</th><th class="n">Paid / credit</th><th class="n">Balance</th></tr></thead><tbody>
      ${(d.entries || []).map((e) => `<tr><td>${esc(fmtDate(e.date))}</td><td>${esc(e.description)}</td><td class="n">${Number(e.debit) ? formatKes(e.debit) : ''}</td><td class="n">${Number(e.credit) ? formatKes(e.credit) : ''}</td><td class="n">${formatKes(e.balance)}</td></tr>`).join('') || '<tr><td colspan="5">No transactions yet.</td></tr>'}
    </tbody></table>
    ${(d.terms || []).length ? `<h2>By term</h2><table><thead><tr><th>Term</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>${d.terms.map((t) => `<tr><td>${esc([t.term, t.academic_year].filter(Boolean).join(' ') || 'Fees')}</td><td class="n">${formatKes(t.billed)}</td><td class="n">${formatKes(t.paid)}</td><td class="n">${formatKes(t.balance)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${d.school?.footer ? `<p class="muted small">${esc(d.school.footer)}</p>` : ''}</div>`;
}
export const statementsHtml = (list) => wrap('Fee statements', list.map(statementBody).join(''));

// ── Clearance certificate / exam card / gate pass ─────────────────────────────────────
export function certificateBody(c, school) {
  return `<div class="doc page"><div class="cert">${header(school)}
    <h1>${esc(c.purpose)}</h1><div class="muted">Certificate no. ${esc(c.cert_no)}</div>
    <p>This is to certify that</p><div class="name">${esc(c.name)}</div>
    <p>Admission no. <b>${esc(c.adm_no)}</b> · Class <b>${esc(c.class || '—')}</b></p>
    <p>has paid <b>${esc(c.percent_paid)}%</b> of school fees${c.term ? ` for ${esc(c.term)}` : ''}${Number(c.balance) > 0 ? ` (balance ${formatKes(c.balance)})` : ''} and is cleared for: <b>${esc(c.purpose)}</b>.</p>
    ${c.valid_until ? `<p>Valid until <b>${esc(fmtDate(c.valid_until))}</b></p>` : ''}
    <div class="foot" style="justify-content:space-around"><div class="sign">Bursar</div>
      <div class="qr">${qrSvg(verifyLink(c.verify_code))}</div><div class="sign">Principal</div></div>
    <div class="muted small">Verify: code <b>${esc(c.verify_code)}</b> · Issued ${esc(fmtDate(c.issued_at || new Date().toISOString()))}</div></div></div>`;
}
export const certificatesHtml = (list, school) => wrap('Certificates', list.map((c) => certificateBody(c, school)).join(''));

// ── Payment voucher (expenses) ──────────────────────────────────────────────────────────
export function voucherHtml(e, school) {
  return wrap(`Voucher ${e.voucher_no}`, `<div class="doc">${e.status === 'void' ? '<div class="stamp void">VOID</div>' : ''}${header(school)}
    <div class="title"><h1>Payment voucher</h1><div class="muted">No. <b>${esc(e.voucher_no)}</b></div></div>
    <div class="grid"><div><b>Date</b>${esc(fmtDate(e.paid_on || e.spent_on))}</div><div><b>Payee</b>${esc(e.supplier_name || '—')}</div>
      <div><b>Category</b>${esc(e.category_name || '—')}</div><div><b>Method</b>${esc(e.method || '—')} ${esc(e.reference || '')}</div></div>
    <table><tbody><tr><td>${esc(e.description)}</td><td class="n amount" style="font-size:16px">${formatKes(e.amount)}</td></tr></tbody></table>
    <div class="words">Amount in words: <b>${esc(amountInWords(e.amount))}</b></div>
    <div class="foot" style="justify-content:space-between"><div class="sign">Prepared: ${esc(e.requested_by_name || '')}</div>
      <div class="sign">Approved: ${esc(e.approved_by_name || '')}</div><div class="sign">Received by</div></div></div>`);
}

export function otherIncomeHtml(o, school, { copy = false } = {}) {
  return wrap(`Receipt ${o.receipt_no}`, `<div class="doc">${o.status === 'void' ? '<div class="stamp void">VOID</div>' : copy ? '<div class="stamp copy">COPY</div>' : ''}${header(school)}
    <div class="title"><h1>Official receipt</h1><div style="text-align:right"><div class="amount">${formatKes(o.amount)}</div><div class="muted">No. <b>${esc(o.receipt_no)}</b></div></div></div>
    <div class="grid"><div><b>Date</b>${esc(fmtDate(o.received_on))}</div><div><b>Received from</b>${esc(o.payer || '—')}</div>
      <div><b>For</b>${esc(o.category)}</div><div><b>Method</b>${esc(o.method)} ${esc(o.reference || '')}</div>
      ${o.adm_no ? `<div><b>Student</b>${esc(o.adm_no)}</div>` : ''}</div>
    <div class="words">The sum of: <b>${esc(amountInWords(o.amount))}</b></div>${o.notes ? `<p>${esc(o.notes)}</p>` : ''}
    <div class="foot"><div><div class="muted small">Served by ${esc(o.recorded_by_name || '')} · Verify code <b>${esc(o.verify_code)}</b></div><div class="sign">Signature &amp; stamp</div></div>
      <div class="qr">${qrSvg(verifyLink(o.verify_code))}</div></div></div>`);
}

// ── Generic report ────────────────────────────────────────────────────────────────────────
export function reportHtml({ title, subtitle, school, columns, rows, totals, kpis, sections }) {
  const cell = (v) => (typeof v === 'number' ? `<td class="n">${formatKes(v)}</td>` : `<td>${esc(v)}</td>`);
  return wrap(title, `<div class="doc" style="max-width:1000px">${header(school)}
    <div class="title"><h1>${esc(title)}</h1><div class="muted">${esc(subtitle || '')}</div></div>
    ${kpis?.length ? `<div class="kpis">${kpis.map((k) => `<div class="kpi"><span class="muted">${esc(k.label)}</span><b>${esc(k.value)}</b></div>`).join('')}</div>` : ''}
    ${columns ? `<table><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
      ${(rows || []).map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('')}
      ${totals ? `<tr class="total">${totals.map(cell).join('')}</tr>` : ''}</tbody></table>` : ''}
    ${(sections || []).map((s) => `<h2>${esc(s.title)}</h2><table><thead><tr>${s.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${s.rows.map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('')}</tbody></table>`).join('')}
    <p class="muted small">Generated ${esc(new Date().toLocaleString('en-KE'))} · School360</p></div>`);
}

// ── Invite codes: slips to cut and hand out ──────────────────────────────────────────────
export function inviteSlipsHtml(rows, { role, school = {} }) {
  const slip = (r) => `<div style="border:1px dashed #888;border-radius:8px;padding:12px;break-inside:avoid;page-break-inside:avoid">
    <div class="muted small">${esc(school.name || 'School')}</div>
    <b>${role === 'parent' ? `Parent of ${esc(r.name)}` : esc(r.name || '')}</b>${r.detail ? ` <span class="muted small">${esc(r.detail)}</span>` : ''}
    <div style="font-size:24px;font-weight:800;letter-spacing:4px;margin:8px 0">${esc(r.code)}</div>
    <div class="small">Open the School360 app, tap <b>Sign Up</b> and enter this code. Use it by ${esc(fmtDate(r.expires_at))}. ${role === 'parent' ? 'Both parents can use it.' : 'It works once.'} Do not share it.</div></div>`;
  return wrap('Invite codes', `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:10px">${rows.map(slip).join('')}</div>`);
}

// ── Sharing ─────────────────────────────────────────────────────────────────────────────────
const waPhone = (p) => String(p || '').replace(/\D/g, '').replace(/^0/, '254');
export async function shareVia(channel, { phone, email, subject, text }) {
  const t = encodeURIComponent(text);
  let url;
  if (channel === 'whatsapp') url = `https://wa.me/${waPhone(phone)}?text=${t}`;
  else if (channel === 'sms') url = `sms:${phone || ''}${Platform.OS === 'ios' ? '&' : '?'}body=${t}`;
  else url = `mailto:${email || ''}?subject=${encodeURIComponent(subject || '')}&body=${t}`;
  await Linking.openURL(url);
}

// ── Academic: report forms + merit list ───────────────────────────────────────────────────────
const pct = (v) => (v == null || v === '' ? '—' : `${Number(v).toFixed(1).replace(/\.0$/, '')}`);
const dev = (v) => (v == null ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}`);

/** One report form per student. `a` is exam_analysis(); `students` a subset of a.students. */
export function reportCardsHtml(a, students, { teachers = {} } = {}) {
  const school = a.school || {};
  const ex = a.exam || {};
  const subjMean = {};
  (a.class_subjects || []).forEach((r) => { subjMean[`${r.class}|${r.subject}`] = r; });
  const body = students.map((s) => {
    const marks = Object.entries(s.marks || {}).sort(([x], [y]) => x.localeCompare(y));
    const com = (a.comments || {})[s.adm_no] || {};
    const isCbc = a.scale?.kind === 'cbc';
    return `<div class="doc page">${header(school)}
      <div class="title"><h1>${isCbc ? 'Learner assessment report' : 'Report form'}</h1><div class="muted">${esc(ex.name)}${ex.term ? ` · ${esc(ex.term)}` : ''}${ex.academic_year ? ` ${esc(ex.academic_year)}` : ''}</div></div>
      <div class="grid"><div><b>Name</b>${esc(s.name)}</div><div><b>Admission no.</b>${esc(s.adm_no)}</div>
        <div><b>Class</b>${esc(s.class)}</div><div><b>Subjects sat</b>${esc(s.subjects)}</div>
        <div><b>Class position</b>${esc(s.class_pos)} of ${esc(s.class_size)}</div><div><b>Overall position</b>${esc(s.overall_pos)} of ${esc(s.overall_size)}</div></div>
      <table><thead><tr><th>Subject</th><th class="n">Score /${esc(ex.out_of)}</th><th class="n">%</th><th>Grade</th>${isCbc ? '' : '<th class="n">Points</th>'}<th class="n">Class mean %</th><th>Teacher</th></tr></thead><tbody>
      ${marks.map(([sub, m]) => {
        const cm = subjMean[`${s.class}|${sub}`] || {};
        return `<tr><td>${esc(sub)}</td><td class="n">${m.absent ? 'ABS' : esc(m.score ?? '—')}</td><td class="n">${m.absent ? '—' : pct(m.pct)}</td>
          <td><b>${esc(m.grade || (m.absent ? 'X' : '—'))}</b></td>${isCbc ? '' : `<td class="n">${esc(m.points ?? '—')}</td>`}
          <td class="n">${pct(cm.mean_pct)}</td><td>${esc(teachers[`${s.class}|${sub}`] || cm.teacher || '')}</td></tr>`;
      }).join('')}
      <tr class="total"><td>Total / mean</td><td class="n">${esc(s.total ?? '—')}</td><td class="n">${pct(s.mean_pct)}</td><td>${esc(s.mean_grade || '—')}</td>${isCbc ? '' : `<td class="n">${esc(s.mean_points ?? '—')}</td>`}<td></td><td></td></tr>
      </tbody></table>
      <div class="kpis"><div class="kpi"><span class="muted">Mean grade</span><b>${esc(s.mean_grade || '—')} ${s.remark ? `<span class="muted small">${esc(s.remark)}</span>` : ''}</b></div>
        <div class="kpi"><span class="muted">Previous exam</span><b>${s.prev_mean_pct == null ? '—' : `${pct(s.prev_mean_pct)}%`}</b></div>
        <div class="kpi"><span class="muted">Change</span><b>${dev(s.deviation)}${s.deviation == null ? '' : '%'}</b></div></div>
      <h2>Class teacher's remarks</h2><p>${esc(com.class_teacher || '')}&nbsp;</p>
      <h2>Principal's remarks</h2><p>${esc(com.principal || '')}&nbsp;</p>
      <div class="foot"><div class="sign">Class teacher</div><div class="sign">Principal</div><div class="sign">Parent / guardian</div></div>
      <p class="muted small">Grading: ${esc(a.scale?.name || '')} · Generated ${esc(new Date().toLocaleDateString('en-KE'))}</p></div>`;
  }).join('');
  return wrap(`Report forms ${ex.name || ''}`, body);
}

// ── CBE report card (one page per learner) ───────────────────────────────────────────────────────
const CBE_COMP = [['communication', 'Communication & collaboration'], ['critical_thinking', 'Critical thinking & problem solving'],
  ['creativity', 'Creativity & imagination'], ['citizenship', 'Citizenship'], ['digital_literacy', 'Digital literacy'],
  ['learning_to_learn', 'Learning to learn'], ['self_efficacy', 'Self-efficacy']];
const CBE_VAL = [['love', 'Love'], ['responsibility', 'Responsibility'], ['respect', 'Respect'], ['unity', 'Unity'],
  ['peace', 'Peace'], ['patriotism', 'Patriotism'], ['social_justice', 'Social justice'], ['integrity', 'Integrity']];
const CBE4 = { 4: 'EE', 3: 'ME', 2: 'AE', 1: 'BE' };
export function cbeReportCardsHtml(reports) {
  const body = (reports || []).map((r) => {
    const st = r.student || {};
    const comp = r.competencies || {};
    const key = r.scale === 8
      ? 'EE1/EE2 exceeding · ME1/ME2 meeting · AE1/AE2 approaching · BE1/BE2 below expectations'
      : 'EE exceeding · ME meeting · AE approaching · BE below expectations';
    const areas = (r.areas || []).map((a) => `<tr class="total"><td colspan="2">${esc(a.learning_area)}</td><td><b>${esc(a.label?.code || '—')}</b></td><td>${esc(a.label?.name || '')}</td></tr>
      ${(a.strands || []).map((x) => `<tr><td>${esc(x.strand)}</td><td>${esc(x.sub_strand || '')}</td><td>${esc(x.label?.code || '')}</td><td class="small">${esc(x.comment || '')}</td></tr>`).join('')}`).join('');
    const cv = (list, bag) => list.filter(([k]) => bag?.[k]).map(([k, l]) => `<tr><td>${esc(l)}</td><td><b>${esc(CBE4[bag[k]] || '')}</b></td></tr>`).join('');
    const att = r.attendance && r.attendance.days ? `Present ${esc(r.attendance.present)} of ${esc(r.attendance.days)} days` : '—';
    return `<div class="doc page">${header(r.school || {})}
      <div class="title"><h1>Learner's progress report</h1><div class="muted">${esc(r.term)} ${esc(r.academic_year)} · Competency-Based Education</div></div>
      <div class="grid"><div><b>Name</b>${esc(st.name)}</div><div><b>Admission no.</b>${esc(st.adm_no)}</div>
        <div><b>Grade / class</b>${esc(st.class)}</div><div><b>UPI</b>${esc(st.upi || '—')}</div>
        <div><b>Assessment no.</b>${esc(st.assessment_no || '—')}</div><div><b>Attendance</b>${att}</div></div>
      <table><thead><tr><th>Strand</th><th>Sub-strand</th><th>Level</th><th>Comment</th></tr></thead><tbody>${areas || '<tr><td colspan="4">No assessments recorded.</td></tr>'}</tbody></table>
      ${cv(CBE_COMP, comp.ratings) || cv(CBE_VAL, comp.values) ? `<div style="display:flex;gap:16px"><div style="flex:1"><h2>Core competencies</h2><table><tbody>${cv(CBE_COMP, comp.ratings)}</tbody></table></div>
        <div style="flex:1"><h2>Values</h2><table><tbody>${cv(CBE_VAL, comp.values)}</tbody></table></div></div>` : ''}
      <h2>Class teacher's comment</h2><p>${esc(comp.teacher_comment || '')}&nbsp;</p>
      <h2>Head teacher's comment</h2><p>${esc(comp.head_comment || '')}&nbsp;</p>
      ${r.closing_date || r.next_opening ? `<p class="muted">${r.closing_date ? `Closed ${esc(fmtDate(r.closing_date))}. ` : ''}${r.next_opening ? `Next term opens ${esc(fmtDate(r.next_opening))}.` : ''}</p>` : ''}
      <div class="foot"><div class="sign">Class teacher</div><div class="sign">Head teacher</div><div class="sign">Parent / guardian</div></div>
      <p class="muted small">Key: ${key} · Generated ${esc(new Date().toLocaleDateString('en-KE'))}</p></div>`;
  }).join('');
  return wrap('CBE report cards', body);
}

export function meritListHtml(a, students, { title } = {}) {
  const ex = a.exam || {};
  const subjects = [...new Set(students.flatMap((s) => Object.keys(s.marks || {})))].sort();
  const cbc = a.scale?.kind === 'cbc';
  const rows = students.map((s) => `<tr><td class="n">${esc(s.class_pos)}</td><td class="n">${esc(s.overall_pos)}</td><td>${esc(s.adm_no)}</td><td>${esc(s.name)}</td><td>${esc(s.class)}</td>
    ${subjects.map((k) => { const m = (s.marks || {})[k]; return `<td class="n">${!m ? '' : m.absent ? 'X' : `${esc(m.score)}${m.grade ? ` ${esc(m.grade)}` : ''}`}</td>`; }).join('')}
    <td class="n">${esc(s.total ?? '')}</td><td class="n">${pct(s.mean_pct)}</td>${cbc ? '' : `<td class="n">${esc(s.mean_points ?? '')}</td>`}<td><b>${esc(s.mean_grade || '')}</b></td><td class="n">${dev(s.deviation)}</td></tr>`).join('');
  const subjRows = (a.subjects || []).map((r) => `<tr><td>${esc(r.subject)}</td><td class="n">${esc(r.entries)}</td><td class="n">${pct(r.mean_pct)}</td><td>${esc(r.grade || '')}</td><td class="n">${pct(r.top)}</td><td class="n">${pct(r.low)}</td></tr>`).join('');
  return wrap(title || `Merit list ${ex.name}`, `<div class="doc" style="max-width:1400px">${header(a.school || {})}
    <div class="title"><h1>${esc(title || 'Merit list')}</h1><div class="muted">${esc(ex.name)}${ex.term ? ` · ${esc(ex.term)}` : ''} · ${students.length} students</div></div>
    <table style="font-size:10px"><thead><tr><th>Cls</th><th>All</th><th>Adm</th><th>Name</th><th>Class</th>${subjects.map((k) => `<th class="n">${esc(k.slice(0, 4).toUpperCase())}</th>`).join('')}
      <th class="n">Total</th><th class="n">Mean %</th>${cbc ? '' : '<th class="n">Pts</th>'}<th>Grade</th><th class="n">Dev</th></tr></thead><tbody>${rows}</tbody></table>
    <h2>Subject performance</h2><table><thead><tr><th>Subject</th><th class="n">Entries</th><th class="n">Mean %</th><th>Grade</th><th class="n">Top %</th><th class="n">Lowest %</th></tr></thead><tbody>${subjRows}</tbody></table>
    <p class="muted small">Generated ${esc(new Date().toLocaleString('en-KE'))} · School360</p></div>`);
}

// ── Boarding: exeat / gate pass ─────────────────────────────────────────────────────────────────
export function gatePassHtml(x, school) {
  const when = (v) => (v ? new Date(v).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  return wrap(`Gate pass ${x.pass_no}`, `<div class="doc">${['rejected', 'cancelled'].includes(x.status) ? '<div class="stamp void">VOID</div>' : ''}${header(school)}
    <div class="title"><h1>Exeat / gate pass</h1><div class="muted">No. <b>${esc(x.pass_no)}</b></div></div>
    <div class="grid"><div><b>Student</b>${esc(x.name)}</div><div><b>Admission no.</b>${esc(x.adm_no)}</div>
      <div><b>Class</b>${esc(x.class || '—')}</div><div><b>Type</b>${esc(String(x.kind || '').replace('_', ' '))}</div>
      <div><b>Leaves</b>${esc(when(x.leave_at))}</div><div><b>Due back</b>${esc(when(x.due_back))}</div>
      <div><b>Picked up by</b>${esc(x.picked_by || '—')} ${x.picked_relation ? `(${esc(x.picked_relation)})` : ''}</div><div><b>Phone / ID</b>${esc(x.picked_phone || '—')} ${x.picked_id_no ? `· ID ${esc(x.picked_id_no)}` : ''}</div></div>
    <p><b>Reason:</b> ${esc(x.reason)}</p>
    <div class="foot"><div><div class="muted small">Approved by ${esc(x.decided_by_name || '—')} · Verify code <b>${esc(x.verify_code)}</b></div>
      <div class="sign">Boarding master / deputy</div><div class="sign">Gate (out) ______ (in) ______</div></div>
      <div class="qr">${qrSvg(verifyLink(x.verify_code))}</div></div></div>`);
}

// ── Student bus / ID cards with a QR code the conductor can scan ("ADM:<adm_no>") ─────────────
export function busCardsHtml(students, school = {}) {
  const card = (s) => `<div class="bcard">
    <div class="bhead">${esc(school.name || 'School')}</div>
    <div class="brow"><div class="bqr">${qrSvg(`ADM:${s.adm_no}`, 4)}</div>
      <div><div class="bname">${esc(s.name)}</div><div>Adm ${esc(s.adm_no)}</div><div class="muted">${esc(s.class || '')}</div>
      ${s.route ? `<div class="muted small">Route: ${esc(s.route)}</div>` : ''}</div></div></div>`;
  const css = `.bgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .bcard{border:1.5px solid #037f8c;border-radius:10px;padding:10px;page-break-inside:avoid}
    .bhead{font-weight:800;color:#037f8c;font-size:12px;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-bottom:6px}
    .brow{display:flex;gap:10px;align-items:center} .bqr svg{width:84px;height:84px} .bname{font-size:14px;font-weight:800}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bus cards</title><style>${CSS}${css}</style></head>
    <body><div class="bgrid">${students.map(card).join('')}</div></body></html>`;
}

// ── Plain text document (AI lesson plans, schemes of work, question papers) ───────────────────
export function textDocHtml(title, subtitle, text, school = {}) {
  const body = esc(text)
    .replace(/^#{1,4}\s*(.+)$/gm, '<h2>$1</h2>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br/>');
  return wrap(title, `<div class="doc">${header(school)}<div class="title"><h1>${esc(title)}</h1><span class="muted">${esc(subtitle || '')}</span></div>
    <div style="font-size:12.5px;line-height:1.55">${body}</div></div>`);
}

// ── Library spine / pocket labels with a QR of the accession number ───────────────────────────
export function libraryLabelsHtml(copies, school = {}) {
  const label = (x) => `<div class="lab"><div class="lqr">${qrSvg(x.accession_no, 3)}</div>
    <div><div class="lacc">${esc(x.accession_no)}</div><div class="ltitle">${esc(x.title || '')}</div>
    <div class="muted small">${esc(school.name || '')}</div></div></div>`;
  const css = `.lgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
    .lab{border:1px dashed #94a3b8;border-radius:6px;padding:6px;display:flex;gap:6px;align-items:center;page-break-inside:avoid}
    .lqr svg{width:58px;height:58px} .lacc{font-weight:900;font-size:14px;letter-spacing:1px} .ltitle{font-size:10px;max-height:26px;overflow:hidden}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Library labels</title><style>${CSS}${css}</style></head>
    <body><div class="lgrid">${copies.map(label).join('')}</div></body></html>`;
}

// ── Admissions: offer letter and a QR poster for the application link ─────────────────────────
export function offerLetterHtml(a, school = {}) {
  const o = a.offer || {};
  const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
  const fees = a.fees && (a.fees.items || []).length
    ? `<h2>Fees for ${esc(a.fees.term)} ${esc(a.fees.year)}</h2><table><thead><tr><th>Item</th><th class="n">Amount</th></tr></thead><tbody>
       ${a.fees.items.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${esc(formatKes(x.amount))}</td></tr>`).join('')}
       <tr class="total"><td>Total</td><td class="n">${esc(formatKes(a.fees.total))}</td></tr></tbody></table>` : '';
  const para = (t) => esc(t).replace(/\n/g, '<br/>');
  return wrap(`Offer letter ${a.ref_no}`, `<div class="doc">${a.status === 'declined' ? '<div class="stamp void">DECLINED</div>' : a.status === 'accepted' || a.status === 'enrolled' ? '<div class="stamp ok">ACCEPTED</div>' : ''}${header(school)}
    <div class="title"><h1>Offer of admission</h1><div class="muted">Ref <b>${esc(a.ref_no)}</b><br/>${esc(day(a.offer_sent_at || new Date().toISOString()))}</div></div>
    <p>Dear ${esc(a.parent_name || 'Parent / Guardian')},</p>
    <p>We are pleased to offer <b>${esc(a.name)}</b> a place in <b>${esc(o.class || a.class_applied)}</b>${o.boarding ? ` as a <b>${o.boarding === 'boarder' ? 'boarder' : 'day scholar'}</b>` : ''}
      starting <b>${esc(o.entry_term || a.entry_term || '')} ${esc(o.entry_year || a.entry_year || '')}</b>.${o.report_date ? ` Please report on <b>${esc(day(o.report_date))}</b>.` : ''}</p>
    ${a.adm_no ? `<p>Admission number: <b>${esc(a.adm_no)}</b>. Use it when paying fees.</p>` : ''}
    ${o.note ? `<p>${para(o.note)}</p>` : ''}
    ${fees}
    ${o.requirements ? `<h2>What to bring / requirements</h2><p>${para(o.requirements)}</p>` : ''}
    ${a.offer_terms ? `<h2>Terms of admission</h2><p class="small">${para(a.offer_terms)}</p>` : ''}
    <p>${a.offer_expires ? `Please accept this offer by <b>${esc(day(a.offer_expires))}</b>, ` : 'Please accept this offer '}using the link in the SMS or by contacting the school. The place may be given to another child if we do not hear from you.</p>
    <div class="foot"><div><div class="sign">${esc(o.signed_by || 'For the Principal')}</div></div>
      <div><div class="sign">Parent / guardian acceptance</div></div></div></div>`);
}

export function admissionPosterHtml(link, school = {}, { intro, closes } = {}) {
  return wrap('Apply online', `<div class="doc" style="text-align:center">${header(school)}
    <h1 style="font-size:30px;color:#037f8c;margin:18px 0 6px">Admissions are open</h1>
    ${intro ? `<p style="font-size:14px">${esc(intro)}</p>` : ''}
    <div style="margin:18px auto;width:240px;height:240px">${qrSvg(link, 6).replace('<svg', '<svg width="240" height="240"')}</div>
    <p style="font-size:15px">Scan with your phone camera, or open<br/><b style="font-size:17px">${esc(link)}</b></p>
    ${closes ? `<p class="muted">Applications close ${esc(closes)}</p>` : ''}</div>`);
}

// ── Payroll: payslips (one per page) and P9 tax deduction cards ─────────────────────────────────
export function payslipsHtml(slips, school = {}, label = '') {
  const kes = (n) => esc(formatKes(n));
  const row = (name, amount, cls = '') => `<tr class="${cls}"><td>${esc(name)}</td><td class="n">${kes(amount)}</td></tr>`;
  const page = (s) => `<div class="doc page">${header(school)}
    <div class="title"><h1>Payslip</h1><div class="muted">${esc(s.label || label)}</div></div>
    <div class="grid"><div><b>Name</b>${esc(s.name)}</div><div><b>Staff no.</b>${esc(s.staff_no || '—')}</div>
      <div><b>Job</b>${esc(s.job_title || '—')}</div><div><b>KRA PIN</b>${esc(s.kra_pin || '—')}</div>
      <div><b>NSSF no.</b>${esc(s.nssf_no || '—')}</div><div><b>SHA / SHIF no.</b>${esc(s.shif_no || '—')}</div>
      <div><b>Paid by</b>${esc({ bank: 'Bank', mpesa: 'M-PESA', cash: 'Cash', cheque: 'Cheque' }[s.pay_method] || '—')} ${esc(s.bank_name || '')} ${esc(s.account || '')}</div>
      <div><b>Paid on</b>${esc(s.paid_on || '—')}</div></div>
    <table><thead><tr><th>Earnings</th><th class="n">KES</th></tr></thead><tbody>
      ${row('Basic pay', s.basic)}${(s.allowances || []).map((a) => row(`${a.name}${a.taxable === false ? ' (non-taxable)' : ''}`, a.amount)).join('')}
      ${row('Gross pay', s.gross, 'total')}</tbody></table>
    <table><thead><tr><th>Deductions</th><th class="n">KES</th></tr></thead><tbody>
      ${row('NSSF', s.nssf)}${row('SHIF (SHA)', s.shif)}${row('Affordable Housing Levy', s.housing)}
      ${row(`PAYE (tax ${formatKes(s.paye_before_relief)} less relief ${formatKes(s.relief)})`, s.paye)}
      ${(s.other_deductions || []).map((d) => row(d.name, d.amount)).join('')}
      ${row('Total deductions', s.total_deductions, 'total')}</tbody></table>
    <div class="foot"><div class="muted small">Taxable pay ${kes(s.taxable_pay)} · Employer NSSF ${kes(s.nssf_employer)} · Employer housing levy ${kes(s.housing_employer)}${s.employer_pin ? ` · Employer PIN ${esc(s.employer_pin)}` : ''}${s.note ? `<br/>${esc(s.note)}` : ''}</div>
      <div style="text-align:right"><div class="muted">Net pay</div><div class="amount">${kes(s.net)}</div></div></div></div>`;
  return wrap(`Payslips ${label}`, slips.map(page).join(''));
}

export function p9Html(data, school = {}) {
  const kes = (n) => esc(formatKes(n));
  const card = (c) => `<div class="doc page">${header(school)}
    <div class="title"><h1>P9A tax deduction card ${esc(data.year)}</h1><div class="muted">Employer PIN ${esc(data.employer?.pin || '—')}</div></div>
    <div class="grid"><div><b>Employee</b>${esc(c.name)}</div><div><b>Employee PIN</b>${esc(c.kra_pin || '—')}</div></div>
    <table><thead><tr><th>Month</th><th class="n">Basic</th><th class="n">Benefits</th><th class="n">Gross</th><th class="n">NSSF</th>
      <th class="n">SHIF</th><th class="n">Housing levy</th><th class="n">Chargeable pay</th><th class="n">Tax charged</th><th class="n">Relief</th><th class="n">PAYE</th></tr></thead><tbody>
      ${c.months.map((m) => `<tr><td>${esc(m.label)}</td><td class="n">${kes(m.basic)}</td><td class="n">${kes(m.benefits)}</td><td class="n">${kes(m.gross)}</td>
        <td class="n">${kes(m.nssf)}</td><td class="n">${kes(m.shif)}</td><td class="n">${kes(m.housing)}</td><td class="n">${kes(m.taxable)}</td>
        <td class="n">${kes(m.tax)}</td><td class="n">${kes(m.relief)}</td><td class="n">${kes(m.paye)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td colspan="2"></td><td class="n">${kes(c.total_gross)}</td><td colspan="3"></td><td class="n">${kes(c.total_taxable)}</td><td colspan="2"></td><td class="n">${kes(c.total_paye)}</td></tr>
    </tbody></table>
    <p class="muted small">Generated from School360 payroll. File the employee's return on iTax using these figures.</p></div>`;
  return wrap(`P9 ${data.year}`, (data.cards || []).map(card).join(''));
}

// ── Leaving certificate and transcript (cert_issue / cert_get) ───────────────────────────────
const certFoot = (q) => `<div class="foot"><div><div class="sign">${esc(q.data.signed_by || 'Principal')}</div><div class="muted small">Signature &amp; school stamp</div></div>
    <div class="qr">${qrSvg(verifyLink(q.verify_code))}</div></div>
    <p class="muted small">Certificate no. <b>${esc(q.serial)}</b> · Issued ${esc(fmtDate(q.issued_at))} · To check it is genuine, scan the QR code or enter <b>${esc(q.verify_code)}</b> in School360 → Check a document.</p>`;
const certVoid = (q) => (q.status === 'void' ? '<div class="stamp void">CANCELLED</div>' : '');
const certRows = (rows) => rows.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<tr><td style="width:38%"><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('');
const certGender = (g) => ({ M: 'Male', F: 'Female' }[String(g || '').trim().toUpperCase()] || g);

export function leavingCertificateHtml(q) {
  const d = q.data || {};
  return wrap(`Leaving certificate ${q.serial}`, `<div class="doc">${certVoid(q)}<div class="cert" style="text-align:left">${header(q.school || {})}
    <div style="text-align:center"><h1>School leaving certificate</h1><div class="muted">No. ${esc(q.serial)}</div>
    <p>This is to certify that</p><div class="name">${esc(d.name)}</div><p>was a learner at this school.</p></div>
    <table><tbody>${certRows([
    ['Admission number', d.adm_no], ['UPI number', d.upi], ['Assessment number', d.assessment_no], ['Gender', certGender(d.gender)], ['Date of birth', d.date_of_birth && fmtDate(d.date_of_birth)],
    ['Date of admission', d.admitted_on && fmtDate(d.admitted_on)], ['Class on admission', d.admitted_class], ['Date of leaving', fmtDate(d.left_on)], ['Class on leaving', d.left_class],
    ['Reason for leaving', d.reason], ['Academic ability', d.ability], ['Conduct', d.conduct], ['Clubs, sports and posts held', d.activities], ['Remarks', d.remarks],
  ])}</tbody></table>${certFoot(q)}</div></div>`);
}

export function transcriptHtml(q) {
  const d = q.data || {};
  const when = (e) => [e.term, e.academic_year].filter(Boolean).join(' ');
  const exams = (d.exams || []).map((e) => `<h2>${esc(e.name)}${when(e) ? ` · ${esc(when(e))}` : ''}${e.class ? ` · ${esc(e.class)}` : ''}</h2>
    <table style="page-break-inside:avoid"><thead><tr><th>Subject</th><th class="n">Score${e.out_of ? ` / ${esc(e.out_of)}` : ''}</th><th>Grade</th></tr></thead><tbody>
    ${(e.subjects || []).map((s) => `<tr><td>${esc(s.subject)}</td><td class="n">${s.absent ? 'Absent' : esc(s.score ?? '')}</td><td>${esc(s.grade || '')}</td></tr>`).join('')}
    <tr class="total"><td>Mean</td><td class="n">${e.mean_pct == null ? '' : `${esc(Number(e.mean_pct).toFixed(1))}%`}</td><td>${esc(e.mean_grade || '')}</td></tr></tbody></table>`).join('');
  const cbe = (d.cbe || []).map((t) => `<h2>CBE assessment · ${esc(when(t))}</h2><table style="page-break-inside:avoid"><thead><tr><th>Learning area</th><th>Level</th></tr></thead><tbody>
    ${(t.areas || []).map((a) => `<tr><td>${esc(a.area)}</td><td>${esc([a.code, a.level].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table>`).join('');
  return wrap(`Transcript ${q.serial}`, `<div class="doc">${certVoid(q)}${header(q.school || {})}
    <div class="title"><h1>Academic transcript</h1><div class="muted">No. <b>${esc(q.serial)}</b></div></div>
    <table><tbody>${certRows([['Name', d.name], ['Admission number', d.adm_no], ['UPI number', d.upi], ['Assessment number', d.assessment_no], ['Date of birth', d.date_of_birth && fmtDate(d.date_of_birth)], ['Class', d.class]])}</tbody></table>
    ${exams}${cbe}${d.remarks ? `<h2>Remarks</h2><p>${esc(d.remarks)}</p>` : ''}${certFoot(q)}</div>`);
}
