import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import MobileFormDialog from '../MobileFormDialog';
import { toAmount } from './supplierBillUi';
import { errorText, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { useCurrency } from '../../hooks/useCurrency';
import useDebounce from '../../hooks/useDebounce';
import { showError, showSuccess } from '../../utils/toast';

/** Find what a statement line is in the books. Several can be ticked when the bank shows them as one. */
const MatchLineDialog = ({ accountId, line, onClose }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState([]);
  const search = useDebounce(text.trim(), 300);

  useEffect(() => { setText(''); setChosen([]); }, [line]);
  const listQuery = useQuery({
    queryKey: ['banking', 'bookLines', accountId, search],
    queryFn: () => bankingService.getBookLines(accountId, { search }),
    enabled: !!line,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const found = listQuery.data?.data || [];
  // What is ticked stays visible while searching for the rest.
  const rows = [...chosen, ...found.filter((row) => !chosen.some((item) => item.id === row.id))];
  const total = toAmount(chosen.reduce((sum, row) => sum + row.amount, 0));
  const left = line ? toAmount(line.amount - total) : 0;
  const money = (value) => `${formatAmount(Math.abs(value))} ${value < 0 ? 'out' : 'in'}`;

  const save = useMutation({
    mutationFn: () => bankingService.match([{ lineId: line.id, bookLineIds: chosen.map((row) => row.id) }]),
    onSuccess: () => { showSuccess('Matched'); refreshBanking(queryClient); onClose(); },
    onError: (error) => showError(error, errorText(error, 'Could not match this')),
  });

  return (
    <MobileFormDialog
      open={!!line}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={line ? `Match ${money(line.amount)}` : 'Match'}
      description={line ? `${dayjs(line.date).format('D MMM YYYY')} · ${line.description || 'No description'}` : ''}
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="button" disabled={!chosen.length || left !== 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Match
          </Button>
        </>
      )}
    >
      {line && (
        <div className="space-y-4">
          <Input value={text} onChange={(event) => setText(event.target.value)} aria-label="Search your books" placeholder="Search by name, number or amount" />
          {listQuery.isError && <p className="text-sm text-destructive">Could not load your books. Close this and try again.</p>}
          {listQuery.isSuccess && !rows.length && <p className="text-sm text-muted-foreground">Nothing left to match in this account. Use Add to record it.</p>}
          <ul className="max-h-80 divide-y overflow-y-auto">
            {rows.map((row) => (
              <li key={row.id}>
                <label className="flex cursor-pointer items-center gap-3 py-2">
                  <Checkbox
                    checked={chosen.some((item) => item.id === row.id)}
                    onCheckedChange={(checked) => setChosen(checked ? [...chosen, row] : chosen.filter((item) => item.id !== row.id))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">{row.description || row.reference || 'Journal entry'}</span>
                    <span className="block text-xs text-muted-foreground">{dayjs(row.date).format('D MMM YYYY')}{row.reference && ` · ${row.reference}`}</span>
                  </span>
                  <span className="whitespace-nowrap text-sm tabular-nums text-foreground">{money(row.amount)}</span>
                </label>
              </li>
            ))}
          </ul>
          {chosen.length > 0 && (
            <p className="text-sm text-foreground" aria-live="polite">
              {left === 0 ? 'The amounts agree.' : `${money(left)} still to find. If the bank took a fee, record it as money out first.`}
            </p>
          )}
        </div>
      )}
    </MobileFormDialog>
  );
};

export default MatchLineDialog;
