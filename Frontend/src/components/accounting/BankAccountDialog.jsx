import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import MobileFormDialog from '../MobileFormDialog';
import { ACCOUNT_KINDS, PAYMENT_TYPES, errorText, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { showError, showSuccess } from '../../utils/toast';

const NEW = 'new';
const USUAL_METHODS = { bank: ['card', 'bank_transfer', 'cheque'], mobile_money: ['mobile_money'], cash: [] };

/** Add a bank, mobile money or cash account, or change one. */
const BankAccountDialog = ({ open, onOpenChange, account = null, couldAdd = [] }) => {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({});
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      existing: NEW, name: account?.name || '', kind: account?.kind || 'bank', accountNumber: account?.accountNumber || '',
      isActive: account?.isActive ?? true, openingBalance: '', openingDate: new Date(), methods: account ? [] : USUAL_METHODS.bank,
    });
    setIsDirty(false);
  }, [open, account]);
  const change = (values) => { setForm((current) => ({ ...current, ...values })); setIsDirty(true); };
  const isNew = !account && form.existing === NEW;
  const hasOpening = isNew && Number(form.openingBalance) !== 0;

  const save = useMutation({
    mutationFn: () => {
      const details = { name: form.name, kind: form.kind, accountNumber: form.accountNumber };
      if (account) return bankingService.updateAccount(account.id, { ...details, isActive: form.isActive });
      return bankingService.addAccount({
        ...details,
        methods: form.methods,
        ...(isNew ? {} : { existingAccountId: form.existing }),
        ...(hasOpening ? { openingBalance: Number(form.openingBalance), openingDate: dayjs(form.openingDate).format('YYYY-MM-DD') } : {}),
      });
    },
    onSuccess: () => {
      showSuccess(account ? 'Account updated' : `${form.name} added`);
      refreshBanking(queryClient);
      onOpenChange(false);
    },
    onError: (error) => showError(error, errorText(error, 'Could not save this account')),
  });

  return (
    <MobileFormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      title={account ? `Change ${account.name}` : 'Add an account'}
      description="An account your business keeps money in."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="bank-account-form" disabled={save.isPending || !form.name?.trim() || (hasOpening && !form.openingDate)}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save account
          </Button>
        </>
      )}
    >
      <form id="bank-account-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        {!account && couldAdd.length > 0 && (
          <div className="space-y-2">
            <Label htmlFor="bank-existing">Is it already in your accounts?</Label>
            <Select
              value={form.existing || NEW}
              onValueChange={(existing) => change({ existing, name: couldAdd.find((item) => item.id === existing)?.name || '' })}
            >
              <SelectTrigger id="bank-existing"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW}>No, make a new one</SelectItem>
                {couldAdd.map((item) => <SelectItem key={item.id} value={item.id}>Use {item.name} ({item.code})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="bank-kind">Kind of account</Label>
            <Select value={form.kind || 'bank'} onValueChange={(kind) => change({ kind, ...(account ? {} : { methods: USUAL_METHODS[kind] }) })}>
              <SelectTrigger id="bank-kind"><SelectValue /></SelectTrigger>
              <SelectContent>{ACCOUNT_KINDS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bank-name">Name</Label>
            <Input id="bank-name" value={form.name || ''} maxLength={200} placeholder="GCB current account" onChange={(event) => change({ name: event.target.value })} />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="bank-number">Account or wallet number</Label>
          <Input id="bank-number" value={form.accountNumber || ''} maxLength={40} placeholder="Optional" onChange={(event) => change({ accountNumber: event.target.value })} />
        </div>

        {isNew && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Opening balance</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                type="number" inputMode="decimal" step="0.01" placeholder="0.00" aria-label="Opening balance"
                value={form.openingBalance ?? ''} onChange={(event) => change({ openingBalance: event.target.value })}
              />
              {hasOpening && <DatePicker date={form.openingDate} onDateChange={(openingDate) => change({ openingDate })} />}
            </div>
            <p className="text-xs text-muted-foreground">
              Leave this empty if the money is already counted in Cash and Bank or Undeposited Funds. Transfer it here after saving, so it is not counted twice.
            </p>
          </fieldset>
        )}
        {!account && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Which payments go into this account?</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {PAYMENT_TYPES.map((type) => (
                <label key={type.value} className="flex items-center gap-2 text-sm text-foreground">
                  <Checkbox
                    checked={!!form.methods?.includes(type.value)}
                    onCheckedChange={(checked) => change({ methods: checked ? [...form.methods, type.value] : form.methods.filter((item) => item !== type.value) })}
                  />
                  {type.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              This applies to payments from now on, both received and made. Leave card and cheque out if they reach your bank days later or less a fee.
            </p>
          </fieldset>
        )}
        {account && (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox checked={!form.isActive} onCheckedChange={(checked) => change({ isActive: !checked })} />
            This account is closed
          </label>
        )}
      </form>
    </MobileFormDialog>
  );
};

export default BankAccountDialog;
