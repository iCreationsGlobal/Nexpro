import { API_URL, CONTACT_PHONE } from './constants';

/**
 * ABS POS: the offline Windows point of sale. Public API helpers for /pos and /pos/licence.
 * Every response is `{ success: true, data }` or `{ success: false, message }`; the message is
 * written for the shop owner, so it is shown as-is.
 */

const POS_API = `${API_URL}/api/public/pos`;

/** Pretty download links on this site; next.config.ts redirects them to the API. */
export const POS_DOWNLOAD_PATH = '/download/abs-pos';
export const POS_DOWNLOAD_32_PATH = '/download/abs-pos-32';

/** Shown before GET /info answers (and if it never does). */
export const POS_PRICE_GHS = 1000;
export const POS_TRIAL_DAYS = 14;

/** 055 515 5972 */
export const SUPPORT_PHONE_DISPLAY = CONTACT_PHONE.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');

export type PosDownload = {
  version: string;
  sizeBytes: number;
  uploadedAt: string;
  x64Url: string;
  ia32Url: string | null;
};

export type PosInfo = {
  priceGhs: number;
  trialDays: number;
  download: PosDownload | null;
};

export type PosMachine = {
  machineCode: string;
  licensedUntil: string | null;
};

export type PaymentMethod = 'mobile_money' | 'card';

export type PosCheckoutInput = {
  machineCode: string;
  name: string;
  businessName?: string;
  phone: string;
  email?: string;
  paymentMethod: PaymentMethod;
};

export type PosCheckoutStarted = {
  authorizationUrl: string;
  reference: string;
  amountGhs: number;
  renewing: boolean;
  licensedUntil: string;
};

export type PosCheckoutStatus = {
  status: 'paid' | 'pending' | 'failed';
  machineCode: string;
  amountGhs: number;
  licensedUntil: string | null;
  code: string | null;
  codeRows: string[] | null;
  licenceFile: { name: string; text: string } | null;
  sentBySms: string | null;
  sentByEmail: string | null;
};

export type PosResult<T> =
  | { ok: true; data: T }
  /** status 0 = no answer (offline, timeout or not JSON). */
  | { ok: false; status: number; message: string };

export const NETWORK_ERROR_MESSAGE =
  'We could not reach ABS. Check your internet and try again.';

type PosRequestInit = {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

async function posRequest<T>(path: string, init: PosRequestInit = {}): Promise<PosResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${POS_API}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...init.headers },
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0, message: NETWORK_ERROR_MESSAGE };
  }

  const contentType = res.headers.get('content-type') || '';
  const json = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : null;

  if (res.ok && json?.success && json.data !== undefined) {
    return { ok: true, data: json.data as T };
  }
  const message =
    typeof json?.message === 'string' && json.message.trim()
      ? json.message
      : 'Something went wrong. Please try again.';
  return { ok: false, status: json ? res.status : 0, message };
}

export function fetchPosInfo() {
  return posRequest<PosInfo>('/info');
}

export function fetchMachine(machineCode: string, signal?: AbortSignal) {
  return posRequest<PosMachine>(`/machine/${encodeURIComponent(machineCode)}`, { signal });
}

export function startCheckout(input: PosCheckoutInput) {
  return posRequest<PosCheckoutStarted>('/checkout', {
    method: 'POST',
    // The API's CSRF check wants X-Requested-With on browser POSTs (CORS allows it).
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(input),
  });
}

export function fetchCheckout(reference: string) {
  return posRequest<PosCheckoutStatus>(`/checkout/${encodeURIComponent(reference)}`);
}

/* ---------------------------------------------------------------- machine codes */

/**
 * Letters and numbers of a machine code as typed: uppercase, no dash or spaces, and the letters
 * people mix up turned into the ones ABS uses (I and L → 1, O → 0, U → V). Same rules as the
 * server and the app.
 */
export function cleanMachineCode(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

/** How the app shows it: 7K3D-9QWX (the dash appears once a 5th character is typed). */
export function formatMachineCode(clean: string): string {
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

const MACHINE_CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/** `7K3D-9QWX` when the text is a whole machine code, otherwise null. */
export function validMachineCode(text: string): string | null {
  const clean = cleanMachineCode(text);
  return MACHINE_CODE.test(clean) ? formatMachineCode(clean) : null;
}

/* ---------------------------------------------------------------- formatting */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseDay(date: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || '');
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** `2027-12-08` → `8 Dec 2027` (no time zones involved). */
export function formatDay(date: string | null | undefined): string {
  const parts = date ? parseDay(date) : null;
  if (!parts) return date || '';
  const [year, month, day] = parts;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** Today in Ghana (GMT all year) as `YYYY-MM-DD`. */
export function todayInGhana(): string {
  return new Date().toISOString().slice(0, 10);
}

/** One year after a `YYYY-MM-DD` day; 29 Feb becomes 28 Feb. */
export function addOneYear(date: string): string {
  const parts = parseDay(date);
  if (!parts) return date;
  const [year, month, day] = parts;
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year + 1}-${pad(month)}-${pad(Math.min(day, lastDay))}`;
}

/** `GH₵ 1,000` */
export function formatGhs(amount: number): string {
  return `GH₵ ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

/** Bytes as Windows shows them: 127736411 → `122 MB`. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}
