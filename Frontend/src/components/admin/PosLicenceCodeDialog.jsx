import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, Mail, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { showError } from '../../utils/toast';
import { codeKindLabel, codeRowsFor, describeCode, formatDateTime } from './posLicenceHelpers';

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the old way (e.g. the page is not focused or not on https).
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function downloadTextFile(file) {
  const blob = new Blob([file.text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name || 'ABS-POS-licence.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Where a code went, or why it did not. */
const SentLine = ({ icon: Icon, channel, to, asked }) => {
  if (to) {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-800">
        <Icon className="h-4 w-4 shrink-0" />
        Sent by {channel} to {to}
      </p>
    );
  }
  if (!asked) return null;
  return (
    <p className="flex items-start gap-2 text-sm text-amber-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      Not sent by {channel}. Copy the code or try &quot;Send again&quot; on the licence.
    </p>
  );
};

/**
 * Shows a code that was just made (or an old one from the history): 4 rows in big monospace,
 * Copy, Download licence file, and a line saying what it is.
 *
 * `result`: { code: Code, machineCode, sent?: { sms, email }, asked?: { sms, email } }
 */
const PosLicenceCodeDialog = ({ open, onOpenChange, result }) => {
  const [copied, setCopied] = useState(false);
  const code = result?.code;
  const rows = codeRowsFor(code);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  const handleCopy = async () => {
    if (!code?.code) return;
    const ok = await copyText(code.code);
    if (ok) setCopied(true);
    else showError('Could not copy. Select the code and copy it by hand.');
  };

  const handleDownload = () => {
    if (!code?.licenceFile?.text) return;
    downloadTextFile(code.licenceFile);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl [--modal-w:min(94vw,46rem)]">
        <DialogHeader>
          <DialogTitle>{codeKindLabel(code?.kind)} code</DialogTitle>
          <DialogDescription className="text-base text-foreground">
            {describeCode(code, result?.machineCode)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {code ? (
            <div className="space-y-4">
              <div
                translate="no"
                className="notranslate overflow-x-auto rounded-xl border-2 border-border bg-muted/40 px-3 py-4 sm:px-5 sm:py-5"
              >
                <div className="w-max min-w-full space-y-2 sm:space-y-3">
                  {rows.map((row, index) => (
                    <div key={`${index}-${row}`} className="flex items-baseline gap-3 sm:gap-4">
                      <span className="hidden w-4 shrink-0 text-right text-xs font-medium text-muted-foreground sm:inline">
                        {index + 1}
                      </span>
                      <span className="whitespace-nowrap font-mono text-[13px] font-semibold tracking-wide text-foreground min-[420px]:text-[15px] sm:text-xl md:text-2xl">
                        {row.split('-').map((group, groupIndex) => (
                          <span key={`${groupIndex}-${group}`}>
                            {groupIndex > 0 ? <span className="px-0.5 text-muted-foreground sm:px-1">-</span> : null}
                            {group}
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                <Button type="button" onClick={handleCopy} className="sm:min-w-[10rem]">
                  {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy code'}
                </Button>
                {code.licenceFile?.text ? (
                  <Button type="button" variant="outline" onClick={handleDownload}>
                    <Download className="mr-2 h-4 w-4" />
                    Download licence file
                  </Button>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <SentLine icon={MessageSquare} channel="SMS" to={result?.sent?.sms} asked={result?.asked?.sms} />
                <SentLine icon={Mail} channel="email" to={result?.sent?.email} asked={result?.asked?.email} />
              </div>

              <p className="text-sm text-muted-foreground">
                On that computer, type or paste the code into ABS POS, or open the licence file there.
              </p>

              <p className="text-xs text-muted-foreground">
                Made {formatDateTime(code.createdAt)}
                {code.issuedBy?.name ? ` by ${code.issuedBy.name}` : code.source === 'paystack' ? ' (paid online)' : ''}
                {code.note ? ` · ${code.note}` : ''}
              </p>
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PosLicenceCodeDialog;
