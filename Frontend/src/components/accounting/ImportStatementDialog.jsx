import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import MobileFormDialog from '../MobileFormDialog';
import { STATEMENT_COLUMNS, errorText, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const NONE = 'none';

/** Choose a statement file, check how it was read, then import it. */
const ImportStatementDialog = ({ account, open, onOpenChange }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [showColumns, setShowColumns] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setPreview(null);
    setShowColumns(false);
  }, [open]);

  const read = useMutation({
    mutationFn: ({ nextFile, mapping }) => bankingService.readStatement(account.id, nextFile, { mapping }),
    onSuccess: ({ data }) => {
      setPreview(data);
      if (data.warning || !data.count) setShowColumns(true);
    },
    onError: (error, { mapping }) => {
      if (!mapping) setFile(null);
      showError(error, errorText(error, 'Could not read this file'));
    },
  });
  const commit = useMutation({
    mutationFn: () => bankingService.readStatement(account.id, file, { mapping: preview.mapping, commit: true }),
    onSuccess: ({ data }) => {
      showSuccess(data.imported
        ? `${data.imported} ${data.imported === 1 ? 'line' : 'lines'} imported${data.duplicates ? `, ${data.duplicates} already there` : ''}`
        : 'Everything in this file was already imported');
      refreshBanking(queryClient);
      onOpenChange(false);
    },
    onError: (error) => showError(error, errorText(error, 'Could not import this file')),
  });

  const choose = (nextFile) => {
    if (!nextFile) return;
    setFile(nextFile);
    setPreview(null);
    read.mutate({ nextFile, mapping: null });
  };
  const remap = (changes) => {
    const mapping = { ...preview.mapping, ...changes };
    setPreview({ ...preview, mapping });
    read.mutate({ nextFile: file, mapping });
  };
  const fresh = preview ? preview.count - preview.duplicates : 0;

  return (
    <MobileFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Import a statement for ${account?.name || ''}`}
      description="Download your statement from your bank or mobile money provider as CSV or Excel."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="button" disabled={!fresh || read.isPending || commit.isPending} onClick={() => commit.mutate()}>
            {commit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Import {fresh || ''} {fresh === 1 ? 'line' : 'lines'}
          </Button>
        </>
      )}
    >
      <div className="space-y-5">
        <input ref={inputRef} type="file" accept=".csv,.xlsx" className="sr-only" aria-label="Statement file" onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant={file ? 'outline' : 'default'} onClick={() => inputRef.current?.click()}><Upload className="mr-2 h-4 w-4" />{file ? 'Choose another file' : 'Choose a file'}</Button>
          {file && <span className="min-w-0 truncate text-sm text-muted-foreground">{file.name}</span>}
          {read.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Reading the file" />}
        </div>

        {preview && (
          <>
            {preview.warning && <Alert><AlertTriangle className="h-4 w-4" /><AlertDescription>{preview.warning}</AlertDescription></Alert>}
            {preview.count > 0 && (
              <p className="text-sm text-foreground">
                {preview.count} {preview.count === 1 ? 'transaction' : 'transactions'} from {dayjs(preview.from).format('D MMM YYYY')} to {dayjs(preview.to).format('D MMM YYYY')}.
                {' '}{formatAmount(preview.moneyIn)} in, {formatAmount(preview.moneyOut)} out.
                {preview.duplicates > 0 && ` ${preview.duplicates} already imported, so they will be left out.`}
              </p>
            )}
            {preview.problemCount > 0 && (
              <div className="text-sm text-destructive">
                <p>{preview.problemCount} {preview.problemCount === 1 ? 'row' : 'rows'} could not be read and will be left out:</p>
                <ul className="list-disc pl-5">{preview.problems.slice(0, 3).map((item) => <li key={item.row}>Row {item.row}: {item.message}</li>)}</ul>
              </div>
            )}
            {preview.sample.length > 0 && (
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead className="text-right">In</TableHead><TableHead className="text-right">Out</TableHead></TableRow></TableHeader>
                <TableBody>
                  {preview.sample.map((line, index) => (
                    // eslint-disable-next-line react/no-array-index-key -- rows are only ever replaced together
                    <TableRow key={index}>
                      <TableCell className="whitespace-nowrap">{dayjs(line.date).format('D MMM YYYY')}</TableCell>
                      <TableCell className="max-w-[12rem] truncate">{line.description || line.reference}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{line.amount > 0 ? formatAmount(line.amount) : ''}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{line.amount < 0 ? formatAmount(-line.amount) : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!showColumns && <Button type="button" variant="outline" size="sm" onClick={() => setShowColumns(true)}>Something looks wrong? Choose the columns</Button>}
            {showColumns && (
              <fieldset className="grid gap-3 sm:grid-cols-2">
                <legend className="mb-2 text-sm font-medium text-foreground">Which column is which?</legend>
                {STATEMENT_COLUMNS.map((column) => (
                  <div key={column.key} className="space-y-1">
                    <Label htmlFor={`column-${column.key}`} className="text-xs text-muted-foreground">{column.label}</Label>
                    <Select
                      value={preview.mapping.columns[column.key] === null ? NONE : String(preview.mapping.columns[column.key])}
                      onValueChange={(value) => remap({ columns: { ...preview.mapping.columns, [column.key]: value === NONE ? null : Number(value) } })}
                    >
                      <SelectTrigger id={`column-${column.key}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Not in this file</SelectItem>
                        {/* eslint-disable-next-line react/no-array-index-key -- a column is its position */}
                        {preview.headers.map((header, index) => <SelectItem key={index} value={String(index)}>{header}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
                <div className="space-y-1">
                  <Label htmlFor="column-order" className="text-xs text-muted-foreground">Dates are written</Label>
                  <Select value={preview.mapping.dateOrder} onValueChange={(dateOrder) => remap({ dateOrder })}>
                    <SelectTrigger id="column-order"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="dmy">Day first (31/12/2026)</SelectItem><SelectItem value="mdy">Month first (12/31/2026)</SelectItem></SelectContent>
                  </Select>
                </div>
              </fieldset>
            )}
          </>
        )}
      </div>
    </MobileFormDialog>
  );
};

export default ImportStatementDialog;
