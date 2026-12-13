import { useState } from 'react';
import adminService from '../../services/adminService';
import { showError } from '../../utils/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import PosMachineCodeInput from './PosMachineCodeInput';
import { formatMachineCode, machineCodeProblem, normaliseMachineCode } from './posLicenceHelpers';

const KINDS = [
  {
    value: 'owner_reset',
    title: 'Owner PIN reset',
    help: 'Lets the owner set a new PIN. Works once, within 2 days.',
  },
  {
    value: 'clock_reset',
    title: 'Date reset',
    help: "Clears the lock after the computer's date went backwards. Works once.",
  },
];

/**
 * Make a one-time support code. Remount it (new `key`) each time it opens.
 * `initial`: { machineCode?, kind? }. With a machine code it is fixed (opened from a licence).
 * `onMade({ code, machineCode })` runs after the API makes the code.
 */
const PosSupportCodeDialog = ({ open, onOpenChange, initial = null, onMade }) => {
  const fixedMachine = Boolean(initial?.machineCode);
  const [machineCode, setMachineCode] = useState(() => normaliseMachineCode(initial?.machineCode));
  const [kind, setKind] = useState(initial?.kind || 'owner_reset');
  const [note, setNote] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);

  const machineProblem = machineCodeProblem(machineCode);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (machineProblem) {
      setShowErrors(true);
      return;
    }
    const formatted = formatMachineCode(machineCode);
    setSaving(true);
    try {
      const res = await adminService.createPosSupportCode({
        machineCode: formatted,
        kind,
        note: note.trim() || undefined,
      });
      if (!res?.success || !res.data?.code) {
        showError(res?.message || 'Could not make the code. Try again.');
        return;
      }
      onMade?.({ code: res.data.code, machineCode: formatted });
    } catch (error) {
      showError(error, 'Could not make the code. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? null : onOpenChange(next))}>
      <DialogContent className="sm:max-w-lg [--modal-w:min(92vw,32rem)]">
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle>Support code</DialogTitle>
            <DialogDescription>A one-time code for a shop that is stuck. No payment needed.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="pos-support-machine">Machine code</Label>
                <PosMachineCodeInput
                  id="pos-support-machine"
                  value={machineCode}
                  onChange={setMachineCode}
                  readOnly={fixedMachine}
                  invalid={showErrors && Boolean(machineProblem)}
                  className={fixedMachine ? 'bg-muted' : undefined}
                />
                {showErrors && machineProblem ? (
                  <p className="text-sm text-destructive">{machineProblem}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label>What for</Label>
                <RadioGroup value={kind} onValueChange={setKind} className="gap-2">
                  {KINDS.map((option) => (
                    <label
                      key={option.value}
                      htmlFor={`pos-support-${option.value}`}
                      className={cn(
                        'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                        kind === option.value ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50',
                      )}
                    >
                      <RadioGroupItem id={`pos-support-${option.value}`} value={option.value} className="mt-0.5" />
                      <span>
                        <span className="block text-sm font-medium">{option.title}</span>
                        <span className="block text-sm text-muted-foreground">{option.help}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pos-support-note">Note (optional)</Label>
                <Textarea
                  id="pos-support-note"
                  rows={2}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="e.g. Owner called from 0244123456, checked their name"
                />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Make code
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default PosSupportCodeDialog;
