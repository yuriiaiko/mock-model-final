// CAP OData v4 client layer (backend-first)

import {
  User,
  Project,
  Task,
  Timesheet,
  Evaluation,
  Deliverable,
  Ticket,
  Notification,
  ReferenceData,
  Allocation,
  LeaveRequest,
  TimeLog,
  Imputation,
  ImputationPeriod,
  DocumentationObject,
  Wricef,
  WricefObject,
  Abaque,
} from '../types/entities';

const ODATA_BASE_URL = import.meta.env.VITE_ODATA_BASE_URL || '/odata/v4/performance';
const ODATA_OBSERVABILITY_ENABLED = import.meta.env.VITE_ODATA_OBSERVABILITY === 'true';

export interface ODataClientConfig {
  credentials: RequestCredentials;
  csrf: {
    enabled: boolean;
    headerName: string;
  };
  observability: {
    enabled: boolean;
    requestIdHeader: string;
    logger?: (event: ODataRequestLogEvent) => void;
  };
}

let odataClientConfig: ODataClientConfig = {
  credentials: 'same-origin',
  csrf: {
    enabled: false,
    headerName: 'x-csrf-token',
  },
  observability: {
    enabled: ODATA_OBSERVABILITY_ENABLED,
    requestIdHeader: 'x-request-id',
    logger: ODATA_OBSERVABILITY_ENABLED
      ? (event) => {
          // eslint-disable-next-line no-console
          console.debug('[ODataClient]', event);
        }
      : undefined,
  },
};

export const getODataClientConfig = (): ODataClientConfig => odataClientConfig;

export const configureODataClient = (config: Partial<ODataClientConfig>): void => {
  odataClientConfig = {
    ...odataClientConfig,
    ...config,
    csrf: {
      ...odataClientConfig.csrf,
      ...(config.csrf ?? {}),
    },
    observability: {
      ...odataClientConfig.observability,
      ...(config.observability ?? {}),
    },
  };
};

export interface ODataQueryOptions {
  $filter?: string;
  $select?: string;
  $expand?: string;
  $orderby?: string;
  $top?: number;
  $skip?: number;
  $count?: boolean;
  $search?: string;
}

export interface ODataResponse<T> {
  '@odata.context'?: string;
  '@odata.count'?: number;
  '@odata.nextLink'?: string;
  value: T[];
}

export interface ODataSingleResponse<T> {
  '@odata.context'?: string;
  '@odata.etag'?: string;
  value?: T;
}

type ODataRawMessage =
  | string
  | {
      lang?: string;
      value?: string;
      message?: string;
    };

interface ODataRawDetail {
  code?: string | number;
  message?: ODataRawMessage;
  target?: string;
  severity?: string;
}

interface ODataRawErrorPayload {
  code?: string | number;
  message?: ODataRawMessage;
  target?: string;
  details?: ODataRawDetail[];
  innererror?: {
    errordetails?: ODataRawDetail[];
    details?: ODataRawDetail[];
    message?: ODataRawMessage;
    originalMessage?: ODataRawMessage;
    cause?: unknown;
  };
}

export interface ODataError {
  error?: ODataRawErrorPayload;
  code?: string | number;
  message?: ODataRawMessage;
  details?: ODataRawDetail[];
  target?: string;
  innererror?: ODataRawErrorPayload['innererror'];
}

export interface ODataNormalizedError {
  name: 'ODataClientError';
  message: string;
  status: number;
  statusText: string;
  code: string;
  target?: string;
  details: Array<{
    code: string;
    message: string;
    target?: string;
  }>;
  isAbort: boolean;
  endpoint: string;
  requestId?: string;
}

export interface ODataRequestOptions extends RequestInit {
  timeoutMs?: number;
  ifMatch?: string;
  requestId?: string;
}

export interface ODataPagedResult<T> {
  items: T[];
  count?: number;
  nextLink?: string;
}

export interface ODataListAllOptions {
  maxPages?: number;
}

export interface ODataRequestLogEvent {
  stage: 'request' | 'response' | 'error';
  requestId: string;
  endpoint: string;
  method: string;
  status?: number;
  durationMs?: number;
  message?: string;
  errorCode?: string;
}

function buildQueryString(options?: ODataQueryOptions): string {
  if (!options) return '';

  const params = new URLSearchParams();
  if (options.$filter) params.append('$filter', options.$filter);
  if (options.$select) params.append('$select', options.$select);
  if (options.$expand) params.append('$expand', options.$expand);
  if (options.$orderby) params.append('$orderby', options.$orderby);
  if (options.$top !== undefined) params.append('$top', options.$top.toString());
  if (options.$skip !== undefined) params.append('$skip', options.$skip.toString());
  if (options.$count) params.append('$count', 'true');
  if (options.$search) params.append('$search', options.$search);

  const queryString = params.toString();
  return queryString ? `?${queryString}` : '';
}

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
};

const normalizeEntityRecord = <T>(value: T): T => {
  const record = asRecord(value);
  if (!record) return value;

  const normalized = { ...record };
  if ('ID' in record && !('id' in record)) {
    normalized.id = record.ID;
  }
  if ('modifiedAt' in record && !('updatedAt' in record)) {
    normalized.updatedAt = record.modifiedAt;
  }

  return normalized as T;
};

const normalizeEntityArray = <T>(items: T[]): T[] => items.map((item) => normalizeEntityRecord(item));

