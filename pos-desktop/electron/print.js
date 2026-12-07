/**
 * Printing through the Windows printer driver, which works with nearly every 58mm or 80mm
 * thermal printer. The page is as long as the receipt. The cash drawer is opened by sending the
 * standard ESC/POS "kick" bytes straight to the printer it is plugged into.
 */
const { BrowserWindow, app } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { METHOD_LABELS } = require('./services/labels');

const MICRONS_PER_PX = 264.5833;

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const money = (value) => `GH₵ ${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const when = (iso) => new Date(iso).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});

function page(body, paperWidth) {
  const width = paperWidth === 58 ? 48 : 72;
  const size = paperWidth === 58 ? 11 : 12;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { width: ${width}mm; margin: 0 auto; padding: 2mm 0 6mm; font: ${size}px/1.35 Arial, Helvetica, sans-serif; }
    .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
    .big { font-size: ${size + 6}px; font-weight: 700; }
    .name { font-size: ${size + 3}px; font-weight: 700; }
    .muted { color: #333; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .row > :last-child { text-align: right; white-space: nowrap; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .logo { display: block; margin: 0 auto 4px; max-height: 60px; max-width: 70%; }
    .item { margin: 3px 0; }
    .stamp { border: 2px solid #000; padding: 4px; margin: 6px 0; font-size: ${size + 4}px; font-weight: 700; text-align: center; }
    .line { border-bottom: 1px solid #000; height: 18px; margin-top: 4px; }
    .code { font: 700 ${size + 8}px/1.4 'Courier New', monospace; letter-spacing: 2px; text-align: center; margin: 8px 0; }
  </style></head><body>${body}</body></html>`;
}

function header(business) {
  return `${business.logo ? `<img class="logo" src="${escapeHtml(business.logo)}">` : ''}
    <div class="c name">${escapeHtml(business.name)}</div>
    ${business.address ? `<div class="c muted">${escapeHtml(business.address)}</div>` : ''}
    ${business.phone ? `<div class="c muted">Tel: ${escapeHtml(business.phone)}</div>` : ''}`;
}

/** @param {object} sale - from services/sales.getSale */
function receiptHtml({ sale, business, paperWidth, balanceAfter = null }) {
  const items = sale.items.map((item) => `<div class="item"><div>${escapeHtml(item.name)}</div>
    <div class="row"><span class="muted">${item.quantity} x ${money(item.unitPrice)}</span><span>${money(item.lineTotal)}</span></div></div>`).join('');
  const payment = sale.paymentMethod === 'pay_later'
    ? `<div class="row b"><span>Pay later</span><span>${money(sale.total)}</span></div>
       ${balanceAfter != null ? `<div class="row"><span>${escapeHtml(sale.customerName)} owes</span><span>${money(balanceAfter)}</span></div>` : ''}`
    : `<div class="row"><span>Paid by</span><span>${METHOD_LABELS[sale.paymentMethod]}</span></div>
       ${sale.cashGiven != null ? `<div class="row"><span>Cash given</span><span>${money(sale.cashGiven)}</span></div>
       <div class="row b"><span>Change</span><span>${money(sale.change)}</span></div>` : ''}`;
  return page(`${header(business)}
    <hr>
    <div class="row"><span>Receipt</span><span class="b">#${String(sale.number).padStart(6, '0')}</span></div>
    <div class="row"><span>Date</span><span>${escapeHtml(when(sale.createdAt))}</span></div>
    <div class="row"><span>Served by</span><span>${escapeHtml(sale.staffName)}</span></div>
    ${sale.customerName ? `<div class="row"><span>Customer</span><span>${escapeHtml(sale.customerName)}</span></div>` : ''}
    ${sale.voided ? '<div class="stamp">VOIDED</div>' : ''}
    <hr>${items}<hr>
    <div class="row big"><span>TOTAL</span><span>${money(sale.total)}</span></div>
    ${payment}
    <hr>
    ${business.receiptFooter ? `<div class="c">${escapeHtml(business.receiptFooter)}</div>` : ''}
    <div class="c muted" style="margin-top:4px;font-size:10px">ABS POS</div>`, paperWidth);
}

