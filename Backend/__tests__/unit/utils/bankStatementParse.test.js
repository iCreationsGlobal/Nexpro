const ExcelJS = require('exceljs');
const { parseStatement, readDate, readAmount } = require('../../../utils/bankStatementParse');

const read = (text, options) => parseStatement(Buffer.from(text), options);
const brief = (result) => result.lines.map((line) => [line.date, line.amount]);

describe('bank statement files', () => {
  test('reads dates the ways banks write them', () => {
    expect(['23/12/2026', '23-Dec-26', '23 December 2026', '2026-12-23T10:00:00', 'Dec 23, 2026', '23.12.2026 14:22'].map((d) => readDate(d))).toEqual(Array(6).fill('2026-12-23'));
    expect(readDate('12/23/2026', 'mdy')).toBe('2026-12-23');
    expect(['31/02/2026', 'Total', '', '12/23/2026'].map((d) => readDate(d))).toEqual([null, null, null, null]);
  });

  test('reads amounts the ways banks write them', () => {
    expect(['1,234.50', 'GHS 1,234.50', '(1,234.50)', '1,234.50 DR', '-1234.5', '1.234,50', '1,234.50CR', '', '-', 'n/a'].map(readAmount))
      .toEqual([1234.5, 1234.5, -1234.5, -1234.5, -1234.5, 1234.5, 1234.5, null, null, null]);
  });

  test('finds the header under the bank\'s own details, and leaves out totals', async () => {
    const result = await read([
      'GCB BANK PLC,,,,,', 'Account:,1234567890,,,,', 'Period:,01/12/2026 - 31/12/2026,,,,',
      'Trans Date,Narration,Reference,Debit,Credit,Balance',
      '01/12/2026,OPENING BALANCE,,,,1000.00',
      '02/12/2026,"CASH LODGEMENT, OSU",R1,,500.00,"1,500.00"',
      '15/12/2026,COT CHARGE,R2,12.50,,"1,487.50"',
      ',TOTAL,,12.50,500.00,',
    ].join('\n'));
    expect(result.lines.map(({ date, amount, description, reference, balance }) => ({ date, amount, description, reference, balance }))).toEqual([
      { date: '2026-12-02', amount: 500, description: 'CASH LODGEMENT, OSU', reference: 'R1', balance: 1500 },
      { date: '2026-12-15', amount: -12.5, description: 'COT CHARGE', reference: 'R2', balance: 1487.5 },
    ]);
    expect(result).toMatchObject({ skipped: 2, problems: [], warning: null });
  });

  test('mobile money: balances before and after give the direction and include the fee', async () => {
    const result = await read([
      'TRANSACTION DATE,TO NAME,TRANS. TYPE,AMOUNT,FEES,BAL BEFORE,BAL AFTER,F_ID',
      '05-Dec-2026 09:11,KOFI,TRANSFER,100.00,0.75,500.00,399.25,F2',
      '04-Dec-2026 08:00,AMA,PAYMENT,500.00,0.00,0.00,500.00,F1',
    ].join('\n'));
    expect(brief(result)).toEqual([['2026-12-04', 500], ['2026-12-05', -100.75]]);
    expect(result.warning).toBeNull();
  });

  test('one unsigned amount column uses the running balance, or a debit/credit column', async () => {
    expect(brief(await read('Date;Details;Amount;Balance\n01/12/2026;In;100;100\n02/12/2026;Out;40;60\n03/12/2026;In;15;75'))).toEqual([['2026-12-01', 100], ['2026-12-02', -40], ['2026-12-03', 15]]);
    expect(brief(await read('Date,Details,Amount,DR/CR\n01/12/2026,In,100,CR\n02/12/2026,Out,40,DR'))).toEqual([['2026-12-01', 100], ['2026-12-02', -40]]);
  });

  test('works out month-first dates and warns when in and out are swapped', async () => {
    expect(brief(await read('Date,Description,Amount\n12/05/2026,a,-5\n12/23/2026,b,7'))).toEqual([['2026-12-05', -5], ['2026-12-23', 7]]);
    const text = 'Date,Description,Debit,Credit,Balance\n01/12/2026,a,,10,10\n02/12/2026,b,,10,20\n03/12/2026,c,5,,15';
    const guessed = await read(text);
    expect(guessed.warning).toBeNull();
    const { columns } = guessed.mapping;
    const swapped = await read(text, { mapping: { ...guessed.mapping, columns: { ...columns, moneyIn: columns.moneyOut, moneyOut: columns.moneyIn } } });
    expect(swapped.warning).toMatch(/do not add up/);
  });

  test('the same line in two files has the same fingerprint, and true repeats stay separate', async () => {
    const head = 'Date,Description,Amount\n';
    const one = await read(`${head}01/12/2026,Fee,-1`);
    const two = await read(`${head}01/12/2026,Fee,-1.00\n01/12/2026,fee,-1`);
    expect(two.lines[0].fingerprint).toBe(one.lines[0].fingerprint);
    expect(two.lines[1].fingerprint).not.toBe(one.lines[0].fingerprint);
  });

  test('reads .xlsx, and explains files it cannot read', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('S').addRows([['Value Date', 'Particulars', 'Withdrawals', 'Deposits'], [new Date(Date.UTC(2026, 11, 3)), 'Rent', 250.5, null]]);
    expect(brief(await parseStatement(Buffer.from(await book.xlsx.writeBuffer())))).toEqual([['2026-12-03', -250.5]]);
    await expect(read('%PDF-1.7 ....')).rejects.toThrow(/PDF/);
    await expect(parseStatement(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow(/older Excel/);
    await expect(read('Date,Amount')).rejects.toThrow(/no transactions/);
    expect((await read('Foo,Bar\n1,2')).warning).toMatch(/Choose the date column/);
  });

  test('a row with a bad date is reported, not dropped silently', async () => {
    const result = await read('Date,Description,Amount\n99/99/2026,x,5\n01/12/2026,y,6');
    expect(result.problems).toEqual([{ row: 2, message: '“99/99/2026” is not a date' }]);
  });
});