const toODataEntityPayload = (payload: unknown): unknown => {
  const record = asRecord(payload);
  if (!record) return payload;

  const normalized = { ...record };
  if ('id' in record && !('ID' in record)) {
    normalized.ID = record.id;
    delete normalized.id;
  }
  if ('updatedAt' in record && !('modifiedAt' in record)) {
    normalized.modifiedAt = record.updatedAt;
    delete normalized.updatedAt;
  }

  return normalized;
};

const toRawMessage = (value: unknown): ODataRawMessage | undefined => {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  const record = asRecord(value);
  if (!record) return undefined;
  const message = typeof record.message === 'string' ? record.message : undefined;
  const nestedValue = typeof record.value === 'string' ? record.value : undefined;
  const lang = typeof record.lang === 'string' ? record.lang : undefined;
  if (!message && !nestedValue && !lang) return undefined;
  return {
    ...(lang ? { lang } : {}),
    ...(nestedValue ? { value: nestedValue } : {}),
    ...(message ? { message } : {}),
  };
};

const toRawDetail = (value: unknown): ODataRawDetail | null => {
  const record = asRecord(value);
  if (!record) return null;
  return {
    ...(typeof record.code === 'string' || typeof record.code === 'number'
      ? { code: record.code }
      : {}),
    ...(toRawMessage(record.message) ? { message: toRawMessage(record.message) } : {}),
    ...(typeof record.target === 'string' ? { target: record.target } : {}),
    ...(typeof record.severity === 'string' ? { severity: record.severity } : {}),
  };
};

const toRawDetailArray = (value: unknown): ODataRawDetail[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => toRawDetail(item))
    .filter((item): item is ODataRawDetail => Boolean(item));
};

function normalizeODataError(input: {
  endpoint: string;
  status?: number;
  statusText?: string;
  code?: string;
  message?: string;
  target?: string;
  details?: Array<{ code: string; message: string; target?: string }>;
  isAbort?: boolean;
  requestId?: string;
}): ODataNormalizedError {
  return {
    name: 'ODataClientError',
    message: input.message ?? 'OData request failed',
    status: input.status ?? 0,
    statusText: input.statusText ?? '',
    code: input.code ?? 'UNKNOWN',
    target: input.target,
    details: input.details ?? [],
    isAbort: Boolean(input.isAbort),
    endpoint: input.endpoint,
    requestId: input.requestId,
  };
}

function asErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Unknown error';
}

function extractODataMessage(message: ODataRawMessage | undefined): string | undefined {
  if (!message) return undefined;
  if (typeof message === 'string') return message;
  if (typeof message.value === 'string') return message.value;
  if (typeof message.message === 'string') return message.message;
  return undefined;
}

function normalizeODataDetails(details: ODataRawDetail[] | undefined): Array<{
  code: string;
  message: string;
  target?: string;
}> {
  if (!details || details.length === 0) return [];

  const normalized: Array<{ code: string; message: string; target?: string }> = [];
  details.forEach((detail) => {
    const message = extractODataMessage(detail.message);
    if (!message) return;

    normalized.push({
      code: String(detail.code ?? 'DETAIL'),
      message,
      ...(detail.target ? { target: detail.target } : {}),
    });
  });

  return normalized;
}

function pickODataErrorPayload(payload: unknown): ODataRawErrorPayload {
  const root = asRecord(payload);
  if (!root) return {};

  const nestedError =
    asRecord(root.error)?.error && asRecord(asRecord(root.error)?.error)
      ? asRecord(asRecord(root.error)?.error)
      : asRecord(root.error);

  const source = nestedError ?? root;
  const innererrorRecord = asRecord(source.innererror);

  const messageCandidate =
    toRawMessage(source.message) ??
    toRawMessage(source.error_description) ??
    toRawMessage(innererrorRecord?.message) ??
    toRawMessage(innererrorRecord?.originalMessage);

  return {
    ...(typeof source.code === 'string' || typeof source.code === 'number'
      ? { code: source.code }
      : {}),
    ...(messageCandidate ? { message: messageCandidate } : {}),
    ...(typeof source.target === 'string' ? { target: source.target } : {}),
    details: toRawDetailArray(source.details),
    innererror: innererrorRecord
      ? {
          errordetails: toRawDetailArray(innererrorRecord.errordetails),
          details: toRawDetailArray(innererrorRecord.details),
          ...(toRawMessage(innererrorRecord.message)
            ? { message: toRawMessage(innererrorRecord.message) }
            : {}),
          ...(toRawMessage(innererrorRecord.originalMessage)
            ? { originalMessage: toRawMessage(innererrorRecord.originalMessage) }
            : {}),
          ...(innererrorRecord.cause !== undefined ? { cause: innererrorRecord.cause } : {}),
        }
      : undefined,
  };
}

const createRequestId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const reportRequestEvent = (event: ODataRequestLogEvent): void => {
  if (!odataClientConfig.observability.enabled) return;
  odataClientConfig.observability.logger?.(event);
};

function combineAbortSignals(
  externalSignal?: AbortSignal | null,
  timeoutMs?: number
): { signal?: AbortSignal; cleanup: () => void } {
  if (!externalSignal && !timeoutMs) {
    return { signal: undefined, cleanup: () => undefined };
  }

  const controller = new AbortController();
  const cleanups: Array<() => void> = [];

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      const onAbort = () => controller.abort();
      externalSignal.addEventListener('abort', onAbort, { once: true });
      cleanups.push(() => externalSignal.removeEventListener('abort', onAbort));
    }
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs && timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      cleanups.forEach((cleanup) => cleanup());
      if (timeoutId) clearTimeout(timeoutId);
    },
  };
}