/** @param {object} report - from services/reports.summary for one day */
function endOfDayHtml({ report, business, paperWidth, printedBy }) {
  const method = (key) => report.byMethod[key] || { count: 0, total: 0 };
  const debtTotal = report.debtPaid.cash + report.debtPaid.mobile_money + report.debtPaid.card;
  const sameDay = report.fromDate === report.toDate;
  const title = sameDay
    ? new Date(`${report.fromDate}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : `${report.fromDate} to ${report.toDate}`;
  return page(`${header(business)}
    <hr>
    <div class="c big">END OF DAY</div>
    <div class="c">${escapeHtml(title)}</div>
    <div class="c muted">Printed ${escapeHtml(when(new Date().toISOString()))} by ${escapeHtml(printedBy)}</div>
    <hr>
    <div class="row b"><span>Sales (${report.salesCount})</span><span>${money(report.revenue)}</span></div>
    ${['cash', 'mobile_money', 'card', 'pay_later'].map((key) => `<div class="row"><span>${METHOD_LABELS[key]} (${method(key).count})</span><span>${money(method(key).total)}</span></div>`).join('')}
    ${report.voidedCount ? `<div class="row muted"><span>Voided (${report.voidedCount})</span><span>${money(report.voidedTotal)}</span></div>` : ''}
    <hr>
    <div class="row b"><span>Debts paid back</span><span>${money(debtTotal)}</span></div>
    ${['cash', 'mobile_money', 'card'].map((key) => (report.debtPaid[key] ? `<div class="row"><span>${METHOD_LABELS[key]}</span><span>${money(report.debtPaid[key])}</span></div>` : '')).join('')}
    <hr>
    <div class="row big"><span>CASH TAKEN</span><span>${money(report.cashIn)}</span></div>
    <div class="muted">Cash sales and cash paid on debts.</div>
    <hr>
    <div class="row b"><span>Expenses</span><span>${money(report.expenses)}</span></div>
    ${report.byCategory.map((row) => `<div class="row"><span>${escapeHtml(row.category)}</span><span>${money(row.amount)}</span></div>`).join('')}
    <div class="row b"><span>${report.profit < 0 ? 'Loss' : 'Profit'}</span><span>${money(report.profit)}</span></div>
    ${report.topProducts.length ? `<hr><div class="b">Best sellers</div>
      ${report.topProducts.map((p) => `<div class="row"><span>${escapeHtml(p.name)}</span><span>${p.quantity}</span></div>`).join('')}` : ''}
    <hr>
    <div>Cash counted</div><div class="line"></div>
    <div style="margin-top:8px">Signed</div><div class="line"></div>`, paperWidth);
}

function recoveryHtml({ business, recoveryCode, paperWidth }) {
  return page(`<div class="c name">${escapeHtml(business.name)}</div>
    <hr>
    <div class="c b">ABS POS OWNER RECOVERY CODE</div>
    <div class="code">${escapeHtml(recoveryCode)}</div>
    <div class="c">Keep this paper somewhere safe, away from the shop counter.
    If you forget your owner PIN, this code lets you set a new one.</div>
    <div class="c muted" style="margin-top:6px">Made ${escapeHtml(when(new Date().toISOString()))}</div>`, paperWidth);
}

/**
 * @param {string} html
 * @param {{ deviceName?: string, paperWidth?: number }} printer - no deviceName shows the print dialog
 */
async function printHtml(html, { deviceName = '', paperWidth = 80 } = {}) {
  const widthPx = Math.round((paperWidth * 1000) / MICRONS_PER_PX);
  const win = new BrowserWindow({
    show: false,
    width: widthPx,
    height: 600,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const heightPx = await win.webContents.executeJavaScript('document.documentElement.scrollHeight');
    const height = Math.max(Math.ceil(heightPx * MICRONS_PER_PX) + 4000, 60000);
    await new Promise((resolve, reject) => {
      win.webContents.print({
        silent: Boolean(deviceName),
        deviceName: deviceName || undefined,
        printBackground: true,
        margins: { marginType: 'none' },
        pageSize: { width: paperWidth * 1000, height },
      }, (success, reason) => {
        if (success || reason === 'cancelled' || reason === 'Print job canceled') resolve();
        else reject(new Error(reason || 'The printer did not respond.'));
      });
    });
  } finally {
    win.destroy();
  }
}

// Sends raw bytes to a Windows printer (no extra software: PowerShell calls the Windows print spooler).
const RAW_PRINT_PS1 = `param([string]$PrinterName, [string]$Hex)
$src = @"
using System;
using System.Runtime.InteropServices;
public class AbsRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool StartDocPrinter(IntPtr handle, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr handle, IntPtr bytes, int count, out int written);
  public static bool Send(string printer, byte[] bytes) {
    IntPtr handle;
    if (!OpenPrinter(printer, out handle, IntPtr.Zero)) return false;
    DOCINFO info = new DOCINFO();
    info.pDocName = "ABS POS";
    info.pDataType = "RAW";
    bool ok = false;
    if (StartDocPrinter(handle, 1, info)) {
      if (StartPagePrinter(handle)) {
        IntPtr buffer = Marshal.AllocCoTaskMem(bytes.Length);
        Marshal.Copy(bytes, 0, buffer, bytes.Length);
        int written;
        ok = WritePrinter(handle, buffer, bytes.Length, out written);
        Marshal.FreeCoTaskMem(buffer);
        EndPagePrinter(handle);
      }
      EndDocPrinter(handle);
    }
    ClosePrinter(handle);
    return ok;
  }
}
"@
Add-Type -TypeDefinition $src
$bytes = [byte[]]($Hex -split '(..)' | Where-Object { $_ } | ForEach-Object { [Convert]::ToByte($_, 16) })
if (-not [AbsRawPrinter]::Send($PrinterName, $bytes)) { exit 1 }
`;

/** ESC p 0 25 250: open the drawer on pin 2. */
const DRAWER_KICK_HEX = '1B700019FA';

function openCashDrawer(deviceName) {
  if (process.platform !== 'win32') return Promise.reject(new Error('The cash drawer works on Windows only.'));
  if (!deviceName) return Promise.reject(new Error('Pick the receipt printer in Settings first.'));
  const script = path.join(app.getPath('temp'), 'abs-pos-raw-print.ps1');
  fs.writeFileSync(script, RAW_PRINT_PS1, 'utf8');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-PrinterName', deviceName, '-Hex', DRAWER_KICK_HEX], { windowsHide: true, timeout: 20000 }, (error) => {
      if (error) reject(new Error('The cash drawer did not open. Check the printer and its cable.'));
      else resolve();
    });
  });
}

module.exports = { receiptHtml, endOfDayHtml, recoveryHtml, printHtml, openCashDrawer };