async function parseODataErrorResponse(
  response: Response,
  endpoint: string,
  requestId?: string
): Promise<ODataNormalizedError> {
  const rawBody = await response.text();
  if (!rawBody) {
    return normalizeODataError({
      endpoint,
      status: response.status,
      statusText: response.statusText,
      code: String(response.status),
      message: response.statusText || 'OData request failed',
      requestId,
    });
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return normalizeODataError({
      endpoint,
      status: response.status,
      statusText: response.statusText,
      code: String(response.status),
      message: rawBody || response.statusText || 'OData request failed',
      requestId,
    });
  }

  const errorPayload = pickODataErrorPayload(payload);
  const details = normalizeODataDetails([
    ...(errorPayload.details ?? []),
    ...(errorPayload.innererror?.errordetails ?? []),
    ...(errorPayload.innererror?.details ?? []),
  ]);
  const messageFromPayload =
    extractODataMessage(errorPayload.message) ||
    extractODataMessage(errorPayload.innererror?.message) ||
    extractODataMessage(errorPayload.innererror?.originalMessage);
  const fallbackMessage = details[0]?.message || response.statusText || 'OData request failed';

  return normalizeODataError({
    endpoint,
    status: response.status,
    statusText: response.statusText,
    code: String(errorPayload.code ?? response.status),
    message: messageFromPayload ?? fallbackMessage,
    target: errorPayload.target,
    details,
    requestId,
  });
}

async function odataFetch<T>(endpoint: string, options?: ODataRequestOptions): Promise<T> {
  const {
    timeoutMs,
    ifMatch,
    requestId: requestIdOverride,
    headers,
    signal,
    credentials,
    ...requestInit
  } = options ?? {};
  const { signal: combinedSignal, cleanup } = combineAbortSignals(signal, timeoutMs);
  const requestId = requestIdOverride ?? createRequestId();
  const method = (requestInit.method ?? 'GET').toUpperCase();

  const requestHeaders = new Headers({
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(headers ?? {}),
  });

  if (ifMatch) {
    requestHeaders.set('If-Match', ifMatch);
  }

  if (odataClientConfig.observability.enabled && odataClientConfig.observability.requestIdHeader) {
    requestHeaders.set(odataClientConfig.observability.requestIdHeader, requestId);
  }

  // TODO: CSRF placeholder only (intentionally not implemented in frontend yet).
  // if (odataClientConfig.csrf.enabled) {}
  const startedAt = Date.now();
  reportRequestEvent({
    stage: 'request',
    requestId,
    endpoint,
    method,
  });

  try {
    const response = await fetch(`${ODATA_BASE_URL}${endpoint}`, {
      ...requestInit,
      signal: combinedSignal,
      credentials: credentials ?? odataClientConfig.credentials,
      headers: requestHeaders,
    });

    const durationMs = Date.now() - startedAt;
    if (!response.ok) {
      throw await parseODataErrorResponse(response, endpoint, requestId);
    }

    reportRequestEvent({
      stage: 'response',
      requestId,
      endpoint,
      method,
      status: response.status,
      durationMs,
    });

    if (response.status === 204 || response.status === 205) {
      return undefined as T;
    }

    const raw = await response.text();
    if (!raw) return undefined as T;
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as ODataNormalizedError)?.name === 'ODataClientError') {
      const normalized = error as ODataNormalizedError;
      reportRequestEvent({
        stage: 'error',
        requestId,
        endpoint,
        method,
        status: normalized.status || undefined,
        durationMs: Date.now() - startedAt,
        errorCode: normalized.code,
        message: normalized.message,
      });
      throw error;
    }

    if (
      error instanceof DOMException &&
      error.name === 'AbortError'
    ) {
      const normalized = normalizeODataError({
        endpoint,
        code: 'ABORTED',
        message: 'Request aborted',
        isAbort: true,
        requestId,
      });
      reportRequestEvent({
        stage: 'error',
        requestId,
        endpoint,
        method,
        durationMs: Date.now() - startedAt,
        errorCode: normalized.code,
        message: normalized.message,
      });
      throw normalized;
    }

    const normalized = normalizeODataError({
      endpoint,
      code: 'NETWORK_ERROR',
      message: asErrorMessage(error),
      requestId,
    });
    reportRequestEvent({
      stage: 'error',
      requestId,
      endpoint,
      method,
      durationMs: Date.now() - startedAt,
      errorCode: normalized.code,
      message: normalized.message,
    });
    throw normalized;
  } finally {
    cleanup();
  }
}

const isNotFoundError = (error: unknown): boolean => {
  const status = (error as ODataNormalizedError)?.status;
  if (typeof status === 'number' && status === 404) return true;
  if (!(error instanceof Error)) return false;
  return /\b404\b/i.test(error.message) || /not found/i.test(error.message);
};

const quoteLiteral = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const entityPath = (entitySet: string, id: string): string => `/${entitySet}(${quoteLiteral(id)})`;

function unwrapSingle<T>(data: T | ODataSingleResponse<T> | undefined): T | null {
  if (!data) return null;
  if (typeof data === 'object' && data !== null && 'value' in data) {
    const wrapped = data as ODataSingleResponse<T>;
    return wrapped.value ? normalizeEntityRecord(wrapped.value) : null;
  }
  return normalizeEntityRecord(data as T);
}

function toPagedResult<T>(data: ODataResponse<T> | T[] | undefined): ODataPagedResult<T> {
  if (!data) return { items: [] };
  if (Array.isArray(data)) return { items: normalizeEntityArray(data) };
  return {
    items: Array.isArray(data.value) ? normalizeEntityArray(data.value) : [],
    count: data['@odata.count'],
    nextLink: data['@odata.nextLink'],
  };
}

export async function listEntitiesPage<T>(
  entitySet: string,
  options?: ODataQueryOptions,
  requestOptions?: ODataRequestOptions
): Promise<ODataPagedResult<T>> {
  const data = await odataFetch<ODataResponse<T> | T[]>(`/${entitySet}${buildQueryString(options)}`, requestOptions);
  return toPagedResult(data);
}

const resolveNextLinkEndpoint = (nextLink: string): string => {
  const ensureLeadingSlash = (path: string): string => (path.startsWith('/') ? path : `/${path}`);

  if (nextLink.startsWith('http://') || nextLink.startsWith('https://')) {
    const url = new URL(nextLink);
    const withQuery = `${url.pathname}${url.search}${url.hash}`;
    if (withQuery.startsWith(ODATA_BASE_URL)) {
      return ensureLeadingSlash(withQuery.slice(ODATA_BASE_URL.length));
    }
    return ensureLeadingSlash(withQuery);
  }

  if (nextLink.startsWith(ODATA_BASE_URL)) {
    return ensureLeadingSlash(nextLink.slice(ODATA_BASE_URL.length));
  }

  if (nextLink.startsWith('/')) {
    return nextLink;
  }

  if (nextLink.startsWith('?')) {
    return `/${nextLink}`;
  }

  return ensureLeadingSlash(nextLink);
};

export async function fetchNextPage<T>(
  nextLink: string,
  requestOptions?: ODataRequestOptions
): Promise<ODataPagedResult<T>> {
  const endpoint = resolveNextLinkEndpoint(nextLink);
  const data = await odataFetch<ODataResponse<T> | T[]>(endpoint, requestOptions);
  return toPagedResult(data);
}

export async function listAllPages<T>(
  entitySet: string,
  options?: ODataQueryOptions,
  requestOptions?: ODataRequestOptions,
  listAllOptions?: ODataListAllOptions
): Promise<ODataPagedResult<T>> {
  const maxPages = Math.max(1, listAllOptions?.maxPages ?? 100);
  const firstPage = await listEntitiesPage<T>(entitySet, options, requestOptions);
  const items = [...firstPage.items];
  let count = firstPage.count;
  let nextLink = firstPage.nextLink;
  let pageCount = 1;
  const seenLinks = new Set<string>();

  while (nextLink && pageCount < maxPages) {
    if (seenLinks.has(nextLink)) break;
    seenLinks.add(nextLink);
    const page = await fetchNextPage<T>(nextLink, requestOptions);
    items.push(...page.items);
    if (typeof page.count === 'number') {
      count = page.count;
    }
    nextLink = page.nextLink;
    pageCount += 1;
  }

  return {
    items,
    count,
    nextLink,
  };
}

async function listEntities<T>(
  entitySet: string,
  options?: ODataQueryOptions,
  requestOptions?: ODataRequestOptions,
  fetchAllPages = false
): Promise<T[]> {
  if (fetchAllPages) {
    const pages = await listAllPages<T>(entitySet, options, requestOptions);
    return pages.items;
  }

  const page = await listEntitiesPage<T>(entitySet, options, requestOptions);
  return page.items;
}

export async function countEntities(entitySet: string, filter?: string): Promise<number> {
  const page = await listEntitiesPage<unknown>(entitySet, {
    $count: true,
    $top: 0,
    ...(filter ? { $filter: filter } : {}),
  });

  return page.count ?? 0;
}

async function getEntityById<T>(
  entitySet: string,
  id: string,
  requestOptions?: ODataRequestOptions
): Promise<T | null> {
  try {
    const data = await odataFetch<T | ODataSingleResponse<T>>(
      entityPath(entitySet, id),
      requestOptions
    );
    return unwrapSingle(data);
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

async function createEntity<T>(
  entitySet: string,
  payload: unknown,
  requestOptions?: ODataRequestOptions
): Promise<T> {
  const data = await odataFetch<T>(`/${entitySet}`, {
    ...requestOptions,
    method: 'POST',
    body: JSON.stringify(toODataEntityPayload(payload)),
  });
  return normalizeEntityRecord(data);
}

async function updateEntity<T>(
  entitySet: string,
  id: string,
  payload: unknown,
  requestOptions?: ODataRequestOptions
): Promise<T> {
  const data = await odataFetch<T>(entityPath(entitySet, id), {
    ...requestOptions,
    method: 'PATCH',
    body: JSON.stringify(toODataEntityPayload(payload)),
  });
  return normalizeEntityRecord(data);
}

async function deleteEntity(
  entitySet: string,
  id: string,
  requestOptions?: ODataRequestOptions
): Promise<void> {
  await odataFetch<void>(entityPath(entitySet, id), {
    ...requestOptions,
    method: 'DELETE',
  });
}

export const AuthAPI = {
  async authenticate(
    email: string,
    password: string,
    requestOptions?: ODataRequestOptions
  ): Promise<User | null> {
    const data = await odataFetch<User | ODataSingleResponse<User> | undefined>('/authenticate', {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ email: email.trim(), password }),
    });
    return unwrapSingle(data);
  },
};

export const UsersAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<User[]> {
    return await listEntities<User>('Users', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<User[]> {
    return await UsersAPI.list(undefined, requestOptions);
  },

  async getActive(requestOptions?: ODataRequestOptions): Promise<User[]> {
    return await UsersAPI.list(
      {
        $filter: 'active eq true',
      },
      requestOptions
    );
  },

  async getByEmail(
    email: string,
    requestOptions?: ODataRequestOptions
  ): Promise<User | null> {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return null;
    const normalizedEmail = trimmedEmail.toLowerCase();

    const exactMatch = await listEntities<User>(
      'Users',
      {
        $filter: `active eq true and email eq ${quoteLiteral(trimmedEmail)}`,
        $top: 1,
      },
      requestOptions
    );
    if (exactMatch[0]) return exactMatch[0];

    if (normalizedEmail !== trimmedEmail) {
      const normalizedMatch = await listEntities<User>(
        'Users',
        {
          $filter: `active eq true and email eq ${quoteLiteral(normalizedEmail)}`,
          $top: 1,
        },
        requestOptions
      );
      if (normalizedMatch[0]) return normalizedMatch[0];
    }

    try {
      const caseInsensitiveMatch = await listEntities<User>(
        'Users',
        {
          $filter: `active eq true and tolower(email) eq ${quoteLiteral(normalizedEmail)}`,
          $top: 1,
        },
        requestOptions
      );
      return caseInsensitiveMatch[0] ?? null;
    } catch {
      return null;
    }
  },

  async getById(id: string, requestOptions?: ODataRequestOptions): Promise<User | null> {
    return await getEntityById<User>('Users', id, requestOptions);
  },

  async create(user: Omit<User, 'id'>, requestOptions?: ODataRequestOptions): Promise<User> {
    return await createEntity<User>('Users', user, requestOptions);
  },

  async update(
    id: string,
    user: Partial<User>,
    requestOptions?: ODataRequestOptions
  ): Promise<User> {
    return await updateEntity<User>('Users', id, user, requestOptions);
  },

  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('Users', id, requestOptions);
  },
};

export const ProjectsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Project[]> {
    return await listEntities<Project>('Projects', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Project[]> {
    return await ProjectsAPI.list(undefined, requestOptions);
  },

  async getById(id: string, requestOptions?: ODataRequestOptions): Promise<Project | null> {
    return await getEntityById<Project>('Projects', id, requestOptions);
  },

  async create(
    project: Omit<Project, 'id'>,
    requestOptions?: ODataRequestOptions
  ): Promise<Project> {
    return await createEntity<Project>('Projects', project, requestOptions);
  },

  async update(
    id: string,
    project: Partial<Project>,
    requestOptions?: ODataRequestOptions
  ): Promise<Project> {
    return await updateEntity<Project>('Projects', id, project, requestOptions);
  },

  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('Projects', id, requestOptions);
  },
};

export const TasksAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Task[]> {
    return await listEntities<Task>('Tasks', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Task[]> {
    return await TasksAPI.list(undefined, requestOptions);
  },

  async getByProject(
    projectId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Task[]> {
    return await TasksAPI.list(
      {
        $filter: `projectId eq ${quoteLiteral(projectId)}`,
      },
      requestOptions
    );
  },

  async getByUser(userId: string, requestOptions?: ODataRequestOptions): Promise<Task[]> {
    return await TasksAPI.list(
      {
        $filter: `assigneeId eq ${quoteLiteral(userId)}`,
      },
      requestOptions
    );
  },

  async update(id: string, task: Partial<Task>, requestOptions?: ODataRequestOptions): Promise<Task> {
    return await updateEntity<Task>('Tasks', id, task, requestOptions);
  },

  async create(task: Omit<Task, 'id'>, requestOptions?: ODataRequestOptions): Promise<Task> {
    return await createEntity<Task>('Tasks', task, requestOptions);
  },
};

export const TimesheetsAPI = {
  async getByUser(userId: string): Promise<Timesheet[]> {
    return await listEntities<Timesheet>('Timesheets', {
      $filter: `userId eq ${quoteLiteral(userId)}`,
    });
  },

  async create(timesheet: Omit<Timesheet, 'id'>): Promise<Timesheet> {
    return await createEntity<Timesheet>('Timesheets', timesheet);
  },

  async update(id: string, timesheet: Partial<Timesheet>): Promise<Timesheet> {
    return await updateEntity<Timesheet>('Timesheets', id, timesheet);
  },
};

export const EvaluationsAPI = {
  async getAll(): Promise<Evaluation[]> {
    return await listEntities<Evaluation>('Evaluations');
  },

  async getByUser(userId: string): Promise<Evaluation[]> {
    return await listEntities<Evaluation>('Evaluations', {
      $filter: `userId eq ${quoteLiteral(userId)}`,
    });
  },

  async create(evaluation: Omit<Evaluation, 'id'>): Promise<Evaluation> {
    return await createEntity<Evaluation>('Evaluations', evaluation);
  },
};

export const DeliverablesAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Deliverable[]> {
    return await listEntities<Deliverable>('Deliverables', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Deliverable[]> {
    return await DeliverablesAPI.list(undefined, requestOptions);
  },

  async getByProject(
    projectId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Deliverable[]> {
    return await DeliverablesAPI.list(
      {
        $filter: `projectId eq ${quoteLiteral(projectId)}`,
      },
      requestOptions
    );
  },

  async create(
    deliverable: Omit<Deliverable, 'id' | 'createdAt'>,
    requestOptions?: ODataRequestOptions
  ): Promise<Deliverable> {
    return await createEntity<Deliverable>('Deliverables', deliverable, requestOptions);
  },

  async update(
    id: string,
    deliverable: Partial<Deliverable>,
    requestOptions?: ODataRequestOptions
  ): Promise<Deliverable> {
    return await updateEntity<Deliverable>('Deliverables', id, deliverable, requestOptions);
  },
};

export const TicketsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Ticket[]> {
    return await listEntities<Ticket>('Tickets', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Ticket[]> {
    return await TicketsAPI.list(undefined, requestOptions);
  },

  async getByProject(projectId: string, requestOptions?: ODataRequestOptions): Promise<Ticket[]> {
    return await TicketsAPI.list(
      {
        $filter: `projectId eq ${quoteLiteral(projectId)}`,
      },
      requestOptions
    );
  },

  async getById(id: string, requestOptions?: ODataRequestOptions): Promise<Ticket | null> {
    return await getEntityById<Ticket>('Tickets', id, requestOptions);
  },

  async create(
    ticket: Omit<Ticket, 'id' | 'createdAt' | 'ticketCode'>,
    requestOptions?: ODataRequestOptions
  ): Promise<Ticket> {
    return await createEntity<Ticket>('Tickets', ticket, requestOptions);
  },

  async update(
    id: string,
    ticket: Partial<Ticket>,
    requestOptions?: ODataRequestOptions
  ): Promise<Ticket> {
    return await updateEntity<Ticket>('Tickets', id, ticket, requestOptions);
  },
};

export const AbaquesAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Abaque[]> {
    return await listEntities<Abaque>('Abaques', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Abaque[]> {
    return await AbaquesAPI.list(undefined, requestOptions);
  },

  async getById(id: string, requestOptions?: ODataRequestOptions): Promise<Abaque | null> {
    return await getEntityById<Abaque>('Abaques', id, requestOptions);
  },
};

const WRICEF_SOURCE_PREFIX = 'wricef-object:';

const normalizeText = (value?: string): string => (value ?? '').trim().toLowerCase();

const buildWricefObjectContent = (object: WricefObject): string => {
  return [
    `# ${object.type} Object - ${object.id}`,
    '',
    '## Title',
    object.title,
    '',
    '## Description',
    object.description || '-',
    '',
    '## Complexity',
    object.complexity,
    '',
    '## Module',
    object.module,
  ].join('\n');
};

const resolveWricefLinkedTicketIds = (
  projectTickets: Ticket[],
  wricefObject: WricefObject
): string[] => {
  return projectTickets
    .filter((t) => normalizeText(t.wricefId) === normalizeText(wricefObject.id))
    .map((t) => t.id);
};

export const DocumentationAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject[]> {
    return await listEntities<DocumentationObject>(
      'DocumentationObjects',
      options,
      requestOptions,
      true
    );
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<DocumentationObject[]> {
    return await DocumentationAPI.list(undefined, requestOptions);
  },

  async getByProject(
    projectId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject[]> {
    return await DocumentationAPI.list(
      {
        $filter: `projectId eq ${quoteLiteral(projectId)}`,
      },
      requestOptions
    );
  },

  async getById(
    id: string,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject | null> {
    return await getEntityById<DocumentationObject>('DocumentationObjects', id, requestOptions);
  },

  async getByTicketId(
    ticketId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject[]> {
    return await DocumentationAPI.list(
      {
        $filter: `relatedTicketIds/any(x:x eq ${quoteLiteral(ticketId)})`,
      },
      requestOptions
    );
  },

  async create(
    documentation: Omit<DocumentationObject, 'id' | 'createdAt' | 'updatedAt'>,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject> {
    return await createEntity<DocumentationObject>(
      'DocumentationObjects',
      documentation,
      requestOptions
    );
  },

  async update(
    id: string,
    data: Partial<DocumentationObject>,
    requestOptions?: ODataRequestOptions
  ): Promise<DocumentationObject> {
    return await updateEntity<DocumentationObject>('DocumentationObjects', id, data, requestOptions);
  },

  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('DocumentationObjects', id, requestOptions);
  },

  async syncProjectWricef(
    projectId: string,
    wricef: Wricef,
    wricefObjects: WricefObject[],
    actorId: string
  ): Promise<{ created: number; updated: number; deleted: number; total: number }> {
    const docsForProject = (
      await DocumentationAPI.getByProject(projectId)
    ).filter((doc) => doc.sourceSystem === 'WRICEF');

    const docBySourceRef = new Map<string, DocumentationObject>();
    docsForProject.forEach((doc) => {
      if (doc.sourceRefId) docBySourceRef.set(doc.sourceRefId, doc);
    });

    const projectTickets = await TicketsAPI.getByProject(projectId);

    let created = 0;
    let updated = 0;
    let deleted = 0;
    const activeSourceRefs = new Set<string>();

    for (const wricefObject of wricefObjects) {
      const sourceRefId = `${WRICEF_SOURCE_PREFIX}${projectId}:${wricefObject.id}`;
      activeSourceRefs.add(sourceRefId);
      const linkedTicketIds = resolveWricefLinkedTicketIds(projectTickets, wricefObject);

      const docPayload: Omit<DocumentationObject, 'id' | 'createdAt' | 'updatedAt'> = {
        title: wricefObject.title || wricefObject.id,
        description:
          wricefObject.description ||
          `WRICEF object ${wricefObject.id} imported from ${wricef.sourceFileName}`,
        type: 'GENERAL',
        content: buildWricefObjectContent(wricefObject),
        attachedFiles: [],
        relatedTicketIds: linkedTicketIds,
        projectId,
        authorId: actorId,
        sourceSystem: 'WRICEF',
        sourceRefId,
      };

      const existingDoc = docBySourceRef.get(sourceRefId);
      if (existingDoc) {
        await DocumentationAPI.update(existingDoc.id, docPayload);
        updated += 1;
      } else {
        await DocumentationAPI.create(docPayload);
        created += 1;
      }
    }

    const staleDocs = docsForProject.filter((doc) => doc.sourceRefId && !activeSourceRefs.has(doc.sourceRefId));
    for (const staleDoc of staleDocs) {
      await DocumentationAPI.delete(staleDoc.id);
      deleted += 1;
    }

    return {
      created,
      updated,
      deleted,
      total: wricefObjects.length,
    };
  },
};

export const WricefsAPI = {
  async getAll(requestOptions?: ODataRequestOptions): Promise<Wricef[]> {
    return await listEntities<Wricef>('Wricefs', undefined, requestOptions);
  },

  async getByProject(projectId: string, requestOptions?: ODataRequestOptions): Promise<Wricef[]> {
    return await listEntities<Wricef>(
      'Wricefs',
      { $filter: `projectId eq ${quoteLiteral(projectId)}` },
      requestOptions
    );
  },

  async create(wricef: Omit<Wricef, 'id' | 'createdAt' | 'updatedAt'>, requestOptions?: ODataRequestOptions): Promise<Wricef> {
    return await createEntity<Wricef>('Wricefs', wricef, requestOptions);
  },
  
  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('Wricefs', id, requestOptions);
  }
};

export const WricefObjectsAPI = {
  async getAll(requestOptions?: ODataRequestOptions): Promise<WricefObject[]> {
    return await listEntities<WricefObject>('WricefObjects', undefined, requestOptions);
  },

  async getByProject(projectId: string, requestOptions?: ODataRequestOptions): Promise<WricefObject[]> {
    return await listEntities<WricefObject>(
      'WricefObjects',
      { $filter: `projectId eq ${quoteLiteral(projectId)}` },
      requestOptions
    );
  },
  
  async getByWricef(wricefId: string, requestOptions?: ODataRequestOptions): Promise<WricefObject[]> {
    return await listEntities<WricefObject>(
      'WricefObjects',
      { $filter: `wricefId eq ${quoteLiteral(wricefId)}` },
      requestOptions
    );
  },

  async create(wricefObj: Omit<WricefObject, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }, requestOptions?: ODataRequestOptions): Promise<WricefObject> {
    return await createEntity<WricefObject>('WricefObjects', wricefObj, requestOptions);
  },
  
  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('WricefObjects', id, requestOptions);
  }
};

export const NotificationsAPI = {
  async getByUser(userId: string): Promise<Notification[]> {
    return await listEntities<Notification>('Notifications', {
      $filter: `userId eq ${quoteLiteral(userId)}`,
    });
  },

  async markAsRead(id: string): Promise<void> {
    await updateEntity<Notification>('Notifications', id, { read: true });
  },

  async create(
    notification: Omit<Notification, 'id' | 'createdAt'> & { createdAt?: string }
  ): Promise<Notification> {
    return await createEntity<Notification>('Notifications', notification);
  },
};

export const ReferenceDataAPI = {
  async getAll(): Promise<ReferenceData[]> {
    return await listEntities<ReferenceData>('ReferenceData');
  },

  async create(data: Omit<ReferenceData, 'id'>): Promise<ReferenceData> {
    return await createEntity<ReferenceData>('ReferenceData', data);
  },

  async update(id: string, data: Partial<ReferenceData>): Promise<ReferenceData> {
    return await updateEntity<ReferenceData>('ReferenceData', id, data);
  },

  async delete(id: string): Promise<void> {
    await deleteEntity('ReferenceData', id);
  },
};

export const AllocationsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Allocation[]> {
    return await listEntities<Allocation>('Allocations', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Allocation[]> {
    return await AllocationsAPI.list(undefined, requestOptions);
  },

  async getByProject(
    projectId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Allocation[]> {
    return await AllocationsAPI.list(
      {
        $filter: `projectId eq ${quoteLiteral(projectId)}`,
      },
      requestOptions
    );
  },

  async update(
    id: string,
    allocation: Partial<Allocation>,
    requestOptions?: ODataRequestOptions
  ): Promise<Allocation> {
    return await updateEntity<Allocation>('Allocations', id, allocation, requestOptions);
  },

  async create(
    allocation: Omit<Allocation, 'id'>,
    requestOptions?: ODataRequestOptions
  ): Promise<Allocation> {
    return await createEntity<Allocation>('Allocations', allocation, requestOptions);
  },

  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('Allocations', id, requestOptions);
  },
};

export const LeaveRequestsAPI = {
  async getAll(): Promise<LeaveRequest[]> {
    return await listEntities<LeaveRequest>('LeaveRequests');
  },

  async getByConsultant(consultantId: string): Promise<LeaveRequest[]> {
    return await listEntities<LeaveRequest>('LeaveRequests', {
      $filter: `consultantId eq ${quoteLiteral(consultantId)}`,
    });
  },

  async create(leaveRequest: Omit<LeaveRequest, 'id' | 'createdAt'>): Promise<LeaveRequest> {
    return await createEntity<LeaveRequest>('LeaveRequests', leaveRequest);
  },

  async update(id: string, data: Partial<LeaveRequest>): Promise<LeaveRequest> {
    return await updateEntity<LeaveRequest>('LeaveRequests', id, data);
  },
};

export const TimeLogsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<TimeLog[]> {
    return await listEntities<TimeLog>('TimeLogs', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<TimeLog[]> {
    return await TimeLogsAPI.list(undefined, requestOptions);
  },

  async getByConsultant(
    consultantId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<TimeLog[]> {
    return await TimeLogsAPI.list(
      {
        $filter: `consultantId eq ${quoteLiteral(consultantId)}`,
      },
      requestOptions
    );
  },

  async getByTicket(ticketId: string, requestOptions?: ODataRequestOptions): Promise<TimeLog[]> {
    return await TimeLogsAPI.list(
      {
        $filter: `ticketId eq ${quoteLiteral(ticketId)}`,
      },
      requestOptions
    );
  },

  async create(timeLog: Omit<TimeLog, 'id'>, requestOptions?: ODataRequestOptions): Promise<TimeLog> {
    return await createEntity<TimeLog>('TimeLogs', timeLog, requestOptions);
  },

  async update(
    id: string,
    data: Partial<TimeLog>,
    requestOptions?: ODataRequestOptions
  ): Promise<TimeLog> {
    return await updateEntity<TimeLog>('TimeLogs', id, data, requestOptions);
  },

  async sendToStraTIME(id: string, requestOptions?: ODataRequestOptions): Promise<TimeLog> {
    const data = await odataFetch<TimeLog>(`${entityPath('TimeLogs', id)}/sendToStraTIME`, {
      ...requestOptions,
      method: 'POST',
    });
    return normalizeEntityRecord(data);
  },
};

export const ImputationsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation[]> {
    return await listEntities<Imputation>('Imputations', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<Imputation[]> {
    return await ImputationsAPI.list(undefined, requestOptions);
  },

  async getByConsultant(
    consultantId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation[]> {
    return await ImputationsAPI.list(
      {
        $filter: `consultantId eq ${quoteLiteral(consultantId)}`,
      },
      requestOptions
    );
  },

  async getByPeriod(periodKey: string, requestOptions?: ODataRequestOptions): Promise<Imputation[]> {
    return await ImputationsAPI.list(
      {
        $filter: `periodKey eq ${quoteLiteral(periodKey)}`,
      },
      requestOptions
    );
  },

  async create(
    imputation: Omit<Imputation, 'id' | 'createdAt'>,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation> {
    return await createEntity<Imputation>('Imputations', imputation, requestOptions);
  },

  async update(
    id: string,
    data: Partial<Imputation>,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation> {
    return await updateEntity<Imputation>('Imputations', id, data, requestOptions);
  },

  async delete(id: string, requestOptions?: ODataRequestOptions): Promise<void> {
    await deleteEntity('Imputations', id, requestOptions);
  },

  async validate(
    id: string,
    validatedBy: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation> {
    const data = await odataFetch<Imputation>(`${entityPath('Imputations', id)}/validate`, {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ validatedBy }),
    });
    return normalizeEntityRecord(data);
  },

  async reject(
    id: string,
    validatedBy: string,
    requestOptions?: ODataRequestOptions
  ): Promise<Imputation> {
    const data = await odataFetch<Imputation>(`${entityPath('Imputations', id)}/reject`, {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ validatedBy }),
    });
    return normalizeEntityRecord(data);
  },
};

export const ImputationPeriodsAPI = {
  async list(
    options?: ODataQueryOptions,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod[]> {
    return await listEntities<ImputationPeriod>('ImputationPeriods', options, requestOptions, true);
  },

  async getAll(requestOptions?: ODataRequestOptions): Promise<ImputationPeriod[]> {
    return await ImputationPeriodsAPI.list(undefined, requestOptions);
  },

  async getByConsultant(
    consultantId: string,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod[]> {
    return await ImputationPeriodsAPI.list(
      {
        $filter: `consultantId eq ${quoteLiteral(consultantId)}`,
      },
      requestOptions
    );
  },

  async create(
    period: Omit<ImputationPeriod, 'id'>,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod> {
    return await createEntity<ImputationPeriod>('ImputationPeriods', period, requestOptions);
  },

  async update(
    id: string,
    data: Partial<ImputationPeriod>,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod> {
    return await updateEntity<ImputationPeriod>('ImputationPeriods', id, data, requestOptions);
  },

  async submit(id: string, requestOptions?: ODataRequestOptions): Promise<ImputationPeriod> {
    const data = await odataFetch<ImputationPeriod>(`${entityPath('ImputationPeriods', id)}/submit`, {
      ...requestOptions,
      method: 'POST',
    });
    return normalizeEntityRecord(data);
  },

  async validate(
    id: string,
    validatedBy: string,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod> {
    const data = await odataFetch<ImputationPeriod>(`${entityPath('ImputationPeriods', id)}/validate`, {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ validatedBy }),
    });
    return normalizeEntityRecord(data);
  },

  async sendToStraTIME(
    id: string,
    sentBy: string,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod> {
    const data = await odataFetch<ImputationPeriod>(`${entityPath('ImputationPeriods', id)}/sendToStraTIME`, {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ sentBy }),
    });
    return normalizeEntityRecord(data);
  },

  async reject(
    id: string,
    validatedBy: string,
    requestOptions?: ODataRequestOptions
  ): Promise<ImputationPeriod> {
    const data = await odataFetch<ImputationPeriod>(`${entityPath('ImputationPeriods', id)}/reject`, {
      ...requestOptions,
      method: 'POST',
      body: JSON.stringify({ validatedBy }),
    });
    return normalizeEntityRecord(data);
  },
};
